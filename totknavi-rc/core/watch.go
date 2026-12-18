// watch.go — TOTK 三把钥匙统一调度分发器（ryujinx / eden / totkpc）。
//
// 对齐 BOTWmap/xnavi-rc/core：
//   - 受 locateEnabled 控制：关闭时停掉定位管道并清 ok，不影响 core 进程 / HTTP / 存档；
//   - 自动按「谁在跑游戏（GameLoaded 优先）」活体选钥匙，也支持 /control 指定 key/pid；
//   - 平台切换或退出时停旧启新，彻底隔离三把钥匙状态。

package main

import (
	"context"
	"fmt"
	"time"
)

// createTrackerForPlatform 为模拟器平台创建专属管道。
func createTrackerForPlatform(p Platform) Tracker {
	if p == nil {
		return nil
	}
	switch p.Name() {
	case "Ryujinx":
		if rp, ok := p.(*ryujinxPlatform); ok {
			return NewRyujinxTracker(rp)
		}
	case "Eden":
		if ep, ok := p.(*edenPlatform); ok {
			return NewEdenTracker(ep)
		}
	}
	return nil
}

// pickLiveKey 按「谁在跑游戏」活体挑选钥匙与候选进程（不写死优先级）。
func pickLiveKey() (Key, Candidate, bool) {
	fk, fpid := getForcedKey()
	if fk != "" {
		k := keyByID(fk)
		if k == nil {
			return nil, Candidate{}, false
		}
		cands := k.Probe()
		if len(cands) == 0 {
			return nil, Candidate{}, false
		}
		if fpid != 0 {
			for _, c := range cands {
				if c.PID == fpid && !(c.ProbeStep == "open" && c.ProbeErr == 5) {
					return k, c, true
				}
			}
		}
		for _, c := range cands {
			if c.GameLoaded {
				return k, c, true
			}
		}
		for _, c := range cands {
			if !(c.ProbeStep == "open" && c.ProbeErr == 5) {
				return k, c, true
			}
		}
		return nil, Candidate{}, false
	}

	var fallbackKey Key
	var fallbackCand Candidate
	for _, k := range allKeys() {
		cands := k.Probe()
		for _, c := range cands {
			if c.ProbeStep == "open" && c.ProbeErr == 5 {
				continue
			}
			if fpid != 0 && c.PID == fpid {
				return k, c, true
			}
			if c.GameLoaded {
				return k, c, true
			}
			if fallbackKey == nil {
				fallbackKey = k
				fallbackCand = c
			}
		}
	}
	if fallbackKey != nil {
		return fallbackKey, fallbackCand, true
	}
	return nil, Candidate{}, false
}

// stateMachine 统一调度分发器（main.go 以 goroutine 启动）。
func stateMachine() {
	fmt.Printf("  [sm] dispatcher started (keys: %s)\n", keyIDsJoined())

	var activeTracker Tracker
	var activeCancel context.CancelFunc
	var activeKeyID string
	var activePID uint32

	stopActive := func() {
		if activeCancel != nil {
			activeCancel()
			activeCancel = nil
		}
		if activeTracker != nil {
			activeTracker.Stop()
			activeTracker = nil
		}
		activeKeyID = ""
		activePID = 0
	}

	tick := time.NewTicker(500 * time.Millisecond)
	defer tick.Stop()
	lastWaitLog := time.Time{}

	for {
		select {
		case req := <-rescanReqCh:
			if activeTracker != nil {
				activeTracker.Rescan(req)
			}
		case <-tick.C:
			// 0. 定位模块关闭：停掉活跃管道但不退出 core 进程
			if !locateEnabled.Load() {
				if activeTracker != nil {
					stopActive()
					setKey(nil)
					procPID = 0
					state.mu.Lock()
					state.ok = false
					state.verified = false
					state.source = "idle"
					state.mu.Unlock()
					setLock(0, false, 0, "idle")
				}
				continue
			}

			// 1. 活体探测当前运行游戏的钥匙
			k, cand, found := pickLiveKey()
			if !found {
				if activeTracker != nil {
					stopActive()
					setKey(nil)
					procPID = 0
					goUnlocked("game process lost")
				}
				state.mu.Lock()
				state.ok = false
				state.source = "waiting for game"
				state.mu.Unlock()
				if time.Since(lastWaitLog) >= 10*time.Second {
					lastWaitLog = time.Now()
					fk, _ := getForcedKey()
					if name, denied := procAccessDenied(fk); denied {
						logWarn("检测到 %s 进程，但无权读取内存（权限不足，错误 5）—— 请右键以管理员身份运行 TOTKnavi，或以普通权限启动游戏/模拟器", name)
					} else if fk != "" {
						logWarn("已指定 %s，但没检测到它的进程 —— 请启动 %s 并进入游戏（10 秒后重试）", keyDisplayName(fk), keyDisplayName(fk))
					} else {
						logInfo("未检测到运行中的游戏（TotK PC / Ryujinx / Eden），等待启动...")
					}
				}
				continue
			}

			// 2. 若钥匙或目标进程变化，停旧启新
			if activeTracker == nil || activeKeyID != k.ID() || (cand.PID != 0 && activePID != 0 && activePID != cand.PID) {
				stopActive()
				setKey(k)
				if ek, ok := k.(*emuKey); ok && ek.p != nil {
					setPlatform(ek.p)
					ek.p.Attach()
				}
				procPID = cand.PID
				tracker := k.NewTracker(cand)
				if tracker != nil {
					activeTracker = tracker
					activeKeyID = k.ID()
					activePID = cand.PID
					var ctx context.Context
					ctx, activeCancel = context.WithCancel(context.Background())
					logInfo("[dispatcher] launching tracker: %s (pid=%d loaded=%v)", tracker.Name(), cand.PID, cand.GameLoaded)
					go tracker.Start(ctx)
				}
			}
		}
	}
}

// procAccessDenied 检查指定（或任意）平台是否存在进程但全部因权限不足（错误 5）无法打开。
func procAccessDenied(fid string) (string, bool) {
	ids := []string{"totkpc", "ryujinx", "eden"}
	if fid != "" {
		ids = []string{fid}
	}
	for _, id := range ids {
		var pids []uint32
		if id == "totkpc" {
			for _, pr := range listTotkPCProcesses() {
				pids = append(pids, pr.pid)
			}
		} else {
			pids = findPidsByPrefix(id)
		}
		if len(pids) == 0 {
			continue
		}
		anyOK, anyDenied := false, false
		for _, pid := range pids {
			h, openErr := openProcessErr(pid)
			if h != 0 {
				closeHandle(h)
				anyOK = true
				break
			}
			if openErr == 5 {
				anyDenied = true
			}
		}
		if !anyOK && anyDenied {
			return keyDisplayName(id), true
		}
	}
	return "", false
}
