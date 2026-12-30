// 运行监督：事件日志（run-events.log）+ 计数器 + 状态文件（status.json）。
// 目的：BotwNavi 偶发定位卡顿/漂移时，不用复制 cmd 窗口日志，
// 直接看 run-events.log（带时间戳的事件流）和 status.json（会话健康快照）。
//
// 用法：
//   eLog("...")            —— 事件行：原样打印到控制台（保持 cmd 外观），
//                             同时带时间戳 append 到 run-events.log（>2MB 自动轮转 .1）
//   incCounter("locks")    —— 会话计数器（locks/relocates/jumps/scans）
//   statusLoop()           —— 每 2s 写一次 status.json（exe 同目录，原子替换）

package main

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"sync"
	"sync/atomic"
	"time"
)

var (
	cntLocks     atomic.Int64 // watch 锁定/换锁次数
	cntRelocates atomic.Int64 // relocalize 触发次数
	cntJumps     atomic.Int64 // poll 接受大跳变次数
	cntScans     atomic.Int64 // locate 全量扫描次数
)

// ---- 事件日志 ----

var (
	evMu   sync.Mutex
	evFile *os.File
)

const evLogMax = 2 << 20 // 2MB 轮转

func evLogPath() string {
	exe, _ := os.Executable()
	return filepath.Join(filepath.Dir(exe), "run-events.log")
}

func openEvLog() {
	if evFile != nil {
		return
	}
	f, err := os.OpenFile(evLogPath(), os.O_CREATE|os.O_WRONLY|os.O_APPEND, 0644)
	if err != nil {
		return
	}
	if fi, err := f.Stat(); err == nil && fi.Size() > evLogMax {
		f.Close()
		os.Rename(evLogPath(), evLogPath()+".1")
		if f2, err := os.OpenFile(evLogPath(), os.O_CREATE|os.O_WRONLY|os.O_APPEND, 0644); err == nil {
			f = f2
		} else {
			return
		}
	}
	evFile = f
}

// eLog 事件行：控制台原样输出（不带时间戳，保持现有外观），文件带时间戳。
func eLog(format string, args ...any) {
	msg := fmt.Sprintf(format, args...)
	fmt.Print(msg)
	evMu.Lock()
	defer evMu.Unlock()
	openEvLog()
	if evFile != nil {
		evFile.WriteString(time.Now().Format("2006-01-02 15:04:05.000") + " " + msg)
	}
}

// ---- 计数器 ----

func incCounter(name string) {
	switch name {
	case "locks":
		cntLocks.Add(1)
	case "relocates":
		cntRelocates.Add(1)
	case "jumps":
		cntJumps.Add(1)
	case "scans":
		cntScans.Add(1)
	}
}

// ---- 导航清除（V1.1.0）----
// GUI 点"清除目标"→ 写 nav-clear.json（GUI 同目录，文件通信，双入口原则）
// → 本循环消费 → clearTarget() → 删除文件。
// 与 server.go POST /target {clear:true} 走同一 clearTarget()，无竞争。

func navClearPath() string {
	exe, _ := os.Executable()
	return filepath.Join(filepath.Dir(exe), "nav-clear.json")
}

// navClearLoop 每 200ms 检查 nav-clear.json，存在即清目标并删除。
func navClearLoop() {
	for {
		time.Sleep(200 * time.Millisecond)
		if _, err := os.Stat(navClearPath()); err != nil {
			continue
		}
		clearTarget()
		os.Remove(navClearPath())
		fmt.Println("  [nav] clear target requested by GUI (nav-clear.json)")
	}
}

// ---- status.json ----

func statusPath() string {
	exe, _ := os.Executable()
	return filepath.Join(filepath.Dir(exe), "status.json")
}

// statusLoop 写会话健康快照（原子替换，避免读到半截）：定位中 400ms，未定位 2s 降频省写盘。
func statusLoop() {
	for {
		// 定位中 400ms：配合前端 eventBridge 800ms 采样，面板刷新观感落到 1 秒以内；
		// 未定位时降频为 2s，避免空闲态每分钟无意义写盘 150 次。
		if locateEnabled.Load() {
			time.Sleep(400 * time.Millisecond)
		} else {
			time.Sleep(2 * time.Second)
		}
		lock.mu.RLock()
		addr := lock.addr
		src := lock.source
		verified := lock.verified
		copies := lock.copies
		lock.mu.RUnlock()

		state.mu.RLock()
		ok := state.ok
		gx, gy, gz := state.gx, state.gy, state.gz
		mx, my := state.mx, state.my
		layer := state.layer
		age := state.age
		var heading any
		if state.hasHeading {
			heading = state.heading
		}
		var camFacing any
		if state.hasCamFacing {
			camFacing = state.camFacing
		}
		state.mu.RUnlock()

		ageSec := 0.0
		if age > 0 {
			ageSec = float64(time.Now().UnixNano())/1e9 - age
		}
		obj := map[string]any{
			"time":          time.Now().Format(time.RFC3339),
			"corePid":       os.Getpid(),
			"port":          primaryPort,
			"version":       CoreVersion,
			"app":           "totknavi",
			"game":          "totk",
			"key":           selectedKeyID(),
			"family":        selectedFamily(),
			"emulator":      selectedKeyName(),
			"phase":         currentPhase(),
			"locateRunning": locateEnabled.Load(),
			"pid":           procPID,
			"ok":            ok,
			"pos":           map[string]any{"gx": gx, "gy": gy, "gz": gz, "mx": mx, "my": my},
			"layer":         layer,
			"heading":       heading,
			"camFacing":     camFacing,
			"source":        src,
			"verified":      verified,
			"copies":        copies,
			"lockAddr":      fmt.Sprintf("0x%X", addr),
			"ageSec":        ageSec,
			"counters": map[string]any{
				"locks":     cntLocks.Load(),
				"relocates": cntRelocates.Load(),
				"jumps":     cntJumps.Load(),
				"scans":     cntScans.Load(),
			},
			"target":   getTarget(),
			"map_url":  mapURL,
			"mode":     src,
			"lanUrl":   lanURL,
			"appReady": currentAppStatus(),
		}
		if selectedKeyID() == "totkpc" {
			recompVer, gameVer := getDetectedVersions()
			ap := getActiveProfile()
			obj["profile"] = map[string]any{
				"id":        ap.ID,
				"name":      ap.Name,
				"match":     activeProfileMatchTag(),
				"exact":     isActiveProfileExact(),
				"recompVer": recompVer,
				"gameVer":   gameVer,
			}
		}
		if progress != nil {
			if ok2, body, _ := progress.snapshot(); ok2 && len(body) > 0 {
				var raw struct {
					Save   string  `json:"save"`
					Mtime  float64 `json:"mtime"`
					Counts map[string]struct {
						Done  int `json:"done"`
						Total int `json:"total"`
					} `json:"counts"`
				}
				if json.Unmarshal(body, &raw) == nil && raw.Counts != nil {
					obj["progress"] = map[string]any{"save": raw.Save, "counts": raw.Counts, "mtime": raw.Mtime}
					obj["save"] = raw.Save
					obj["saveMtime"] = raw.Mtime
					obj["saveSource"] = selectedKeyName()
				}
			}
		}

		buf, err := json.MarshalIndent(obj, "", " ")
		if err != nil {
			continue
		}
		tmp := statusPath() + ".tmp"
		if os.WriteFile(tmp, buf, 0644) == nil {
			os.Rename(tmp, statusPath())
		}
	}
}
