package main

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
)

func TestControlStartStop(t *testing.T) {
	locateEnabled.Store(false)
	setForcedKey("", 0)
	srv := &server{}

	// 1. 初始状态应为 idle
	rec := httptest.NewRecorder()
	srv.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/control", nil))
	if rec.Code != 200 {
		t.Fatalf("GET /control status=%d", rec.Code)
	}
	var st struct {
		OK     bool `json:"ok"`
		Locate struct {
			Running bool   `json:"running"`
			Phase   string `json:"phase"`
			Forced  string `json:"forced"`
		} `json:"locate"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &st); err != nil {
		t.Fatalf("decode /control: %v", err)
	}
	if !st.OK || st.Locate.Running || st.Locate.Phase != "idle" {
		t.Fatalf("unexpected initial control state: %+v", st)
	}

	// 2. 启动定位并指定 totkpc
	body := bytes.NewBufferString(`{"target":"locate","action":"start","key":"totkpc","pid":1234}`)
	rec = httptest.NewRecorder()
	srv.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/control", body))
	if err := json.Unmarshal(rec.Body.Bytes(), &st); err != nil {
		t.Fatalf("decode start: %v", err)
	}
	if !st.Locate.Running || st.Locate.Forced != "totkpc" {
		t.Fatalf("expected running=true forced=totkpc, got %+v", st.Locate)
	}

	// 3. 停止定位（幂等）
	for i := 0; i < 2; i++ {
		body = bytes.NewBufferString(`{"target":"locate","action":"stop"}`)
		rec = httptest.NewRecorder()
		srv.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/control", body))
		if err := json.Unmarshal(rec.Body.Bytes(), &st); err != nil {
			t.Fatalf("decode stop: %v", err)
		}
		if st.Locate.Running || st.Locate.Phase != "idle" || st.Locate.Forced != "auto" {
			t.Fatalf("expected running=false phase=idle forced=auto, got %+v", st.Locate)
		}
	}
	setForcedKey("", 0)
}

func TestProcessesAndSaveDirs(t *testing.T) {
	srv := &server{}

	// /processes
	rec := httptest.NewRecorder()
	srv.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/processes", nil))
	var pr struct {
		OK    bool             `json:"ok"`
		Items []map[string]any `json:"items"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &pr); err != nil {
		t.Fatalf("decode /processes: %v", err)
	}
	if !pr.OK || pr.Items == nil {
		t.Fatalf("unexpected /processes response: %s", rec.Body.String())
	}

	// /save-dirs 单行写入与读回（结束后清空避免污染本机状态）
	origPC := getTotkPCSaveDirOverride()
	t.Cleanup(func() { setTotkPCSaveDirOverride(origPC) })

	rec = httptest.NewRecorder()
	srv.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/save-dirs",
		bytes.NewBufferString(`{"key":"totkpc","path":"C:\\test\\totk-save"}`)))
	if rec.Code != 200 {
		t.Fatalf("POST /save-dirs status=%d", rec.Code)
	}
	rec = httptest.NewRecorder()
	srv.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/save-dirs", nil))
	var sd map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &sd); err != nil {
		t.Fatalf("decode /save-dirs: %v", err)
	}
	if sd["totkpc"] != `C:\test\totk-save` {
		t.Fatalf("expected totkpc save dir roundtrip, got %v", sd["totkpc"])
	}
}

func TestPosAndManualMarksContract(t *testing.T) {
	srv := &server{}

	// /pos 必带字段检查
	rec := httptest.NewRecorder()
	srv.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/pos", nil))
	var pos map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &pos); err != nil {
		t.Fatalf("decode /pos: %v", err)
	}
	for _, k := range []string{"ok", "gx", "gy", "gz", "mx", "my", "layer", "game", "app", "phase", "key", "family", "manualMarksGen", "heading", "camFacing"} {
		if _, exists := pos[k]; !exists {
			t.Fatalf("/pos missing required key %q: %s", k, rec.Body.String())
		}
	}
	if pos["app"] != "totknavi" || pos["game"] != "totk" {
		t.Fatalf("unexpected app/game: app=%v game=%v", pos["app"], pos["game"])
	}

	// /manual-marks GET
	rec = httptest.NewRecorder()
	srv.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/manual-marks", nil))
	if rec.Code != 200 {
		t.Fatalf("GET /manual-marks status=%d", rec.Code)
	}
}

func TestParseEdenNandDir(t *testing.T) {
	dir := t.TempDir()

	ini1 := filepath.Join(dir, "qt1.ini")
	if err := os.WriteFile(ini1, []byte("[Data%20Storage]\nnand_directory=D:/Games/Eden/nand\n"), 0644); err != nil {
		t.Fatal(err)
	}
	if got := parseEdenNandDir(ini1); got != "D:/Games/Eden/nand" {
		t.Fatalf("expected D:/Games/Eden/nand, got %q", got)
	}

	ini2 := filepath.Join(dir, "qt2.ini")
	if err := os.WriteFile(ini2, []byte("nand_directory=\"E:\\Eden\\nand\"\n"), 0644); err != nil {
		t.Fatal(err)
	}
	if got := parseEdenNandDir(ini2); got != `E:\Eden\nand` {
		t.Fatalf("expected E:\\Eden\\nand, got %q", got)
	}

	iniEmpty := filepath.Join(dir, "qt3.ini")
	if err := os.WriteFile(iniEmpty, []byte("nand_directory=\"\"\n"), 0644); err != nil {
		t.Fatal(err)
	}
	if got := parseEdenNandDir(iniEmpty); got != "" {
		t.Fatalf("expected empty for blank nand_directory, got %q", got)
	}
	if got := parseEdenNandDir(filepath.Join(dir, "missing.ini")); got != "" {
		t.Fatalf("expected empty for missing ini, got %q", got)
	}
}

func TestEdenFindTotkSaveFilesOverride(t *testing.T) {
	orig := getEdenSaveDirOverride()
	t.Cleanup(func() { setEdenSaveDirOverride(orig) })

	root := t.TempDir()
	totkSav := filepath.Join(root, "0100F2C0115B6000", "slot_00", "progress.sav")
	customSav := filepath.Join(root, "custom_slot", "progress.sav")
	for _, p := range []string{totkSav, customSav} {
		if err := os.MkdirAll(filepath.Dir(p), 0755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(p, []byte("sav"), 0644); err != nil {
			t.Fatal(err)
		}
	}

	// 无手工指定目录时，只认含 TOTK 标题 ID 的路径
	setEdenSaveDirOverride("")
	got := edenFindTotkSaveFiles(root)
	if len(got) != 1 || got[0] != totkSav {
		t.Fatalf("without override expected only %q, got %v", totkSav, got)
	}

	// 手工指定目录时，放行自定义路径下的 progress.sav
	setEdenSaveDirOverride(root)
	got = edenFindTotkSaveFiles(root)
	if len(got) != 2 {
		t.Fatalf("with override expected 2 saves, got %v", got)
	}
}
