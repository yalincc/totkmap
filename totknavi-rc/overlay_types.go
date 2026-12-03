package main

import (
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"
)

const (
	overlayConfigFile = "overlay_config.json"
	onlineMapURL      = "https://totk.yalin.site/?follow=1"
)

// OverlayConfig 小地图无边框浮窗配置（持久化到 workDir/overlay_config.json）。
type OverlayConfig struct {
	Source       string `json:"source"`       // "local"（优先本地，无本地回退在线）| "online"（强制在线）
	X            int    `json:"x"`            // 窗口左上角 X（<0 表示首次自动停靠右下角）
	Y            int    `json:"y"`            // 窗口左上角 Y（<0 表示首次自动停靠右下角）
	Width        int    `json:"width"`        // 窗口宽（默认 380）
	Height       int    `json:"height"`       // 窗口高（默认 380）
	Opacity      int    `json:"opacity"`      // 不透明度 30~100（默认 100）
	ClickThrough bool   `json:"clickThrough"` // 鼠标穿透（仅锁定态生效）
	SyncDisplay  bool   `json:"syncDisplay"`  // 是否同步主浏览器的显示分类（默认 true）
	Shape        string `json:"shape"`        // "rect"（方形）| "circle"（圆形小地图）
	Hotkey       string `json:"hotkey"`       // 全局显隐热键，默认 "F8"
}

// OverlayStatus 返回给前端的实时浮窗状态。
type OverlayStatus struct {
	Open         bool          `json:"open"`
	Visible      bool          `json:"visible"`
	Locked       bool          `json:"locked"`
	ClickThrough bool          `json:"clickThrough"`
	URL          string        `json:"url"`
	ActualSource string        `json:"actualSource"` // "local" | "online"
	Browser      string        `json:"browser"`
	HotkeyOK     bool          `json:"hotkeyOk"`
	Error        string        `json:"error,omitempty"`
	Config       OverlayConfig `json:"config"`
}

func defaultOverlayConfig() OverlayConfig {
	return OverlayConfig{
		Source:       "local",
		X:            -1,
		Y:            -1,
		Width:        380,
		Height:       380,
		Opacity:      100,
		ClickThrough: false,
		SyncDisplay:  true,
		Shape:        "rect",
		Hotkey:       "F8",
	}
}

func normalizeOverlayConfig(c OverlayConfig) OverlayConfig {
	def := defaultOverlayConfig()
	if c.Source != "local" && c.Source != "online" {
		c.Source = def.Source
	}
	if c.Width < 180 || c.Width > 2400 {
		c.Width = def.Width
	}
	if c.Height < 180 || c.Height > 1800 {
		c.Height = def.Height
	}
	if c.Opacity < 30 {
		c.Opacity = 30
	} else if c.Opacity > 100 {
		c.Opacity = 100
	}
	if c.Shape != "rect" && c.Shape != "circle" {
		c.Shape = def.Shape
	}
	c.Hotkey = normalizeHotkeyName(c.Hotkey)
	return c
}

func normalizeHotkeyName(s string) string {
	s = strings.TrimSpace(strings.ToUpper(s))
	switch s {
	case "F6", "F7", "F8", "F9", "F10", "F11", "F12", "ALT+M", "CTRL+SHIFT+M", "NONE", "":
		if s == "" {
			return "F8"
		}
		return s
	default:
		return "F8"
	}
}

// parseHotkeySpec 将热键名解析为 Win32 (modifiers, vk)。
// 返回 ok=false 表示禁用热键（NONE）。
func parseHotkeySpec(name string) (mods uint32, vk uint32, ok bool) {
	const (
		modAlt     = 0x0001
		modControl = 0x0002
		modShift   = 0x0004
	)
	switch normalizeHotkeyName(name) {
	case "NONE":
		return 0, 0, false
	case "F6":
		return 0, 0x75, true
	case "F7":
		return 0, 0x76, true
	case "F8":
		return 0, 0x77, true
	case "F9":
		return 0, 0x78, true
	case "F10":
		return 0, 0x79, true
	case "F11":
		return 0, 0x7A, true
	case "F12":
		return 0, 0x7B, true
	case "ALT+M":
		return modAlt, 0x4D, true
	case "CTRL+SHIFT+M":
		return modControl | modShift, 0x4D, true
	default:
		return 0, 0x77, true
	}
}

func loadOverlayConfig(workDir string) OverlayConfig {
	def := defaultOverlayConfig()
	if workDir == "" {
		return def
	}
	b, err := os.ReadFile(filepath.Join(workDir, overlayConfigFile))
	if err != nil {
		return def
	}
	c := def
	if err := json.Unmarshal(b, &c); err != nil {
		return def
	}
	return normalizeOverlayConfig(c)
}

func saveOverlayConfig(workDir string, c OverlayConfig) {
	if workDir == "" {
		return
	}
	c = normalizeOverlayConfig(c)
	b, err := json.MarshalIndent(c, "", "  ")
	if err != nil {
		return
	}
	_ = os.WriteFile(filepath.Join(workDir, overlayConfigFile), append(b, '\n'), 0644)
}

// probeCorePort 探测本机存活的 totknavi-core HTTP 端口（8766~8770）。
func probeCorePort() int {
	client := &http.Client{Timeout: 350 * time.Millisecond}
	for p := 8766; p <= 8770; p++ {
		resp, err := client.Get(fmt.Sprintf("http://127.0.0.1:%d/pos?who=overlay", p))
		if err != nil {
			continue
		}
		_ = resp.Body.Close()
		if resp.StatusCode == http.StatusOK {
			return p
		}
	}
	return 0
}

// resolveMapURL 按配置决定地图加载地址（打开地图与小窗共用）：
// - source=="online"：直接用在线地图；
// - source=="local"：检测到离线地图 index.html 时，按需拉起 core 并用 http://127.0.0.1:<port>/botw/?follow=1；
//   若无离线地图或 core 未就绪，自动回退到在线地图。
// - mini==true 时附带 &mini=1&sync=1|0（默认收起侧边栏 + 分类同步开关）。
func (a *App) resolveMapURL(source string, mini bool, syncDisplay bool, shape string) (url string, actualSource string) {
	base := onlineMapURL
	actualSource = "online"
	if source != "online" {
		hasLocal := false
		if idx := filepath.Join(a.mapRoot(), "index.html"); idx != "" {
			if st, err := os.Stat(idx); err == nil && !st.IsDir() {
				hasLocal = true
			}
		}
		if hasLocal {
			port := probeCorePort()
			if port == 0 {
				// 按需拉起 L0 HTTP 服务（不带 --autostart，不触发内存定位）
				_ = a.StartCore()
				deadline := time.Now().Add(3500 * time.Millisecond)
				for time.Now().Before(deadline) {
					time.Sleep(200 * time.Millisecond)
					if port = probeCorePort(); port != 0 {
						break
					}
				}
			}
			if port != 0 {
				base = fmt.Sprintf("http://127.0.0.1:%d/botw/?follow=1", port)
				actualSource = "local"
			}
		}
	}
	if mini {
		syncVal := "0"
		if syncDisplay {
			syncVal = "1"
		}
		base += "&mini=1&sync=" + syncVal
		if shape == "circle" {
			base += "&shape=circle"
		}
	}
	return base, actualSource
}

func (a *App) resolveOverlayURL(source string) (url string, actualSource string) {
	return a.resolveMapURL(source, false, true, "rect")
}
