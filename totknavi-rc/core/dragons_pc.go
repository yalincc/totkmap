// dragons_pc.go — PC 重编译版（TotK-Recomp）四条龙实时坐标只读采集。
//
// 实机逆向确认（2026-12-21，PID 20532 / 重启 24704 双次验证）：
//   - 四条龙的位置直接写在 GameData 运行时哈希表的 Vec3 槽位中，无需寻找 Actor；
//   - 哈希锚点：(hash, idx) 组合在整块堆区唯一命中（hits=1）：
//       ELEC (费罗龙 Farosh) : hash=0x46172e30, idx=4
//       FIRE (奥尔龙 Dinraal): hash=0x15f90c21, idx=6
//       ICE  (聂尔龙 Naydra) : hash=0xf7acde09, idx=8
//       LIGHT(白龙 Light)    : hash=0x0a5af3ab, idx=10
//   - 默认已知锚点 0x184e495d8，坐标数组距锚点固定 +0x344，四条龙步长固定 +0x80；
//   - 坐标格式为 [X东, Y高度, Z北]（float32），与 app/data/dragon_paths_rom.js 完全一致；
//   - 四条龙均以严格 5.00 m/s 沿轨道推进，菜单暂停时自动停表。

package main

import (
	"bytes"
	"encoding/binary"
	"fmt"
	"math"
	"net/http"
	"sync"
	"time"
)

const (
	dragonDefaultHashAnchor = uintptr(0x184e495d8)
	dragonPosFromHashOffset = uintptr(0x344)
	dragonPosStride         = uintptr(0x80)
	dragonDepthThreshold    = -80.0
	dragonScanLo            = uintptr(0x100000000)
	dragonScanHi            = uintptr(0x200000000)
	dragonScanCooldown      = 10 * time.Second
	dragonCacheTTL          = 500 * time.Millisecond
)

var (
	dragonPatElec = dragonPair(0x46172e30, 4)
	dragonPatFire = dragonPair(0x15f90c21, 6)
	dragonPatIce  = dragonPair(0xf7acde09, 8)
	dragonPatLght = dragonPair(0x0a5af3ab, 10)
)

func dragonPair(hash, idx uint32) []byte {
	b := make([]byte, 8)
	binary.LittleEndian.PutUint32(b[0:4], hash)
	binary.LittleEndian.PutUint32(b[4:8], idx)
	return b
}

type dragonInfo struct {
	ID   string  `json:"id"`
	Name string  `json:"name"`
	X    float64 `json:"x"`    // X 东（地图横坐标）
	Y    float64 `json:"y"`    // Z 北（地图纵坐标，Leaflet latlng=[y,x]）
	Z    float64 `json:"z"`    // Y 高度（米，负=地底）
	Zone string  `json:"zone"` // surface / depths / sky
}

var dragonMeta = []struct {
	id   string
	name string
	sky  bool
}{
	{id: "farosh", name: "费罗龙"},
	{id: "dinraal", name: "奥尔龙"},
	{id: "naydra", name: "聂尔龙"},
	{id: "light", name: "白龙", sky: true},
}

type dragonTracker struct {
	mu          sync.Mutex
	activeH     uintptr
	activePID   uint32
	pid         uint32
	hashAnchor  uintptr
	lastScan    time.Time
	lastRead    time.Time
	lastPayload []dragonInfo
	lastOK      bool
	lastErr     string
}

var gDragonTracker dragonTracker

func setActiveDragonPlatform(h uintptr, pid uint32) {
	gDragonTracker.mu.Lock()
	gDragonTracker.activeH = h
	gDragonTracker.activePID = pid
	gDragonTracker.mu.Unlock()
}

func checkDragonAnchor(h uintptr, anchor uintptr) bool {
	win := readMem(h, anchor, 0x200)
	if len(win) < 0x1c0 {
		return false
	}
	return bytes.Equal(win[0:8], dragonPatElec) &&
		bytes.Contains(win, dragonPatFire) &&
		bytes.Contains(win, dragonPatIce) &&
		bytes.Contains(win, dragonPatLght)
}

func scanDragonAnchor(h uintptr) uintptr {
	const chunkSz = 16 * 1024 * 1024
	addr := dragonScanLo
	var mbi MemoryBasicInformation

	for addr < dragonScanHi {
		if virtualQueryEx(h, addr, &mbi) == 0 {
			break
		}
		base := mbi.BaseAddress
		size := mbi.RegionSize
		if base >= dragonScanHi || size == 0 {
			break
		}
		// 仅扫描已提交、非保护、可读写的私有/映射堆区
		rw := (mbi.Protect&0x04) != 0 || (mbi.Protect&0x40) != 0 // PAGE_READWRITE / PAGE_EXECUTE_READWRITE
		if mbi.State == memCommit && (mbi.Protect&pageGuard) == 0 && rw {
			for off := uintptr(0); off < size; off += chunkSz {
				toRead := int(min(uintptr(chunkSz), size-off))
				data := readMem(h, base+off, toRead)
				if len(data) < 8 {
					continue
				}
				searchFrom := 0
				for {
					idx := bytes.Index(data[searchFrom:], dragonPatElec)
					if idx < 0 {
						break
					}
					hitAddr := base + off + uintptr(searchFrom+idx)
					if checkDragonAnchor(h, hitAddr) {
						return hitAddr
					}
					searchFrom += idx + 8
					if searchFrom >= len(data) {
						break
					}
				}
			}
		}
		next := base + size
		if next <= addr {
			break
		}
		addr = next
	}
	return 0
}

