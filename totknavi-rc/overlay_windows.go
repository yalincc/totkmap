//go:build windows

package main

import (
	"os"
	"path/filepath"
	"runtime"
	"sync"
	"syscall"
	"time"
	"unsafe"

	"github.com/wailsapp/go-webview2/pkg/edge"
)

var (
	ovUser32   = syscall.NewLazyDLL("user32.dll")
	ovGdi32    = syscall.NewLazyDLL("gdi32.dll")
	ovDwmapi   = syscall.NewLazyDLL("dwmapi.dll")
	ovKernel32 = syscall.NewLazyDLL("kernel32.dll")
	ovOle32    = syscall.NewLazyDLL("ole32.dll")

	ovProcRegisterClassExW         = ovUser32.NewProc("RegisterClassExW")
	ovProcCreateWindowExW          = ovUser32.NewProc("CreateWindowExW")
	ovProcDefWindowProcW           = ovUser32.NewProc("DefWindowProcW")
	ovProcDestroyWindow            = ovUser32.NewProc("DestroyWindow")
	ovProcPostQuitMessage          = ovUser32.NewProc("PostQuitMessage")
	ovProcTranslateMessage         = ovUser32.NewProc("TranslateMessage")
	ovProcDispatchMessageW         = ovUser32.NewProc("DispatchMessageW")
	ovProcGetMessageW              = ovUser32.NewProc("GetMessageW")
	ovProcPostMessageW             = ovUser32.NewProc("PostMessageW")
	ovProcPostThreadMessageW       = ovUser32.NewProc("PostThreadMessageW")
	ovProcIsWindow                 = ovUser32.NewProc("IsWindow")
	ovProcGetWindowRect            = ovUser32.NewProc("GetWindowRect")
	ovProcGetClientRect            = ovUser32.NewProc("GetClientRect")
	ovProcClientToScreen           = ovUser32.NewProc("ClientToScreen")
	ovProcAdjustWindowRectEx       = ovUser32.NewProc("AdjustWindowRectEx")
	ovProcSetWindowPos             = ovUser32.NewProc("SetWindowPos")
	ovProcShowWindow               = ovUser32.NewProc("ShowWindow")
	ovProcIsWindowVisible          = ovUser32.NewProc("IsWindowVisible")
	ovProcGetWindow                = ovUser32.NewProc("GetWindow")
	ovProcSetTimer                 = ovUser32.NewProc("SetTimer")
	ovProcKillTimer                = ovUser32.NewProc("KillTimer")
	ovProcGetWindowLongPtrW          = ovUser32.NewProc("GetWindowLongPtrW")
	ovProcSetWindowLongPtrW          = ovUser32.NewProc("SetWindowLongPtrW")
	ovProcSetLayeredWindowAttributes = ovUser32.NewProc("SetLayeredWindowAttributes")
	ovProcSetWindowRgn               = ovUser32.NewProc("SetWindowRgn")
	ovProcCreateEllipticRgn          = ovGdi32.NewProc("CreateEllipticRgn")
	ovProcDeleteObject               = ovGdi32.NewProc("DeleteObject")
	ovProcSystemParametersInfoW    = ovUser32.NewProc("SystemParametersInfoW")
	ovProcRegisterHotKey           = ovUser32.NewProc("RegisterHotKey")
	ovProcUnregisterHotKey         = ovUser32.NewProc("UnregisterHotKey")
	ovProcLoadCursorW              = ovUser32.NewProc("LoadCursorW")
	ovProcDwmSetWindowAttribute    = ovDwmapi.NewProc("DwmSetWindowAttribute")
	ovProcGetModuleHandleW         = ovKernel32.NewProc("GetModuleHandleW")
	ovProcGetCurrentThreadId       = ovKernel32.NewProc("GetCurrentThreadId")
	ovProcCoInitializeEx           = ovOle32.NewProc("CoInitializeEx")
	ovProcCoUninitialize           = ovOle32.NewProc("CoUninitialize")
)

