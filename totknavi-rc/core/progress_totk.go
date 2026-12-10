// progress_totk.go — TOTK progress.sav 解析 → /progress（doneIds + counts）。
//
// 与前端 js/save-parser.js + 服务端 live-python/server.py 逐字段同口径：
//   - 版本表 / HASH_TABLE_END(0x03c800) / 0xa3db7114 哨兵 / GUID 表；
//   - murmur3 x86 32-bit（'Clear'/'Open' 等字符串 hash，与 murmurHash3.x86.hash32 一致）；
//   - 参考表 data/totk_save_hashes.js（CompletismHashes）与 data/explore_save_map.js；
//   - /progress: {ok, version, save, doneIds, mapped, counts, mtime}；gen = save:seconds(mtime)。

package main

import (
	"encoding/binary"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
)

const (
	hashTableEnd    = 0x03c800
	guidSentinel    = 0xa3db7114
	progressCacheS  = 10.0 // 节流防抖：10 秒内重复请求复用内存缓存，避免高频碰磁盘
)

var saveGameVersions = []struct {
	Header, Meta uint32
	Size         int
	Version      string
}{
	{0x0046c3c8, 0x0003c050, 2307552, "v1.0"},
	{0x0047e0f4, 0x0003c088, 2307656, "v1.1.x/v1.2.x"},
	{0x0049e946, 0x0003c138, 2307856, "v1.4.x"},
}

type parsedSave struct {
	Ok          bool
	Version     string
	Error       string
	OffByHash   map[uint32]int    // hash -> 字节偏移（数据表定位）
	Guids       []string
	PouchArmors  []string          // 背包内全部防具 Actor 键名（含 0~4 星强化形态）
	PouchFabrics []string          // 背包内全部滑翔伞布料 Actor 键名（Obj_SubstituteCloth_*）
	Data        []byte
}

// findLatestProgress 返回 (mtime_sec, path)：按平台存档根优先级，每个根内
// 优先按同槽 caption.sav 内置的游戏真实存档时间降序（免疫 save-tx 启动复制假 mtime），
// 无 caption.sav 时回退到 progress.sav 文件 mtime；同刻写入时优先 slot_00。
func findLatestProgress() (float64, string) {
	type cand struct {
		saveTs int64   // 排序基准：caption.sav 内置真实存档时间（UnixNano），缺省回退文件 mtime
		mt     float64 // 文件 mtime（秒），用于变更检测与 X-Save-Mtime
		path   string
	}
	roots := allKeySaveRoots()
	if len(roots) == 0 {
		if p := currentPlatform(); p != nil {
			roots = p.SaveRoots()
		}
	}
	for _, root := range roots {
		var rc []cand
		for _, p := range findTotkSaveFiles(root) {
			if !strings.HasSuffix(strings.ToLower(p), "progress.sav") {
				continue
			}
			fi, err := os.Stat(p)
			if err != nil {
				continue
			}
			fsNano := fi.ModTime().UnixNano()
			saveTs := fsNano
			if st, ok := readCaptionSaveTimeFile(filepath.Join(filepath.Dir(p), "caption.sav")); ok {
				saveTs = st.UnixNano()
			}
			rc = append(rc, cand{saveTs, float64(fsNano) / 1e9, p})
		}
		if len(rc) == 0 {
			continue
		}
		sort.Slice(rc, func(i, j int) bool {
			if rc[i].saveTs != rc[j].saveTs {
				return rc[i].saveTs > rc[j].saveTs
			}
			si := 1
			if strings.Contains(rc[i].path, "slot_00") {
				si = 0
			}
			sj := 1
			if strings.Contains(rc[j].path, "slot_00") {
				sj = 0
			}
			if si != sj {
				return si < sj
			}
			return rc[i].mt > rc[j].mt
		})
		return rc[0].mt, rc[0].path
	}
	return 0, ""
}

