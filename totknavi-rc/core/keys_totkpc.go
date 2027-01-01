// keys_totkpc.go — 第三把钥匙：TotK-Recomp（PC 静态重编译版）。
//
// 避坑 #4：Probe() 仅使用独立临时只读句柄检查 0x7000000000 主模块锚点，不碰活跃 tracker 句柄。

package main

import (
	"os"
	"path/filepath"
	"strings"
	"sync"
)

type totkpcKey struct{}

func (k *totkpcKey) ID() string     { return "totkpc" }
func (k *totkpcKey) Family() string { return "pc" }

var (
	totkpcSaveDirMu       sync.RWMutex
	totkpcSaveDirOverride string
)

func setTotkPCSaveDirOverride(d string) {
	totkpcSaveDirMu.Lock()
	totkpcSaveDirOverride = strings.TrimSpace(d)
	totkpcSaveDirMu.Unlock()
}

func getTotkPCSaveDirOverride() string {
	totkpcSaveDirMu.RLock()
	defer totkpcSaveDirMu.RUnlock()
	return totkpcSaveDirOverride
}

// Probe 枚举当前运行的 TotK PC 候选进程，并用独立只读句柄校验 0x7000000000 主模块是否已加载。
func (k *totkpcKey) Probe() []Candidate {
	procs := listTotkPCProcesses()
	if len(procs) == 0 {
		return nil
	}
	out := make([]Candidate, 0, len(procs))
	for _, pr := range procs {
		loaded := false
		step := ""
		var probeErr uint32
		if h, openErr := openProcessErr(pr.pid); h != 0 {
			if b := readMem(h, totkPCMainBase, 64); len(b) >= 12 {
				loaded = true
			} else if b := readMem(h, totkNS2EMainBase, 64); len(b) >= 12 {
				loaded = true
			} else {
				step = "read"
			}
			closeHandle(h)
		} else {
			step = "open"
			probeErr = openErr
		}
		out = append(out, Candidate{PID: pr.pid, Exe: pr.name, GameLoaded: loaded, ProbeStep: step, ProbeErr: probeErr})
	}
	return out
}

type pcProcCand struct {
	pid  uint32
	name string
}

// listTotkPCProcesses 列出所有可能的 TotK PC 重编译版进程（精确匹配优先，再模糊匹配 totk/tears/zelda）。
func listTotkPCProcesses() []pcProcCand {
	// 复用 platform_totkpc.go 的环境变量与排除逻辑，先做一次标准查找，再补扫进程列表。
	var out []pcProcCand
	seen := map[uint32]bool{}

	if pid, name := totkPCFindTarget(); pid != 0 {
		seen[pid] = true
		out = append(out, pcProcCand{pid: pid, name: name})
	}
	return out
}

func (k *totkpcKey) NewTracker(c Candidate) Tracker {
	return newTotkPCTracker(c.PID)
}

func (k *totkpcKey) SaveRoots() []string {
	var out []string
	seen := map[string]bool{}
	addIfDir := func(p string) {
		p = strings.TrimSpace(p)
		if p == "" {
			return
		}
		clean := filepath.Clean(p)
		key := strings.ToLower(clean)
		if seen[key] {
			return
		}
		if fi, err := os.Stat(clean); err == nil && fi.IsDir() {
			seen[key] = true
			out = append(out, clean)
		}
	}

	// ① 手动覆盖与环境变量第一优先（与 Eden / Ryujinx 保持一致；目录不存在时自动忽略）
	addIfDir(getTotkPCSaveDirOverride())
	addIfDir(os.Getenv("TOTK_PC_SAVE_DIR"))

	// ② 运行中的游戏进程推导（优先解析 --profile 启动参数，其次 exe 同目录 profile\）
	running := false
	if pid, _ := totkPCFindTarget(); pid != 0 {
		if h, err := openProcess(pid); err == nil && h != 0 {
			exePath := totkPCProcessPath(h)
			if exePath != "" {
				running = true
				for _, sub := range totkPCProcessSaveRoots(h, exePath) {
					addIfDir(sub)
				}
			}
			closeHandle(h)
		}
	}

	// ③ 未运行时的常见盘符兜底（对齐 platform_totkpc.go，含 TOTKUnbound 与 TOTKNS2E）
	if !running {
		for _, drive := range []string{"C:\\", "D:\\", "E:\\", "F:\\", "G:\\", "H:\\", "I:\\", "J:\\", "K:\\", "L:\\"} {
			for _, sub := range []string{
				filepath.Join(drive, "TOTKNS2E", "profile", "saves", "save-work"),
				filepath.Join(drive, "TOTKNS2E", "profile", "saves", "save"),
				filepath.Join(drive, "TOTKUnbound", "game", "profile", "save-tx", "work"),
				filepath.Join(drive, "TOTKUnbound", "game", "profile", "save"),
				filepath.Join(drive, "TOTK-Unbound", "game", "profile", "save-tx", "work"),
				filepath.Join(drive, "TOTK-Unbound", "game", "profile", "save"),
				filepath.Join(drive, "TOTKPC", "profile", "save-tx", "work"),
				filepath.Join(drive, "TOTKPC", "profile", "save"),
				filepath.Join(drive, "TotKPC", "profile", "save"),
				filepath.Join(drive, "TOTK", "profile", "save"),
				filepath.Join(drive, "totk", "profile", "save"),
			} {
				addIfDir(sub)
			}
		}
	}
	return out
}
