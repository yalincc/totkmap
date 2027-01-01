// profile_pc.go — PC 版内存配置单管理（支持内置配置单 + profiles/*.json 外部配置 + 兼容旧 pc_profile_local.json）。
//
// 设计原则：
//   - 内置「默认配置 (TotK-Recomp 295MB)」完整保留原有静态链与堆区间，作为默认快速路径。
//   - 外部配置放于可执行文件同目录 profiles/*.json（并兼容旧版 pc_profile_local.json），
//     启动时按 totk.exe 镜像大小（exeSize）自动精确匹配；也可通过环境变量 TOTK_PC_PROFILE 手动指定。
//   - ramGB / note 仅作可读标签展示（便于玩家间分享识别），不参与硬过滤（同编译版 16G/32G 通用）。

package main

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"sync"
)

// HeapRange 堆扫描区间 [Lo, Hi)。
type HeapRange struct {
	Lo string `json:"lo"` // 十六进制，如 "0x100000000"
	Hi string `json:"hi"` // 十六进制，如 "0x180000000"
}

// StaticChainEntry 主模块静态指针链偏移。
type StaticChainEntry struct {
	PtrOffset    string `json:"ptrOffset"`    // 相对 mainBase 的偏移，如 "0x4726008"
	StructOffset string `json:"structOffset"` // 堆对象内坐标偏移，如 "0x10"
}

// ProfileFingerprint 进程指纹，用于匹配对应的游戏/重编译版本。
type ProfileFingerprint struct {
	ExeSize  uintptr `json:"exeSize,omitempty"`
	MainBase string  `json:"mainBase,omitempty"`
}

// MemoryProfile 一套完整的 PC 版内存定位配置档案。
type MemoryProfile struct {
	ID            string             `json:"id"`
	Name          string             `json:"name"`
	RecompVersion string             `json:"recompVersion,omitempty"`
	GameVersion   string             `json:"gameVersion,omitempty"`
	Note          string             `json:"note,omitempty"`
	RamGB         int                `json:"ramGB,omitempty"`
	Verified      bool               `json:"verified,omitempty"`
	Fingerprint   ProfileFingerprint `json:"fingerprint"`
	MainBase      string             `json:"mainBase,omitempty"`
	HeapRanges    []HeapRange        `json:"heapRanges"`
	StaticChains  []StaticChainEntry `json:"staticChains"`
}

