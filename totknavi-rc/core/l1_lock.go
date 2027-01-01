// l1_lock.go — PC 版 L1 静态链「锁死定位 + 手动校准」。
//
// 原则（Debug #44）：
//   - 只在需要锁定时选链（开始定位 / 当前链读失败 / 手动重新探测 / 坐标校准），
//     选法为「多链共识」：合法读数按坐标分组（≤1m 同组），按指向的堆对象去重计票，取票数最多的组。
//   - 锁定后每拍只读这一条链，不做任何运行时校对；读失败（为空/越界）才自动重新选链，
//     选不到则保持原锁（过图黑屏结束后继续读同一条）。
//   - 手动「重新探测」= 用户判定当前链错误：把它降到选链顺序最后（仅本次定位会话内有效，不写配置单）。
//   - 「校准适配」填坐标时，先在配置单链里找与坐标吻合的组直接锁定，免走动。
package main

import (
	"encoding/binary"
	"fmt"
	"math"
	"sort"
	"sync/atomic"
)

// l1ResetReq 切换配置单时由 HTTP 线程置位，追踪 goroutine 在下次重新探测时消费（只重新选链，不降权）。
var l1ResetReq atomic.Bool

// l1GroupDist 同一坐标组的距离阈值（米）。
const l1GroupDist = 1.0

// l1ChainRead 一条 L1 链的单次读数。
type l1ChainRead struct {
	chain staticPtrChain
	order int     // 配置单内顺序
	heap  uintptr // 链指向的堆对象（计票去重键）
	addr  uintptr
	pos   [3]float32 // HUD 序
}

// pickConsensus 纯函数：多链共识选链。
//   - 合法读数按坐标分组（与组首读数距离 ≤ l1GroupDist）；
//   - 组票数 = 组内「未降权」链指向的不同堆对象数（同一对象的多个字段只算 1 票）；
//   - 票数相同按组内最优排序键比较；组代表 = 组内排序键最小者；
//   - 排序键 = (降权序号, 配置单顺序)，未降权为 0；最近被降权的排最后。
func pickConsensus(reads []l1ChainRead, demoted map[staticPtrChain]int) (best l1ChainRead, votes int, ok bool) {
	if len(reads) == 0 {
		return best, 0, false
	}
	less := func(a, b l1ChainRead) bool {
		da, db := demoted[a.chain], demoted[b.chain]
		if da != db {
			return da < db
		}
		return a.order < b.order
	}
	sorted := append([]l1ChainRead(nil), reads...)
	sort.SliceStable(sorted, func(i, j int) bool { return less(sorted[i], sorted[j]) })

	type group struct {
		rep   l1ChainRead
		heaps map[uintptr]bool
	}
	var groups []*group
	for _, r := range sorted {
		var g *group
		for _, x := range groups {
			if dist3(x.rep.pos, r.pos) <= l1GroupDist {
				g = x
				break
			}
		}
		if g == nil {
			g = &group{rep: r, heaps: map[uintptr]bool{}}
			groups = append(groups, g)
		}
		if demoted[r.chain] == 0 {
			g.heaps[r.heap] = true
		}
	}
	var bestG *group
	for _, g := range groups {
		if bestG == nil || len(g.heaps) > len(bestG.heaps) ||
			(len(g.heaps) == len(bestG.heaps) && less(g.rep, bestG.rep)) {
			bestG = g
		}
	}
	return bestG.rep, len(bestG.heaps), true
}

// l1 锁定状态（仅追踪 goroutine 访问）。
var (
	l1Locked     staticPtrChain
	l1HasLock    bool
	l1Demoted    = map[staticPtrChain]int{}
	l1DemoteSeq  int
	l1LastVotes  int
)

// l1ResetLock 清空锁定与降权（新定位会话 / 切换配置单 / 校准生成新配置时调用）。
func l1ResetLock() {
	l1HasLock = false
	l1Demoted = map[staticPtrChain]int{}
	l1DemoteSeq = 0
	l1LastVotes = 0
}

func chainTag(c staticPtrChain) string {
	return fmt.Sprintf("0x%X+0x%X", c.ptrOffset, c.structOffset)
}

