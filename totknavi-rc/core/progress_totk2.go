// progress_totk2.go — CompletismHashes/explore_save_map 解析 + 计数 + watcher。
package main

import (
	"encoding/binary"
	"encoding/json"
	"fmt"
	"math"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
)

// parseCompletismHashes 解析 data/totk_save_hashes.js 的 CompletismHashes。
func parseCompletismHashes() map[string][]string {
	out := map[string][]string{}
	dir := dataDir()
	buf, err := readFileShared(filepath.Join(dir, "totk_save_hashes.js"))
	if err != nil {
		return out
	}
	re := regexp.MustCompile(`(?s)([A-Za-z_][A-Za-z0-9_]*)\s*:\s*\[(.*?)\n\s*\],?`)
	ms := re.FindAllStringSubmatch(string(buf), -1)
	for _, m := range ms {
		if len(m) < 3 {
			continue
		}
		key, body := m[1], m[2]
		var arr []string
		itemRe := regexp.MustCompile(`0x([0-9a-fA-F]+)|'([^']+)'|"([^"]+)"`)
		for _, im := range itemRe.FindAllStringSubmatch(body, -1) {
			if im[1] != "" {
				arr = append(arr, "0x"+im[1])
			} else if im[2] != "" {
				arr = append(arr, im[2])
			} else if im[3] != "" {
				arr = append(arr, im[3])
			}
		}
		out[key] = arr
	}
	return out
}

// parseExploreMap 解析 data/explore_save_map.js。
type taskSaveEntry struct {
	Hash   uint32
	Done   uint32
	Stages []string
}

func parseTaskSave() map[string]taskSaveEntry {
	out := map[string]taskSaveEntry{}
	dir := dataDir()
	buf, err := readFileShared(filepath.Join(dir, "task-save.js"))
	if err != nil {
		buf, err = readFileShared(filepath.Join(dir, "..", "js", "task", "task-save.js"))
		if err != nil {
			return out
		}
	}
	re := regexp.MustCompile(`"([A-Za-z0-9_]+)"\s*:\s*\{\s*hash:\s*"0x([0-9a-fA-F]+)",\s*done:\s*"0x([0-9a-fA-F]+)",.*?stages:\s*\[(.*?)\]`)
	stageRe := regexp.MustCompile(`"([^"]+)"|'([^']+)'`)
	for _, m := range re.FindAllStringSubmatch(string(buf), -1) {
		if len(m) < 5 {
			continue
		}
		key := m[1]
		h, _ := strconv.ParseUint(m[2], 16, 32)
		d, _ := strconv.ParseUint(m[3], 16, 32)
		var stages []string
		for _, sm := range stageRe.FindAllStringSubmatch(m[4], -1) {
			if sm[1] != "" {
				stages = append(stages, sm[1])
			} else if sm[2] != "" {
				stages = append(stages, sm[2])
			}
		}
		out[key] = taskSaveEntry{
			Hash:   uint32(h),
			Done:   uint32(d),
			Stages: stages,
		}
	}
	return out
}

func (p *parsedSave) buildQuestDone(tasks map[string]taskSaveEntry) map[string]map[string]any {
	out := make(map[string]map[string]any, len(tasks))
	doneHash := uint32(0x4c0a63f4)
	for key, t := range tasks {
		val, ok := p.hval(t.Hash)
		if !ok {
			continue
		}
		isDone := (val == t.Done || val == doneHash)
		stageName := ""
		stageIdx := -1
		for idx, st := range t.Stages {
			if murmur3_32(st, 0) == val {
				stageName = st
				stageIdx = idx
				break
			}
		}
		out[key] = map[string]any{
			"done":  isDone,
			"stage": stageName,
			"idx":   stageIdx,
			"total": len(t.Stages),
		}
	}
	return out
}

type exploreMap struct {
	Towers  map[string]string            `json:"towers"`
	Tears   map[string]string            `json:"tears"`
	Bubbuls map[string]string            `json:"bubbuls"`
	Chests  map[string]string            `json:"chests"`
	All     map[string]map[string]string `json:"-"`
}

func parseExploreMap() *exploreMap {
	dir := dataDir()
	buf, err := readFileShared(filepath.Join(dir, "explore_save_map.js"))
	if err != nil {
		return &exploreMap{All: make(map[string]map[string]string)}
	}
	re := regexp.MustCompile(`(?s)window\.TOTK_EXPLORE_(?:SAVE_)?MAP\s*=\s*(\{.*?\});`)
	m := re.FindStringSubmatch(string(buf))
	if m == nil {
		return &exploreMap{All: make(map[string]map[string]string)}
	}
	var all map[string]map[string]string
	if err := json.Unmarshal([]byte(m[1]), &all); err != nil {
		return &exploreMap{All: make(map[string]map[string]string)}
	}
	em := &exploreMap{
		Towers:  all["towers"],
		Tears:   all["tears"],
		Bubbuls: all["bubbuls"],
		Chests:  all["chests"],
		All:     all,
	}
	return em
}