const (
	ovGWLStyle   = ^uintptr(15) // -16
	ovGWLExStyle = ^uintptr(19) // -20

	ovWSPopup           = uintptr(0x80000000)
	ovWSVisible         = uintptr(0x10000000)
	ovWSClipChildren    = uintptr(0x02000000)
	ovWSOverlappedWin   = uintptr(0x00CF0000) // WS_OVERLAPPEDWINDOW
	ovStyleLocked       = ovWSPopup | ovWSVisible | ovWSClipChildren
	ovStyleAdjust       = ovWSOverlappedWin | ovWSVisible | ovWSClipChildren

	ovWSExTopmost     = uintptr(0x00000008)
	ovWSExToolWindow  = uintptr(0x00000080)
	ovWSExLayered     = uintptr(0x00080000)
	ovWSExTransparent = uintptr(0x00000020)
	ovWSExNoActivate  = uintptr(0x08000000)

	ovHWNDTopmost      = ^uintptr(0) // -1
	ovSWPNoSize        = 0x0001
	ovSWPNoMove        = 0x0002
	ovSWPNoActivate    = 0x0010
	ovSWPFrameChanged  = 0x0020
	ovSWPShowWindow    = 0x0040
	ovSWHide           = 0
	ovSWShowNoActivate = 4

	ovWMSize       = 0x0005
	ovWMMove       = 0x0003
	ovWMClose        = 0x0010
	ovWMDestroy      = 0x0002
	ovWMQuit         = 0x0012
	ovWMTimer        = 0x0113
	ovWMHotkey       = 0x0312
	ovGWHwndPrev     = uintptr(3)
	ovTopmostTimerID = uintptr(1)
	ovTopmostTickMs  = uintptr(500)
	ovWMApplyState   = 0x8001 // WM_APP + 1
	ovWMSetBounds   = 0x8002 // WM_APP + 2
	ovWMNavigate    = 0x8003 // WM_APP + 3
	ovWMSyncDisplay = 0x8004 // WM_APP + 4

	ovLWAAlpha        = 0x00000002
	ovSPIGetWorkArea  = 0x0030
	ovDWMWACornerPref = 33
	ovDWMCornerDef    = uint32(0)
	ovDWMCornerNoRnd  = uint32(1)
	ovIDCArrow        = 32512
	ovHotkeyID        = 0x544F // 'TO'
	ovCoinitSTA       = 0x2
)

type winRect struct {
	Left, Top, Right, Bottom int32
}

type winPoint struct {
	X, Y int32
}

type winMsg struct {
	Hwnd    uintptr
	Message uint32
	WParam  uintptr
	LParam  uintptr
	Time    uint32
	PtX     int32
	PtY     int32
}

type wndClassExW struct {
	CbSize        uint32
	Style         uint32
	LpfnWndProc   uintptr
	CbClsExtra    int32
	CbWndExtra    int32
	HInstance     uintptr
	HIcon         uintptr
	HCursor       uintptr
	HbrBackground uintptr
	LpszMenuName  *uint16
	LpszClassName *uint16
	HIconSm       uintptr
}

var (
	ovClassOnce sync.Once
	ovClassName = syscall.StringToUTF16Ptr("TOTKnaviOverlayWindow")

	// 活动浮窗句柄到管理器实例映射（供单一 WndProc 回调分发）
	ovInstMu  sync.RWMutex
	ovInstMap = map[uintptr]*overlayManager{}
	ovWndProc = syscall.NewCallback(func(hwnd, msg, wparam, lparam uintptr) uintptr {
		ovInstMu.RLock()
		m := ovInstMap[hwnd]
		ovInstMu.RUnlock()
		if m != nil {
			if handled, res := m.handleMsg(hwnd, uint32(msg), wparam, lparam); handled {
				return res
			}
		}
		ret, _, _ := ovProcDefWindowProcW.Call(hwnd, msg, wparam, lparam)
		return ret
	})
)

func registerOverlayClass() {
	ovClassOnce.Do(func() {
		hInst, _, _ := ovProcGetModuleHandleW.Call(0)
		hCur, _, _ := ovProcLoadCursorW.Call(0, ovIDCArrow)
		wc := wndClassExW{
			CbSize:        uint32(unsafe.Sizeof(wndClassExW{})),
			LpfnWndProc:   ovWndProc,
			HInstance:     hInst,
			HCursor:       hCur,
			LpszClassName: ovClassName,
		}
		_, _, _ = ovProcRegisterClassExW.Call(uintptr(unsafe.Pointer(&wc)))
	})
}

func isWindowAlive(hwnd uintptr) bool {
	if hwnd == 0 {
		return false
	}
	r, _, _ := ovProcIsWindow.Call(hwnd)
	return r != 0
}

