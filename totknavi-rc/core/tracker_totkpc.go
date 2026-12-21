// tracker_totkpc.go — TotK-Recomp PC 版定位追踪管道（实现统一 Tracker 接口）。
//
// 原样复用 tracker_pc_loop.go（L1 静态链 / 深扫 / 神庙 Hold）、camera_pc.go（sead::LookAtCamera）
// 与 profile_pc.go（L1 配置单自学习），仅负责生命周期与统一 state/lock 发布。

package main

import (
	"context"
	"sync"
	"time"
)

// pcStateBridge 兼容 tracker_pc_loop.go 中的 pstate 调用，转发至统一 lock / state / procPID。
type pcStateBridge struct {
	mu sync.Mutex
}

var pstate = &pcStateBridge{}

func (b *pcStateBridge) setGameStatus(running bool, pid uint32, addr uintptr) {
	b.mu.Lock()
	defer b.mu.Unlock()
	if running && pid != 0 {
		procPID = pid
	} else if !running {
		procPID = 0
	}
	lock.mu.Lock()
	lock.addr = addr
	lock.mu.Unlock()
}

func (b *pcStateBridge) bumpLock() {
	state.mu.Lock()
	state.locks++
	state.mu.Unlock()
}

func (b *pcStateBridge) bumpRescan() {
	state.mu.Lock()
	state.rescans++
	state.mu.Unlock()
}

type totkpcTracker struct {
	targetPID uint32
	mu        sync.Mutex
	cancel    context.CancelFunc
}

func newTotkPCTracker(pid uint32) Tracker {
	return &totkpcTracker{targetPID: pid}
}

func (t *totkpcTracker) Name() string { return "totkpc" }

func (t *totkpcTracker) Stop() {
	t.mu.Lock()
	c := t.cancel
	t.cancel = nil
	t.mu.Unlock()
	if c != nil {
		c()
	}
}

func (t *totkpcTracker) Rescan(req *RescanRequest) {
	if req != nil && req.Pos != nil {
		RequestSetCoords(*req.Pos)
		return
	}
	RequestRescan()
}

func (t *totkpcTracker) Start(parentCtx context.Context) {
	ctx, cancel := context.WithCancel(parentCtx)
	t.mu.Lock()
	t.cancel = cancel
	t.mu.Unlock()
	defer cancel()

	plat := &totkpcPlatform{}
	defer func() {
		setActiveDragonPlatform(0, 0)
		if h := plat.Handle(); h != 0 {
			closeHandle(h)
		}
		pcCam.reset()
	}()

	for {
		if ctx.Err() != nil {
			return
		}
		if !plat.Attach() {
			goUnlocked("waiting totkpc process")
			select {
			case <-ctx.Done():
				return
			case <-time.After(1 * time.Second):
				continue
			}
		}

		procPID = plat.PID()
		setActiveDragonPlatform(plat.Handle(), plat.PID())
		mainBase := plat.MainBase()
		var anchor *[3]float32
		if anchors := readAnchors(plat); len(anchors) > 0 {
			pos := anchors[0].Pos
			anchor = &pos
		}

		onTick := func(pos [3]float32, heading float32, hasHeading bool, verified bool, source string) {
			if source == "disconnected" || source == "no-anchor" || (pos[0] == 0 && pos[1] == 0 && pos[2] == 0 && !verified) {
				state.mu.Lock()
				state.ok = false
				state.source = source
				state.verified = false
				state.mu.Unlock()
				return
			}
			gx, gy, gz := pos[0], pos[1], pos[2]
			layer := layerOf(gx, gy, gz)
			camAng, hasCam := pcCam.sample(plat.Handle(), plat.PID(), mainBase, pos)

			state.mu.Lock()
			state.ok = true
			state.gx, state.gy, state.gz = gx, gy, gz
			state.mx, state.my = -gy, gx
			state.heading, state.hasHeading = heading, hasHeading
			state.camFacing, state.hasCamFacing = camAng, hasCam
			state.layer = layer
			state.age = 0
			state.verified = verified
			state.copies = 1
			state.source = source
			state.mu.Unlock()

			lock.mu.Lock()
			lock.verified = verified
			lock.copies = 1
			lock.source = source
			lock.mu.Unlock()
		}

		runTracker(ctx, plat, plat, anchor, 0, onTick)
		pcCam.reset()
		if ctx.Err() != nil {
			return
		}
		select {
		case <-ctx.Done():
			return
		case <-time.After(1 * time.Second):
		}
	}
}