// readChainRaw 读单条链（含相机防呆与坐标合法性检查）。
func readChainRaw(h, mainBase uintptr, chain staticPtrChain, order int) (l1ChainRead, bool) {
	r := l1ChainRead{chain: chain, order: order}
	pBytes := readMem(h, mainBase+chain.ptrOffset, 8)
	if len(pBytes) < 8 {
		return r, false
	}
	heapPtr := uintptr(binary.LittleEndian.Uint64(pBytes))
	if heapPtr == 0 || heapPtr < 0x100000000 {
		return r, false
	}
	// Longshot / TotK NS2E：静态区存放的是 guest VA，读取前需叠加 0x100000000000。
	if guestOff := totkPCMainOffsetForBase(mainBase); guestOff != 0 && heapPtr < guestOff {
		heapPtr += guestOff
	}
	addr := heapPtr + chain.structOffset
	// 防呆：若目标偏移处为 sead::LookAtCamera (mPos/mAt + mUp)，直接跳过
	if addr >= 12 {
		if probe := readMem(h, addr-12, 48); len(probe) == 48 && isLookAtCameraAt(probe, 12) {
			return r, false
		}
	}
	cBytes := readMem(h, addr, 12)
	if len(cBytes) < 12 {
		return r, false
	}
	x := math.Float32frombits(binary.LittleEndian.Uint32(cBytes[0:]))
	zs := math.Float32frombits(binary.LittleEndian.Uint32(cBytes[4:]))
	yn := math.Float32frombits(binary.LittleEndian.Uint32(cBytes[8:]))
	if !pcPtkCoordOK(x, zs, yn) {
		return r, false
	}
	r.heap, r.addr = heapPtr, addr
	r.pos = [3]float32{x, -yn, zs - elevBias}
	return r, true
}

// readAllChains 读取当前配置单的全部链的合法读数。
func readAllChains(h, mainBase uintptr) []l1ChainRead {
	var out []l1ChainRead
	for i, c := range activeStaticChains() {
		if r, ok := readChainRaw(h, mainBase, c, i); ok {
			out = append(out, r)
		}
	}
	return out
}

func l1Commit(r l1ChainRead, votes int) {
	l1Locked, l1HasLock, l1LastVotes = r.chain, true, votes
	lastStaticChainTag = chainTag(r.chain)
}

// l1Relock 多链共识选链并锁定；无合法读数时保持原锁不变。
func l1Relock(h, mainBase uintptr) (l1ChainRead, bool) {
	best, votes, ok := pickConsensus(readAllChains(h, mainBase), l1Demoted)
	if !ok {
		return best, false
	}
	if l1HasLock && best.chain != l1Locked {
		logEvent("  [INFO] L1 链 %s 读取失效，已按共识重新锁定 %s（%d 票）", chainTag(l1Locked), chainTag(best.chain), votes)
	}
	l1Commit(best, votes)
	return best, true
}

// l1DemoteAndRelock 手动重新探测：当前链降到最后，再按共识重新选链。
func l1DemoteAndRelock(h, mainBase uintptr) (l1ChainRead, bool) {
	if l1HasLock {
		l1DemoteSeq++
		l1Demoted[l1Locked] = l1DemoteSeq
		l1HasLock = false
	}
	return l1Relock(h, mainBase)
}

// l1LockEntry 校准走动确认后直接锁死指定链（新配置单已生效，清空降权）。
func l1LockEntry(e StaticChainEntry) {
	l1ResetLock()
	po, ok1 := parseHexPtr(e.PtrOffset)
	so, ok2 := parseHexPtr(e.StructOffset)
	if ok1 && ok2 {
		l1Locked, l1HasLock = staticPtrChain{ptrOffset: po, structOffset: so}, true
		lastStaticChainTag = chainTag(l1Locked)
	}
}

// l1LockByCoord 坐标校准快路径：在配置单链中找与 hud 吻合（≤tol）的组直接锁定。
func l1LockByCoord(h, mainBase uintptr, hud [3]float32, tol float32) (l1ChainRead, bool) {
	var near []l1ChainRead
	for _, r := range readAllChains(h, mainBase) {
		if dist3(r.pos, hud) <= tol {
			near = append(near, r)
		}
	}
	best, votes, ok := pickConsensus(near, nil)
	if !ok {
		return best, false
	}
	l1Commit(best, votes)
	return best, true
}
