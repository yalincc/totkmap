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
	mmMuPC       sync.RWMutex
	mmOncePC     sync.Once
	mmDataPC     json.RawMessage
	mmGenPC      int64
	mmFilePathPC string
)

func initManualMarksPC() {
	mmOncePC.Do(func() {
		mmFilePathPC = filepath.Join(dataDir(), "manual_marks.json")
		raw, err := os.ReadFile(mmFilePathPC)
		if err != nil {
			return
		}
		var doc struct {
			UpdatedAt int64           `json:"updatedAt"`
			Data      json.RawMessage `json:"data"`
		}
		if json.Unmarshal(raw, &doc) == nil && len(doc.Data) > 0 {
			mmDataPC = doc.Data
			mmGenPC = doc.UpdatedAt
		}
	})
}

func getManualMarksGenPC() int64 {
	initManualMarksPC()
	mmMuPC.RLock()
	defer mmMuPC.RUnlock()
	return mmGenPC
}

func handleManualMarksPC(w http.ResponseWriter, r *http.Request) {
	initManualMarksPC()
	if r.Method == http.MethodGet {
		mmMuPC.RLock()
		gen := mmGenPC
		var data any
		if len(mmDataPC) > 0 {
			data = mmDataPC
		}
		mmMuPC.RUnlock()
		writeJSONPC(w, map[string]any{
			"ok":        true,
			"updatedAt": gen,
			"data":      data,
		})
		return
	}
	if r.Method == http.MethodPost {
		body, err := io.ReadAll(io.LimitReader(r.Body, 2<<20))
		if err != nil {
			writeJSONPC(w, map[string]any{"ok": false, "error": "read body failed"})
			return
		}
		var req struct {
			UpdatedAt int64           `json:"updatedAt"`
			Data      json.RawMessage `json:"data"`
		}
		if err := json.Unmarshal(body, &req); err != nil || len(req.Data) == 0 {
			writeJSONPC(w, map[string]any{"ok": false, "error": "bad json"})
			return
		}
		var check map[string]any
		if json.Unmarshal(req.Data, &check) != nil {
			writeJSONPC(w, map[string]any{"ok": false, "error": "invalid data object"})
			return
		}
		ts := req.UpdatedAt
		if ts <= 0 {
			ts = time.Now().UnixMilli()
		}
		mmMuPC.Lock()
		if ts <= mmGenPC {
			ts = mmGenPC + 1
		}
		mmGenPC = ts
		mmDataPC = append(json.RawMessage(nil), req.Data...)
		diskPayload, _ := json.Marshal(map[string]any{
			"updatedAt": mmGenPC,
			"data":      mmDataPC,
		})
		_ = os.MkdirAll(filepath.Dir(mmFilePathPC), 0755)
		tmp := mmFilePathPC + ".tmp"
		if os.WriteFile(tmp, diskPayload, 0644) == nil {
			_ = os.Rename(tmp, mmFilePathPC)
		}
		gen := mmGenPC
		mmMuPC.Unlock()
		writeJSONPC(w, map[string]any{
			"ok":        true,
			"updatedAt": gen,
		})
		return
	}
	writeJSONPC(w, map[string]any{"ok": false, "error": "method not allowed"})
}
