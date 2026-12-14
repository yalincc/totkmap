package main

import (
	"archive/zip"
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// 端到端：本地服务器提供测试清单+blob，走真实 UpdateCheck/UpdateStart 全流程。
// 测完即删（临时文件），不碰线上、不碰发布包。
func TestE2EUpdateLocalServer(t *testing.T) {
	work := t.TempDir()
	// 旧版 data 文件（内容与清单哈希不同 → 判定需要更新）
	if err := os.MkdirAll(filepath.Join(work, "data"), 0755); err != nil {
		t.Fatal(err)
	}
	writeFile(t, filepath.Join(work, "data", "progress_points.json"), "OLD-PROGRESS-POINTS")
	writeFile(t, filepath.Join(work, "data", "save_stats.json"), "OLD-SAVE-STATS")
	// 完整离线地图（含 index.html 与三层底图瓦片 → 判定已安装离线地图包，允许增量更新）
	writeFile(t, filepath.Join(work, "app", "index.html"), "OLD-MAP-INDEX")
	for _, layer := range []string{"ground", "sky", "depths"} {
		writeFile(t, filepath.Join(work, "app", "tiles_obj", layer, "3", "0_0.webp"), "TILE")
	}

	// 新版内容（与 RELEASE/update/files 里的 blob 一致）
	newNav := map[string]string{
		"progress_points.json": "NEW-PROGRESS-POINTS-CONTENT",
		"save_stats.json":      "NEW-SAVE-STATS-CONTENT",
	}
	newMap := map[string]string{
		"index.html":      "NEW-MAP-INDEX",
		"map_config.json": "NEW-MAP-CONFIG",
	}
	blobs := map[string][]byte{}
	for _, v := range newNav {
		blobs[shaBytes([]byte(v))] = []byte(v)
	}
	for _, v := range newMap {
		blobs[shaBytes([]byte(v))] = []byte(v)
	}

	var srv *httptest.Server
	srv = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.HasPrefix(r.URL.Path, "/manifest.json") {
			m := map[string]any{
				"schema":   1,
				"filesUrl": srv.URL + "/files/",
				"nav": map[string]any{
					"version": "v9.9.9-test",
					"files": []map[string]any{
						{"p": "data/progress_points.json", "h": shaBytes([]byte(newNav["progress_points.json"])), "s": len(newNav["progress_points.json"])},
						{"p": "data/save_stats.json", "h": shaBytes([]byte(newNav["save_stats.json"])), "s": len(newNav["save_stats.json"])},
					},
				},
				"map": map[string]any{
					"version":  "v9.9.9-test",
					"filesUrl": srv.URL + "/app/",
					"urlMode":  "path",
					"files": []map[string]any{
						{"p": "index.html", "h": shaBytes([]byte(newMap["index.html"])), "s": len(newMap["index.html"])},
						{"p": "map_config.json", "h": shaBytes([]byte(newMap["map_config.json"])), "s": len(newMap["map_config.json"])},
					},
				},
			}
			w.Header().Set("Content-Type", "application/json")
			json.NewEncoder(w).Encode(m)
			return
		}
		if strings.HasPrefix(r.URL.Path, "/files/") {
			h := strings.TrimPrefix(r.URL.Path, "/files/")
			if b, ok := blobs[h]; ok {
				w.Write(b)
				return
			}
			http.NotFound(w, r)
			return
		}
		if strings.HasPrefix(r.URL.Path, "/app/") {
			name := strings.TrimPrefix(r.URL.Path, "/app/")
			if b, ok := newMap[name]; ok {
				w.Write([]byte(b))
				return
			}
			http.NotFound(w, r)
			return
		}
		http.NotFound(w, r)
	}))
	defer srv.Close()
	t.Setenv("TOTKNAVI_UPDATE_BASE", srv.URL+"/")

	a := testApp(t, work)

	// 1. 检查更新
	a.UpdateCheck()
	waitUpd(t, a, 10*time.Second)
	st := a.UpdateState()
	t.Logf("CHECK: phase=%v navReady=%v mapReady=%v files=%v bytes=%v msg=%v err=%v",
		st["phase"], st["navReady"], st["mapReady"], st["filesTotal"], st["bytesTotal"], st["msg"], st["checkErr"])
	if st["navReady"] != true {
		t.Fatalf("导航应判定需要更新，实际 %v", st["navReady"])
	}
	if st["mapReady"] != true {
		t.Fatalf("地图应判定需要更新，实际 %v", st["mapReady"])
	}

	// 2. 执行导航更新
	a.UpdateStart("nav")
	waitUpd(t, a, 10*time.Second)
	st = a.UpdateState()
	t.Logf("NAV UPDATE: phase=%v files=%v bytes=%v msg=%v err=%v", st["phase"], st["filesDone"], st["bytesDone"], st["msg"], st["error"])
	if st["phase"] != "done" {
		t.Fatalf("导航更新应完成，实际 %v / %v", st["phase"], st["error"])
	}
	// 设计：下载完不自动替换，新内容落在 pending，工作目录保持旧内容直到用户点重启
	got, err := os.ReadFile(filepath.Join(work, "data", "progress_points.json"))
	if err != nil || string(got) != "OLD-PROGRESS-POINTS" {
		t.Fatalf("下载阶段不应替换工作目录文件：got=%q err=%v", got, err)
	}
	pending := filepath.Join(work, ".update", "pending", "nav", "data", "progress_points.json")
	pb, err := os.ReadFile(pending)
	if err != nil || string(pb) != newNav["progress_points.json"] {
		t.Fatalf("pending 目录新内容不对：got=%q err=%v", pb, err)
	}
	st = a.UpdateState()
	if st["pendingRestart"] != true {
		t.Fatalf("应提示重启生效，实际 %v", st["pendingRestart"])
	}
	t.Logf("NAV OK: 检查→下载→校验→pending + 提示重启（未自动替换，符合设计）")

	// 3. 地图更新
	a.UpdateStart("map")
	waitUpd(t, a, 10*time.Second)
	st = a.UpdateState()
	t.Logf("MAP UPDATE: phase=%v files=%v msg=%v err=%v", st["phase"], st["filesDone"], st["msg"], st["error"])
	if st["phase"] != "done" {
		t.Fatalf("地图更新应完成，实际 %v / %v", st["phase"], st["error"])
	}
	mapPend := filepath.Join(work, ".update", "pending", "map", "index.html")
	if pb, err := os.ReadFile(mapPend); err != nil || string(pb) != newMap["index.html"] {
		t.Fatalf("地图 pending 内容不对：got=%q err=%v", pb, err)
	}

	// 4. 重启落地：applyPendingAll 替换工作目录文件 + 留备份
	if err := applyPendingAll(a); err != nil {
		t.Fatalf("应用待更新失败：%v", err)
	}
	got, err = os.ReadFile(filepath.Join(work, "data", "progress_points.json"))
	if err != nil || string(got) != newNav["progress_points.json"] {
		t.Fatalf("重启后新内容未生效：got=%q err=%v", got, err)
	}
	mapGot, err := os.ReadFile(filepath.Join(work, "app", "index.html"))
	if err != nil || string(mapGot) != newMap["index.html"] {
		t.Fatalf("重启后地图未生效：got=%q err=%v", mapGot, err)
	}
	// 备份目录应存在且含旧文件内容
	backs, _ := filepath.Glob(filepath.Join(work, ".update", "backup-*"))
	if len(backs) == 0 {
		t.Fatal("应有备份目录")
	}
	foundOldNav := false
	for _, b := range backs {
		if bk, err := os.ReadFile(filepath.Join(b, "data", "progress_points.json")); err == nil && string(bk) == "OLD-PROGRESS-POINTS" {
			foundOldNav = true
			break
		}
	}
	if !foundOldNav {
		t.Fatalf("备份目录 %v 中未找到旧文件 data/progress_points.json", backs)
	}
	t.Logf("APPLY OK: 重启后新内容生效、旧文件进备份 %s", filepath.Base(backs[0]))

	// 5. 损坏包拒绝：让 blob 返回错误内容，校验应失败且不落地
	corruptWork := t.TempDir()
	writeFile(t, filepath.Join(corruptWork, "data", "progress_points.json"), "OLD")
	a2 := testApp(t, corruptWork)
	// 直接调 runUpdate，blob 服务器返回内容与哈希不符
	sec := &updSection{Version: "v9", Files: []updEntry{
		{Path: "data/progress_points.json", Hash: shaBytes([]byte("EXPECTED")), Size: int64(len("EXPECTED"))},
	}}
	err = a2.runUpdate("nav", sec, corruptWork, sec.Files, int64(sec.Files[0].Size))
	if err == nil {
		t.Fatal("损坏包应被拒绝（下载 404 或校验失败），实际成功")
	}
	got, _ = os.ReadFile(filepath.Join(corruptWork, "data", "progress_points.json"))
	if string(got) != "OLD" {
		t.Fatalf("损坏包不应改动工作目录，实际 %q", got)
	}
	t.Logf("CORRUPT OK: 哈希不符被拒、工作目录未动：%v", err)
	t.Logf("E2E ALL OK: 检查→导航更新→地图更新→重启落地→备份→损坏拒绝，全流程通")
}