// builtinProfiles 内置配置单。
// 后续可根据社区回传的不同编译版配置直接追加。
var builtinProfiles = []MemoryProfile{
	{
		ID:            "profile-1-default",
		Name:          "默认配置 (TotK-Recomp · 1.2.1)",
		RecompVersion: "TotK-Recomp (默认)",
		GameVersion:   "1.2.1",
		Note:          "内置默认偏移，适用于 TotK-Recomp 1.2.1 主流编译版",
		Verified:      true,
		Fingerprint: ProfileFingerprint{
			MainBase: "0x7000000000",
		},
		MainBase: "0x7000000000",
		HeapRanges: []HeapRange{
			{Lo: "0x100000000", Hi: "0x180000000"},
		},
		StaticChains: []StaticChainEntry{
			{PtrOffset: "0x4726008", StructOffset: "0x10"},
			{PtrOffset: "0x4727978", StructOffset: "0x60"},
			{PtrOffset: "0x4723FF8", StructOffset: "0xA0"},
			{PtrOffset: "0x46992C8", StructOffset: "0x50"},
			{PtrOffset: "0x46CE048", StructOffset: "0x90"},
		},
	},
	{
		ID:            "profile-2-143",
		Name:          "默认配置 (TotK-Recomp · 1.4.3)",
		RecompVersion: "TotK-Recomp (默认)",
		GameVersion:   "1.4.3",
		Note:          "内置 1.4.3 全系通用偏移（经 285MB/302MB/330MB 多构建实机交叉验证）",
		Verified:      true,
		Fingerprint: ProfileFingerprint{
			MainBase: "0x7000000000",
		},
		MainBase: "0x7000000000",
		HeapRanges: []HeapRange{
			{Lo: "0x100000000", Hi: "0x1A0000000"},
		},
		StaticChains: []StaticChainEntry{
			{PtrOffset: "0x3A4EC80", StructOffset: "0x118"},
			{PtrOffset: "0x3A4EC80", StructOffset: "0x178"},
			{PtrOffset: "0x3A4FC48", StructOffset: "0xF0"},
			{PtrOffset: "0x3A4FC48", StructOffset: "0xFC"},
			{PtrOffset: "0x3A5E9A0", StructOffset: "0x150"},
			{PtrOffset: "0x3A608C8", StructOffset: "0x1C0"},
			{PtrOffset: "0x3A62ED8", StructOffset: "0xC0"},
			{PtrOffset: "0x3A63410", StructOffset: "0x58"},
			{PtrOffset: "0x3A64660", StructOffset: "0x1E0"},
			{PtrOffset: "0x3A4E6E0", StructOffset: "0x50"}, // Debug #44：大世界为空/停更，降到最后
		},
	},
	{
		ID:            "profile-3-ns2e-143",
		Name:          "默认配置 (TotK-NS2E · 1.4.3)",
		RecompVersion: "TotK-NS2E (Longshot)",
		GameVersion:   "1.4.3",
		Note:          "内置 NS2E (Switch 2 Edition) 1.4.3 通用偏移，guest 地址空间基址 0x100000000000",
		Verified:      true,
		Fingerprint: ProfileFingerprint{
			MainBase: "0x100080000000",
		},
		MainBase: "0x100080000000",
		HeapRanges: []HeapRange{
			{Lo: "0x101000000000", Hi: "0x108000000000"},
		},
		StaticChains: []StaticChainEntry{
			{PtrOffset: "0x3BB9638", StructOffset: "0x118"},
			{PtrOffset: "0x3BB9638", StructOffset: "0x178"},
			{PtrOffset: "0x3BBA600", StructOffset: "0xF0"},
			{PtrOffset: "0x3BBA600", StructOffset: "0xFC"},
			{PtrOffset: "0x3BC9350", StructOffset: "0x150"},
			{PtrOffset: "0x3BCB278", StructOffset: "0x1C0"},
			{PtrOffset: "0x3BCD908", StructOffset: "0xC0"},
			{PtrOffset: "0x3BCDE40", StructOffset: "0x58"},
			{PtrOffset: "0x3BCF090", StructOffset: "0x1E0"},
		},
	},
}

var (
	activeProfMu      sync.RWMutex
	activeProf        *MemoryProfile
	activeProfExact   bool
	activeProfForced  bool
	detectedRecompVer string
	detectedGameVer   string
)

func setDetectedVersions(recompVer, gameVer string) {
	activeProfMu.Lock()
	detectedRecompVer = recompVer
	detectedGameVer = gameVer
	activeProfMu.Unlock()
}

func getDetectedVersions() (string, string) {
	activeProfMu.RLock()
	defer activeProfMu.RUnlock()
	return detectedRecompVer, detectedGameVer
}

func isActiveProfileExact() bool {
	activeProfMu.RLock()
	defer activeProfMu.RUnlock()
	return activeProfExact || activeProfForced
}

func isActiveProfileForced() bool {
	activeProfMu.RLock()
	defer activeProfMu.RUnlock()
	return activeProfForced
}

// ProfileListItem 前端 L1 配置单下拉选项。
type ProfileListItem struct {
	ID          string `json:"id"`
	Name        string `json:"name"`
	GameVersion string `json:"gameVersion,omitempty"`
	Source      string `json:"source"` // "external" | "builtin"
}

