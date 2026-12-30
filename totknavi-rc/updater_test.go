package main

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// 造一个 app 实例（只需要工作目录与日志路径）。
func testApp(t *testing.T, dir string) *App {
	t.Helper()
	return &App{workDir: dir, logPath: filepath.Join(dir, "totknavi-core-out.log")}
}

func shaBytes(b []byte) string {
	sum := sha256.Sum256(b)
	return hex.EncodeToString(sum[:])
}

func shaOf(t *testing.T, p string) string {
	t.Helper()
	h, err := sha256File(p)
	if err != nil {
		t.Fatalf("hash %s: %v", p, err)
	}
	return h
}

// blobServer 模拟更新源：/files/<sha> 返回对应内容；记录被请求的路径。
func blobServer(t *testing.T, blobs map[string][]byte) (*httptest.Server, *[]string) {
	t.Helper()
	var hits []string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		name := strings.TrimPrefix(r.URL.Path, "/files/")
		hits = append(hits, name)
		b, ok := blobs[name]
		if !ok {
			http.NotFound(w, r)
			return
		}
		w.Write(b)
	}))
	t.Cleanup(srv.Close)
	return srv, &hits
}

func writeFile(t *testing.T, p, content string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(p), 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(p, []byte(content), 0644); err != nil {
		t.Fatal(err)
	}
}

// 只认"本地不一样"的文件：同哈希的不下载。
func TestLocalPlanSkipsUnchanged(t *testing.T) {
	dir := t.TempDir()
	writeFile(t, filepath.Join(dir, "same.txt"), "same")
	writeFile(t, filepath.Join(dir, "old.txt"), "old")

	sec := &updSection{Version: "v9.9.9", Files: []updEntry{
		{Path: "same.txt", Hash: shaOf(t, filepath.Join(dir, "same.txt")), Size: 4},
		{Path: "old.txt", Hash: "deadbeef", Size: 3},
		{Path: "data/new.json", Hash: "cafebabe", Size: 10},
	}}
	need, total := localPlan(dir, sec, true)
	if len(need) != 2 {
		t.Fatalf("应只需 2 个文件，实际 %d：%+v", len(need), need)
	}
	if total != 13 {
		t.Fatalf("总字节应为 13，实际 %d", total)
	}
	for _, e := range need {
		if e.Path == "same.txt" {
			t.Fatalf("同哈希文件不该下载")
		}
	}
}

// 正常更新：只下差异、校验通过、旧文件进备份、内容替换。
func TestRunUpdateReplacesAndBacksUp(t *testing.T) {
	dir := t.TempDir()
	writeFile(t, filepath.Join(dir, "keep.txt"), "keep")
	writeFile(t, filepath.Join(dir, "data", "old.json"), "v1")

	newData := []byte(`{"v":2}`)
	newTxt := []byte("new")
	blobs := map[string][]byte{}
	blobs[shaBytes(newData)] = newData
	srv, hits := blobServer(t, blobs)

	a := testApp(t, dir)
	upd.mu.Lock()
	upd.man = &updManifest{FilesURL: srv.URL + "/files/"}
	upd.mu.Unlock()

	sec := &updSection{Version: "v2", Files: []updEntry{
		{Path: "keep.txt", Hash: shaOf(t, filepath.Join(dir, "keep.txt")), Size: 4},
		{Path: "data/old.json", Hash: shaBytes(newData), Size: int64(len(newData))},
		{Path: "data/new.txt", Hash: shaBytes(newTxt), Size: int64(len(newTxt))},
	}}
	blobs[shaBytes(newTxt)] = newTxt

	need, total := localPlan(dir, sec, true)
	if err := a.runUpdate("nav", sec, dir, need, total); err != nil {
		t.Fatalf("下载失败：%v", err)
	}
	// 下载阶段绝不能碰现有文件
	if got, _ := os.ReadFile(filepath.Join(dir, "data", "old.json")); string(got) != "v1" {
		t.Fatalf("下载阶段不该改文件，现在是：%s", got)
	}
	if !hasPending(a) {
		t.Fatalf("应留下待应用计划")
	}
	if err := applyPendingAll(a); err != nil {
		t.Fatalf("应用失败：%v", err)
	}

	got, _ := os.ReadFile(filepath.Join(dir, "data", "old.json"))
	if string(got) != string(newData) {
		t.Fatalf("内容未替换：%s", got)
	}
	if got, _ := os.ReadFile(filepath.Join(dir, "data", "new.txt")); string(got) != "new" {
		t.Fatalf("新文件未写入：%s", got)
	}
	if got, _ := os.ReadFile(filepath.Join(dir, "keep.txt")); string(got) != "keep" {
		t.Fatalf("未变文件被动了：%s", got)
	}
	if len(*hits) != 2 {
		t.Fatalf("应只下载 2 个 blob，实际 %d：%v", len(*hits), *hits)
	}
	// 备份目录里应留着旧内容
	backs, _ := filepath.Glob(filepath.Join(dir, ".update", "backup-*", "data", "old.json"))
	if len(backs) != 1 {
		t.Fatalf("没找到备份：%v", backs)
	}
	if old, _ := os.ReadFile(backs[0]); string(old) != "v1" {
		t.Fatalf("备份内容不对：%s", old)
	}
}