// 独立版（无本地离线地图或缺少 tiles_obj 三层瓦片）不提示也不允许更新 map，防止灌入残缺 app/ 导致黑屏。
func TestStandaloneSkipsMapUpdate(t *testing.T) {
	work := t.TempDir()
	var srv *httptest.Server
	srv = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.HasPrefix(r.URL.Path, "/manifest.json") {
			m := map[string]any{
				"schema":   1,
				"filesUrl": srv.URL + "/files/",
				"map": map[string]any{
					"version":  "V9.9.9",
					"filesUrl": srv.URL + "/app/",
					"urlMode":  "path",
					"files": []map[string]any{
						{"p": "index.html", "h": shaBytes([]byte("NEW-INDEX")), "s": len("NEW-INDEX")},
					},
				},
			}
			w.Header().Set("Content-Type", "application/json")
			json.NewEncoder(w).Encode(m)
			return
		}
		http.NotFound(w, r)
	}))
	defer srv.Close()
	t.Setenv("TOTKNAVI_UPDATE_BASE", srv.URL+"/")

	a := testApp(t, work)
	a.UpdateCheck()
	waitUpd(t, a, 10*time.Second)
	st := a.UpdateState()
	if st["mapReady"] != false {
		t.Fatalf("独立版无离线地图时 mapReady 应为 false，实际 %v", st["mapReady"])
	}
	res := a.UpdateStart("map")
	if res["ok"] != false {
		t.Fatalf("独立版调用 UpdateStart(map) 应被拒绝，实际 %v", res)
	}
	if _, err := os.Stat(filepath.Join(work, "app", "index.html")); !os.IsNotExist(err) {
		t.Fatalf("不应往独立版目录写入残缺 app/index.html")
	}
}

