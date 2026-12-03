package main

// HUD 设置同步端点：网站导出的地图显示配置 → 落盘 → HUD 启动读取。
//
// 设计要点：
//   - 核心只做「透明转发 + 落盘」，不解释任何字段——前端加新设置项无需重编译核心。
//   - 老核心没有本端点时，HUD 降级用默认配置（兼容垫片）。
//   - 新核心配老网页：老网页不请求本端点，行为不变。

import (
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"sync"
)

var hudCfgMu sync.Mutex

func hudConfigPath() string {
	exe, err := os.Executable()
	if err != nil {
		return "hud-web-config.json"
	}
	return filepath.Join(filepath.Dir(exe), "hud-web-config.json")
}

// handleHudConfig GET 读配置 / POST 写配置（任意 JSON 对象，原样保存）。
func (s *server) handleHudConfig(w http.ResponseWriter, r *http.Request) {
	switch r.Method {
	case http.MethodGet:
		hudCfgMu.Lock()
		buf, err := os.ReadFile(hudConfigPath())
		hudCfgMu.Unlock()
		if err != nil {
			writeJSON(w, map[string]any{"ok": false, "config": nil})
			return
		}
		var obj map[string]any
		if json.Unmarshal(buf, &obj) != nil {
			writeJSON(w, map[string]any{"ok": false, "config": nil})
			return
		}
		writeJSON(w, map[string]any{"ok": true, "config": obj})

	case http.MethodPost:
		var obj map[string]any
		if json.NewDecoder(r.Body).Decode(&obj) != nil || obj == nil {
			writeJSON(w, map[string]any{"ok": false, "error": "bad json"})
			return
		}
		buf, err := json.MarshalIndent(obj, "", "  ")
		if err != nil {
			writeJSON(w, map[string]any{"ok": false, "error": err.Error()})
			return
		}
		hudCfgMu.Lock()
		err = os.WriteFile(hudConfigPath(), buf, 0644)
		hudCfgMu.Unlock()
		if err != nil {
			writeJSON(w, map[string]any{"ok": false, "error": err.Error()})
			return
		}
		writeJSON(w, map[string]any{"ok": true})

	default:
		writeJSON(w, map[string]any{"ok": false, "error": "GET/POST only"})
	}
}