// hval 读 hash 表对应值（与 js hval 同口径）。
func (p *parsedSave) hval(hashInt uint32) (uint32, bool) {
	off, ok := p.OffByHash[hashInt]
	if !ok {
		return 0, false
	}
	return binary.LittleEndian.Uint32(p.Data[off:]), true
}

// progressCount 值为 val 的 hash 个数（val 为空表示 1）。
func (p *parsedSave) progressCount(lst []string, val string) int {
	target := uint32(1)
	if val != "" {
		target = murmur3_32(val, 0)
	}
	n := 0
	for _, h := range lst {
		hv, err := strconv.ParseUint(strings.TrimPrefix(h, "0x"), 16, 32)
		if err != nil {
			continue
		}
		if v, ok := p.hval(uint32(hv)); ok && v == target {
			n++
		}
	}
	return n
}

func (p *parsedSave) progressCountGuids(lst []string) int {
	n := 0
	for _, g := range lst {
		for _, gs := range p.Guids {
			if gs == g {
				n++
				break
			}
		}
	}
	return n
}

// chestGuidDone handles both overworld GUIDs and special-map Bool flags.
func (p *parsedSave) chestGuidDone(g string, guidSet map[string]struct{}) bool {
	g = strings.TrimSpace(g)
	id, err := strconv.ParseUint(strings.TrimPrefix(strings.ToLower(g), "0x"), 16, 64)
	if err != nil || id == 0 {
		return false
	}
	if _, ok := guidSet[fmt.Sprintf("0x%016x", id)]; ok {
		return true
	}
	flag := murmur3_32("IsTreasureBoxOpen."+strconv.FormatUint(id, 10), 0)
	v, ok := p.hval(flag)
	return ok && v == 1
}

var dragonTears = []uint32{
	0x95eaf7f7, 0xd8f6148f, 0xea112a5c, 0x0ba4de99, 0x5a630ce5, 0x2146bc12,
	0x9061714b, 0x7cc0375a, 0xa14c6ed1, 0x587df5b0, 0x5279d33f, 0xc595c991,
}

var deviceDispensers = []uint32{
	0x9b6a5c7d, 0x33bed6b9, 0xa4a0c1e1, 0x80ad67ca, 0xcb37cba6, 0xaf95d7f2,
	0x9ea4dc51, 0x6e27e851, 0x7fe19c4e, 0x20c6ab34, 0x8196cef8, 0xba01ae92,
	0x9dcd1483, 0xb17658ee, 0xe16fe679, 0xa747e6d8, 0x10f54076, 0x96297877,
	0x816d62ee, 0x82ca53e2, 0x885441e9, 0x90c2c180, 0x5b2c65ec, 0x63ae4b5c,
	0x6612d7b4, 0xd93c006a, 0xbbe67181, 0xd40cb282, 0xec359b9e, 0x698c7010,
}

// progressCount JSON 输出 done/total 小写（与 live-python 前端口径一致）。
type progressCount struct {
	Done  int `json:"done"`
	Total int `json:"total"`
}

