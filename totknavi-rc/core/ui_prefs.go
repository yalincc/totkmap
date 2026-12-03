package main

import (
	"encoding/json"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"sync"
	"time"
)

var (
	upMu       sync.RWMutex
	upOnce     sync.Once
	upData     json.RawMessage
	upGen      int64
	upFilePath string
)

func initUiPrefs() {
	upOnce.Do(func() {
		exe, err := os.Executable()
		dir := "."
		if err == nil {
			dir = filepath.Dir(exe)
		}
		upFilePath = filepath.Join(dir, "ui_prefs.json")
		raw, err := os.ReadFile(upFilePath)
		if err != nil {
			return
		}
		var doc struct {
			UpdatedAt int64           `json:"updatedAt"`
			Data      json.RawMessage `json:"data"`
		}
		if json.Unmarshal(raw, &doc) == nil && len(doc.Data) > 0 {
			upData = doc.Data
			upGen = doc.UpdatedAt
		}
	})
}

func getUiPrefsGen() int64 {
	initUiPrefs()
	upMu.RLock()
	defer upMu.RUnlock()
	return upGen
}

func (s *server) handleUiPrefs(w http.ResponseWriter, r *http.Request) {
	initUiPrefs()
	if r.Method == http.MethodGet {
		upMu.RLock()
		gen := upGen
		var data any
		if len(upData) > 0 {
			data = upData
		}
		upMu.RUnlock()
		writeJSON(w, map[string]any{
			"ok":        true,
			"updatedAt": gen,
			"data":      data,
		})
		return
	}
	if r.Method == http.MethodPost {
		body, err := io.ReadAll(io.LimitReader(r.Body, 512<<10))
		if err != nil {
			writeJSON(w, map[string]any{"ok": false, "error": "read body failed"})
			return
		}
		var req struct {
			UpdatedAt int64           `json:"updatedAt"`
			Data      json.RawMessage `json:"data"`
		}
		if err := json.Unmarshal(body, &req); err != nil || len(req.Data) == 0 {
			writeJSON(w, map[string]any{"ok": false, "error": "bad json"})
			return
		}
		var check map[string]any
		if json.Unmarshal(req.Data, &check) != nil {
			writeJSON(w, map[string]any{"ok": false, "error": "invalid data object"})
			return
		}
		ts := req.UpdatedAt
		if ts <= 0 {
			ts = time.Now().UnixMilli()
		}
		upMu.Lock()
		if ts <= upGen {
			ts = upGen + 1
		}
		upGen = ts
		upData = append(json.RawMessage(nil), req.Data...)
		diskPayload, _ := json.Marshal(map[string]any{
			"updatedAt": upGen,
			"data":      upData,
		})
		tmp := upFilePath + ".tmp"
		if os.WriteFile(tmp, diskPayload, 0644) == nil {
			_ = os.Rename(tmp, upFilePath)
		}
		gen := upGen
		upMu.Unlock()
		writeJSON(w, map[string]any{
			"ok":        true,
			"updatedAt": gen,
		})
		return
	}
	writeJSON(w, map[string]any{"ok": false, "error": "method not allowed"})
}