// ensureTopmostIfCovered 检查浮窗上方是否存在真正压住自己的普通可见窗口
// （如无边框全屏游戏切前台被 DWM 提权），仅在确实被压住时重新置顶。
// 必须跳过其他 WS_EX_TOPMOST 系统窗（如 Win10/11 常驻的 1x1 ThumbnailDeviceHelperWnd）
// 及与浮窗矩形不相交的窗口，否则会每 500ms 必然误触发 SetWindowPos 扰动 DWM、拖垮游戏 1% Low 帧。
func ensureTopmostIfCovered(hwnd uintptr) {
	if vis, _, _ := ovProcIsWindowVisible.Call(hwnd); vis == 0 {
		return
	}
	var ovRc winRect
	if r, _, _ := ovProcGetWindowRect.Call(hwnd, uintptr(unsafe.Pointer(&ovRc))); r == 0 {
		return
	}
	for prev, _, _ := ovProcGetWindow.Call(hwnd, ovGWHwndPrev); prev != 0; prev, _, _ = ovProcGetWindow.Call(prev, ovGWHwndPrev) {
		if vis, _, _ := ovProcIsWindowVisible.Call(prev); vis == 0 {
			continue
		}
		ex, _, _ := ovProcGetWindowLongPtrW.Call(prev, ovGWLExStyle)
		if ex&ovWSExTopmost != 0 {
			continue
		}
		var rc winRect
		if r, _, _ := ovProcGetWindowRect.Call(prev, uintptr(unsafe.Pointer(&rc))); r == 0 {
			continue
		}
		if rc.Right <= ovRc.Left || rc.Left >= ovRc.Right || rc.Bottom <= ovRc.Top || rc.Top >= ovRc.Bottom {
			continue
		}
		_, _, _ = ovProcSetWindowPos.Call(hwnd, ovHWNDTopmost, 0, 0, 0, 0, ovSWPNoMove|ovSWPNoSize|ovSWPNoActivate)
		return
	}
}

func getClientScreenRect(hwnd uintptr) (winRect, bool) {
	var cr winRect
	r, _, _ := ovProcGetClientRect.Call(hwnd, uintptr(unsafe.Pointer(&cr)))
	if r == 0 {
		return winRect{}, false
	}
	pt := winPoint{X: 0, Y: 0}
	r, _, _ = ovProcClientToScreen.Call(hwnd, uintptr(unsafe.Pointer(&pt)))
	if r == 0 {
		return winRect{}, false
	}
	return winRect{
		Left:   pt.X,
		Top:    pt.Y,
		Right:  pt.X + (cr.Right - cr.Left),
		Bottom: pt.Y + (cr.Bottom - cr.Top),
	}, true
}

func getWorkArea() winRect {
	var rc winRect
	r, _, _ := ovProcSystemParametersInfoW.Call(ovSPIGetWorkArea, 0, uintptr(unsafe.Pointer(&rc)), 0)
	if r == 0 {
		return winRect{Left: 0, Top: 0, Right: 1920, Bottom: 1040}
	}
	return rc
}

type overlayManager struct {
	mu           sync.Mutex
	workDir      string
	cfg          OverlayConfig
	hwnd         uintptr
	chromium     *edge.Chromium
	visible      bool
	locked       bool
	url          string
	actualSource string
	browser      string
	hotkeyOK     bool
	hotkeyTID    uint32
	hotkeyStop   chan struct{}
	winDone      chan struct{}
	lastErr      string
	pendingURL   string
}

func newOverlayManager(workDir string) *overlayManager {
	return &overlayManager{
		workDir: workDir,
		cfg:     loadOverlayConfig(workDir),
		locked:  true,
		browser: "WebView2",
	}
}

func (m *overlayManager) statusLocked() OverlayStatus {
	alive := isWindowAlive(m.hwnd)
	if !alive && m.hwnd != 0 {
		m.hwnd = 0
		m.visible = false
	}
	return OverlayStatus{
		Open:         alive,
		Visible:      alive && m.visible,
		Locked:       m.locked,
		ClickThrough: m.cfg.ClickThrough,
		URL:          m.url,
		ActualSource: m.actualSource,
		Browser:      m.browser,
		HotkeyOK:     m.hotkeyOK,
		Error:        m.lastErr,
		Config:       m.cfg,
	}
}

func (m *overlayManager) Status() OverlayStatus {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.statusLocked()
}

