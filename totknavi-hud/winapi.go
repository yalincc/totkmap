package main

import (
	"unsafe"

	"golang.org/x/sys/windows"
)

// Win32 薄封装：HUD 的点击穿透 / 置顶 / 热键所需的最小 API 集合。
// 只用 golang.org/x/sys/windows（项目已有依赖），不引 cgo。

var (
	user32 = windows.NewLazySystemDLL("user32.dll")
	kernel32 = windows.NewLazySystemDLL("kernel32.dll")

	procSetWindowLong   = user32.NewProc("SetWindowLongW")
	procGetWindowLong   = user32.NewProc("GetWindowLongW")
	procGetAsyncKeyState = user32.NewProc("GetAsyncKeyState")
	procSetWindowPos    = user32.NewProc("SetWindowPos")
	procFindWindow      = user32.NewProc("FindWindowW")
	procGetSystemMetrics   = user32.NewProc("GetSystemMetrics")
)

const (
	smCxScreen = 0 // 主屏宽
	smCyScreen = 1 // 主屏高
)

const (
	gwlExStyle       = uintptr(0xFFFFFFFFFFFFFFEC) // -20 的 uintptr 补码形式
	wsExTransparent  = 0x00000020
	wsExToolWindow   = 0x00000080
	wsExNoActivate   = 0x08000000
	hWndTopmost      = ^uintptr(0) // -1
	swpNoMove        = 0x0002
	swpNoSize        = 0x0001
	swpNoZOrder      = 0x0004
	swpNoActivate    = 0x0010
	swpShowWindow    = 0x0040
	vkControl        = 0x11
	vkMenu           = 0x12 // Alt
	vkH              = 0x48
)

// findHwnd 按窗口标题找 HWND（Wails 未暴露原生句柄，用标题反查）。
func findHwnd(title string) windows.HWND {
	t, err := windows.UTF16PtrFromString(title)
	if err != nil {
		return 0
	}
	r, _, _ := procFindWindow.Call(0, uintptr(unsafe.Pointer(t)))
	return windows.HWND(r)
}

// setClickThrough 开关点击穿透：WS_EX_TRANSPARENT 置位后鼠标事件全部落到下层游戏。
func setClickThrough(hwnd windows.HWND, on bool) {
	if hwnd == 0 {
		return
	}
	style, _, _ := procGetWindowLong.Call(uintptr(hwnd), uintptr(gwlExStyle))
	if on {
		style |= wsExTransparent
	} else {
		style &^= wsExTransparent
	}
	procSetWindowLong.Call(uintptr(hwnd), uintptr(gwlExStyle), style)
}

// isClickThrough 读当前穿透状态。
func isClickThrough(hwnd windows.HWND) bool {
	if hwnd == 0 {
		return false
	}
	style, _, _ := procGetWindowLong.Call(uintptr(hwnd), uintptr(gwlExStyle))
	return style&wsExTransparent != 0
}

// hotkeyHeld 检测 Ctrl+Alt+H 是否同时按下（GetAsyncKeyState 最高位）。
func hotkeyHeld() bool {
	c, _, _ := procGetAsyncKeyState.Call(vkControl)
	a, _, _ := procGetAsyncKeyState.Call(vkMenu)
	h, _, _ := procGetAsyncKeyState.Call(vkH)
	return c&0x8000 != 0 && a&0x8000 != 0 && h&0x8000 != 0
}

// screenSize 返回主屏宽高。
func screenSize() (int, int) {
	w, _, _ := procGetSystemMetrics.Call(smCxScreen)
	h, _, _ := procGetSystemMetrics.Call(smCyScreen)
	return int(w), int(h)
}

// pinTopmost 确保窗口始终置顶（穿透切换会短暂改变 Z 序，补一次）。
func pinTopmost(hwnd windows.HWND) {
	if hwnd == 0 {
		return
	}
	flags := uintptr(swpNoMove | swpNoSize | swpNoZOrder | swpNoActivate | swpShowWindow)
	procSetWindowPos.Call(uintptr(hwnd), hWndTopmost, 0, 0, 0, 0, flags)
}
