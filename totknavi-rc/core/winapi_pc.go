// winapi_pc.go — PC 版与统一核心所需的 Windows API 辅助（窗口标题 / 物理内存 / 进程存活）。

package main

import (
	"strings"
	"syscall"
	"unicode/utf16"
	"unsafe"
)

var (
	modUser32PC              = syscall.NewLazyDLL("user32.dll")
	procEnumWindowsPC        = modUser32PC.NewProc("EnumWindows")
	procGetWindowThreadPidPC = modUser32PC.NewProc("GetWindowThreadProcessId")
	procGetWindowTextWPC     = modUser32PC.NewProc("GetWindowTextW")
	procIsWindowVisiblePC    = modUser32PC.NewProc("IsWindowVisible")
	procGlobalMemoryStatusPC = syscall.NewLazyDLL("kernel32.dll").NewProc("GlobalMemoryStatusEx")
)

type memoryStatusExPC struct {
	Length               uint32
	MemoryLoad           uint32
	TotalPhys            uint64
	AvailPhys            uint64
	TotalPageFile        uint64
	AvailPageFile        uint64
	TotalVirtual         uint64
	AvailVirtual         uint64
	AvailExtendedVirtual uint64
}

// getProcessWindowTitle 返回指定 PID 首个可见顶层窗口标题（用于读取 TotK Recomp 版本）。
func getProcessWindowTitle(pid uint32) string {
	if pid == 0 {
		return ""
	}
	var found string
	cb := syscall.NewCallback(func(hwnd uintptr, lparam uintptr) uintptr {
		vis, _, _ := procIsWindowVisiblePC.Call(hwnd)
		if vis == 0 {
			return 1
		}
		var wpid uint32
		procGetWindowThreadPidPC.Call(hwnd, uintptr(unsafe.Pointer(&wpid)))
		if wpid != pid {
			return 1
		}
		buf := make([]uint16, 256)
		n, _, _ := procGetWindowTextWPC.Call(hwnd, uintptr(unsafe.Pointer(&buf[0])), uintptr(len(buf)))
		if n > 0 {
			title := strings.TrimSpace(string(utf16.Decode(buf[:n])))
			if title != "" {
				found = title
				return 0
			}
		}
		return 1
	})
	procEnumWindowsPC.Call(cb, 0)
	return found
}

// systemRamGB 返回本机物理内存容量（GB，四舍五入，仅作配置标签展示）。
func systemRamGB() int {
	var ms memoryStatusExPC
	ms.Length = uint32(unsafe.Sizeof(ms))
	r, _, _ := procGlobalMemoryStatusPC.Call(uintptr(unsafe.Pointer(&ms)))
	if r == 0 || ms.TotalPhys == 0 {
		return 0
	}
	gb := int((ms.TotalPhys + (1 << 29)) >> 30)
	if gb < 1 {
		gb = 1
	}
	return gb
}

// isProcessAlive 进程句柄是否存活（未退出）。
func isProcessAlive(h uintptr) bool {
	return hLive(h)
}