// handleMsg 在浮窗所属的 STA UI 线程中执行。
func (m *overlayManager) handleMsg(hwnd uintptr, msg uint32, wparam, lparam uintptr) (bool, uintptr) {
	switch msg {
	case ovWMSize:
		m.mu.Lock()
		ch := m.chromium
		locked := m.locked
		shape := m.cfg.Shape
		m.mu.Unlock()
		if ch != nil {
			ch.Resize()
		}
		m.applyShapeRgnOnUIThread(hwnd, locked, shape, ch)
		return false, 0

	case ovWMMove:
		m.mu.Lock()
		ch := m.chromium
		m.mu.Unlock()
		if ch != nil {
			_ = ch.NotifyParentWindowPositionChanged()
		}
		return false, 0

	case ovWMApplyState:
		m.applyStateOnUIThread(hwnd)
		return true, 0

	case ovWMSetBounds:
		m.mu.Lock()
		x, y, w, h := m.cfg.X, m.cfg.Y, m.cfg.Width, m.cfg.Height
		locked := m.locked
		ch := m.chromium
		m.mu.Unlock()
		m.moveClientRectOnUIThread(hwnd, x, y, w, h, locked)
		if ch != nil {
			ch.Resize()
		}
		return true, 0

	case ovWMNavigate:
		m.mu.Lock()
		u := m.pendingURL
		ch := m.chromium
		m.mu.Unlock()
		if ch != nil && u != "" {
			ch.Navigate(u)
		}
		return true, 0

	case ovWMSyncDisplay:
		m.mu.Lock()
		on := m.cfg.SyncDisplay
		ch := m.chromium
		m.mu.Unlock()
		if ch != nil {
			if on {
				ch.Eval("window.TOTK_SET_DISPLAY_SYNC && window.TOTK_SET_DISPLAY_SYNC(true);")
			} else {
				ch.Eval("window.TOTK_SET_DISPLAY_SYNC && window.TOTK_SET_DISPLAY_SYNC(false);")
			}
		}
		return true, 0

	case ovWMTimer:
		if wparam == ovTopmostTimerID {
			ensureTopmostIfCovered(hwnd)
			return true, 0
		}
		return false, 0

	case ovWMClose:
		m.mu.Lock()
		m.saveClientBoundsLocked(hwnd)
		m.mu.Unlock()
		_, _, _ = ovProcDestroyWindow.Call(hwnd)
		return true, 0

	case ovWMDestroy:
		_, _, _ = ovProcKillTimer.Call(hwnd, ovTopmostTimerID)
		m.mu.Lock()
		ch := m.chromium
		m.chromium = nil
		m.hwnd = 0
		m.visible = false
		m.mu.Unlock()
		if ch != nil {
			ch.ShuttingDown()
			ch.Release()
		}
		_, _, _ = ovProcPostQuitMessage.Call(0)
		return true, 0
	}
	return false, 0
}

// moveClientRectOnUIThread 将窗口定位使「网页客户区」精确落在 (x, y, w, h)。
// 这样在锁定(WS_POPUP)与调整(WS_OVERLAPPEDWINDOW)间切换时，地图画面原地 0 像素跳动。
func (m *overlayManager) moveClientRectOnUIThread(hwnd uintptr, x, y, w, h int, locked bool) {
	rc := winRect{Left: int32(x), Top: int32(y), Right: int32(x + w), Bottom: int32(y + h)}
	style := ovStyleLocked
	exStyle := ovWSExTopmost | ovWSExToolWindow
	if !locked {
		style = ovStyleAdjust
		_, _, _ = ovProcAdjustWindowRectEx.Call(uintptr(unsafe.Pointer(&rc)), style, 0, exStyle)
	}
	_, _, _ = ovProcSetWindowPos.Call(
		hwnd, ovHWNDTopmost,
		uintptr(rc.Left), uintptr(rc.Top),
		uintptr(rc.Right-rc.Left), uintptr(rc.Bottom-rc.Top),
		ovSWPNoActivate|ovSWPFrameChanged,
	)
}

func (m *overlayManager) applyShapeRgnOnUIThread(hwnd uintptr, locked bool, shape string, ch *edge.Chromium) {
	if !locked || shape != "circle" {
		_, _, _ = ovProcSetWindowRgn.Call(hwnd, 0, 1)
		if ch != nil {
			ch.Eval("window.TOTK_SET_OVERLAY_SHAPE && window.TOTK_SET_OVERLAY_SHAPE('rect');")
		}
		return
	}
	var rc winRect
	r, _, _ := ovProcGetWindowRect.Call(hwnd, uintptr(unsafe.Pointer(&rc)))
	if r == 0 {
		return
	}
	w := int(rc.Right - rc.Left)
	h := int(rc.Bottom - rc.Top)
	if w < 40 || h < 40 {
		return
	}
	rgn, _, _ := ovProcCreateEllipticRgn.Call(0, 0, uintptr(w+1), uintptr(h+1))
	if rgn != 0 {
		ret, _, _ := ovProcSetWindowRgn.Call(hwnd, rgn, 1)
		if ret == 0 {
			_, _, _ = ovProcDeleteObject.Call(rgn)
		}
	}
	if ch != nil {
		ch.Eval("window.TOTK_SET_OVERLAY_SHAPE && window.TOTK_SET_OVERLAY_SHAPE('circle');")
	}
}