// listAvailableProfiles 返回去重后的全部可选 L1 配置单列表。
// 外部已提供某游戏版本的官方配置（如 builtin-1.2.1 / builtin-1.4.3）时，不重复列出同版本代码内置回退项。
func listAvailableProfiles() []ProfileListItem {
	externals := loadExternalProfiles()
	var out []ProfileListItem
	seenID := make(map[string]bool)
	seenBuiltinGV := make(map[string]bool)

	for _, p := range externals {
		if seenID[p.ID] {
			continue
		}
		seenID[p.ID] = true
		if strings.HasPrefix(p.ID, "builtin-") && p.GameVersion != "" {
			seenBuiltinGV[p.GameVersion] = true
		}
		out = append(out, ProfileListItem{
			ID:          p.ID,
			Name:        p.Name,
			GameVersion: p.GameVersion,
			Source:      "external",
		})
	}
	for i := range builtinProfiles {
		p := builtinProfiles[i]
		if seenID[p.ID] {
			continue
		}
		if p.GameVersion != "" && seenBuiltinGV[p.GameVersion] {
			continue
		}
		seenID[p.ID] = true
		out = append(out, ProfileListItem{
			ID:          p.ID,
			Name:        p.Name,
			GameVersion: p.GameVersion,
			Source:      "builtin",
		})
	}
	return out
}

// selectProfileByID 手动切换当前生效的 L1 配置单（"auto" 恢复自动识别），并触发 L1 重读。
func selectProfileByID(id string) (*MemoryProfile, bool) {
	id = strings.TrimSpace(id)
	l1ResetReq.Store(true) // 切换配置单：重新选链但不降权
	if id == "" || strings.EqualFold(id, "auto") {
		p := selectActiveProfile(0)
		RequestRescan()
		return p, true
	}
	for _, p := range loadExternalProfiles() {
		if p.ID == id {
			setActiveProfileState(p, true, true)
			logEvent("  [INFO] 已手动切换 L1 配置单：%s (%s)", p.Name, p.ID)
			RequestRescan()
			return p, true
		}
	}
	for i := range builtinProfiles {
		if builtinProfiles[i].ID == id {
			p := builtinProfiles[i]
			setActiveProfileState(&p, true, true)
			logEvent("  [INFO] 已手动切换 L1 配置单：%s (%s)", p.Name, p.ID)
			RequestRescan()
			return &p, true
		}
	}
	return nil, false
}

func parseHexPtr(s string) (uintptr, bool) {
	s = strings.TrimSpace(s)
	if s == "" {
		return 0, false
	}
	v, err := strconv.ParseUint(s, 0, 64)
	if err != nil {
		return 0, false
	}
	return uintptr(v), true
}

func formatHexPtr(v uintptr) string {
	return fmt.Sprintf("0x%X", v)
}

func exeBaseDir() string {
	exe, err := os.Executable()
	if err != nil {
		return "."
	}
	return filepath.Dir(exe)
}

// profilesDir 返回配置单目录路径（可执行文件同级 profiles/）。
func profilesDir() string {
	return filepath.Join(exeBaseDir(), "profiles")
}

// localProfilePath 返回兼容旧版的根目录 pc_profile_local.json 路径。
func localProfilePath() string {
	return filepath.Join(exeBaseDir(), "pc_profile_local.json")
}

// isSuspiciousCameraRingProfile 检测是否为误锁 sead::LookAtCamera 相机环形队列的脏配置单
// （特征：存在 >=3 条连续 ptrOffset +0x50 且 structOffset -0x38 的等步长链）。
func isSuspiciousCameraRingProfile(chains []StaticChainEntry) bool {
	if len(chains) < 3 {
		return false
	}
	streak := 1
	var prevPtr, prevStruct uintptr
	hasPrev := false
	for _, c := range chains {
		po, ok1 := parseHexPtr(c.PtrOffset)
		so, ok2 := parseHexPtr(c.StructOffset)
		if !ok1 || !ok2 {
			hasPrev = false
			streak = 1
			continue
		}
		if hasPrev && po-prevPtr == 0x50 && prevStruct >= 0x38 && prevStruct-so == 0x38 {
			streak++
			if streak >= 3 {
				return true
			}
		} else {
			streak = 1
		}
		prevPtr, prevStruct, hasPrev = po, so, true
	}
	return false
}

