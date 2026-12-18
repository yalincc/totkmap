package main

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"testing"
)

// build 机制：本地内容指纹算法必须与 gen_manifest.py 一致
// （所有文件 sha256 排序后拼接 → sha256 前 8 位），否则干净安装会误判"有更新"。
func TestLocalNavBuildMatchesContent(t *testing.T) {
	dir := t.TempDir()
	writeFile(t, filepath.Join(dir, "data", "a.json"), "AAA")
	writeFile(t, filepath.Join(dir, "data", "b.json"), "BBB")

	// 手工构造清单（模拟 gen_manifest.py 产物，build 用同算法算）
	ha, hb := shaBytes([]byte("AAA")), shaBytes([]byte("BBB"))
	hashes := []string{ha, hb}
	sort.Strings(hashes)
	sum := sha256.Sum256([]byte(strings.Join(hashes, "")))
	wantBuild := hex.EncodeToString(sum[:])[:8]

	upd.mu.Lock()
	oldMan := upd.man
	upd.man = &updManifest{Nav: &updSection{Files: []updEntry{
		{Path: "data/a.json", Hash: ha, Size: 3},
		{Path: "data/b.json", Hash: hb, Size: 3},
	}}}
	upd.mu.Unlock()
	defer func() { upd.mu.Lock(); upd.man = oldMan; upd.mu.Unlock() }()

	a := &App{workDir: dir}
	got := localNavBuild(a)
	if got != wantBuild {
		t.Fatalf("本地 build 算法应与生成器一致：got=%s want=%s", got, wantBuild)
	}
}

// 回归：core 停了以后 status.json 是残留快照——save 已清空但 counts/stats 还在。
// SaveInfo 必须带门禁，不能把旧档的进度带出去，否则进度 tab 显示旧档数字、
// 存档 tab 却显示无档，两边不同步。
func TestSaveInfoSkipsProgressWhenNoSave(t *testing.T) {
	dir := t.TempDir()
	st := map[string]any{
		"ok":     false,
		"ageSec": 1316.0,
		"progress": map[string]any{
			"save":       "",
			"saveSource": "",
			"counts":     map[string]any{"shrine": []int{106, 136}, "korok": []int{176, 900}},
			"stats":      map[string]any{"chest": []int{167, 1312}},
		},
	}
	b, _ := json.Marshal(st)
	if err := os.WriteFile(filepath.Join(dir, "status.json"), b, 0644); err != nil {
		t.Fatal(err)
	}
	a := &App{workDir: dir}
	got := a.SaveInfo()
	if _, ok := got["counts"]; ok {
		t.Fatalf("无当前存档时不应带出 counts，实际 %v", got["counts"])
	}
	if _, ok := got["stats"]; ok {
		t.Fatalf("无当前存档时不应带出 stats，实际 %v", got["stats"])
	}
}

// 有当前存档时，counts/stats 正常带出（不能把门禁做反）。
func TestSaveInfoKeepsProgressWhenSavePresent(t *testing.T) {
	dir := t.TempDir()
	st := map[string]any{
		"ok":     true,
		"ageSec": 1.0,
		"progress": map[string]any{
			"save":   "C:\\saves\\game_data.sav",
			"counts": map[string]any{"shrine": []int{106, 136}},
			"stats":  map[string]any{"chest": []int{167, 1312}},
		},
	}
	b, _ := json.Marshal(st)
	if err := os.WriteFile(filepath.Join(dir, "status.json"), b, 0644); err != nil {
		t.Fatal(err)
	}
	a := &App{workDir: dir}
	got := a.SaveInfo()
	if _, ok := got["counts"]; !ok {
		t.Fatal("有当前存档时应带出 counts")
	}
	if _, ok := got["stats"]; !ok {
		t.Fatal("有当前存档时应带出 stats")
	}
}

func TestUploadDiagnosticsIncludesContact(t *testing.T) {
	var received map[string]any
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		defer r.Body.Close()
		if err := json.NewDecoder(r.Body).Decode(&received); err != nil {
			t.Errorf("decode payload: %v", err)
		}
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte(`{"ok":true}`))
	}))
	defer ts.Close()

	origURL := diagUploadURL
	diagUploadURL = ts.URL
	t.Cleanup(func() { diagUploadURL = origURL })

	a := &App{workDir: t.TempDir()}
	res := a.UploadDiagnostics("红点位置不对", "测试附注", "  player@example.com  ")
	if !strings.Contains(res, "已发送") {
		t.Fatalf("unexpected UploadDiagnostics result: %q", res)
	}
	if received["game"] != "totk" || received["contact"] != "player@example.com" || received["tags"] != "红点位置不对" {
		t.Fatalf("unexpected uploaded payload: %+v", received)
	}
}