func (m *overlayManager) applyStateOnUIThread(hwnd uintptr) {
	m.mu.Lock()
	locked := m.locked
	opacity := m.cfg.Opacity
	clickThrough := m.cfg.ClickThrough
	shape := m.cfg.Shape
	ch := m.chromium
	// 先记录当前客户区屏幕位置，保证切换样式后地图画面原地不动
	cli, hasCli := getClientScreenRect(hwnd)
	m.mu.Unlock()

	if locked {
		_, _, _ = ovProcSetWindowLongPtrW.Call(hwnd, ovGWLStyle, ovStyleLocked)
		if err := ovProcDwmSetWindowAttribute.Find(); err == nil {
			pref := ovDWMCornerNoRnd
			_, _, _ = ovProcDwmSetWindowAttribute.Call(hwnd, ovDWMWACornerPref, uintptr(unsafe.Pointer(&pref)), unsafe.Sizeof(pref))
		}
	} else {
		_, _, _ = ovProcSetWindowLongPtrW.Call(hwnd, ovGWLStyle, ovStyleAdjust)
		if err := ovProcDwmSetWindowAttribute.Find(); err == nil {
			pref := ovDWMCornerDef
			_, _, _ = ovProcDwmSetWindowAttribute.Call(hwnd, ovDWMWACornerPref, uintptr(unsafe.Pointer(&pref)), unsafe.Sizeof(pref))
		}
	}

	ex := ovWSExTopmost | ovWSExToolWindow
	if locked {
		ex |= ovWSExNoActivate
	}
	wantLayered := opacity < 100 || (locked && clickThrough)
	if wantLayered {
		ex |= ovWSExLayered
	}
	if locked && clickThrough {
		ex |= ovWSExTransparent
	}
	_, _, _ = ovProcSetWindowLongPtrW.Call(hwnd, ovGWLExStyle, ex)
	if wantLayered {
		alpha := byte((opacity * 255) / 100)
		_, _, _ = ovProcSetLayeredWindowAttributes.Call(hwnd, 0, uintptr(alpha), ovLWAAlpha)
	}

	if hasCli && (cli.Right-cli.Left) >= 120 && (cli.Bottom-cli.Top) >= 120 {
		m.moveClientRectOnUIThread(hwnd, int(cli.Left), int(cli.Top), int(cli.Right-cli.Left), int(cli.Bottom-cli.Top), locked)
	} else {
		_, _, _ = ovProcSetWindowPos.Call(hwnd, ovHWNDTopmost, 0, 0, 0, 0, ovSWPNoMove|ovSWPNoSize|ovSWPNoActivate|ovSWPFrameChanged)
	}

	if ch != nil {
		ch.Resize()
		_ = ch.NotifyParentWindowPositionChanged()
	}
	m.applyShapeRgnOnUIThread(hwnd, locked, shape, ch)
}

func (m *overlayManager) saveClientBoundsLocked(hwnd uintptr) {
	if !isWindowAlive(hwnd) {
		return
	}
	cli, ok := getClientScreenRect(hwnd)
	if !ok {
		return
	}
	w := int(cli.Right - cli.Left)
	h := int(cli.Bottom - cli.Top)
	if w >= 180 && h >= 180 {
		m.cfg.X = int(cli.Left)
		m.cfg.Y = int(cli.Top)
		m.cfg.Width = w
		m.cfg.Height = h
		saveOverlayConfig(m.workDir, m.cfg)
	}
}

