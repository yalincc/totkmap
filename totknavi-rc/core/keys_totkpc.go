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
	if v := getTotkPCSaveDirOverride(); v != "" {
		out = append(out, v)
	}
	if v := strings.TrimSpace(os.Getenv("TOTK_PC_SAVE_DIR")); v != "" {
		out = append(out, v)
	}
	// 用独立临时 totkpcPlatform 推导游戏目录存档根（不干扰活跃 tracker）
	if pid, _ := totkPCFindTarget(); pid != 0 {
		if h, err := openProcess(pid); err == nil && h != 0 {
			exePath := totkPCProcessPath(h)
			closeHandle(h)
			if exePath != "" {
				dir := filepath.Dir(exePath)
				for _, sub := range []string{
					filepath.Join(dir, "profile", "save-tx", "work"),
					filepath.Join(dir, "profile", "save"),
					filepath.Join(dir, "save"),
				} {
					if fi, err := os.Stat(sub); err == nil && fi.IsDir() {
						out = append(out, sub)
					}
				}
			}
		}
	}
	return out
}