// progressCounts 与 js collect() / server.py _progress_counts() 完全同口径。
func progressCounts(p *parsedSave, C map[string][]string, em *exploreMap) map[string]progressCount {
	out := map[string]progressCount{}
	cnt := func(name string, lst []string, val string) {
		out[name] = progressCount{p.progressCount(lst, val), len(lst)}
	}
	cg := func(name string, lst []string) {
		out[name] = progressCount{p.progressCountGuids(lst), len(lst)}
	}
	tears := make([]string, 0, len(dragonTears))
	for _, t := range dragonTears {
		tears = append(tears, fmt.Sprintf("0x%08x", t))
	}
	cnt("鸟望台", C["TOWERS_FOUND"], "")
	cnt("龙之泪", tears, "")
	cnt("神庙", C["SHRINES_STATUS"], "Clear")
	cnt("树根", C["LIGHTROOTS_STATUS"], "Open")
	cnt("克洛格", C["KOROKS_HIDDEN"], "")
	cnt("双倍克洛格", C["KOROKS_CARRY"], "Clear")
	cg("魔犹伊遗失物", C["BUBBULS_GUIDS"])
	cnt("残旧的地图", C["TREASURE_MAPS_FOUND"], "")
	cg("贤者的遗志", C["SAGE_WILLS_FOUND"])
	sc := append(append([]string{}, C["SCHEMATICS_STONE_FOUND"]...), C["SCHEMATICS_YIGA_FOUND"]...)
	cnt("设计图石板", sc, "")
	cg("卡邦达立牌", C["ADDISON_COMPLETED"])
	disp := make([]string, 0, len(deviceDispensers))
	for _, d := range deviceDispensers {
		disp = append(disp, fmt.Sprintf("0x%08x", d))
	}
	cnt("左纳乌制造机", disp, "")
	if comp := C["COMPENDIUM_STATUS"]; len(comp) > 0 {
		out["图鉴"] = progressCount{
			Done:  p.progressCount(comp, "TakePhoto") + p.progressCount(comp, "Buy"),
			Total: len(comp),
		}
	}
	if em != nil && len(em.Chests) > 0 {
		guidSet := make(map[string]struct{}, len(p.Guids))
		for _, g := range p.Guids {
			guidSet[g] = struct{}{}
		}
		done := 0
		for _, g := range em.Chests {
			if p.chestGuidDone(g, guidSet) {
				done++
			}
		}
		out["宝箱"] = progressCount{Done: done, Total: len(em.Chests)}
	}
	for zh, key := range map[string]string{
		"独眼巨人":   "BOSSES_HINOXES_DEFEATED", "岩石巨人": "BOSSES_TALUSES_DEFEATED",
		"莫尔德拉吉克": "BOSSES_MOLDUGAS_DEFEATED", "方块魔像": "BOSSES_FLUX_CONSTRUCT_DEFEATED",
		"巨霸伽马":   "BOSSES_FROXS_DEFEATED", "古栗欧克": "BOSSES_GLEEOKS_DEFEATED",
		"地洞入口":   "LOCATION_CHASMS_VISITED", "洞穴入口": "LOCATION_CAVES_VISITED",
		"井":      "LOCATION_WELLS_VISITED",
	} {
		cnt(zh, C[key], "")
	}
	return out
}

// buildDoneIds 解析全要素完成状态（含字符串 ID，如官方宝箱 "c_1" ~ "c_1334" 以及普通数字 ID，返回 []string）。
func buildDoneIds(p *parsedSave, em *exploreMap) ([]string, int) {
	ids := make([]string, 0)
	if em == nil || em.All == nil {
		return ids, 0
	}

	clearHash := murmur3_32("Clear", 0)       // 0x62965740
	openHash := murmur3_32("Open", 0)         // 0x1818ec02
	completeHash := murmur3_32("Complete", 0) // 0x4c0a63f4

	// 构建 GUID 与背包布料集合加速 O(1) 查询
	guidSet := make(map[string]struct{}, len(p.Guids))
	for _, gs := range p.Guids {
		guidSet[strings.ToLower(strings.TrimSpace(gs))] = struct{}{}
	}
	fabricSet := make(map[string]struct{}, len(p.PouchFabrics))
	for _, fb := range p.PouchFabrics {
		fabricSet[fb] = struct{}{}
	}

	mapped := 0
	doneSet := make(map[string]bool)

	for catKey, tbl := range em.All {
		if tbl == nil {
			continue
		}
		for mid, target := range tbl {
			mapped++
			target = strings.TrimSpace(target)
			if target == "" {
				continue
			}

			if catKey == "chests" {
				if p.chestGuidDone(target, guidSet) && !doneSet[mid] {
					doneSet[mid] = true
					ids = append(ids, mid)
				}
				continue
			}

			// 背包布料键名（Obj_SubstituteCloth_*，支持逗号分隔多布料标点）
			// 交给染色坊后会从背包移除，同步检查永久标记 IsGet.<cloth> == 1
			if strings.HasPrefix(target, "Obj_SubstituteCloth_") {
				parts := strings.Split(target, ",")
				allIn := len(parts) > 0
				for _, pt := range parts {
					key := strings.TrimSpace(pt)
					_, inPouch := fabricSet[key]
					v, hasFlag := p.hval(murmur3_32("IsGet."+key, 0))
					if !inPouch && !(hasFlag && v == 1) {
						allIn = false
						break
					}
				}
				if allIn && !doneSet[mid] {
					doneSet[mid] = true
					ids = append(ids, mid)
				}
				continue
			}

			// 64 位 GUID（0x 开头且长度 > 10，如 "0x9aea511ed4800e33"）
			if strings.HasPrefix(strings.ToLower(target), "0x") && len(target) > 10 {
				norm := strings.ToLower(target)
				if _, ok := guidSet[norm]; ok {
					if !doneSet[mid] {
						doneSet[mid] = true
						ids = append(ids, mid)
					}
				}
				continue
			}

			// 32 位 Hash（长度 <= 10，如 "0x034a2acf"）
			hvInt, err := strconv.ParseUint(strings.TrimPrefix(target, "0x"), 16, 32)
			if err != nil {
				continue
			}
			if v, ok := p.hval(uint32(hvInt)); ok {
				isDone := false
				switch catKey {
				case "shrines":
					isDone = (v == clearHash || v == 1)
				case "lightroots":
					isDone = (v == openHash || v == 1)
				case "koroks_carry":
					isDone = (v == clearHash || v == 1)
				case "quests", "temples":
					isDone = (v == completeHash || v == 1)
				default:
					isDone = (v == 1)
				}
				if isDone {
					if !doneSet[mid] {
						doneSet[mid] = true
						ids = append(ids, mid)
					}
				}
			}
		}
	}

	sort.Strings(ids)
	return ids, mapped
}