// 独立版一键安装完整离线地图（tiles.zip + map 串联下载 → 重启自动解压落地 → 再次检查不重下）。
func TestStandaloneInstallFullOfflineMap(t *testing.T) {
	// 构造包含三层瓦片的内存 tiles.zip
	var zbuf bytes.Buffer
	zw := zip.NewWriter(&zbuf)
	for _, layer := range []string{"ground", "sky", "depths"} {
		fw, err := zw.Create(layer + "/3/0_0.webp")
		if err != nil {
			t.Fatal(err)
		}
		_, _ = fw.Write([]byte("WEBP-" + layer))
	}
	if err := zw.Close(); err != nil {
		t.Fatal(err)
	}
	tilesBytes := zbuf.Bytes()
	tilesHash := shaBytes(tilesBytes)

	mapFiles := map[string]string{
		"index.html":    "<html>TOTK</html>",
		"js/engine.js":  "console.log('ok');",
	}

	var srv *httptest.Server
	srv = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case strings.HasPrefix(r.URL.Path, "/manifest.json"):
			m := map[string]any{
				"schema":   1,
				"filesUrl": srv.URL + "/files/",
				"map": map[string]any{
					"version":  "V3.0.10",
					"filesUrl": srv.URL + "/app/",
					"urlMode":  "path",
					"bytes":    len(mapFiles["index.html"]) + len(mapFiles["js/engine.js"]),
					"files": []map[string]any{
						{"p": "index.html", "h": shaBytes([]byte(mapFiles["index.html"])), "s": len(mapFiles["index.html"])},
						{"p": "js/engine.js", "h": shaBytes([]byte(mapFiles["js/engine.js"])), "s": len(mapFiles["js/engine.js"])},
					},
				},
				"tiles": map[string]any{
					"version": "v1",
					"url":     srv.URL + "/update/tiles.zip",
					"sha256":  tilesHash,
					"size":    len(tilesBytes),
				},
			}
			w.Header().Set("Content-Type", "application/json")
			_ = json.NewEncoder(w).Encode(m)
		case r.URL.Path == "/update/tiles.zip":
			_, _ = w.Write(tilesBytes)
		case strings.HasPrefix(r.URL.Path, "/app/"):
			name := strings.TrimPrefix(r.URL.Path, "/app/")
			if b, ok := mapFiles[name]; ok {
				_, _ = w.Write([]byte(b))
				return
			}
			http.NotFound(w, r)
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()
	t.Setenv("TOTKNAVI_UPDATE_BASE", srv.URL+"/")

	work := t.TempDir()
	a := testApp(t, work)

	// 1. 独立版检查更新：不打扰（mapReady=false），但允许手动安装（mapCanInstall=true）
	a.UpdateCheck()
	waitUpd(t, a, 10*time.Second)
	st := a.UpdateState()
	if st["mapReady"] != false {
		t.Fatalf("独立版未装离线包时 mapReady 应为 false（不弹窗打扰），实际 %v", st["mapReady"])
	}
	if st["mapCanInstall"] != true {
		t.Fatalf("清单含 map+tiles 时 mapCanInstall 应为 true，实际 %v", st["mapCanInstall"])
	}

	// 2. 点击「安装离线地图」：一次串联下载 tiles.zip + map
	res := a.UpdateStart("map")
	if res["ok"] != true {
		t.Fatalf("一键安装离线地图应启动成功，实际 %v", res)
	}
	waitUpd(t, a, 10*time.Second)
	st = a.UpdateState()
	if st["phase"] != "done" || st["pendingRestart"] != true {
		t.Fatalf("下载应完成并等待重启，实际 phase=%v pending=%v err=%v", st["phase"], st["pendingRestart"], st["error"])
	}

	// 3. 模拟重启落地：自动解压 tiles_obj 并写入 app/
	if err := applyPendingAll(a); err != nil {
		t.Fatalf("应用待更新失败：%v", err)
	}
	if !hasLocalMap(a.mapRoot()) {
		t.Fatalf("重启落地后 hasLocalMap 应为 true（index.html + 三层瓦片齐全）")
	}
	for _, layer := range []string{"ground", "sky", "depths"} {
		got, err := os.ReadFile(filepath.Join(work, "app", "tiles_obj", layer, "3", "0_0.webp"))
		if err != nil || string(got) != "WEBP-"+layer {
			t.Fatalf("瓦片层 %s 解压内容异常：got=%q err=%v", layer, got, err)
		}
	}
	if hasPending(a) {
		t.Fatalf("全部计划落地后不应再有 pending")
	}

	// 4. 装完再次检查更新：均为最新，不再重复下载
	a.UpdateCheck()
	waitUpd(t, a, 10*time.Second)
	st = a.UpdateState()
	if st["mapReady"] != false || st["tilesReady"] != false || st["tilesInstalled"] != true || st["mapCanInstall"] != false {
		t.Fatalf("安装完成后状态异常：mapReady=%v tilesReady=%v tilesInstalled=%v mapCanInstall=%v",
			st["mapReady"], st["tilesReady"], st["tilesInstalled"], st["mapCanInstall"])
	}
}

func waitUpd(t *testing.T, a *App, timeout time.Duration) {
	t.Helper()
	deadline := time.Now().Add(timeout)
	for time.Now().Before(deadline) {
		st := a.UpdateState()
		if st["busy"] == false {
			return
		}
		time.Sleep(50 * time.Millisecond)
	}
	t.Fatal("更新流程超时")
}
