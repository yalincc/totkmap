package main

import (
	"encoding/binary"
	"testing"
)

func TestChestSaveFlag(t *testing.T) {
	const guid = "0x34d6240de75d9897"
	const flag uint32 = 0xacaad605
	if murmur3_32("IsTreasureBoxOpen.3807270177123178647", 0) != flag {
		t.Fatal("unexpected flag hash")
	}
	m := map[string]string{"c_1361": guid}
	em := &exploreMap{Chests: m, All: map[string]map[string]string{"chests": m}}
	for _, tc := range []struct {
		value uint32
		guid  bool
		want  int
	}{{0, false, 0}, {1, false, 1}, {0, true, 1}, {1, true, 1}, {2, false, 0}} {
		p := &parsedSave{OffByHash: map[uint32]int{flag: 0}, Data: make([]byte, 4)}
		binary.LittleEndian.PutUint32(p.Data, tc.value)
		if tc.guid {
			p.Guids = []string{guid}
		}
		ids, _ := buildDoneIds(p, em)
		count := progressCounts(p, nil, em)["宝箱"]
		if len(ids) != tc.want || count.Done != tc.want || count.Total != 1 {
			t.Fatalf("value=%d guid=%v: ids=%v count=%+v", tc.value, tc.guid, ids, count)
		}
	}
}
