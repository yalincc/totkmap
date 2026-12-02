package main

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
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
		if st.Locate.Running || st.Locate.Phase != "idle" {
			t.Fatalf("expected running=false phase=idle, got %+v", st.Locate)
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