func validDragonVec3(x, yh, z float32) bool {
	if math.IsNaN(float64(x)) || math.IsNaN(float64(yh)) || math.IsNaN(float64(z)) ||
		math.IsInf(float64(x), 0) || math.IsInf(float64(yh), 0) || math.IsInf(float64(z), 0) {
		return false
	}
	if x < -6000 || x > 6000 || z < -6000 || z > 6000 || yh < -1000 || yh > 3000 {
		return false
	}
	if x == 0 && yh == 0 && z == 0 {
		return false
	}
	return true
}

func (dt *dragonTracker) readNow() (bool, []dragonInfo, uint32, uintptr, string) {
	dt.mu.Lock()
	h := dt.activeH
	pid := dt.activePID
	dt.mu.Unlock()

	if h == 0 || !hLive(h) {
		p := currentPlatform()
		if p == nil || p.Handle() == 0 || !hLive(p.Handle()) {
			return false, nil, 0, 0, "game_not_running"
		}
		if p.Name() != "TotK-PC" {
			return false, nil, p.PID(), 0, "unsupported_platform"
		}
		h = p.Handle()
		pid = p.PID()
	}

	dt.mu.Lock()
	defer dt.mu.Unlock()

	if dt.pid != pid {
		dt.pid = pid
		dt.hashAnchor = 0
		dt.lastScan = time.Time{}
		dt.lastRead = time.Time{}
		dt.lastPayload = nil
		dt.lastOK = false
		dt.lastErr = ""
	}

	// 短缓存防多标签页/高频轮询重复读内存
	if !dt.lastRead.IsZero() && time.Since(dt.lastRead) < dragonCacheTTL {
		return dt.lastOK, dt.lastPayload, pid, dt.hashAnchor, dt.lastErr
	}

	// 1. 校验缓存锚点；无缓存时先尝试已知默认地址（毫秒级秒锁）
	if dt.hashAnchor == 0 || !checkDragonAnchor(h, dt.hashAnchor) {
		if checkDragonAnchor(h, dragonDefaultHashAnchor) {
			dt.hashAnchor = dragonDefaultHashAnchor
			logEvent("  [INFO] [dragon] 直读命中默认 GameData 锚点 0x%X (pid=%d)", dt.hashAnchor, pid)
		} else if time.Since(dt.lastScan) >= dragonScanCooldown {
			dt.lastScan = time.Now()
			t0 := time.Now()
			found := scanDragonAnchor(h)
			if found != 0 {
				dt.hashAnchor = found
				logEvent("  [INFO] [dragon] 指纹扫描锁定 GameData 锚点 0x%X (pid=%d, 耗时 %dms)", found, pid, time.Since(t0).Milliseconds())
			} else {
				dt.hashAnchor = 0
				dt.lastRead = time.Now()
				dt.lastOK = false
				dt.lastPayload = nil
				dt.lastErr = "dragon_anchor_not_found"
				return false, nil, pid, 0, dt.lastErr
			}
		} else {
			dt.lastRead = time.Now()
			dt.lastOK = false
			dt.lastPayload = nil
			dt.lastErr = "dragon_anchor_pending"
			return false, nil, pid, 0, dt.lastErr
		}
	}

	// 2. 读取四条龙坐标 [X东, Y高度, Z北]
	base := dt.hashAnchor + dragonPosFromHashOffset
	out := make([]dragonInfo, 0, len(dragonMeta))
	for i, m := range dragonMeta {
		raw := readMem(h, base+uintptr(i)*dragonPosStride, 12)
		if len(raw) < 12 {
			dt.hashAnchor = 0
			dt.lastRead = time.Now()
			dt.lastOK = false
			dt.lastPayload = nil
			dt.lastErr = "read_failed"
			return false, nil, pid, 0, dt.lastErr
		}
		x := math.Float32frombits(binary.LittleEndian.Uint32(raw[0:4]))
		yh := math.Float32frombits(binary.LittleEndian.Uint32(raw[4:8]))
		z := math.Float32frombits(binary.LittleEndian.Uint32(raw[8:12]))
		if !validDragonVec3(x, yh, z) {
			dt.lastRead = time.Now()
			dt.lastOK = false
			dt.lastPayload = nil
			dt.lastErr = "invalid_coords"
			return false, nil, pid, dt.hashAnchor, dt.lastErr
		}
		zone := "surface"
		if m.sky {
			zone = "sky"
		} else if float64(yh) < dragonDepthThreshold {
			zone = "depths"
		}
		out = append(out, dragonInfo{
			ID:   m.id,
			Name: m.name,
			X:    math.Round(float64(x)*10) / 10,
			Y:    math.Round(float64(z)*10) / 10,
			Z:    math.Round(float64(yh)*10) / 10,
			Zone: zone,
		})
	}

	dt.lastRead = time.Now()
	dt.lastOK = true
	dt.lastPayload = out
	dt.lastErr = ""
	return true, out, pid, dt.hashAnchor, ""
}

func (s *server) handleDragons(w http.ResponseWriter, r *http.Request) {
	ok, list, pid, anchor, errCode := gDragonTracker.readNow()
	payload := map[string]any{
		"ok":      ok,
		"dragons": list,
		"pid":     pid,
	}
	if anchor != 0 {
		payload["addr"] = fmt.Sprintf("0x%X", anchor+dragonPosFromHashOffset)
	}
	if errCode != "" {
		payload["err"] = errCode
	}
	writeJSON(w, payload)
}
