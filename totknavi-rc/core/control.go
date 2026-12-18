// control.go — 三层生命周期控制面（对齐 BOTWmap/xnavi-rc/core/control.go）。
//
// L0: core 进程常驻（HTTP + 局域网镜像 + 手动标记同步）
// L1: 存档解析模块（随进程常驻，支持 /save-dirs 热切换）
// L2: 定位模块（经 GET/POST /control 独立启停，支持指定 key / pid）

package main

import (
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

// locateEnabled 定位模块是否开启。默认关闭（GUI 点「开始导航」才置 true；CLI 调试用 --autostart）。
var locateEnabled atomic.Bool

var (
	phaseMu     sync.Mutex
	lastLockAt  time.Time
	lostUntil   time.Time
	relockUntil time.Time
)

func noteLocked() {
	phaseMu.Lock()
	lastLockAt = time.Now()
	phaseMu.Unlock()
}

func noteLost(dur time.Duration) {
	phaseMu.Lock()
	lostUntil = time.Now().Add(dur)
	phaseMu.Unlock()
}

func noteRelock(dur time.Duration) {
	phaseMu.Lock()
	if !lastLockAt.IsZero() && time.Since(lastLockAt) < 5*time.Minute {
		relockUntil = time.Now().Add(dur)
	}
	phaseMu.Unlock()
}

// forcedKey 手动指定的钥匙与 PID（留空 = 自动活体探测）。
var (
	forcedMu  sync.RWMutex
	forcedKey string // "" | "auto" | "totkpc" | "ryujinx" | "eden"
	forcedPID uint32
)

func setForcedKey(key string, pid uint32) {
	forcedMu.Lock()
	k := strings.ToLower(strings.TrimSpace(key))
	if k == "auto" {
		k = ""
	}
	forcedKey = k
	forcedPID = pid
	forcedMu.Unlock()
}

func getForcedKey() (string, uint32) {
	forcedMu.RLock()
	defer forcedMu.RUnlock()
	return forcedKey, forcedPID
}

func forcedKeyOrAuto() string {
	k, _ := getForcedKey()
	if k == "" {
		return "auto"
	}
	return k
}

// selectedKeyName 给人看的平台显示名。
func selectedKeyName() string {
	switch selectedKeyID() {
	case "totkpc":
		return "TotK-PC"
	case "ryujinx":
		return "Ryujinx"
	case "eden":
		return "Eden"
	default:
		if p := currentPlatform(); p != nil {
			return p.Name()
		}
		return ""
	}
}

func currentSavePath() string {
	if progress == nil {
		return ""
	}
	progress.mu.RLock()
	defer progress.mu.RUnlock()
	return progress.save
}

// currentPhase 给前端用的 8 态状态机（idle/hunt/scan/confirm/follow/shrine/relock/lost）。
func currentPhase() string {
	if !locateEnabled.Load() {
		return "idle"
	}
	state.mu.RLock()
	ok, verified, source := state.ok, state.verified, state.source
	state.mu.RUnlock()

	if ok {
		if source == "shrine" {
			return "shrine"
		}
		if verified {
			noteLocked()
			return "follow"
		}
		return "confirm"
	}
	now := time.Now()
	phaseMu.Lock()
	isLost := now.Before(lostUntil)
	isRelock := now.Before(relockUntil)
	phaseMu.Unlock()
	if isLost {
		return "lost"
	}
	if isRelock {
		return "relock"
	}
	if currentKey() == nil {
		return "hunt"
	}
	lock.mu.RLock()
	hasAddr := lock.addr != 0
	lock.mu.RUnlock()
	if hasAddr {
		return "confirm"
	}
	return "scan"
}

func controlState() map[string]any {
	return map[string]any{
		"ok": true,
		"locate": map[string]any{
			"running": locateEnabled.Load(),
			"phase":   currentPhase(),
			"key":     selectedKeyID(),
			"family":  selectedFamily(),
			"name":    selectedKeyName(),
			"pid":     procPID,
			"forced":  forcedKeyOrAuto(),
		},
		"save": map[string]any{
			"running": true,
			"path":    currentSavePath(),
		},
	}
}

func (s *server) handleControl(w http.ResponseWriter, r *http.Request) {
	corsHeaders(w)
	if r.Method == http.MethodGet {
		writeJSON(w, controlState())
		return
	}
	if r.Method != http.MethodPost {
		writeJSON(w, map[string]any{"ok": false, "error": "method not allowed"})
		return
	}
	var req struct {
		Target string `json:"target"`
		Action string `json:"action"`
		PID    uint32 `json:"pid"`
		Key    string `json:"key"` // totkpc | ryujinx | eden | auto
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSON(w, map[string]any{"ok": false, "error": "bad json"})
		return
	}
	switch req.Target {
	case "locate":
		switch req.Action {
		case "start":
			if req.Key != "" || req.PID != 0 {
				setForcedKey(req.Key, req.PID)
			}
			locateEnabled.Store(true)
			logInfo("/control: locate start (pid=%d key=%q)", req.PID, req.Key)
		case "stop":
			locateEnabled.Store(false)
			setForcedKey("", 0)
			phaseMu.Lock()
			lostUntil = time.Time{}
			relockUntil = time.Time{}
			phaseMu.Unlock()
			logInfo("/control: locate stop")
		default:
			writeJSON(w, map[string]any{"ok": false, "error": "unknown action"})
			return
		}
	case "save":
		logInfo("/control: save %s (常驻)", req.Action)
	default:
		writeJSON(w, map[string]any{"ok": false, "error": "unknown target"})
		return
	}
	writeJSON(w, controlState())
}

// handleProcesses 列出三把钥匙在跑候选进程（使用独立临时句柄只读探测，绝不碰活跃句柄）。
func (s *server) handleProcesses(w http.ResponseWriter, r *http.Request) {
	corsHeaders(w)
	type item struct {
		PID    uint32 `json:"pid"`
		Exe    string `json:"exe"`
		Loaded bool   `json:"loaded"`
		Denied bool   `json:"denied,omitempty"`
		Key    string `json:"key"`
	}
	items := []item{}
	seen := map[uint32]bool{}
	add := func(pid uint32, exe, key string, loaded, denied bool) {
		if pid == 0 || seen[pid] {
			return
		}
		seen[pid] = true
		items = append(items, item{PID: pid, Exe: exe, Loaded: loaded, Denied: denied, Key: key})
	}
	for _, k := range allKeys() {
		for _, c := range k.Probe() {
			add(c.PID, c.Exe, k.ID(), c.GameLoaded, c.ProbeStep == "open" && c.ProbeErr == 5)
		}
	}
	// 补充检查系统里在跑、但尚未加载游戏或无权限访问的模拟器进程
	for _, key := range []string{"ryujinx", "eden"} {
		for _, pid := range findPidsByPrefix(key) {
			if seen[pid] {
				continue
			}
			h, openErr := openProcessErr(pid)
			if h != 0 {
				closeHandle(h)
				add(pid, keyDisplayName(key), key, false, false)
			} else if openErr == 5 {
				add(pid, keyDisplayName(key), key, false, true)
			}
		}
	}
	writeJSON(w, map[string]any{"ok": true, "items": items})
}

// ---- 三平台存档目录热配置（/save-dirs + save_dirs.json 持久化） ----

var (
	ryujinxSaveDirMu       sync.RWMutex
	ryujinxSaveDirOverride string
	edenSaveDirMu          sync.RWMutex
	edenSaveDirOverride    string
)

func setRyujinxSaveDirOverride(d string) {
	ryujinxSaveDirMu.Lock()
	ryujinxSaveDirOverride = strings.TrimSpace(d)
	ryujinxSaveDirMu.Unlock()
}

func getRyujinxSaveDirOverride() string {
	ryujinxSaveDirMu.RLock()
	defer ryujinxSaveDirMu.RUnlock()
	return ryujinxSaveDirOverride
}

func setEdenSaveDirOverride(d string) {
	edenSaveDirMu.Lock()
	edenSaveDirOverride = strings.TrimSpace(d)
	edenSaveDirMu.Unlock()
}

func getEdenSaveDirOverride() string {
	edenSaveDirMu.RLock()
	defer edenSaveDirMu.RUnlock()
	return edenSaveDirOverride
}

func saveDirsFilePath() string {
	exe, err := os.Executable()
	if err != nil {
		return "save_dirs.json"
	}
	return filepath.Join(filepath.Dir(exe), "save_dirs.json")
}

func loadSaveDirsFile() {
	raw, err := os.ReadFile(saveDirsFilePath())
	if err != nil {
		return
	}
	var doc struct {
		TotkPC  string `json:"totkpc"`
		Ryujinx string `json:"ryujinx"`
		Eden    string `json:"eden"`
	}
	if json.Unmarshal(raw, &doc) == nil {
		if doc.TotkPC != "" {
			setTotkPCSaveDirOverride(doc.TotkPC)
		}
		if doc.Ryujinx != "" {
			setRyujinxSaveDirOverride(doc.Ryujinx)
		}
		if doc.Eden != "" {
			setEdenSaveDirOverride(doc.Eden)
		}
	}
}

func persistSaveDirsFile() {
	doc := map[string]string{
		"totkpc":  getTotkPCSaveDirOverride(),
		"ryujinx": getRyujinxSaveDirOverride(),
		"eden":    getEdenSaveDirOverride(),
	}
	buf, err := json.MarshalIndent(doc, "", "  ")
	if err != nil {
		return
	}
	_ = os.WriteFile(saveDirsFilePath(), buf, 0644)
}

func (s *server) handleSaveDirs(w http.ResponseWriter, r *http.Request) {
	corsHeaders(w)
	if r.Method == http.MethodGet {
		writeJSON(w, map[string]any{
			"ok":      true,
			"totkpc":  getTotkPCSaveDirOverride(),
			"ryujinx": getRyujinxSaveDirOverride(),
			"eden":    getEdenSaveDirOverride(),
		})
		return
	}
	if r.Method != http.MethodPost {
		writeJSON(w, map[string]any{"ok": false, "error": "method not allowed"})
		return
	}
	var req struct {
		Key     string `json:"key"`
		Path    string `json:"path"`
		TotkPC  string `json:"totkpc"`
		Ryujinx string `json:"ryujinx"`
		Eden    string `json:"eden"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSON(w, map[string]any{"ok": false, "error": "bad json"})
		return
	}
	if req.Key != "" {
		switch strings.ToLower(strings.TrimSpace(req.Key)) {
		case "totkpc":
			setTotkPCSaveDirOverride(req.Path)
		case "ryujinx":
			setRyujinxSaveDirOverride(req.Path)
		case "eden":
			setEdenSaveDirOverride(req.Path)
		}
		logInfo("/save-dirs: %s=%q (single)", req.Key, req.Path)
	} else {
		setTotkPCSaveDirOverride(req.TotkPC)
		setRyujinxSaveDirOverride(req.Ryujinx)
		setEdenSaveDirOverride(req.Eden)
		logInfo("/save-dirs: totkpc=%q ryujinx=%q eden=%q", req.TotkPC, req.Ryujinx, req.Eden)
	}
	persistSaveDirsFile()
	if progress != nil {
		progress.refresh()
	}
	writeJSON(w, map[string]any{"ok": true})
}