// 服务器给的内容与清单哈希不符：报错，且原有文件一个都不能动。
func TestRunUpdateRejectsCorruptPayload(t *testing.T) {
	dir := t.TempDir()
	target := filepath.Join(dir, "data", "old.json")
	writeFile(t, target, "v1")

	payload := []byte("被篡改的内容")
	blobs := map[string][]byte{shaBytes([]byte("真实内容")): payload}
	srv, _ := blobServer(t, blobs)

	a := testApp(t, dir)
	upd.mu.Lock()
	upd.man = &updManifest{FilesURL: srv.URL + "/files/"}
	upd.mu.Unlock()

	sec := &updSection{Version: "v2", Files: []updEntry{
		{Path: "data/old.json", Hash: shaBytes([]byte("真实内容")), Size: 999}, // 大小/哈希都对不上
	}}
	need, total := localPlan(dir, sec, true)
	err := a.runUpdate("map", sec, dir, need, total)
	if err == nil {
		t.Fatalf("损坏的内容不该通过校验")
	}
	if hasPending(a) {
		t.Fatalf("校验失败不该留下待应用计划")
	}
	if got, _ := os.ReadFile(target); string(got) != "v1" {
		t.Fatalf("校验失败时不该动原文件，现在是：%s", got)
	}
}

// 清单里没有的运行期文件必须跳过（否则每次启动都"有更新"）。
func TestLocalPlanIgnoresRuntimeFiles(t *testing.T) {
	dir := t.TempDir()
	for _, f := range []string{"status.json", "known_totk_eden.json", "chain_cache.json", "totknavi-core-out.log", "totknavi-diag-1.txt", "manual_marks.json"} {
		writeFile(t, filepath.Join(dir, f), "x")
	}
	sec := &updSection{Files: []updEntry{
		{Path: "status.json", Hash: "x", Size: 1},
		{Path: "known_totk_eden.json", Hash: "x", Size: 1},
		{Path: "chain_cache.json", Hash: "x", Size: 1},
		{Path: "totknavi-core-out.log", Hash: "x", Size: 1},
		{Path: "totknavi-diag-1.txt", Hash: "x", Size: 1},
		{Path: "manual_marks.json", Hash: "x", Size: 1},
	}}
	need, _ := localPlan(dir, sec, true)
	if len(need) != 0 {
		t.Fatalf("运行期文件不该进更新计划：%+v", need)
	}
}