// isBlockedCameraChain 过滤已确认误锁相机/视角对象的旧链（老用户在线升级自动清洗，无需手删配置单）。
func isBlockedCameraChain(c StaticChainEntry) bool {
	po, ok1 := parseHexPtr(c.PtrOffset)
	so, ok2 := parseHexPtr(c.StructOffset)
	if !ok1 || !ok2 {
		return false
	}
	switch {
	case po == 0x4697AF8 && so == 0x98:
		return true
	case po == 0x4697B00 && so == 0x118:
		return true
	case po == 0x3A4CF60 && so == 0x98:
		return true
	case po == 0x3A4CF68 && so == 0x118:
		return true
	case po == 0x3BB7918 && so == 0x98:
		return true
	case po == 0x3BB7920 && so == 0x118:
		return true
	}
	return false
}

func loadProfileFile(path string) *MemoryProfile {
	buf, err := os.ReadFile(path)
	if err != nil {
		return nil
	}
	var prof MemoryProfile
	if err := json.Unmarshal(buf, &prof); err != nil {
		return nil
	}
	if !prof.Verified || len(prof.StaticChains) == 0 {
		return nil
	}
	if isSuspiciousCameraRingProfile(prof.StaticChains) {
		logEvent("  [WARN] 已忽略疑似相机队列脏配置 %s，自动回退官方内置 L1 链", filepath.Base(path))
		return nil
	}
	// 自动清洗老版本配置单中的高危相机链；若为旧版 builtin-*.json 则直接回退最新代码内置链
	var cleaned []StaticChainEntry
	removed := 0
	for _, c := range prof.StaticChains {
		if isBlockedCameraChain(c) {
			removed++
			continue
		}
		cleaned = append(cleaned, c)
	}
	if removed > 0 {
		base := strings.ToLower(filepath.Base(path))
		if strings.HasPrefix(base, "builtin-") {
			logEvent("  [INFO] 检测到旧版 %s 含已废弃高危链，自动忽略并启用最新内置 L1 链", filepath.Base(path))
			return nil
		}
		if len(cleaned) == 0 {
			logEvent("  [WARN] 配置 %s 仅含已废弃高危链，已自动忽略", filepath.Base(path))
			return nil
		}
		prof.StaticChains = cleaned
	}
	if prof.ID == "" {
		base := strings.TrimSuffix(filepath.Base(path), filepath.Ext(path))
		prof.ID = base
	}
	if prof.Name == "" {
		prof.Name = prof.ID
	}
	return &prof
}

// loadExternalProfiles 读取 profiles/*.json 以及兼容的 pc_profile_local.json。
func loadExternalProfiles() []*MemoryProfile {
	var out []*MemoryProfile
	seen := make(map[string]bool)

	if entries, err := os.ReadDir(profilesDir()); err == nil {
		var names []string
		for _, e := range entries {
			if !e.IsDir() && strings.HasSuffix(strings.ToLower(e.Name()), ".json") {
				names = append(names, e.Name())
			}
		}
		sort.Strings(names)
		for _, name := range names {
			if p := loadProfileFile(filepath.Join(profilesDir(), name)); p != nil {
				if !seen[p.ID] {
					seen[p.ID] = true
					out = append(out, p)
				}
			}
		}
	}

	if legacy := loadProfileFile(localProfilePath()); legacy != nil {
		if !seen[legacy.ID] {
			out = append(out, legacy)
		}
	}
	return out
}

