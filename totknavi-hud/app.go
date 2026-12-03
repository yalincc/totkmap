package main

import (
	"context"
	"encoding/json"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/wailsapp/wails/v2/pkg/runtime"
	"golang.org/x/sys/windows"
)

// App HUD 主逻辑：窗口控制 + 热键轮询 + 设置同步。
type App struct {
	ctx        context.Context
	cfg        *hudConfig
	hwnd       windows.HWND
	clickLock  sync.Mutex
	lastHotkey bool
	stopHotkey chan struct{}
	mapURL     string
}

func NewApp() *App {
	return &App{
		cfg:        loadConfig(),
		stopHotkey: make(chan struct{}),
		// follow=1 必带：否则 live.js 不开启跟随，地图停在默认中心 (0,0)。
		// game=totk 与核心 map_url 一致（live.js 兼容老版本不强拦 game 字段）。
		mapURL:     "http://127.0.0.1:8766/botw/?hud=1&follow=1&game=totk",
	}
}

func (a *App) startup(ctx context.Context) {
	a.ctx = ctx
	// Wails 窗口标题 = "TOTKnavi HUD"，用它反查 HWND。
	// 标题需在 wails.json / main.go 保持一致。
	a.hwnd = findHwnd("TOTKnavi HUD")
	if a.hwnd != 0 {
		setClickThrough(a.hwnd, false)
		pinTopmost(a.hwnd)
	}
	runtime.WindowSetAlwaysOnTop(ctx, true)
	// 位置：有存档用存档；无存档默认屏幕右下角（离边 20px）。
	// 延迟一拍等窗口完成创建，否则 WindowSetPosition 可能作用在旧句柄上。
	go func() {
		time.Sleep(300 * time.Millisecond)
		x, y := a.cfg.X, a.cfg.Y
		if x < 0 || y < 0 {
			sw, sh := screenSize()
			x = sw - a.cfg.Width - 20
			y = sh - a.cfg.Height - 20
			if x < 0 { x = 0 }
			if y < 0 { y = 0 }
		}
		runtime.WindowSetPosition(ctx, x, y)
		a.cfg.X, a.cfg.Y = x, y
		a.cfg.save()
		if a.hwnd == 0 {
			a.hwnd = findHwnd("TOTKnavi HUD")
		}
		if a.hwnd != 0 {
			setClickThrough(a.hwnd, false)
			pinTopmost(a.hwnd)
		}
	}()
	// 全局热键轮询：穿透后窗口收不到键盘，只能靠 GetAsyncKeyState。
	go a.watchHotkey()
}

func (a *App) onShutdown(ctx context.Context) {
	close(a.stopHotkey)
	if a.hwnd != 0 {
		setClickThrough(a.hwnd, false)
	}
	x, y := runtime.WindowGetPosition(ctx)
	a.cfg.X, a.cfg.Y = x, y
	w, h := runtime.WindowGetSize(ctx)
	a.cfg.Width, a.cfg.Height = w, h
	a.cfg.save()
}

// watchHotkey Ctrl+Alt+H 切换穿透（带上升沿防连发）。
func (a *App) watchHotkey() {
	ticker := time.NewTicker(80 * time.Millisecond)
	defer ticker.Stop()
	for {
		select {
		case <-a.stopHotkey:
			return
		case <-ticker.C:
			held := hotkeyHeld()
			if held && !a.lastHotkey {
				a.ToggleClickThrough()
			}
			a.lastHotkey = held
		}
	}
}

// ToggleClickThrough 切换「可操作 / 纯显示」。返回切换后是否穿透。
func (a *App) ToggleClickThrough() bool {
	a.clickLock.Lock()
	defer a.clickLock.Unlock()
	if a.hwnd == 0 {
		a.hwnd = findHwnd("TOTKnavi HUD")
	}
	now := !isClickThrough(a.hwnd)
	setClickThrough(a.hwnd, now)
	if !now {
		pinTopmost(a.hwnd)
	}
	runtime.EventsEmit(a.ctx, "hud:clickthrough", now)
	return now
}

// GetClickThrough 读当前状态（前端初始化用）。
func (a *App) GetClickThrough() bool {
	if a.hwnd == 0 {
		a.hwnd = findHwnd("TOTKnavi HUD")
	}
	return isClickThrough(a.hwnd)
}

// SavePosition 前端拖拽结束后调用，持久化窗口位置与尺寸。
func (a *App) SavePosition() {
	x, y := runtime.WindowGetPosition(a.ctx)
	w, h := runtime.WindowGetSize(a.ctx)
	a.cfg.X, a.cfg.Y = x, y
	a.cfg.Width, a.cfg.Height = w, h
	a.cfg.save()
}

// SetOpacity 设置窗口整体不透明度（0.2~1），前端滑块调用。
func (a *App) SetOpacity(v float64) {
	if v < 0.2 {
		v = 0.2
	}
	if v > 1.0 {
		v = 1.0
	}
	a.cfg.Opacity = v
	runtime.WindowSetBackgroundColour(a.ctx, 0, 0, 0, uint8(v*255))
}

// GetMapURL 返回 iframe 要加载的地图地址（核心托管）。
// 附加 _t 时间戳：绕过 WebView2/Service Worker 对 hud-sync.js 的顽固缓存，
// 否则改了脚本内容页面仍加载旧版（表现为修复"没生效"）。live.js 忽略未知参数。
func (a *App) GetMapURL() string {
	sep := "?"
	if strings.Contains(a.mapURL, "?") {
		sep = "&"
	}
	return a.mapURL + sep + "_t=" + strconv.FormatInt(time.Now().UnixMilli(), 10)
}

// SetMapURL 允许改成在线站地址（如 https://totk.yalin.site/?hud=1）。
func (a *App) SetMapURL(raw string) {
	u, err := url.Parse(raw)
	if err != nil || u.Host == "" {
		return
	}
	a.mapURL = raw
	runtime.EventsEmit(a.ctx, "hud:url", a.mapURL)
}

// ReloadMap 重载地图页。
func (a *App) ReloadMap() {
	runtime.WindowExecJS(a.ctx, "location.reload()")
}

// Resize 调整窗口尺寸（iframe 铺满时 Wails 边缘缩放失效，用按钮代替）。
func (a *App) Resize(dw, dh int) {
	w, h := runtime.WindowGetSize(a.ctx)
	w += dw
	h += dh
	if w < 240 { w = 240 }
	if h < 200 { h = 200 }
	if w > 1400 { w = 1400 }
	if h > 1400 { h = 1400 }
	runtime.WindowSetSize(a.ctx, w, h)
	a.cfg.Width, a.cfg.Height = w, h
	a.cfg.save()
}

// GetWebConfig 从核心 /hud/config 读网站导出的显示配置。
// 老核心无此端点 → 返回 ok:false，HUD 用默认配置（兼容垫片）。
func (a *App) GetWebConfig() map[string]any {
	resp, err := http.Get("http://127.0.0.1:8766/hud/config")
	if err != nil {
		return map[string]any{"ok": false}
	}
	defer resp.Body.Close()
	var obj map[string]any
	if json.NewDecoder(resp.Body).Decode(&obj) != nil {
		return map[string]any{"ok": false}
	}
	return obj
}