// ---- watcher ----

type progressWatcher struct {
	mu          sync.RWMutex
	ok          bool
	body        []byte
	gen         string
	save        string
	mtime       float64
	lastMtime   float64
	saveUpdated bool
	prevDone    map[string]bool
	init        bool
	completism  map[string][]string
	emap        *exploreMap
	taskSave    map[string]taskSaveEntry
}

var progress *progressWatcher

func newProgressWatcher() *progressWatcher {
	w := &progressWatcher{}
	w.completism = parseCompletismHashes()
	w.emap = parseExploreMap()
	w.taskSave = parseTaskSave()
	w.refresh()
	return w
}

func (w *progressWatcher) refresh() {
	w.mu.Lock()
	defer w.mu.Unlock()
	mt, path := findLatestProgress()
	if path == "" {
		if !w.init {
			fmt.Println("  [INFO] 暂未检测到存档文件，将持续监听")
		}
		w.ok = false
		w.init = true
		return
	}
	p := parseProgressSave(path)
	if !p.Ok {
		if !w.init {
			fmt.Printf("  [WARN] 存档解析异常（%s）—— 若安装了大型内容 MOD 属正常现象，不影响实时定位。\n", p.Error)
		}
		w.ok = false
		w.init = true
		return
	}
	ids, mapped := buildDoneIds(p, w.emap)
	counts := progressCounts(p, w.completism, w.emap)

	currDone := make(map[string]bool, len(ids))
	for _, id := range ids {
		currDone[id] = true
	}

	newlyDone := make([]string, 0)
	if w.init && w.prevDone != nil {
		for _, id := range ids {
			if !w.prevDone[id] {
				newlyDone = append(newlyDone, id)
			}
		}
	}
	sort.Strings(newlyDone)
	w.prevDone = currDone

	if w.init && mt != w.mtime {
		w.saveUpdated = true
	}
	w.lastMtime = w.mtime
	w.mtime = mt
	w.save = path
	w.gen = fmt.Sprintf("%s:%d", path, int64(math.Round(mt)))
	w.ok = true

	qDone := p.buildQuestDone(w.taskSave)
	if len(w.taskSave) > 0 {
		qCnt := 0
		for _, q := range qDone {
			if d, _ := q["done"].(bool); d {
				qCnt++
			}
		}
		counts["任务"] = progressCount{Done: qCnt, Total: len(w.taskSave)}
	}

	obj := map[string]any{
		"ok":          true,
		"version":     p.Version,
		"save":        path,
		"doneIds":     ids,
		"newlyDone":   newlyDone,
		"pouchArmors":  p.PouchArmors,
		"pouchFabrics": p.PouchFabrics,
		"mapped":      mapped,
		"counts":      counts,
		"questDone":   qDone,
		"mtime":       mt,
		"save_mtime":  mt,
	}
	buf, _ := json.Marshal(obj)
	w.body = buf

	if !w.init {
		slotName := filepath.Base(filepath.Dir(path))
		var parts []string
		for _, k := range []string{"鸟望台", "神庙", "树根", "克洛格", "宝箱"} {
			if c, ok := counts[k]; ok {
				parts = append(parts, fmt.Sprintf("%s %d/%d", k, c.Done, c.Total))
			}
		}
		fmt.Printf("  [INFO] 存档就绪：%s（%s）\n", slotName, strings.Join(parts, " · "))
	} else if len(newlyDone) > 0 {
		fmt.Printf("  [INFO] 存档已更新：新增完成 %d 项\n", len(newlyDone))
	}
	w.init = true
}

func (w *progressWatcher) loop() {
	for {
		time.Sleep(2 * time.Second)
		if !locateEnabled.Load() {
			continue
		}
		mt, path := findLatestProgress()
		w.mu.RLock()
		changed := path != w.save || mt != w.mtime
		w.mu.RUnlock()
		if changed {
			w.refresh()
		}
	}
}

func (w *progressWatcher) snapshot() (bool, []byte, string) {
	w.mu.RLock()
	defer w.mu.RUnlock()
	return w.ok, w.body, w.gen
}

func (w *progressWatcher) snapshotPos() (bool, string, float64, bool) {
	w.mu.RLock()
	defer w.mu.RUnlock()
	return w.ok, w.gen, w.mtime, w.saveUpdated
}

func (w *progressWatcher) clearUpdated() {
	w.mu.Lock()
	defer w.mu.Unlock()
	w.saveUpdated = false
}