// saveLocalProfile 将校准生成的配置原子写入 profiles/<id>.json，返回写入路径。
func saveLocalProfile(prof *MemoryProfile) (string, error) {
	if prof == nil {
		return "", fmt.Errorf("nil profile")
	}
	if err := os.MkdirAll(profilesDir(), 0o755); err != nil {
		return "", err
	}
	fileID := prof.ID
	if fileID == "" {
		fileID = "local-calibrated"
	}
	fileID = strings.Map(func(r rune) rune {
		if (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') || r == '-' || r == '_' || r == '.' {
			return r
		}
		return '_'
	}, fileID)
	p := filepath.Join(profilesDir(), fileID+".json")
	buf, err := json.MarshalIndent(prof, "", "  ")
	if err != nil {
		return "", err
	}
	tmp := p + ".tmp"
	if err := os.WriteFile(tmp, buf, 0o644); err != nil {
		return "", err
	}
	if err := os.Rename(tmp, p); err != nil {
		return "", err
	}
	return p, nil
}

// detectGameVersionFromSave 从最新 progress.sav 头部直接识别游戏版本（1.2.1 / 1.4.3）。
func detectGameVersionFromSave() string {
	_, path := findLatestProgress()
	if path == "" {
		return ""
	}
	p := parseProgressSave(path)
	if !p.Ok {
		return ""
	}
	switch p.Version {
	case "v1.4.x":
		return "1.4.3"
	case "v1.1.x/v1.2.x":
		return "1.2.1"
	default:
		return ""
	}
}

// selectActiveProfile 按优先级选择当前生效的配置档案：
//  1. 环境变量 TOTK_PC_PROFILE 手动指定（非空且非 "auto"）
//  2. 先从最新 progress.sav 头部识别游戏版本（1.4.3 / 1.2.1），无档时退回窗口标题/totk.log
//  3. 按游戏版本优先匹配 profiles/*.json 或 builtinProfiles 中对应版本（同版本内 exeSize 精确优先）
//  4. 仍未识别时按 exeSize 精确匹配，最后回退默认配置（builtinProfiles[0]）
func selectActiveProfile(exeSize uintptr) *MemoryProfile {
	externals := loadExternalProfiles()

	forced := strings.TrimSpace(os.Getenv("TOTK_PC_PROFILE"))
	if forced != "" && !strings.EqualFold(forced, "auto") {
		for _, p := range externals {
			if p.ID == forced {
				setActiveProfileState(p, true, true)
				return p
			}
		}
		for i := range builtinProfiles {
			if builtinProfiles[i].ID == forced {
				p := builtinProfiles[i]
				setActiveProfileState(&p, true, true)
				return &p
			}
		}
	}

	// Longshot / TotK NS2E：优先精确匹配 MainBase 为 0x100080000000 的配置单，避免误选 Switch 1 版 1.4.3 / 1.2.1。
	rv, _ := getDetectedVersions()
	rvLow := strings.ToLower(rv)
	isNS2E := strings.Contains(rvLow, "ns2e") || strings.Contains(rvLow, "longshot")
	if isNS2E {
		for _, p := range externals {
			if mb, ok := parseHexPtr(p.MainBase); ok && isTotkNS2EMainBase(mb) {
				setActiveProfileState(p, true, false)
				return p
			}
		}
		for i := range builtinProfiles {
			if mb, ok := parseHexPtr(builtinProfiles[i].MainBase); ok && isTotkNS2EMainBase(mb) {
				p := builtinProfiles[i]
				setActiveProfileState(&p, true, false)
				return &p
			}
		}
	}

	// 优先用存档头部判定真实游戏版本（100% 准确，不靠猜），缺省退回窗口标题检测
	gv := detectGameVersionFromSave()
	if gv == "" {
		_, gv = getDetectedVersions()
	} else {
		setDetectedVersions(rv, gv)
	}

	if gv != "" {
		// 先在外部配置中找同版本（exeSize 精确优先，且排除 NS2E 专用配置）
		if exeSize != 0 {
			for _, p := range externals {
				if mb, ok := parseHexPtr(p.MainBase); ok && isTotkNS2EMainBase(mb) {
					continue
				}
				if p.GameVersion == gv && p.Fingerprint.ExeSize == exeSize {
					setActiveProfileState(p, true, false)
					return p
				}
			}
		}
		for _, p := range externals {
			if mb, ok := parseHexPtr(p.MainBase); ok && isTotkNS2EMainBase(mb) {
				continue
			}
			if p.GameVersion == gv {
				setActiveProfileState(p, true, false)
				return p
			}
		}
		// 再在内置配置中找同版本（排除 NS2E 专用配置）
		for i := range builtinProfiles {
			if mb, ok := parseHexPtr(builtinProfiles[i].MainBase); ok && isTotkNS2EMainBase(mb) {
				continue
			}
			if builtinProfiles[i].GameVersion == gv {
				p := builtinProfiles[i]
				setActiveProfileState(&p, true, false)
				return &p
			}
		}
	}

	if exeSize != 0 {
		for _, p := range externals {
			if p.Fingerprint.ExeSize == exeSize {
				setActiveProfileState(p, true, false)
				return p
			}
		}
		for i := range builtinProfiles {
			if builtinProfiles[i].Fingerprint.ExeSize == exeSize {
				p := builtinProfiles[i]
				setActiveProfileState(&p, true, false)
				return &p
			}
		}
	}
	p := builtinProfiles[0]
	setActiveProfileState(&p, false, false)
	return &p
}