func (m *overlayManager) restartHotkeyLocked() {
	m.stopHotkeyLocked()
	mods, vk, ok := parseHotkeySpec(m.cfg.Hotkey)
	if !ok {
		m.hotkeyOK = false
		return
	}
	ready := make(chan struct {
		tid uint32
		ok  bool
	}, 1)
	stop := make(chan struct{})
	m.hotkeyStop = stop

	go func() {
		runtime.LockOSThread()
		defer runtime.UnlockOSThread()
		tidRaw, _, _ := ovProcGetCurrentThreadId.Call()
		tid := uint32(tidRaw)
		reg, _, _ := ovProcRegisterHotKey.Call(0, ovHotkeyID, uintptr(mods), uintptr(vk))
		ready <- struct {
			tid uint32
			ok  bool
		}{tid: tid, ok: reg != 0}
		if reg == 0 {
			close(stop)
			return
		}
		defer ovProcUnregisterHotKey.Call(0, ovHotkeyID)
		var msg winMsg
		for {
			r, _, _ := ovProcGetMessageW.Call(uintptr(unsafe.Pointer(&msg)), 0, 0, 0)
			if int32(r) <= 0 {
				break
			}
			if msg.Message == ovWMHotkey && msg.WParam == ovHotkeyID {
				m.ToggleVisible()
			}
		}
		close(stop)
	}()

	res := <-ready
	m.hotkeyTID = res.tid
	m.hotkeyOK = res.ok
}

func (m *overlayManager) stopHotkeyLocked() {
	if m.hotkeyTID != 0 {
		_, _, _ = ovProcPostThreadMessageW.Call(uintptr(m.hotkeyTID), ovWMQuit, 0, 0)
		m.hotkeyTID = 0
	}
	if m.hotkeyStop != nil {
		ch := m.hotkeyStop
		m.hotkeyStop = nil
		select {
		case <-ch:
		case <-time.After(300 * time.Millisecond):
		}
	}
	m.hotkeyOK = false
}

