package main

import (
	"bytes"
	"encoding/json"
	"net/http/httptest"
	"os"
	"testing"
)

// HUD 配置端点：POST 写入 → GET 读回，字段原样保留（核心不解释内容）。
func TestHudConfigRoundTrip(t *testing.T) {
	path := hudConfigPath()
	backup, had := os.ReadFile(path)
	defer func() {
		if had == nil {
			_ = os.WriteFile(path, backup, 0644)
		} else {
			_ = os.Remove(path)
		}
	}()

	s := &server{}
	payload := map[string]any{
		"totkmap.settings.v1": map[string]any{"theme": "dark"},
		"totkmap.adv.v1":      map[string]any{"fov": map[string]any{"angle": 76}},
	}
	buf, _ := json.Marshal(payload)
	w := httptest.NewRecorder()
	r := httptest.NewRequest("POST", "/hud/config", bytes.NewReader(buf))
	s.handleHudConfig(w, r)
	if w.Code != 200 {
		t.Fatalf("POST status = %d", w.Code)
	}
	var pr map[string]any
	if json.Unmarshal(w.Body.Bytes(), &pr) != nil || pr["ok"] != true {
		t.Fatalf("POST response = %s", w.Body.String())
	}

	w2 := httptest.NewRecorder()
	r2 := httptest.NewRequest("GET", "/hud/config", nil)
	s.handleHudConfig(w2, r2)
	if w2.Code != 200 {
		t.Fatalf("GET status = %d", w2.Code)
	}
	var gr map[string]any
	if json.Unmarshal(w2.Body.Bytes(), &gr) != nil || gr["ok"] != true {
		t.Fatalf("GET response = %s", w2.Body.String())
	}
	cfg, ok := gr["config"].(map[string]any)
	if !ok || len(cfg) != 2 {
		t.Fatalf("config missing or wrong: %v", gr["config"])
	}
}

// 空配置：没有落盘文件时 GET 返回 ok:false + config:nil（HUD 降级用默认值）。
func TestHudConfigEmpty(t *testing.T) {
	path := hudConfigPath()
	backup, had := os.ReadFile(path)
	defer func() {
		if had == nil {
			_ = os.WriteFile(path, backup, 0644)
		} else {
			_ = os.Remove(path)
		}
	}()
	_ = os.Remove(path)

	s := &server{}
	w := httptest.NewRecorder()
	s.handleHudConfig(w, httptest.NewRequest("GET", "/hud/config", nil))
	var gr map[string]any
	if json.Unmarshal(w.Body.Bytes(), &gr) != nil || gr["ok"] != false {
		t.Fatalf("empty GET response = %s", w.Body.String())
	}
}
