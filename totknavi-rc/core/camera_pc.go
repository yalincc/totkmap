// camera_pc.go — TotK-Recomp PC 版相机视野朝向（camFacing）独立追踪器。
//
// 原理（对齐 L1 一锁终生原则）：
//   在主模块静态区（mainBase + 0..128MB）异步扫描指向 sead::LookAtCamera 对象的指针槽：
//     [+0x00] mPos (X, Y_up, Z_south) : 相机世界坐标（距林克 1.2m ~ 22m）
//     [+0x0C] mAt  (X, Y_up, Z_south) : 镜头注视点（距林克 <= 4.5m）
//     [+0x18] mUp  (ux, uy, uz)       : 上方向单位向量（仅初扫识别用）
//   锁定后本局永不掉锁、永不重扫（仅进程切换/退出时重置）：
//     每拍只读 1 次静态指针 + 24 字节 (mPos/mAt) 算罗盘角；
//     遇到大俯仰角、垂直正下方俯视或过图瞬态空指针时原地 hold 上一帧角度。

package main

import (
	"encoding/binary"
	"math"
	"sync"
	"time"
)

type pcCamTracker struct {
	mu       sync.Mutex
	pid      uint32
	mainBase uintptr
	slotOff  uintptr
	posOff   uintptr
	locked   bool
	scanning bool
	lastScan time.Time
	lastDeg  float32
	hasLast  bool
}

var pcCam = &pcCamTracker{}

func (c *pcCamTracker) reset() {
	c.mu.Lock()
	c.resetLocked()
	c.mu.Unlock()
}

func (c *pcCamTracker) resetLocked() {
	c.slotOff = 0
	c.posOff = 0
	c.locked = false
	c.lastDeg = 0
	c.hasLast = false
}

func readF32LE(b []byte, off int) float32 {
	return math.Float32frombits(binary.LittleEndian.Uint32(b[off:]))
}

func dist3F32(ax, ay, az, bx, by, bz float32) float64 {
	dx, dy, dz := float64(ax-bx), float64(ay-by), float64(az-bz)
	return math.Sqrt(dx*dx + dy*dy + dz*dz)
}

func lookAtValid(buf []byte, off int) (cx, cy, cz, ax, ay, az float32, ok bool) {
	if off < 0 || off+36 > len(buf) {
		return 0, 0, 0, 0, 0, 0, false
	}
	ux, uy, uz := readF32LE(buf, off+24), readF32LE(buf, off+28), readF32LE(buf, off+32)
	if math.IsNaN(float64(uy)) || uy < 0.80 || uy > 1.02 || math.Abs(float64(ux)) > 0.6 || math.Abs(float64(uz)) > 0.6 {
		return 0, 0, 0, 0, 0, 0, false
	}
	uLen := math.Sqrt(float64(ux*ux + uy*uy + uz*uz))
	if math.Abs(uLen-1.0) > 0.04 {
		return 0, 0, 0, 0, 0, 0, false
	}
	cx, cy, cz = readF32LE(buf, off), readF32LE(buf, off+4), readF32LE(buf, off+8)
	ax, ay, az = readF32LE(buf, off+12), readF32LE(buf, off+16), readF32LE(buf, off+20)
	if !pcPtkCoordOK(cx, cy, cz) || !pcPtkCoordOK(ax, ay, az) {
		return 0, 0, 0, 0, 0, 0, false
	}
	return cx, cy, cz, ax, ay, az, true
}

// isLookAtCameraAt 判断 buf[off..] 是否为 sead::LookAtCamera 的 mPos 或 mAt 字段，
// 供 L1 校准反推与读链防呆统一排除相机对象。
func isLookAtCameraAt(buf []byte, off int) bool {
	if _, _, _, _, _, _, ok := lookAtValid(buf, off); ok {
		return true
	}
	if off >= 12 {
		if _, _, _, _, _, _, ok := lookAtValid(buf, off-12); ok {
			return true
		}
	}
	return false
}

// camDegFromPosAt 从 24 字节 (mPos + mAt) 计算相机看向罗盘角（北=0°、东=90° 顺时针）。
// 锁后直读专用：不校验 mUp 俯仰角，避免大仰俯角或快速甩镜头误判失效。
func camDegFromPosAt(buf []byte) (float32, bool) {
	if len(buf) < 24 {
		return 0, false
	}
	cx, cz := readF32LE(buf, 0), readF32LE(buf, 8)
	ax, az := readF32LE(buf, 12), readF32LE(buf, 20)
	if math.IsNaN(float64(cx)) || math.IsInf(float64(cx), 0) ||
		math.IsNaN(float64(cz)) || math.IsInf(float64(cz), 0) ||
		math.IsNaN(float64(ax)) || math.IsInf(float64(ax), 0) ||
		math.IsNaN(float64(az)) || math.IsInf(float64(az), 0) {
		return 0, false
	}
	dE := float64(ax - cx)
	dN := float64(cz - az) // 内存 Z 北负南正 → 北向增量 = -(az - cz)
	if dE*dE+dN*dN < 0.01 {
		return 0, false
	}
	deg := math.Mod(math.Atan2(dE, dN)*180.0/math.Pi+360.0, 360.0)
	return float32(math.Round(deg*10) / 10), true
}