// parseProgressSave 解析 progress.sav（与 js parse() 同口径）。
func parseProgressSave(path string) *parsedSave {
	data, err := readFileShared(path) // ★ 必须完全共享（含 FILE_SHARE_DELETE），防 Error 5 挡住游戏存档
	if err != nil {
		return &parsedSave{Ok: false, Error: "read: " + err.Error()}
	}
	if len(data) < 12 || binary.LittleEndian.Uint32(data[0:4]) != 0x01020304 {
		return &parsedSave{Ok: false, Error: "bad header"}
	}
	if len(data) < 1048576 || len(data) > 16777216 {
		return &parsedSave{Ok: false, Error: "invalid size"}
	}
	header := binary.LittleEndian.Uint32(data[4:8])
	meta := binary.LittleEndian.Uint32(data[8:12])
	version := ""
	isModded := false
	for _, v := range saveGameVersions {
		if len(data) == v.Size && header == v.Header && meta == v.Meta {
			version = v.Version
			break
		}
	}
	if version == "" {
		// MOD 存档结构自适配兜底（仅只读解析）
		if int(meta) < 0x1000 || int(meta) >= len(data) {
			return &parsedSave{Ok: false, Error: "unsupported version"}
		}
		isModded = true
		version = "MOD"
	}
	offByHash := map[uint32]int{}
	guidsOffset := -1
	hashScanStop := hashTableEnd
	end := hashTableEnd
	if isModded {
		if int(meta)+0x40000 > end {
			end = int(meta) + 0x40000
		}
	}
	if end > len(data) {
		end = len(data)
	}
	for j := 0x28; j < end-7; j += 8 {
		h := binary.LittleEndian.Uint32(data[j:])
		if h == guidSentinel {
			guidsOffset = int(binary.LittleEndian.Uint32(data[j+4:]))
			hashScanStop = j + 8
			break
		}
		offByHash[h] = j + 4
	}
	if guidsOffset <= 0 || guidsOffset >= len(data) {
		return &parsedSave{Ok: false, Error: "no guid table"}
	}
	if isModded {
		sanityHashes := []uint32{0x3c07217a, 0xec38c3be, 0x6ee7a9b4, 0xc1b1272e, 0x3eb899d5, 0xaba78c20, 0x71f66c0a, 0x188708f8}
		hits := 0
		for _, sh := range sanityHashes {
			if _, ok := offByHash[sh]; ok {
				hits++
			}
		}
		if hits < 3 {
			return &parsedSave{Ok: false, Error: "unsupported version"}
		}
	}
	guids := []string{}
	k := guidsOffset
	for k < len(data)-8 {
		lo := binary.LittleEndian.Uint32(data[k:])
		up := binary.LittleEndian.Uint32(data[k+4:])
		if lo == 0 && up == 0 {
			break
		}
		guids = append(guids, fmt.Sprintf("0x%08x%08x", up, lo))
		k += 8
	}
	dataStart := hashTableEnd
	if isModded {
		dataStart = hashScanStop
		if int(meta) > dataStart {
			dataStart = int(meta)
		}
	}
	pouchArmors, pouchFabrics := scanPouchItems(data, offByHash, dataStart)
	return &parsedSave{Ok: true, Version: version, OffByHash: offByHash,
		Guids: guids, PouchArmors: pouchArmors, PouchFabrics: pouchFabrics, Data: data}
}

func readAscii64(data []byte, off int) (string, bool) {
	if off < 0 || off+64 > len(data) {
		return "", false
	}
	end := 0
	for end < 64 {
		b := data[off+end]
		if b == 0 {
			break
		}
		if b < 32 || b > 126 {
			return "", false
		}
		end++
	}
	return string(data[off : off+end]), true
}

// scanPouchItems 扫描背包 PouchItem 数据区中的 Armor_* 与 Obj_SubstituteCloth_* 键名（与前端 save-parser.js 同口径）。
func scanPouchItems(data []byte, offByHash map[uint32]int, dataStart int) ([]string, []string) {
	seenOff := make(map[int]struct{}, 64)
	armorSet := make(map[string]struct{}, 64)
	fabricSet := make(map[string]struct{}, 32)
	fileSize := len(data)
	for _, valOff := range offByHash {
		ptr := int(binary.LittleEndian.Uint32(data[valOff:]))
		if ptr < dataStart || ptr >= fileSize-4 {
			continue
		}
		if _, dup := seenOff[ptr]; dup {
			continue
		}
		seenOff[ptr] = struct{}{}
		cnt := int(binary.LittleEndian.Uint32(data[ptr:]))
		if cnt < 1 || cnt > 1000 || ptr+4+cnt*64 > fileSize {
			continue
		}
		first, ok := readAscii64(data, ptr+4)
		if !ok || (!strings.HasPrefix(first, "Armor_") && !strings.HasPrefix(first, "Obj_SubstituteCloth_")) {
			continue
		}
		for i := 0; i < cnt; i++ {
			name, ok2 := readAscii64(data, ptr+4+i*64)
			if !ok2 {
				continue
			}
			if strings.HasPrefix(name, "Armor_") {
				armorSet[name] = struct{}{}
			} else if strings.HasPrefix(name, "Obj_SubstituteCloth_") {
				fabricSet[name] = struct{}{}
			}
		}
	}
	armors := make([]string, 0, len(armorSet))
	for k := range armorSet {
		armors = append(armors, k)
	}
	sort.Strings(armors)
	fabrics := make([]string, 0, len(fabricSet))
	for k := range fabricSet {
		fabrics = append(fabrics, k)
	}
	sort.Strings(fabrics)
	return armors, fabrics
}

// murmur3_32 MurmurHash3 x86 32-bit（与 murmurHash3.x86.hash32 完全一致）。
func murmur3_32(key string, seed uint32) uint32 {
	data := []byte(key)
	n := len(data)
	h := seed & 0xFFFFFFFF
	i := 0
	for ; i+4 <= n; i += 4 {
		k := binary.LittleEndian.Uint32(data[i:])
		k = (k * 0xCC9E2D51) & 0xFFFFFFFF
		k = ((k<<15 | k>>17) & 0xFFFFFFFF) * 0x1B873593 & 0xFFFFFFFF
		h ^= k
		h = (((h<<13 | h>>19) & 0xFFFFFFFF) * 5 + 0xE6546B64) & 0xFFFFFFFF
	}
	var k uint32
	tail := data[i:]
	switch len(tail) {
	case 3:
		k ^= uint32(tail[2]) << 16
		fallthrough
	case 2:
		k ^= uint32(tail[1]) << 8
		fallthrough
	case 1:
		k ^= uint32(tail[0])
		k = (k * 0xCC9E2D51) & 0xFFFFFFFF
		k = ((k<<15 | k>>17) & 0xFFFFFFFF) * 0x1B873593 & 0xFFFFFFFF
		h ^= k
	}
	h ^= uint32(n)
	h ^= h >> 16
	h = (h * 0x85EBCA6B) & 0xFFFFFFFF
	h ^= h >> 13
	h = (h * 0xC2B2AE35) & 0xFFFFFFFF
	h ^= h >> 16
	return h
}