func setActiveProfile(prof *MemoryProfile) {
	setActiveProfileState(prof, true, false)
}

func setActiveProfileState(prof *MemoryProfile, exact, forced bool) {
	activeProfMu.Lock()
	activeProf = prof
	activeProfExact = exact
	activeProfForced = forced
	activeProfMu.Unlock()
}

func getActiveProfile() *MemoryProfile {
	activeProfMu.RLock()
	p := activeProf
	activeProfMu.RUnlock()
	if p != nil {
		return p
	}
	def := builtinProfiles[0]
	return &def
}

func activeProfileMatchTag() string {
	activeProfMu.RLock()
	exact := activeProfExact
	forced := activeProfForced
	activeProfMu.RUnlock()
	if forced {
		return "手动指定"
	}
	if exact {
		return "精确匹配"
	}
	return "默认回退"
}

// activeHeapRanges 返回当前配置中的堆扫描区间（十六进制解析后）。
func activeHeapRanges() [][2]uintptr {
	prof := getActiveProfile()
	var out [][2]uintptr
	for _, r := range prof.HeapRanges {
		lo, ok1 := parseHexPtr(r.Lo)
		hi, ok2 := parseHexPtr(r.Hi)
		if ok1 && ok2 && hi > lo {
			out = append(out, [2]uintptr{lo, hi})
		}
	}
	if len(out) == 0 {
		out = append(out, [2]uintptr{totkPCScanHeapLo, totkPCScanHeapHi})
	}
	return out
}

// activeStaticChains 返回当前选中配置中的静态指针链列表。
// 若尚未识别出精确游戏版本（默认回退态），合并返回全部官方内置版本链（1.2.1 + 1.4.3 偏移区互不重叠，零误读）。
func activeStaticChains() []staticPtrChain {
	prof := getActiveProfile()
	var out []staticPtrChain
	seen := make(map[[2]uintptr]bool)
	addList := func(list []StaticChainEntry) {
		for _, c := range list {
			po, ok1 := parseHexPtr(c.PtrOffset)
			so, ok2 := parseHexPtr(c.StructOffset)
			if ok1 && ok2 {
				k := [2]uintptr{po, so}
				if !seen[k] {
					seen[k] = true
					out = append(out, staticPtrChain{ptrOffset: po, structOffset: so})
				}
			}
		}
	}
	addList(prof.StaticChains)
	if !isActiveProfileExact() {
		profMB, _ := parseHexPtr(prof.MainBase)
		profNS2E := isTotkNS2EMainBase(profMB)
		for i := range builtinProfiles {
			bMB, _ := parseHexPtr(builtinProfiles[i].MainBase)
			if isTotkNS2EMainBase(bMB) != profNS2E {
				continue
			}
			addList(builtinProfiles[i].StaticChains)
		}
	}
	if len(out) == 0 {
		return knownStaticChains
	}
	return out
}