func (m *overlayManager) Open(a *App) OverlayStatus {
	m.mu.Lock()
	if isWindowAlive(m.hwnd) {
		m.visible = true
		_, _, _ = ovProcShowWindow.Call(m.hwnd, ovSWShowNoActivate)
		_, _, _ = ovProcPostMessageW.Call(m.hwnd, ovWMApplyState, 0, 0)
		st := m.statusLocked()
		m.mu.Unlock()
		return st
	}
	cfg := m.cfg
	m.lastErr = ""
	m.mu.Unlock()

	targetURL, actualSrc := a.resolveMapURL(cfg.Source, true, cfg.SyncDisplay, cfg.Shape)

	// 计算初始位置（首次默认停靠主屏右下角，留 16px 边距）
	wa := getWorkArea()
	w, h := cfg.Width, cfg.Height
	x, y := cfg.X, cfg.Y
	if x < 0 || y < 0 {
		x = int(wa.Right) - w - 16
		y = int(wa.Bottom) - h - 16
	}
	if x > int(wa.Right)-80 {
		x = int(wa.Right) - w - 16
	}
	if y > int(wa.Bottom)-80 {
		y = int(wa.Bottom) - h - 16
	}
	if x < int(wa.Left)-w+80 {
		x = int(wa.Left) + 16
	}
	if y < int(wa.Top) {
		y = int(wa.Top) + 16
	}

	registerOverlayClass()

	ready := make(chan struct {
		hwnd uintptr
		err  string
	}, 1)
	done := make(chan struct{})

	m.mu.Lock()
	m.winDone = done
	m.locked = true
	m.url = targetURL
	m.actualSource = actualSrc
	m.browser = "WebView2"
	m.mu.Unlock()

	dataPath := filepath.Join(m.workDir, ".overlay-webview2")
	_ = os.MkdirAll(dataPath, 0755)

	// WebView2 必须在独立 COM STA 线程中创建窗口并运行 Win32 消息循环
	go func() {
		runtime.LockOSThread()
		defer runtime.UnlockOSThread()
		defer close(done)

		_, _, _ = ovProcCoInitializeEx.Call(0, ovCoinitSTA)
		defer ovProcCoUninitialize.Call()

		hInst, _, _ := ovProcGetModuleHandleW.Call(0)
		title := syscall.StringToUTF16Ptr("TOTKmap 小地图浮窗")
		exStyle := ovWSExTopmost | ovWSExToolWindow | ovWSExNoActivate
		if cfg.Opacity < 100 || cfg.ClickThrough {
			exStyle |= ovWSExLayered
		}
		if cfg.ClickThrough {
			exStyle |= ovWSExTransparent
		}

		hwnd, _, err := ovProcCreateWindowExW.Call(
			exStyle,
			uintptr(unsafe.Pointer(ovClassName)),
			uintptr(unsafe.Pointer(title)),
			ovStyleLocked,
			uintptr(x), uintptr(y), uintptr(w), uintptr(h),
			0, 0, hInst, 0,
		)
		if hwnd == 0 {
			ready <- struct {
				hwnd uintptr
				err  string
			}{err: "创建无边框浮窗失败: " + err.Error()}
			return
		}

		// 关闭 Win11 默认圆角
		if e := ovProcDwmSetWindowAttribute.Find(); e == nil {
			pref := ovDWMCornerNoRnd
			_, _, _ = ovProcDwmSetWindowAttribute.Call(hwnd, ovDWMWACornerPref, uintptr(unsafe.Pointer(&pref)), unsafe.Sizeof(pref))
		}
		if exStyle&ovWSExLayered != 0 {
			alpha := byte((cfg.Opacity * 255) / 100)
			_, _, _ = ovProcSetLayeredWindowAttributes.Call(hwnd, 0, uintptr(alpha), ovLWAAlpha)
		}

		ovInstMu.Lock()
		ovInstMap[hwnd] = m
		ovInstMu.Unlock()
		defer func() {
			ovInstMu.Lock()
			delete(ovInstMap, hwnd)
			ovInstMu.Unlock()
		}()

		ch := edge.NewChromium()
		ch.DataPath = dataPath
		ch.AdditionalBrowserArgs = []string{"--disable-http-cache"}
		var embedErr string
		ch.SetErrorCallback(func(e error) {
			if e != nil && embedErr == "" {
				embedErr = e.Error()
			}
		})
		if !ch.Embed(hwnd) {
			_, _, _ = ovProcDestroyWindow.Call(hwnd)
			msg := "初始化 WebView2 失败（请确认已安装 WebView2 Runtime）"
			if embedErr != "" {
				msg += ": " + embedErr
			}
			ready <- struct {
				hwnd uintptr
				err  string
			}{err: msg}
			return
		}

		ch.SetBackgroundColour(22, 25, 30, 255)
		ch.Resize()
		_ = ch.Show()
		ch.Navigate(targetURL)

		m.mu.Lock()
		m.hwnd = hwnd
		m.chromium = ch
		m.visible = true
		m.lastErr = ""
		m.mu.Unlock()

		_, _, _ = ovProcShowWindow.Call(hwnd, ovSWShowNoActivate)
		_, _, _ = ovProcSetWindowPos.Call(hwnd, ovHWNDTopmost, 0, 0, 0, 0, ovSWPNoMove|ovSWPNoSize|ovSWPNoActivate|ovSWPFrameChanged)
		_, _, _ = ovProcSetTimer.Call(hwnd, ovTopmostTimerID, ovTopmostTickMs, 0)
		m.applyShapeRgnOnUIThread(hwnd, true, cfg.Shape, ch)

		ready <- struct {
			hwnd uintptr
			err  string
		}{hwnd: hwnd}

		var msg winMsg
		for {
			r, _, _ := ovProcGetMessageW.Call(uintptr(unsafe.Pointer(&msg)), 0, 0, 0)
			if int32(r) <= 0 {
				break
			}
			_, _, _ = ovProcTranslateMessage.Call(uintptr(unsafe.Pointer(&msg)))
			_, _, _ = ovProcDispatchMessageW.Call(uintptr(unsafe.Pointer(&msg)))
		}
	}()

	res := <-ready
	m.mu.Lock()
	if res.err != "" {
		m.lastErr = res.err
		st := m.statusLocked()
		m.mu.Unlock()
		return st
	}
	m.restartHotkeyLocked()
	st := m.statusLocked()
	m.mu.Unlock()
	return st
}

func (m *overlayManager) Close() OverlayStatus {
	m.mu.Lock()
	hwnd := m.hwnd
	done := m.winDone
	m.stopHotkeyLocked()
	m.mu.Unlock()

	if isWindowAlive(hwnd) {
		_, _, _ = ovProcPostMessageW.Call(hwnd, ovWMClose, 0, 0)
		if done != nil {
			select {
			case <-done:
			case <-time.After(1200 * time.Millisecond):
			}
		}
	}

	m.mu.Lock()
	m.hwnd = 0
	m.visible = false
	st := m.statusLocked()
	m.mu.Unlock()
	return st
}

func (m *overlayManager) ToggleVisible() OverlayStatus {
	m.mu.Lock()
	defer m.mu.Unlock()
	if !isWindowAlive(m.hwnd) {
		m.hwnd = 0
		m.visible = false
		return m.statusLocked()
	}
	if m.visible {
		_, _, _ = ovProcShowWindow.Call(m.hwnd, ovSWHide)
		m.visible = false
	} else {
		_, _, _ = ovProcShowWindow.Call(m.hwnd, ovSWShowNoActivate)
		_, _, _ = ovProcSetWindowPos.Call(m.hwnd, ovHWNDTopmost, 0, 0, 0, 0, ovSWPNoMove|ovSWPNoSize|ovSWPNoActivate|ovSWPShowWindow)
		m.visible = true
	}
	return m.statusLocked()
}

