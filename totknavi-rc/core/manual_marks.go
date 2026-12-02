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
	mmMu       sync.RWMutex
	mmOnce     sync.Once
	mmData     json.RawMessage
	mmGen      int64
	mmFilePath string
)

func initManualMarks() {
	mmOnce.Do(func() {
		exe, err := os.Executable()
		dir := "."
		if err == nil {
			dir = filepath.Dir(exe)
		}
		mmFilePath = filepath.Join(dir, "manual_marks.json")
		raw, err := os.ReadFile(mmFilePath)
		if err != nil {
			return
		}
		var doc struct {
			UpdatedAt int64           `json:"updatedAt"`
			Data      json.RawMessage `json:"data"`
		}
		if json.Unmarshal(raw, &doc) == nil && len(doc.Data) > 0 {
			mmData = doc.Data
			mmGen = doc.UpdatedAt
		}
	})
}

func getManualMarksGen() int64 {
	initManualMarks()
	mmMu.RLock()
	defer mmMu.RUnlock()
	return mmGen
}

func (s *server) handleManualMarks(w http.ResponseWriter, r *http.Request) {
	initManualMarks()
	if r.Method == http.MethodGet {
		mmMu.RLock()
		gen := mmGen
		var data any
		if len(mmData) > 0 {
			data = mmData
		}
		mmMu.RUnlock()
		writeJSON(w, map[string]any{
			"ok":        true,
			"updatedAt": gen,
			"data":      data,
		})
		return
	}
	if r.Method == http.MethodPost {
		body, err := io.ReadAll(io.LimitReader(r.Body, 2<<20))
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
		mmMu.Lock()
		if ts <= mmGen {
			ts = mmGen + 1
		}
		mmGen = ts
		mmData = append(json.RawMessage(nil), req.Data...)
		diskPayload, _ := json.Marshal(map[string]any{
			"updatedAt": mmGen,
			"data":      mmData,
		})
		tmp := mmFilePath + ".tmp"
		if os.WriteFile(tmp, diskPayload, 0644) == nil {
			_ = os.Rename(tmp, mmFilePath)
		}
		gen := mmGen
		mmMu.Unlock()
		writeJSON(w, map[string]any{
			"ok":        true,
			"updatedAt": gen,
		})
		return
	}
	writeJSON(w, map[string]any{"ok": false, "error": "method not allowed"})
}