func resolveCamSlot(h uintptr, mainBase uintptr, playerMem [3]float32) (uintptr, uintptr, bool) {
	if h == 0 || mainBase == 0 {
		return 0, 0, false
	}
	const mainSpan = uintptr(0x8000000)
	guestOff := totkPCMainOffsetForBase(mainBase)
	refs := make(map[uintptr]uintptr, 1<<15)
	addr := mainBase
	for addr < mainBase+mainSpan {
		var mbi MemoryBasicInformation
		if virtualQueryEx(h, addr, &mbi) == 0 {
			break
		}
		if mbi.State == memCommit && mbi.Protect&0x01 == 0 && mbi.Protect&pageGuard == 0 && mbi.Protect&0xCC != 0 {
			sz := mbi.RegionSize
			if mbi.BaseAddress+sz > mainBase+mainSpan {
				sz = mainBase + mainSpan - mbi.BaseAddress
			}
			for off := uintptr(0); off < sz; off += 1 << 20 {
				n := 1 << 20
				if off+uintptr(n) > sz {
					n = int(sz - off)
				}
				buf := readMem(h, mbi.BaseAddress+off, n)
				if len(buf) < 8 {
					continue
				}
				for i := 0; i+8 <= len(buf); i += 8 {
					v := uintptr(binary.LittleEndian.Uint64(buf[i:]))
					if v >= 0x100000000 && v < 0x8000000000 && v%8 == 0 {
						hostV := v
						if guestOff != 0 && hostV < guestOff {
							hostV += guestOff
						}
						if _, exists := refs[hostV]; !exists {
							refs[hostV] = mbi.BaseAddress + off + uintptr(i) - mainBase
						}
					}
				}
			}
		}
		nxt := mbi.BaseAddress + mbi.RegionSize
		if nxt <= addr {
			break
		}
		addr = nxt
	}

	px, py, pz := playerMem[0], playerMem[1], playerMem[2]
	var bestSlot, bestOff uintptr
	bestScore := math.MaxFloat64
	found := false

	for obj, sOff := range refs {
		buf := readMem(h, obj, 0x800)
		if len(buf) < 36 {
			continue
		}
		for off := 0; off+36 <= len(buf); off += 4 {
			cx, cy, cz, ax, ay, az, ok := lookAtValid(buf, off)
			if !ok {
				continue
			}
			dCam := dist3F32(cx, cy, cz, px, py, pz)
			dAt := dist3F32(ax, ay, az, px, py, pz)
			if dCam >= 1.2 && dCam <= 22.0 && dAt <= 4.5 {
				// 优先选偏移小、at 最贴近玩家躯干的静态槽
				score := dAt + float64(off)*0.0005
				if score < bestScore {
					bestScore = score
					bestSlot = sOff
					bestOff = uintptr(off)
					found = true
				}
				break
			}
		}
	}
	if !found {
		return 0, 0, false
	}
	return bestSlot, bestOff, true
}

// sample 读取相机视野罗盘角（北=0°、东=90° 顺时针）。
// 初次未锁定时在后台异步扫描（不阻塞 50ms 坐标推送）；
// 一旦锁定，本局游戏内绝不掉锁重扫，瞬态空指针/过图/正下方俯视原地 hold 上一帧角度。
func (c *pcCamTracker) sample(h uintptr, pid uint32, mainBase uintptr, hudPos [3]float32) (float32, bool) {
	if h == 0 || pid == 0 || mainBase == 0 {
		return 0, false
	}
	// HUD (gx, gy, gz) → 内存序 (X, Z_stored=gz+elevBias, Y_north=-gy)
	playerMem := [3]float32{hudPos[0], hudPos[2] + elevBias, -hudPos[1]}

	c.mu.Lock()
	if c.pid != pid || c.mainBase != mainBase {
		c.pid = pid
		c.mainBase = mainBase
		c.resetLocked()
	}
	if !c.locked {
		if !c.scanning && time.Since(c.lastScan) >= 3*time.Second {
			c.scanning = true
			c.lastScan = time.Now()
			go func(h uintptr, pid uint32, mainBase uintptr, pMem [3]float32) {
				slotOff, posOff, ok := resolveCamSlot(h, mainBase, pMem)
				c.mu.Lock()
				c.scanning = false
				if ok && c.pid == pid && c.mainBase == mainBase && !c.locked {
					c.slotOff = slotOff
					c.posOff = posOff
					c.locked = true
					logEvent("  [OK] 相机视野已锁定：main+0x%X +0x%X（一锁终生）", slotOff, posOff)
				}
				c.mu.Unlock()
			}(h, pid, mainBase, playerMem)
		}
		c.mu.Unlock()
		return 0, false
	}
	slotOff, posOff := c.slotOff, c.posOff
	lastDeg, hasLast := c.lastDeg, c.hasLast
	c.mu.Unlock()

	pbuf := readMem(h, mainBase+slotOff, 8)
	if len(pbuf) < 8 {
		return lastDeg, hasLast
	}
	obj := uintptr(binary.LittleEndian.Uint64(pbuf))
	if obj < 0x100000000 || obj >= 0x8000000000 {
		return lastDeg, hasLast
	}
	if guestOff := totkPCMainOffsetForBase(mainBase); guestOff != 0 && obj < guestOff {
		obj += guestOff
	}
	buf := readMem(h, obj+posOff, 24)
	deg, ok := camDegFromPosAt(buf)
	if !ok {
		return lastDeg, hasLast
	}
	c.mu.Lock()
	if c.pid == pid && c.mainBase == mainBase && c.locked {
		c.lastDeg = deg
		c.hasLast = true
	}
	c.mu.Unlock()
	return deg, true
}