func (m *overlayManager) SetLocked(locked bool) OverlayStatus {
	m.mu.Lock()
	hwnd := m.hwnd
	if isWindowAlive(hwnd) && locked && !m.locked {
		m.saveClientBoundsLocked(hwnd)
	}
	m.locked = locked
	st := m.statusLocked()
	m.mu.Unlock()

	if isWindowAlive(hwnd) {
		_, _, _ = ovProcPostMessageW.Call(hwnd, ovWMApplyState, 0, 0)
	}
	return st
}

func (m *overlayManager) UpdateConfig(next OverlayConfig) OverlayStatus {
	m.mu.Lock()
	prevHotkey := m.cfg.Hotkey
	prevSync := m.cfg.SyncDisplay
	if next.Width == 0 {
		next.Width = m.cfg.Width
	}
	if next.Height == 0 {
		next.Height = m.cfg.Height
	}
	if next.X == 0 && next.Y == 0 && (m.cfg.X != 0 || m.cfg.Y != 0) {
		next.X = m.cfg.X
		next.Y = m.cfg.Y
	}
	m.cfg = normalizeOverlayConfig(next)
	saveOverlayConfig(m.workDir, m.cfg)
	hwnd := m.hwnd
	syncChanged := m.cfg.SyncDisplay != prevSync
	if isWindowAlive(hwnd) && m.cfg.Hotkey != prevHotkey {
		m.restartHotkeyLocked()
	}
	st := m.statusLocked()
	m.mu.Unlock()

	if isWindowAlive(hwnd) {
		_, _, _ = ovProcPostMessageW.Call(hwnd, ovWMApplyState, 0, 0)
		if syncChanged {
			_, _, _ = ovProcPostMessageW.Call(hwnd, ovWMSyncDisplay, 0, 0)
		}
	}
	return st
}

func (m *overlayManager) ResetPosition() OverlayStatus {
	m.mu.Lock()
	wa := getWorkArea()
	m.cfg.Width = 380
	m.cfg.Height = 380
	m.cfg.X = int(wa.Right) - m.cfg.Width - 16
	m.cfg.Y = int(wa.Bottom) - m.cfg.Height - 16
	saveOverlayConfig(m.workDir, m.cfg)
	hwnd := m.hwnd
	st := m.statusLocked()
	m.mu.Unlock()

	if isWindowAlive(hwnd) {
		_, _, _ = ovProcPostMessageW.Call(hwnd, ovWMSetBounds, 0, 0)
	}
	return st
}

func (m *overlayManager) Shutdown() {
	m.Close()
}

// ---------- 暴露给 Wails 前端的 App 绑定方法 ----------

func (a *App) OverlayStatus() OverlayStatus {
	if a.overlay == nil {
		return OverlayStatus{Config: defaultOverlayConfig()}
	}
	return a.overlay.Status()
}

func (a *App) OpenOverlay() OverlayStatus {
	if a.overlay == nil {
		return OverlayStatus{Error: "浮窗模块未初始化", Config: defaultOverlayConfig()}
	}
	return a.overlay.Open(a)
}

func (a *App) CloseOverlay() OverlayStatus {
	if a.overlay == nil {
		return OverlayStatus{Config: defaultOverlayConfig()}
	}
	return a.overlay.Close()
}

func (a *App) ToggleOverlayVisible() OverlayStatus {
	if a.overlay == nil {
		return OverlayStatus{Config: defaultOverlayConfig()}
	}
	return a.overlay.ToggleVisible()
}

func (a *App) SetOverlayLocked(locked bool) OverlayStatus {
	if a.overlay == nil {
		return OverlayStatus{Config: defaultOverlayConfig()}
	}
	return a.overlay.SetLocked(locked)
}

func (a *App) UpdateOverlayConfig(cfg OverlayConfig) OverlayStatus {
	if a.overlay == nil {
		return OverlayStatus{Config: defaultOverlayConfig()}
	}
	return a.overlay.UpdateConfig(cfg)
}

func (a *App) ResetOverlayPosition() OverlayStatus {
	if a.overlay == nil {
		return OverlayStatus{Config: defaultOverlayConfig()}
	}
	return a.overlay.ResetPosition()
}
