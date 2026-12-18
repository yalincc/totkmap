// key.go — TOTK 三把钥匙的统一入口（ryujinx / eden / totkpc）。
//
// 对齐 BOTWmap/xnavi-rc/core/key.go：
//   - 一把钥匙 = 一个平台的完整适配：Probe() → 选中候选 → NewTracker(c) → SaveRoots()。
//   - 纪律：钥匙之间不共享状态，一把钥匙只碰自己的进程与管道。

package main

import (
	"strings"
	"sync"
)

// Candidate 一次探测命中的一个候选进程。
type Candidate struct {
	PID        uint32
	Exe        string
	GameLoaded bool   // 模拟器=有 ≥256MB guest 块；totkpc=0x7000000000 主模块可读
	ProbeStep  string // 失败环节："" / "open" / "read"
	ProbeErr   uint32 // Win32 错误码（例如 5 = ERROR_ACCESS_DENIED）
}

// Key 一把钥匙。
type Key interface {
	ID() string     // ryujinx | eden | totkpc（小写）
	Family() string // emu | pc
	Probe() []Candidate
	NewTracker(c Candidate) Tracker
	SaveRoots() []string
}

var (
	keyMu   sync.Mutex
	keyList []Key
	curKey  Key
)

// allKeys 懒建三把钥匙表（模拟器由各自 init() 注册到 probeList，再追加 totkpc）。
func allKeys() []Key {
	keyMu.Lock()
	defer keyMu.Unlock()
	if keyList == nil {
		for _, p := range probeList {
			if p == nil {
				continue
			}
			keyList = append(keyList, &emuKey{id: strings.ToLower(p.Name()), p: p})
		}
		keyList = append(keyList, &totkpcKey{})
	}
	return keyList
}

func keyByID(id string) Key {
	for _, k := range allKeys() {
		if k.ID() == id {
			return k
		}
	}
	return nil
}

func keyDisplayName(id string) string {
	switch strings.ToLower(id) {
	case "totkpc":
		return "TotK-PC"
	case "ryujinx":
		return "Ryujinx"
	case "eden":
		return "Eden"
	default:
		return id
	}
}

func keyIDsJoined() string {
	ks := allKeys()
	ids := make([]string, 0, len(ks))
	for _, k := range ks {
		ids = append(ids, k.ID())
	}
	return strings.Join(ids, " / ")
}

func keyForPlatform(p Platform) Key {
	if p == nil {
		return nil
	}
	return keyByID(strings.ToLower(p.Name()))
}

func setKey(k Key) {
	keyMu.Lock()
	prev := curKey
	curKey = k
	keyMu.Unlock()
	if k != nil && (prev == nil || prev.ID() != k.ID()) {
		logInfo("[key] %s / %s", k.ID(), k.Family())
	}
}

func currentKey() Key {
	keyMu.Lock()
	defer keyMu.Unlock()
	return curKey
}

func selectedKeyID() string {
	if k := currentKey(); k != nil {
		return k.ID()
	}
	if p := currentPlatform(); p != nil {
		return strings.ToLower(p.Name())
	}
	return "unknown"
}

func selectedFamily() string {
	if k := currentKey(); k != nil {
		return k.Family()
	}
	return "emu"
}

// allKeySaveRoots 汇集所有钥匙的存档根（优先当前活跃钥匙，再补其余钥匙，自动去重）。
func allKeySaveRoots() []string {
	seen := map[string]bool{}
	var out []string
	add := func(roots []string) {
		for _, r := range roots {
			norm := strings.ToLower(strings.TrimSpace(r))
			if norm == "" || seen[norm] {
				continue
			}
			seen[norm] = true
			out = append(out, r)
		}
	}
	if k := currentKey(); k != nil {
		add(k.SaveRoots())
	}
	for _, k := range allKeys() {
		add(k.SaveRoots())
	}
	return out
}