// 全流程：真清单（HTTP）+ 检查 + 更新，走 UpdateCheck/UpdateStart 两个公开方法。
func TestUpdateFullFlow(t *testing.T) {
	// 服务器端：两个文件（一个变化、一个新增）
	srvData := map[string][]byte{
		"README.txt": []byte("README v2"),
		"data/x.txt": []byte("x2"),
	}
	files := []updEntry{
		{Path: "README.txt", Hash: shaBytes(srvData["README.txt"]), Size: int64(len(srvData["README.txt"]))},
		{Path: "data/x.txt", Hash: shaBytes(srvData["data/x.txt"]), Size: int64(len(srvData["data/x.txt"]))},
	}
	man := updManifest{Schema: 1, FilesURL: "", Nav: &updSection{Version: "v9.9.9", Notes: []string{"测试条目"}, Files: files, Count: 2}}

	mux := http.NewServeMux()
	var srv *httptest.Server
	mux.HandleFunc("/manifest.json", func(w http.ResponseWriter, r *http.Request) {
		_ = json.NewEncoder(w).Encode(man)
	})
	mux.HandleFunc("/files/", func(w http.ResponseWriter, r *http.Request) {
		h := strings.TrimPrefix(r.URL.Path, "/files/")
		for _, b := range srvData {
			if shaBytes(b) == h {
				w.Write(b)
				return
			}
		}
		http.NotFound(w, r)
	})
	srv = httptest.NewServer(mux)
	defer srv.Close()

	// 客户端：旧版本（README 旧内容，data/x.txt 不存在）
	dir := t.TempDir()
	writeFile(t, filepath.Join(dir, "README.txt"), "README v1")

	t.Setenv("TOTKNAVI_UPDATE_BASE", srv.URL+"/")
	a := testApp(t, dir)
	a.UpdateCheck()

	deadline := time.Now().Add(10 * time.Second)
	for time.Now().Before(deadline) {
		if st := a.UpdateState(); st["phase"] == "idle" && st["checkError"] == "" {
			if st["navReady"] == true {
				break
			}
		}
		time.Sleep(50 * time.Millisecond)
	}
	st := a.UpdateState()
	if st["navReady"] != true {
		t.Fatalf("应检测到可更新，状态：%v", st)
	}

	a.UpdateStart("nav")
	deadline = time.Now().Add(20 * time.Second)
	for time.Now().Before(deadline) {
		if s2 := a.UpdateState(); s2["busy"] == false && (s2["phase"] == "done" || s2["phase"] == "error") {
			break
		}
		time.Sleep(50 * time.Millisecond)
	}
	if s3 := a.UpdateState(); s3["phase"] != "done" {
		t.Fatalf("下载未完成：%v", s3)
	}
	// 下载完成后是"待重启应用"，文件此时还没换
	if b, _ := os.ReadFile(filepath.Join(dir, "README.txt")); string(b) != "README v1" {
		t.Fatalf("下载阶段不该改文件：%s", b)
	}
	if err := applyPendingAll(a); err != nil {
		t.Fatalf("应用失败：%v", err)
	}
	if b, _ := os.ReadFile(filepath.Join(dir, "README.txt")); string(b) != "README v2" {
		t.Fatalf("README 未更新：%s", b)
	}
	if b, _ := os.ReadFile(filepath.Join(dir, "data", "x.txt")); string(b) != "x2" {
		t.Fatalf("新文件未落盘：%s", b)
	}
	// 再查一次应显示已最新
	a.UpdateCheck()
	deadline = time.Now().Add(10 * time.Second)
	for time.Now().Before(deadline) {
		if s4 := a.UpdateState(); s4["busy"] == false {
			if s4["navReady"] == false {
				break
			}
		}
		time.Sleep(50 * time.Millisecond)
	}
	if s5 := a.UpdateState(); s5["navReady"] != false {
		t.Fatalf("更新后不应再报可更新：%v", s5)
	}
}

func TestCompareSemVer(t *testing.T) {
	cases := []struct {
		a, b string
		want int
	}{
		{"v4.0.0", "v4.0.0-rc3", 1},
		{"v4.0.0-rc3", "v4.0.0", -1},
		{"v4.0.0-rc3", "v4.0.0-rc2", 1},
		{"v4.0.1", "v4.0.0", 1},
		{"V3.0.4", "v3.0.4", 0},
		{"V3.0.5", "V3.0.4", 1},
		{"v4.0.0", "v4.0.0", 0},
	}
	for _, c := range cases {
		if got := compareSemVer(c.a, c.b); got != c.want {
			t.Errorf("compareSemVer(%q, %q) = %d, want %d", c.a, c.b, got, c.want)
		}
	}
}

