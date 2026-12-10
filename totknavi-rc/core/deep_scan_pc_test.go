package main

import (
	"encoding/binary"
	"math"
	"testing"
)

func putF32(b []byte, off int, v float32) {
	binary.LittleEndian.PutUint32(b[off:], math.Float32bits(v))
}

func TestMatchCoordOffsets(t *testing.T) {
	// 目标 HUD 坐标 (-2573.7, 3352.1, 243.1) -> 内存序 (-2573.7, 348.1, -3352.1)
	targetHud := [3]float32{-2573.7, 3352.1, 243.1}
	memX := float32(-2573.7)
	memZs := float32(243.1) + elevBias
	memYn := float32(-3352.1)

	t.Run("actor offset preferred over 28B ring offset", func(t *testing.T) {
		buf := make([]byte, 0x100)
		// 0x10: 非 28B 队列的 Actor 坐标槽
		putF32(buf, 0x10, memX)
		putF32(buf, 0x14, memZs)
		putF32(buf, 0x18, memYn)

		// 0x80 & 0x80+28: 模拟 2 帧连续 28B 队列（含单位四元数 w=1）
		for _, base := range []int{0x80, 0x80 + ptkRing28Stride} {
			putF32(buf, base, memX)
			putF32(buf, base+4, memZs)
			putF32(buf, base+8, memYn)
			putF32(buf, base+24, 1.0)
		}

		actorOffs, ringOffs := matchCoordOffsets(buf, targetHud, 0.5)
		if len(actorOffs) != 1 || actorOffs[0] != 0x10 {
			t.Fatalf("actorOffs = %v, want [0x10]", actorOffs)
		}
		if len(ringOffs) == 0 {
			t.Fatalf("expected 28B ringOffs to be captured as fallback")
		}
	})

	t.Run("far coordinate rejected", func(t *testing.T) {
		buf := make([]byte, 0x40)
		putF32(buf, 0x10, memX+2.0)
		putF32(buf, 0x14, memZs)
		putF32(buf, 0x18, memYn)

		actorOffs, ringOffs := matchCoordOffsets(buf, targetHud, 0.5)
		if len(actorOffs) != 0 || len(ringOffs) != 0 {
			t.Fatalf("expected no match, got actor=%v ring=%v", actorOffs, ringOffs)
		}
	})

	t.Run("sead LookAtCamera mPos and mAt excluded", func(t *testing.T) {
		buf := make([]byte, 0x80)
		// 0x10: mPos (相机位置，距目标 2m)
		putF32(buf, 0x10, memX+2.0)
		putF32(buf, 0x14, memZs+1.0)
		putF32(buf, 0x18, memYn)
		// 0x1C: mAt (注视点，贴近林克)
		putF32(buf, 0x1C, memX)
		putF32(buf, 0x20, memZs)
		putF32(buf, 0x24, memYn)
		// 0x28: mUp (单位上向量 0, 1, 0)
		putF32(buf, 0x28, 0.0)
		putF32(buf, 0x2C, 1.0)
		putF32(buf, 0x30, 0.0)

		actorOffs, ringOffs := matchCoordOffsets(buf, targetHud, 3.5)
		if len(actorOffs) != 0 || len(ringOffs) != 0 {
			t.Fatalf("expected LookAtCamera mPos/mAt excluded, got actor=%v ring=%v", actorOffs, ringOffs)
		}
	})
}

func TestCamDegFromPosAt(t *testing.T) {
	// 相机在南侧 (0, 200, 10) 看向北侧 (0, 100, 0)，即便极大俯仰角仍稳定输出 0°（正北）
	buf := make([]byte, 24)
	putF32(buf, 0, 0)
	putF32(buf, 4, 200)
	putF32(buf, 8, 10)
	putF32(buf, 12, 0)
	putF32(buf, 16, 100)
	putF32(buf, 20, 0)

	deg, ok := camDegFromPosAt(buf)
	if !ok || deg != 0 {
		t.Fatalf("got deg=%.1f ok=%v, want 0.0 true", deg, ok)
	}

	// 垂直正下方俯视 (dE=0, dN=0) 应返回 false 由调用方 hold 上一帧
	putF32(buf, 8, 0)
	if _, ok := camDegFromPosAt(buf); ok {
		t.Fatalf("expected ok=false when looking straight down")
	}
}

func TestIsSuspiciousCameraRingProfile(t *testing.T) {
	// 真实社区脏配置 local-290mb-121c3000.json 特征
	dirty := []StaticChainEntry{
		{PtrOffset: "0x3A59D58", StructOffset: "0x184"},
		{PtrOffset: "0x3AD9420", StructOffset: "0x1E8"},
		{PtrOffset: "0x3AD9470", StructOffset: "0x1B0"},
		{PtrOffset: "0x3AD94C0", StructOffset: "0x178"},
	}
	if !isSuspiciousCameraRingProfile(dirty) {
		t.Fatalf("expected dirty camera ring profile to be flagged")
	}

	// 官方 1.4.3 通用链不应误报
	if isSuspiciousCameraRingProfile(builtinProfiles[1].StaticChains) {
		t.Fatalf("official 1.4.3 builtin profile falsely flagged")
	}
	if isSuspiciousCameraRingProfile(builtinProfiles[0].StaticChains) {
		t.Fatalf("official 1.2.1 builtin profile falsely flagged")
	}
	// 旧版高危相机链必须被拦截
	if !isBlockedCameraChain(StaticChainEntry{PtrOffset: "0x4697AF8", StructOffset: "0x98"}) {
		t.Fatalf("expected 1.2.1 camera chain 0x4697AF8+0x98 to be blocked")
	}
	if !isBlockedCameraChain(StaticChainEntry{PtrOffset: "0x3A4CF60", StructOffset: "0x98"}) {
		t.Fatalf("expected 1.4.3 camera chain 0x3A4CF60+0x98 to be blocked")
	}
	if isBlockedCameraChain(StaticChainEntry{PtrOffset: "0x3A4E6E0", StructOffset: "0x50"}) {
		t.Fatalf("official 1.4.3 chain 0x3A4E6E0+0x50 falsely blocked")
	}
}

func TestActiveStaticChainsFallbackIncludesAllBuiltins(t *testing.T) {
	p := builtinProfiles[0]
	setActiveProfileState(&p, false, false)
	defer setActiveProfileState(&p, true, false)

	chains := activeStaticChains()
	var has121, has143 bool
	for _, c := range chains {
		if c.ptrOffset == 0x4726008 && c.structOffset == 0x10 {
			has121 = true
		}
		if c.ptrOffset == 0x3A4E6E0 && c.structOffset == 0x50 {
			has143 = true
		}
	}
	if !has121 || !has143 {
		t.Fatalf("fallback chains missing builtin versions: has121=%v has143=%v (total=%d)", has121, has143, len(chains))
	}
}

func TestSelectProfileByID(t *testing.T) {
	items := listAvailableProfiles()
	if len(items) < 2 {
		t.Fatalf("expected at least 2 builtin profiles, got %d", len(items))
	}
	p, ok := selectProfileByID("profile-2-143")
	if !ok || p == nil || p.GameVersion != "1.4.3" || !isActiveProfileForced() {
		t.Fatalf("selectProfileByID(1.4.3) failed: ok=%v prof=%v forced=%v", ok, p, isActiveProfileForced())
	}
	pAuto, ok := selectProfileByID("auto")
	if !ok || pAuto == nil || isActiveProfileForced() {
		t.Fatalf("selectProfileByID(auto) failed: ok=%v forced=%v", ok, isActiveProfileForced())
	}
}
