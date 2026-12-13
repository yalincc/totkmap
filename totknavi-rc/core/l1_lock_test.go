package main

import "testing"

// Debug #44：多链共识选链纯函数测试（不读内存）。
func TestPickConsensus(t *testing.T) {
	A := staticPtrChain{0x3A4E6E0, 0x50}  // 停更/瞬态链
	B1 := staticPtrChain{0x3A4EC80, 0x118} // 与 B2 同一堆对象
	B2 := staticPtrChain{0x3A4EC80, 0x178}
	C1 := staticPtrChain{0x3A4FC48, 0xF0}
	D := staticPtrChain{0x3A5E9A0, 0x150}

	live := [3]float32{-2630, 216, 146}
	stale := [3]float32{-2909, 549, 169}
	rd := func(c staticPtrChain, order int, heap uintptr, p [3]float32) l1ChainRead {
		return l1ChainRead{chain: c, order: order, heap: heap, pos: p}
	}

	t.Run("带旧坐标的链即使排第一也不被选中", func(t *testing.T) {
		reads := []l1ChainRead{
			rd(A, 0, 0x1000, stale),
			rd(C1, 3, 0x3000, live),
			rd(D, 5, 0x4000, live),
		}
		best, votes, ok := pickConsensus(reads, nil)
		if !ok || best.chain != C1 || votes != 2 {
			t.Fatalf("got %v votes=%d ok=%v, want C1 2票", best.chain, votes, ok)
		}
	})

	t.Run("同一对象多个字段只算 1 票", func(t *testing.T) {
		reads := []l1ChainRead{
			rd(B1, 1, 0x2000, stale),
			rd(B2, 2, 0x2000, stale),
			rd(C1, 3, 0x3000, live),
			rd(D, 5, 0x4000, live),
		}
		best, votes, _ := pickConsensus(reads, nil)
		if best.chain != C1 || votes != 2 {
			t.Fatalf("got %v votes=%d, want C1 2票（B1+B2 同对象仅 1 票）", best.chain, votes)
		}
	})

	t.Run("票数相同按配置单顺序", func(t *testing.T) {
		reads := []l1ChainRead{
			rd(B1, 1, 0x2000, stale),
			rd(C1, 3, 0x3000, live),
		}
		best, _, _ := pickConsensus(reads, nil)
		if best.chain != B1 {
			t.Fatalf("got %v, want B1", best.chain)
		}
	})

	t.Run("只剩一条合法链直接锁", func(t *testing.T) {
		best, votes, ok := pickConsensus([]l1ChainRead{rd(D, 5, 0x4000, live)}, nil)
		if !ok || best.chain != D || votes != 1 {
			t.Fatalf("got %v votes=%d ok=%v", best.chain, votes, ok)
		}
	})

	t.Run("无合法读数返回失败", func(t *testing.T) {
		if _, _, ok := pickConsensus(nil, nil); ok {
			t.Fatal("want !ok")
		}
	})

	t.Run("原地站立全部同组：降权后换组内下一条", func(t *testing.T) {
		reads := []l1ChainRead{
			rd(A, 0, 0x1000, live),
			rd(B1, 1, 0x2000, live),
			rd(C1, 3, 0x3000, live),
		}
		best, _, _ := pickConsensus(reads, map[staticPtrChain]int{A: 1})
		if best.chain != B1 {
			t.Fatalf("got %v, want B1", best.chain)
		}
		best, _, _ = pickConsensus(reads, map[staticPtrChain]int{A: 1, B1: 2})
		if best.chain != C1 {
			t.Fatalf("got %v, want C1", best.chain)
		}
	})

	t.Run("全部降权时最早降权的先回来（只排后不排除）", func(t *testing.T) {
		reads := []l1ChainRead{rd(A, 0, 0x1000, live), rd(B1, 1, 0x2000, live)}
		best, _, ok := pickConsensus(reads, map[staticPtrChain]int{A: 2, B1: 1})
		if !ok || best.chain != B1 {
			t.Fatalf("got %v ok=%v, want B1", best.chain, ok)
		}
	})

	t.Run("降权链单独成组不能靠顺序压过多数", func(t *testing.T) {
		reads := []l1ChainRead{
			rd(A, 0, 0x1000, stale),
			rd(D, 5, 0x4000, live),
		}
		best, _, _ := pickConsensus(reads, map[staticPtrChain]int{A: 1})
		if best.chain != D {
			t.Fatalf("got %v, want D", best.chain)
		}
	})
}

// 坐标校准快路径的筛选逻辑：只保留与填入坐标吻合的链再共识。
func TestPickConsensusCoordFilter(t *testing.T) {
	A := staticPtrChain{0x3A4E6E0, 0x50}
	C1 := staticPtrChain{0x3A4FC48, 0xF0}
	hud := [3]float32{-2630, 216, 146}
	reads := []l1ChainRead{
		{chain: A, order: 0, heap: 0x1000, pos: [3]float32{-2909, 549, 169}},
		{chain: C1, order: 3, heap: 0x3000, pos: [3]float32{-2631, 217, 146}},
	}
	var near []l1ChainRead
	for _, r := range reads {
		if dist3(r.pos, hud) <= 3.5 {
			near = append(near, r)
		}
	}
	best, _, ok := pickConsensus(near, nil)
	if !ok || best.chain != C1 {
		t.Fatalf("got %v ok=%v, want C1", best.chain, ok)
	}
}