func TestTilesIncompleteTriggersRedownload(t *testing.T) {
	dir := t.TempDir()
	appDir := filepath.Join(dir, "app")
	writeFile(t, filepath.Join(appDir, "index.html"), "<html></html>")
	writeFile(t, filepath.Join(appDir, "tiles_obj", "ground", "5", "0_0.webp"), "g")
	writeFile(t, filepath.Join(appDir, "tiles_obj", "sky", "5", "0_0.webp"), "s")
	writeFile(t, filepath.Join(appDir, "tiles_obj", "depths", "5", "0_0.webp"), "d")

	hits := 0
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/tiles.zip" {
			hits++
			http.Error(w, "stop after trigger", http.StatusInternalServerError)
			return
		}
		http.NotFound(w, r)
	}))
	defer srv.Close()

	a := testApp(t, dir)
	upd.mu.Lock()
	upd.busy = false
	upd.man = &updManifest{
		Schema: 1,
		Map:    &updSection{Version: "V3.1.6"},
		Tiles: &updTiles{
			Version:           "v1",
			URL:               srv.URL + "/tiles.zip",
			SHA256:            strings.Repeat("a", 64),
			Size:              100,
			Count:             10,
			UncompressedBytes: 1000,
		},
	}
	upd.tilesIncomplete = true
	upd.localTilesCount = 3
	upd.tilesExpectedCount = 10
	upd.mu.Unlock()
	defer func() {
		upd.mu.Lock()
		upd.man = nil
		upd.busy = false
		upd.tilesIncomplete = false
		upd.localTilesCount = 0
		upd.tilesExpectedCount = 0
		upd.phase = "idle"
		upd.errMsg = ""
		upd.mu.Unlock()
	}()

	st := a.UpdateState()
	if st["tilesIncomplete"] != true {
		t.Fatalf("expected tilesIncomplete=true, got %v", st["tilesIncomplete"])
	}
	res := a.UpdateStart("map")
	if res["ok"] != true {
		t.Fatalf("expected UpdateStart(map) ok=true, got %v", res)
	}
	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		if s2 := a.UpdateState(); s2["busy"] == false {
			break
		}
		time.Sleep(30 * time.Millisecond)
	}
	if hits != 1 {
		t.Fatalf("expected tiles.zip download to be triggered once, hits=%d", hits)
	}
}

func TestPruneUpdateBackups(t *testing.T) {
	dir := t.TempDir()
	a := &App{workDir: dir}
	updateDir := filepath.Join(dir, ".update")
	for _, name := range []string{
		"backup-20261201-100000-nav",
		"backup-20261202-100000-nav",
		"backup-20261203-100000-nav",
		"backup-20261201-100000-map",
		"backup-20261204-100000-map",
	} {
		if err := os.MkdirAll(filepath.Join(updateDir, name), 0o755); err != nil {
			t.Fatal(err)
		}
	}
	pruneUpdateBackups(a, 1)
	entries, err := os.ReadDir(updateDir)
	if err != nil {
		t.Fatal(err)
	}
	got := map[string]bool{}
	for _, e := range entries {
		got[e.Name()] = true
	}
	if len(got) != 2 || !got["backup-20261203-100000-nav"] || !got["backup-20261204-100000-map"] {
		t.Fatalf("expected only latest nav and map backups, got %v", got)
	}
}

func TestVerifyTilesRecordsCount(t *testing.T) {
	dir := t.TempDir()
	a := &App{workDir: dir}
	for _, layer := range []string{"ground", "sky", "depths"} {
		p := filepath.Join(dir, "app", "tiles_obj", layer, "3", "0_0.webp")
		writeFile(t, p, "pngdata")
	}
	upd.mu.Lock()
	oldMan := upd.man
	oldExpCount, oldExpBytes := upd.tilesExpectedCount, upd.tilesExpectedBytes
	oldLocal := upd.tilesLocal
	upd.man = &updManifest{Tiles: &updTiles{Version: "v1", Count: 3, UncompressedBytes: 21}}
	upd.tilesExpectedCount = 3
	upd.tilesExpectedBytes = 21
	upd.tilesLocal = "v1"
	upd.mu.Unlock()
	defer func() {
		upd.mu.Lock()
		upd.man = oldMan
		upd.tilesExpectedCount = oldExpCount
		upd.tilesExpectedBytes = oldExpBytes
		upd.tilesLocal = oldLocal
		upd.mu.Unlock()
	}()

	res := a.VerifyTiles()
	if res["ok"] != true || res["count"] != 3 {
		t.Fatalf("expected ok=true count=3, got %v", res)
	}
	ap := readApplied(a)
	if ap.TilesVersion != "v1" || ap.TilesCount != 3 {
		t.Fatalf("expected applied state to record tilesVersion=v1 tilesCount=3, got %+v", ap)
	}
}
