// updater.go — 程序本体与离线地图的增量更新（S5）。
//
// 设计约束（老大定的三条）：
//  1. 更新源固定 https://botw.yalin.site/update/（可用 update-source.txt 或
//     XNAVI_UPDATE_BASE 覆盖，仅方便本地调试）。
//  2. 地图包装到 exe 同目录的 app/，不给自定义路径。
//  3. 版本号发布那刻才定；本文件不写死任何"未来版本号"。
//
// 增量 = 文件级：清单里每个文件带 sha256，本地哈希一致就跳过，只下不一样的那几个。
// 内容寻址（files/<sha256>）让"没变的文件"永远不用重新上传。
//
// 失败处理：下载/校验任何一步失败都不动现有文件；替换阶段中途失败按备份回滚。
// 程序自身（xnavi.exe）在运行时被占用，先改名成 xnavi.exe.old 再落新文件，
// 界面提示"重启生效"——不做自重启，避免把用户正在看的窗口杀掉。

package main

import (
	"archive/zip"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"io/fs"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"
)

const updateDefaultBase = "https://totk.yalin.site/update/"

// 运行期产物：这些不进清单，也不参与比对（和 tools/gen_manifest.py 保持一致）。
var updateSkipFiles = map[string]bool{
	"status.json": true, "map_config.json": true, "totknavi-core-out.log": true,
	"totknavi.exe.new": true, "totknavi.exe.old": true, "update-source.txt": true,
	"map_dir.txt": true, "manual_marks.json": true, "pc_profile_local.json": true,
	"coords.txt": true, "save_dir.txt": true, "save_dirs.json": true,
	".shared_l1_hash": true,
}
var updateSkipDirs = map[string]bool{"app": true, ".update": true, "diagnostics": true, "backup": true, "profiles": true}
var updateSkipPrefix = []string{"known_", "chain_cache", "totknavi-diag-"}
var updateSkipSuffix = []string{".log", ".err", ".tmp"}

type updEntry struct {
	Path string `json:"p"`
	Hash string `json:"h"`
	Size int64  `json:"s"`
}

type updSection struct {
	Version  string     `json:"version"`
	Build    string     `json:"build,omitempty"` // 内容指纹（同版本内区分构建），老的清单无此字段
	Notes    []string   `json:"notes"`
	Files    []updEntry `json:"files"`
	Count    int        `json:"count"`
	Bytes    int64      `json:"bytes"`
	FilesURL string     `json:"filesUrl,omitempty"` // 该段专属下载基址（地图走在线站点根）
	URLMode  string     `json:"urlMode,omitempty"`  // path=相对路径 / hash=内容寻址（默认 hash）
}

// updTiles 瓦片整包：本地是 1 万张散装 webp，传不进 EdgeOne，只能整包 zip。
type updTiles struct {
	Version           string `json:"version"`
	URL               string `json:"url"`
	SHA256            string `json:"sha256"`
	Size              int64  `json:"size"`
	Count             int    `json:"count,omitempty"`             // 解压后瓦片文件总数
	UncompressedBytes int64  `json:"uncompressedBytes,omitempty"` // 解压后总字节数
}

type updManifest struct {
	Schema    int         `json:"schema"`
	Generated string      `json:"generated"`
	FilesURL  string      `json:"filesUrl"`
	Nav       *updSection `json:"nav"`
	Map       *updSection `json:"map"`
	Tiles     *updTiles   `json:"tiles"`
}

// updState 一次更新的过程状态（界面轮询它画进度条）。
type updState struct {
	mu sync.Mutex

	man       *updManifest
	checkedAt time.Time
	checkErr  string

	busy   bool
	kind   string // nav | map
	phase  string // idle|checking|downloading|verifying|applying|done|error
	msg    string
	errMsg string

	bytesDone  int64
	bytesTotal int64
	filesDone  int
	filesTotal int

	baseUsed           string   // 本次实际使用的更新源（便于排查"读的是哪台服务器"）
	navLocal, mapLocal string   // 本地已装版本（读 state.json / 全等推断）
	navLocalBuild      string   // 本地已装导航内容指纹（老程序无此字段时为空）
	navRemoteBuild     string   // 线上清单的导航内容指纹
	tilesLocal         string   // 本地瓦片版本（装过才有）
	localTilesCount    int      // 本地 tiles_obj 实际文件数（上次检查/体检结果）
	localTilesBytes    int64    // 本地 tiles_obj 实际总字节数
	tilesExpectedCount int      // 清单声明的解压后瓦片文件数
	tilesExpectedBytes int64    // 清单声明的解压后瓦片总字节数
	tilesIncomplete    bool     // 检测到本地瓦片目录残缺（文件数或总字节与清单不符）
	navReady, mapReady bool     // 是否"可更新"
	tilesReady         bool     // 瓦片整包可更新
	pendingRestart     bool     // 程序本体已换，需要重启
	changed            []string // 本次要动的文件（给界面看数量）
}

const updStateFile = ".update/state.json"

type updApplied struct {
	NavVersion   string `json:"navVersion"`
	NavBuild     string `json:"navBuild,omitempty"` // 上次落地的导航内容指纹
	MapVersion   string `json:"mapVersion"`
	TilesVersion string `json:"tilesVersion"`
	TilesCount   int    `json:"tilesCount,omitempty"` // 已验证完整的解压后瓦片文件数
	AppliedAt    string `json:"appliedAt"`
	Pending      bool   `json:"pendingRestart"`
}

var upd = &updState{phase: "idle"}

// updateBase 更新源根地址（以 / 结尾）。
func updateBase(a *App) string {
	if v := strings.TrimSpace(os.Getenv("TOTKNAVI_UPDATE_BASE")); v != "" {
		if !strings.HasSuffix(v, "/") {
			v += "/"
		}
		return v
	}
	if a != nil {
		p := filepath.Join(a.workDir, "update-source.txt")
		if b, err := os.ReadFile(p); err == nil {
			if v := strings.TrimSpace(string(b)); v != "" {
				if !strings.HasSuffix(v, "/") {
					v += "/"
				}
				return v
			}
		}
	}
	return updateDefaultBase
}

func sha256File(p string) (string, error) {
	f, err := os.Open(p)
	if err != nil {
		return "", err
	}
	defer f.Close()
	h := sha256.New()
	if _, err := io.Copy(h, f); err != nil {
		return "", err
	}
	return hex.EncodeToString(h.Sum(nil)), nil
}

func skipUpdatePath(rel string, forNav bool) bool {
	base := filepath.Base(rel)
	if forNav {
		parts := strings.Split(filepath.ToSlash(rel), "/")
		if len(parts) > 1 && updateSkipDirs[parts[0]] {
			return true
		}
		if updateSkipFiles[base] {
			return true
		}
		for _, p := range updateSkipPrefix {
			if strings.HasPrefix(base, p) {
				return true
			}
		}
	}
	for _, s := range updateSkipSuffix {
		if strings.HasSuffix(base, s) {
			return true
		}
	}
	return false
}

// localNavBuildSection 算指定 nav 清单段在本地的内容指纹，和 gen_manifest.py 同算法：
// 清单 nav 段每个文件取本地实际 sha256 → 排序拼接 → sha256 前 8 位。
// 用于干净安装（没 state.json 记录）时判断本地 build，避免空值误判"有更新"。
func localNavBuildSection(workDir string, nav *updSection) string {
	if nav == nil {
		return ""
	}
	hashes := make([]string, 0, len(nav.Files))
	for _, e := range nav.Files {
		if skipUpdatePath(e.Path, true) {
			continue
		}
		full := filepath.Join(workDir, filepath.FromSlash(e.Path))
		h, err := sha256File(full)
		if err != nil {
			return "" // 有文件缺失/读不到 → 不猜 build
		}
		hashes = append(hashes, h)
	}
	if len(hashes) == 0 {
		return ""
	}
	sort.Strings(hashes)
	sum := sha256.Sum256([]byte(strings.Join(hashes, "")))
	return hex.EncodeToString(sum[:])[:8]
}

func localNavBuild(a *App) string {
	upd.mu.Lock()
	var nav *updSection
	if upd.man != nil {
		nav = upd.man.Nav
	}
	upd.mu.Unlock()
	return localNavBuildSection(a.workDir, nav)
}

// localPlan 比对清单与本地文件，返回需要下载的条目与总字节。
func localPlan(root string, sec *updSection, forNav bool) (need []updEntry, total int64) {
	if sec == nil {
		return nil, 0
	}
	for _, e := range sec.Files {
		if skipUpdatePath(e.Path, forNav) {
			continue
		}
		full := filepath.Join(root, filepath.FromSlash(e.Path))
		st, err := os.Stat(full)
		if err != nil || st.Size() != e.Size {
			need = append(need, e)
			total += e.Size
			continue
		}
		h, err := sha256File(full)
		if err != nil || h != e.Hash {
			need = append(need, e)
			total += e.Size
		}
	}
	return need, total
}

func readApplied(a *App) updApplied {
	var ap updApplied
	b, err := os.ReadFile(filepath.Join(a.workDir, filepath.FromSlash(updStateFile)))
	if err == nil {
		_ = json.Unmarshal(b, &ap)
	}
	return ap
}

func writeApplied(a *App, ap updApplied) {
	p := filepath.Join(a.workDir, filepath.FromSlash(updStateFile))
	_ = os.MkdirAll(filepath.Dir(p), 0755)
	b, _ := json.MarshalIndent(ap, "", "  ")
	_ = os.WriteFile(p, b, 0644)
}

// fetchManifest 拉清单（每次都带时间戳，绕开 CDN 长缓存）。
func fetchManifest(a *App) (*updManifest, error) {
	base := updateBase(a)
	url := base + "manifest.json?t=" + fmt.Sprint(time.Now().Unix())
	cli := &http.Client{Timeout: 15 * time.Second}
	resp, err := cli.Get(url)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return nil, fmt.Errorf("清单返回 %d", resp.StatusCode)
	}
	var m updManifest
	if err := json.NewDecoder(resp.Body).Decode(&m); err != nil {
		return nil, err
	}
	if m.Schema != 1 {
		return nil, fmt.Errorf("清单版本不支持：schema=%d", m.Schema)
	}
	if m.FilesURL == "" {
		m.FilesURL = base + "files/"
	}
	if !strings.HasSuffix(m.FilesURL, "/") {
		m.FilesURL += "/"
	}
	return &m, nil
}

const mapDirConfigFile = "map_dir.txt"

func (a *App) navRoot() string { return a.workDir }

// mapRoot 离线地图目录：优先读 workDir/map_dir.txt（用户在「连接」tab 自定义的目录），
// 未设置时默认程序同目录 app/。
func (a *App) mapRoot() string {
	if custom := a.GetMapDir(); custom != "" {
		return custom
	}
	return filepath.Join(a.workDir, "app")
}

// GetMapDir 返回用户自定义的离线地图目录（空字符串 = 使用默认 .\app）。
func (a *App) GetMapDir() string {
	b, err := os.ReadFile(filepath.Join(a.workDir, mapDirConfigFile))
	if err != nil {
		return ""
	}
	return strings.TrimSpace(string(b))
}

// SetMapDir 保存自定义离线地图目录（传空则删除配置文件、恢复默认 .\app）。
// 返回实际生效的目录路径。
func (a *App) SetMapDir(dir string) string {
	d := strings.TrimSpace(dir)
	cfg := filepath.Join(a.workDir, mapDirConfigFile)
	if d == "" {
		_ = os.Remove(cfg)
	} else {
		d = filepath.Clean(d)
		_ = os.WriteFile(cfg, []byte(d+"\n"), 0644)
	}
	// 清空本地已记录的地图版本缓存，让下一次检查更新按新目录重新比对
	upd.mu.Lock()
	upd.mapLocal = ""
	upd.mapReady = false
	upd.mu.Unlock()
	return a.mapRoot()
}

// compareSemVer 比较两个语义化版本号（忽略 v/V 前缀）：
// 返回 >0 表示 a > b，0 表示相等，<0 表示 a < b。
// 遵循 SemVer 规则：正式版 > 预发布版（如 v4.0.0 > v4.0.0-rc3 > v4.0.0-rc2）。
func compareSemVer(a, b string) int {
	pa, pra := splitSemVer(a)
	pb, prb := splitSemVer(b)
	for i := 0; i < 3; i++ {
		if pa[i] != pb[i] {
			if pa[i] > pb[i] {
				return 1
			}
			return -1
		}
	}
	if pra == prb {
		return 0
	}
	if pra == "" {
		return 1
	}
	if prb == "" {
		return -1
	}
	if pra > prb {
		return 1
	}
	return -1
}

func splitSemVer(s string) ([3]int, string) {
	var nums [3]int
	s = strings.TrimSpace(s)
	s = strings.TrimLeft(s, "vV")
	mainPart, pre, _ := strings.Cut(s, "-")
	for i, part := range strings.Split(mainPart, ".") {
		if i >= 3 {
			break
		}
		if n, err := strconv.Atoi(part); err == nil {
			nums[i] = n
		}
	}
	return nums, strings.ToLower(pre)
}

// countLocalTiles 统计 mapRoot/tiles_obj 下的实际文件数与总字节数（只做 WalkDir，不算哈希）。
func countLocalTiles(mapRoot string) (count int, totalBytes int64) {
	if mapRoot == "" {
		return 0, 0
	}
	tilesDir := filepath.Join(mapRoot, "tiles_obj")
	_ = filepath.WalkDir(tilesDir, func(_ string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return nil
		}
		info, ierr := d.Info()
		if ierr != nil {
			return nil
		}
		count++
		totalBytes += info.Size()
		return nil
	})
	return count, totalBytes
}

// hasLocalTiles 检测离线地图目录里是否真的存在三层底图瓦片（避免空目录或单层缺失误判）。
func hasLocalTiles(mapRoot string) bool {
	if mapRoot == "" {
		return false
	}
	tilesDir := filepath.Join(mapRoot, "tiles_obj")
	for _, layer := range []string{"ground", "sky", "depths"} {
		if _, err := os.Stat(filepath.Join(tilesDir, layer, "3", "0_0.webp")); err != nil {
			return false
		}
	}
	return true
}

// hasLocalMap 检测离线地图目录是否具备完整本地地图（index.html + 三层底图瓦片）。
func hasLocalMap(mapRoot string) bool {
	if mapRoot == "" {
		return false
	}
	st, err := os.Stat(filepath.Join(mapRoot, "index.html"))
	if err != nil || st.IsDir() {
		return false
	}
	return hasLocalTiles(mapRoot)
}

// OpenMapDir 打开当前生效的离线地图目录（不存在时回退打开程序目录）。
func (a *App) OpenMapDir() string {
	target := a.mapRoot()
	if st, err := os.Stat(target); err != nil || !st.IsDir() {
		target = a.workDir
	}
	_ = exec.Command("explorer", target).Start()
	return target
}

// UpdateCheck 检查更新：拉清单 + 与本地比对。慢活（要哈希几千个文件）放后台且在锁外执行，
// 界面用 UpdateState() 轮询进度不会被磁盘 I/O 阻塞。
func (a *App) UpdateCheck() map[string]any {
	upd.mu.Lock()
	if upd.busy {
		snap := upd.snapshotLocked()
		upd.mu.Unlock()
		return snap
	}
	upd.busy, upd.kind, upd.phase, upd.msg, upd.errMsg = true, "", "checking", "正在检查…", ""
	upd.mu.Unlock()

	go func() {
		base := updateBase(a)
		m, err := fetchManifest(a)
		if err != nil {
			upd.mu.Lock()
			upd.busy, upd.phase, upd.checkErr = false, "idle", err.Error()
			upd.msg = "检查失败"
			upd.mu.Unlock()
			logToFile(a, "[update] check failed: "+err.Error())
			return
		}

		// 磁盘哈希比对全部在锁外完成，避免阻塞前端 UpdateState() 轮询
		ap := readApplied(a)
		var navNeed, mapNeed int
		var navBytes, mapBytes int64
		if m.Nav != nil {
			need, b := localPlan(a.navRoot(), m.Nav, true)
			navNeed, navBytes = len(need), b
		}
		localMapOK := hasLocalMap(a.mapRoot())
		if m.Map != nil && localMapOK {
			need, b := localPlan(a.mapRoot(), m.Map, false)
			mapNeed, mapBytes = len(need), b
		}
		tilesLocal := ""
		tilesReady := false
		localTilesCount := 0
		var localTilesBytes int64
		tilesExpectedCount := 0
		var tilesExpectedBytes int64
		tilesIncomplete := false
		if m.Tiles != nil {
			tilesExpectedCount = m.Tiles.Count
			tilesExpectedBytes = m.Tiles.UncompressedBytes
			tilesLocal = ap.TilesVersion
			localTilesPresent := hasLocalTiles(a.mapRoot())
			if localTilesPresent {
				// 5A 优化：若 state.json 已记录该版本完整的瓦片数量且与清单一致，直接信任（0 扫描，<1ms）；
				// 仅在首次未记录或版本/数量对不上时才遍历 tiles_obj/，用户亦可随时在更新页点「校验完整性」。
				trusted := ap.TilesVersion == m.Tiles.Version && ap.TilesCount > 0 &&
					(tilesExpectedCount == 0 || ap.TilesCount == tilesExpectedCount)
				if trusted {
					localTilesCount = ap.TilesCount
					localTilesBytes = tilesExpectedBytes
					tilesIncomplete = false
				} else {
					localTilesCount, localTilesBytes = countLocalTiles(a.mapRoot())
					if tilesExpectedCount > 0 && localTilesCount != tilesExpectedCount {
						tilesIncomplete = true
					} else if tilesExpectedBytes > 0 && localTilesBytes != tilesExpectedBytes {
						tilesIncomplete = true
					}
					if !tilesIncomplete && localTilesCount > 0 {
						ap.TilesVersion = m.Tiles.Version
						ap.TilesCount = localTilesCount
						writeApplied(a, ap)
					}
				}
			}
			// 没装过整包、但程序自带完整 app/tiles_obj 时按清单瓦片版本当作已装，避免误导成"未安装/需下载"
			if tilesLocal == "" && localTilesPresent && !tilesIncomplete {
				tilesLocal = m.Tiles.Version
			}
			// 本地没有瓦片目录、瓦片残缺、或版本变了，才算可更新/需重装
			tilesReady = tilesLocal == "" || tilesIncomplete || tilesLocal != m.Tiles.Version
		}
		navLocal := ap.NavVersion
		navLocalBuild := ap.NavBuild
		mapLocal := ap.MapVersion
		navRemoteBuild := ""
		if navLocal == "" || compareSemVer(appVersion, navLocal) > 0 {
			navLocal = appVersion // 干净安装或手动覆盖新版时，以当前程序版本为准
		}
		// 地图包不随程序分发（发布包只有 exe + data + 文档，没有 app/）。
		// 没通过更新器下载过就显示"未下载"——这是诚实的，点下载会从站点取地图文件。
		if m.Nav != nil {
			navRemoteBuild = m.Nav.Build
			if navLocalBuild == "" {
				navLocalBuild = localNavBuildSection(a.workDir, m.Nav)
			}
			if navNeed == 0 && compareSemVer(m.Nav.Version, navLocal) >= 0 {
				navLocal = m.Nav.Version
				navLocalBuild = m.Nav.Build
			}
		}
		if !localMapOK {
			mapLocal = ""
		} else if m.Map != nil && mapNeed == 0 {
			mapLocal = m.Map.Version
		} else if mapLocal == "" {
			mapLocal = "已安装"
		}

		// 更新判定只对应版本号：线上版本严格大于本地版本且有变化文件才提示更新（绝不触发同版本或降级更新）。
		// 独立版（本地无完整离线地图包/瓦片）不提示也不更新 app/，避免灌入无瓦片的残缺地图导致黑屏。
		navReady := m.Nav != nil && compareSemVer(m.Nav.Version, navLocal) > 0 && navNeed > 0
		mapReady := false
		if localMapOK && m.Map != nil && mapNeed > 0 {
			if mapLocal == "已安装" {
				mapReady = true
			} else if mapLocal != "" {
				mapReady = compareSemVer(m.Map.Version, mapLocal) > 0
			}
		}

		upd.mu.Lock()
		upd.man, upd.checkedAt, upd.checkErr, upd.baseUsed = m, time.Now(), "", base
		upd.navReady = navReady
		upd.mapReady = mapReady
		if m.Tiles != nil {
			upd.tilesLocal = tilesLocal
			upd.localTilesCount = localTilesCount
			upd.localTilesBytes = localTilesBytes
			upd.tilesExpectedCount = tilesExpectedCount
			upd.tilesExpectedBytes = tilesExpectedBytes
			upd.tilesIncomplete = tilesIncomplete
			upd.tilesReady = tilesReady
		}
		upd.navLocal = navLocal
		upd.navLocalBuild = navLocalBuild
		upd.navRemoteBuild = navRemoteBuild
		upd.mapLocal = mapLocal
		upd.busy, upd.phase = false, "idle"
		upd.pendingRestart = ap.Pending
		upd.filesTotal, upd.bytesTotal = navNeed+mapNeed, navBytes+mapBytes
		upd.msg = fmt.Sprintf("检查完成：程序 %d 个文件、地图 %d 个文件需要更新", navNeed, mapNeed)
		upd.mu.Unlock()
		logToFile(a, fmt.Sprintf("[update] checked: nav %d files / map %d files", navNeed, mapNeed))
	}()
	return map[string]any{"ok": true, "started": true}
}

// UpdateStart 开始更新。kind = nav | map。
func (a *App) UpdateStart(kind string) map[string]any {
	upd.mu.Lock()
	if upd.busy {
		snap := upd.snapshotLocked()
		upd.mu.Unlock()
		return snap
	}
	if upd.man == nil {
		upd.mu.Unlock()
		return map[string]any{"ok": false, "error": "请先检查更新"}
	}
	if kind == "tiles" {
		t := upd.man.Tiles
		if t == nil || t.URL == "" {
			upd.mu.Unlock()
			return map[string]any{"ok": false, "error": "清单里没有瓦片包"}
		}
		upd.busy, upd.kind, upd.phase = true, "tiles", "downloading"
		upd.bytesDone, upd.bytesTotal = 0, t.Size
		upd.filesDone, upd.filesTotal = 0, 1
		upd.msg, upd.errMsg = "正在下载瓦片包…", ""
		upd.mu.Unlock()
		go a.runTilesUpdate(t)
		return map[string]any{"ok": true, "started": true}
	}

	sec := upd.man.Nav
	root := a.navRoot()
	var tilesToDownload *updTiles
	if kind == "map" {
		sec, root = upd.man.Map, a.mapRoot()
		if !hasLocalTiles(root) || upd.tilesIncomplete {
			t := upd.man.Tiles
			if t == nil || t.URL == "" {
				upd.mu.Unlock()
				return map[string]any{"ok": false, "error": "清单未提供底图瓦片包，请稍后重试或下载整合包"}
			}
			tilesToDownload = t
		}
	}
	if sec == nil {
		upd.mu.Unlock()
		return map[string]any{"ok": false, "error": "清单里没有这一项"}
	}
	need, total := localPlan(root, sec, kind == "nav")
	if len(need) == 0 && tilesToDownload == nil {
		upd.mu.Unlock()
		return map[string]any{"ok": true, "uptodate": true}
	}
	grandBytes := total
	grandFiles := len(need)
	initMsg := "正在下载…"
	if tilesToDownload != nil {
		grandBytes += tilesToDownload.Size
		grandFiles++
		initMsg = "正在下载底图瓦片包…"
	}
	upd.busy, upd.kind, upd.phase = true, kind, "downloading"
	upd.bytesDone, upd.bytesTotal = 0, grandBytes
	upd.filesDone, upd.filesTotal = 0, grandFiles
	upd.msg, upd.errMsg = initMsg, ""
	upd.mu.Unlock()

	go func() {
		var err error
		if tilesToDownload != nil {
			err = a.downloadTilesToPending(tilesToDownload)
			if err == nil {
				upd.mu.Lock()
				upd.filesDone++
				if len(need) > 0 {
					upd.msg = "正在下载地图文件…"
				}
				upd.mu.Unlock()
			}
		}
		if err == nil && len(need) > 0 {
			err = a.runUpdate(kind, sec, root, need, total)
			if err != nil && tilesToDownload != nil {
				// 任一步失败清理刚下的 tiles pending，避免残留半套离线包
				_ = os.RemoveAll(filepath.Join(pendingRoot(a), "tiles"))
			}
		}
		upd.mu.Lock()
		upd.busy = false
		if err != nil {
			upd.phase, upd.errMsg, upd.msg = "error", err.Error(), "更新失败"
		} else {
			// 注意：这里只是"下载完成"，版本号要等 applyPending 落地后才记，
			// 否则界面会以为已经是新版，而磁盘上还是旧的。
			upd.phase, upd.msg = "done", "已下载完成，重启后生效"
			ap := readApplied(a)
			ap.Pending = true
			writeApplied(a, ap)
			upd.pendingRestart = true
			if kind == "nav" {
				upd.navReady = false
			} else {
				upd.mapReady = false
				if tilesToDownload != nil {
					upd.tilesReady = false
				}
			}
		}
		upd.mu.Unlock()
		if err != nil {
			logToFile(a, "[update] apply failed: "+err.Error())
		} else if tilesToDownload != nil {
			logToFile(a, fmt.Sprintf("[update] %s + tiles(%s) downloaded -> %s", kind, tilesToDownload.Version, sec.Version))
		} else {
			logToFile(a, fmt.Sprintf("[update] %s updated to %s", kind, sec.Version))
		}
	}()
	return map[string]any{"ok": true, "started": true}
}

// runUpdate 下载 → 校验 → 备份 → 替换；替换阶段出错按备份回滚。
// downloadTilesToPending 下载并校验瓦片整包到 .update/pending/tiles/，写好 plan.json。
func (a *App) downloadTilesToPending(t *updTiles) error {
	dir := filepath.Join(pendingRoot(a), "tiles")
	_ = os.RemoveAll(dir)
	if err := os.MkdirAll(dir, 0755); err != nil {
		return err
	}
	zipPath := filepath.Join(dir, "tiles.zip")
	cli := &http.Client{Timeout: 0}
	if err := downloadTo(cli, t.URL, zipPath, t.Size, func(n int64) {
		upd.mu.Lock()
		upd.bytesDone += n
		upd.mu.Unlock()
	}); err != nil {
		_ = os.RemoveAll(dir)
		return fmt.Errorf("下载瓦片包失败：%w", err)
	}
	h, herr := sha256File(zipPath)
	if herr != nil || h != t.SHA256 {
		_ = os.RemoveAll(dir)
		return fmt.Errorf("瓦片包校验不通过（可能没下完整，重试即可）")
	}
	if err := writePlan(a, updPlan{Kind: "tiles", Version: t.Version,
		Files: []string{"tiles.zip"}, TilesCount: t.Count, Created: time.Now().Format(time.RFC3339)}); err != nil {
		_ = os.RemoveAll(dir)
		return err
	}
	return nil
}

// runTilesUpdate 下载瓦片整包到待应用区（不在运行中解压/替换）。
func (a *App) runTilesUpdate(t *updTiles) {
	err := a.downloadTilesToPending(t)

	upd.mu.Lock()
	upd.busy = false
	if err != nil {
		upd.phase, upd.errMsg, upd.msg = "error", err.Error(), "瓦片更新失败"
	} else {
		upd.phase, upd.msg = "done", "瓦片包已下载，重启后生效"
		upd.pendingRestart = true
		upd.tilesReady = false
		upd.filesDone = 1
		ap := readApplied(a)
		ap.Pending = true
		writeApplied(a, ap)
	}
	upd.mu.Unlock()
	if err != nil {
		logToFile(a, "[update] tiles download failed: "+err.Error())
	}
}

// runUpdate 只做"下载 + 校验 + 落成待应用计划"，**一个正在用的文件都不动**。
// 真正的替换交给退出后的助手进程（见 runUpdateHelper），这样不会出现
// "文件正被占用时替换"的失败态——和常见软件的更新方式一致。
func (a *App) runUpdate(kind string, sec *updSection, root string, need []updEntry, total int64) error {
	pendingDir := filepath.Join(a.workDir, ".update", "pending", kind)
	_ = os.RemoveAll(pendingDir)
	if err := os.MkdirAll(pendingDir, 0755); err != nil {
		return err
	}
	sort.Slice(need, func(i, j int) bool { return need[i].Path < need[j].Path })
	// 每段可用自己的下载基址：导航走 /update/files/<hash>，地图走在线站点根/<相对路径>。
	filesURL := upd.man.FilesURL
	urlMode := "hash"
	if sec != nil {
		if sec.FilesURL != "" {
			base := sec.FilesURL
			if !strings.HasSuffix(base, "/") {
				base += "/"
			}
			filesURL = base
		}
		if sec.URLMode != "" {
			urlMode = sec.URLMode
		}
	}
	// 8 并发下载 + 连接池复用：1000+ 小文件从几十秒缩到几秒，任意文件失败立刻取消其余 worker。
	const workers = 8
	cli := &http.Client{
		Timeout: 0, // 大文件不设硬超时，靠整体进度判断
		Transport: &http.Transport{
			MaxIdleConns:        workers * 2,
			MaxIdleConnsPerHost: workers,
			MaxConnsPerHost:     workers,
			IdleConnTimeout:     30 * time.Second,
		},
	}

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()

	jobs := make(chan updEntry, len(need))
	for _, e := range need {
		jobs <- e
	}
	close(jobs)

	var (
		wg       sync.WaitGroup
		errMu    sync.Mutex
		firstErr error
	)
	setErr := func(err error) {
		errMu.Lock()
		if firstErr == nil {
			firstErr = err
			cancel()
		}
		errMu.Unlock()
	}

	nw := workers
	if len(need) < nw {
		nw = len(need)
	}
	for w := 0; w < nw; w++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for e := range jobs {
				if ctx.Err() != nil {
					return
				}
				dst := filepath.Join(pendingDir, filepath.FromSlash(e.Path))
				if err := os.MkdirAll(filepath.Dir(dst), 0755); err != nil {
					setErr(err)
					return
				}
				remote := filesURL + e.Hash
				if urlMode == "path" {
					remote = filesURL + strings.TrimPrefix(filepath.ToSlash(e.Path), "/")
				}
				if err := downloadToCtx(ctx, cli, remote, dst, e.Size, func(n int64) {
					upd.mu.Lock()
					upd.bytesDone += n
					upd.mu.Unlock()
				}); err != nil {
					_ = os.Remove(dst)
					if ctx.Err() == nil {
						setErr(fmt.Errorf("下载 %s 失败：%w", e.Path, err))
					}
					return
				}
				h, err := sha256File(dst)
				if err != nil || h != e.Hash {
					_ = os.Remove(dst)
					setErr(fmt.Errorf("%s 校验不通过（文件可能损坏，重试即可）", e.Path))
					return
				}
				upd.mu.Lock()
				upd.filesDone++
				upd.mu.Unlock()
			}
		}()
	}
	wg.Wait()
	if firstErr != nil {
		return firstErr
	}

	rels := make([]string, 0, len(need))
	for _, e := range need {
		rels = append(rels, e.Path)
	}

	plan := updPlan{
		Kind: kind, Version: sec.Version, Build: sec.Build, Files: rels,
		Created: time.Now().Format(time.RFC3339),
	}
	if err := writePlan(a, plan); err != nil {
		return err
	}
	upd.mu.Lock()
	upd.phase = "ready"
	upd.pendingRestart = true
	upd.msg = "已下载完成，重启后生效"
	upd.mu.Unlock()
	return nil
}

// ---- 待应用计划（下载完 → 重启 → 退出后替换）----

type updPlan struct {
	Kind       string   `json:"kind"` // nav | map
	Version    string   `json:"version"`
	Build      string   `json:"build,omitempty"` // 清单里的内容指纹，落地后记进 state.json
	Files      []string `json:"files"`
	TilesCount int      `json:"tilesCount,omitempty"` // tiles 计划期望解压出的文件数
	Created    string   `json:"created"`
	Attempts   int      `json:"attempts"`
}

func pendingRoot(a *App) string { return filepath.Join(a.workDir, ".update", "pending") }

func planPath(a *App, kind string) string {
	return filepath.Join(pendingRoot(a), kind, "plan.json")
}

func writePlan(a *App, p updPlan) error {
	b, _ := json.MarshalIndent(p, "", "  ")
	return os.WriteFile(planPath(a, p.Kind), b, 0644)
}

func readPlan(a *App, kind string) (updPlan, bool) {
	var p updPlan
	b, err := os.ReadFile(planPath(a, kind))
	if err != nil {
		return p, false
	}
	if json.Unmarshal(b, &p) != nil || len(p.Files) == 0 {
		return p, false
	}
	return p, true
}

func listPlans(a *App) []updPlan {
	var out []updPlan
	for _, k := range []string{"nav", "map", "tiles"} {
		if p, ok := readPlan(a, k); ok {
			out = append(out, p)
		}
	}
	return out
}

func hasPending(a *App) bool { return len(listPlans(a)) > 0 }

// applyPending 把 plan 里的文件从 pending 搬到目标目录；有备份，失败回滚。
func applyPending(a *App, p updPlan) error {
	if p.Kind == "tiles" {
		return applyTiles(a, p)
	}
	root := a.workDir
	if p.Kind == "map" {
		root = a.mapRoot()
	}
	srcDir := filepath.Join(pendingRoot(a), p.Kind)
	backupRoot := filepath.Join(a.workDir, ".update", "backup-"+time.Now().Format("20060102-150405")+"-"+p.Kind)

	done := make([]string, 0, len(p.Files))
	rollback := func() {
		for _, rel := range done {
			bk := filepath.Join(backupRoot, filepath.FromSlash(rel))
			dst := filepath.Join(root, filepath.FromSlash(rel))
			if _, err := os.Stat(bk); err == nil {
				_ = os.MkdirAll(filepath.Dir(dst), 0755)
				_ = copyFile(bk, dst)
			} else {
				_ = os.Remove(dst)
			}
		}
	}

	for _, rel := range p.Files {
		src := filepath.Join(srcDir, filepath.FromSlash(rel))
		dst := filepath.Join(root, filepath.FromSlash(rel))
		if err := os.MkdirAll(filepath.Dir(dst), 0755); err != nil {
			rollback()
			return err
		}
		if _, err := os.Stat(dst); err == nil {
			bk := filepath.Join(backupRoot, filepath.FromSlash(rel))
			if err := os.MkdirAll(filepath.Dir(bk), 0755); err != nil {
				rollback()
				return fmt.Errorf("创建备份目录失败：%w", err)
			}
			if err := copyFile(dst, bk); err != nil {
				rollback()
				return fmt.Errorf("备份 %s 失败：%w", rel, err)
			}
		}
		if err := replaceFile(src, dst); err != nil {
			rollback()
			return fmt.Errorf("写入 %s 失败：%w", rel, err)
		}
		done = append(done, rel)
	}

	_ = os.RemoveAll(srcDir)
	_ = os.Remove(pendingRoot(a))
	pruneUpdateBackups(a, 1)

	ap := readApplied(a)
	if p.Kind == "nav" {
		ap.NavVersion = p.Version
		ap.NavBuild = p.Build
		upd.mu.Lock()
		upd.navLocal, upd.navReady = p.Version, false
		upd.navLocalBuild = p.Build
		upd.mu.Unlock()
	} else {
		ap.MapVersion = p.Version
		upd.mu.Lock()
		upd.mapLocal, upd.mapReady = p.Version, false
		upd.mu.Unlock()
	}
	ap.AppliedAt = time.Now().Format(time.RFC3339)
	ap.Pending = hasPending(a)
	writeApplied(a, ap)
	logToFile(a, fmt.Sprintf("[update] applied %s -> %s (%d files)", p.Kind, p.Version, len(p.Files)))
	return nil
}

// applyTiles 解压瓦片整包并整目录替换（目录改名，不逐文件覆盖——1 万个文件太慢）。
func applyTiles(a *App, p updPlan) error {
	pendingZip := filepath.Join(pendingRoot(a), "tiles", "tiles.zip")
	mapRoot := a.mapRoot()
	target := filepath.Join(mapRoot, "tiles_obj")
	// 临时解压目录建在 mapRoot 同目录内，保证与 target 同盘符，避免跨盘符 os.Rename 报 EXDEV
	tmp := filepath.Join(mapRoot, ".tiles-new")
	_ = os.RemoveAll(tmp)
	if err := os.MkdirAll(tmp, 0755); err != nil {
		return err
	}
	n, err := unzipTo(pendingZip, tmp)
	if err != nil {
		_ = os.RemoveAll(tmp)
		return fmt.Errorf("解压瓦片包失败：%w", err)
	}
	if n == 0 {
		_ = os.RemoveAll(tmp)
		return fmt.Errorf("瓦片包是空的")
	}
	if p.TilesCount > 0 && n != p.TilesCount {
		_ = os.RemoveAll(tmp)
		return fmt.Errorf("瓦片解压文件数不符：期望 %d，实际 %d", p.TilesCount, n)
	}

	backup := filepath.Join(mapRoot, ".tiles-old-"+time.Now().Format("20060102-150405"))
	hasOld := false
	if _, err := os.Stat(target); err == nil {
		if err := os.Rename(target, backup); err != nil {
			_ = os.RemoveAll(tmp)
			return fmt.Errorf("备份旧瓦片失败：%w", err)
		}
		hasOld = true
	} else {
		_ = os.MkdirAll(filepath.Dir(target), 0755)
	}
	if err := os.Rename(tmp, target); err != nil {
		if hasOld {
			_ = os.Rename(backup, target) // 回滚
		}
		_ = os.RemoveAll(tmp)
		return fmt.Errorf("替换瓦片目录失败：%w", err)
	}
	if hasOld {
		_ = os.RemoveAll(backup)
	}

	_ = os.RemoveAll(filepath.Join(pendingRoot(a), "tiles"))
	_ = os.Remove(pendingRoot(a)) // 空了就顺手删掉

	ap := readApplied(a)
	ap.TilesVersion = p.Version
	ap.TilesCount = n
	ap.AppliedAt = time.Now().Format(time.RFC3339)
	ap.Pending = hasPending(a)
	writeApplied(a, ap)
	upd.mu.Lock()
	upd.tilesLocal, upd.tilesReady, upd.tilesIncomplete = p.Version, false, false
	upd.localTilesCount = n
	upd.mu.Unlock()
	logToFile(a, fmt.Sprintf("[update] applied tiles -> %s (%d files)", p.Version, n))
	return nil
}

// unzipTo 解压到目标目录（拒绝越界路径，防 zip-slip）。
func unzipTo(zipPath, dst string) (int, error) {
	zr, err := zip.OpenReader(zipPath)
	if err != nil {
		return 0, err
	}
	defer zr.Close()
	n := 0
	for _, f := range zr.File {
		name := filepath.Clean(filepath.FromSlash(f.Name))
		if strings.HasPrefix(name, "..") || filepath.IsAbs(name) {
			return n, fmt.Errorf("压缩包里有非法路径：%s", f.Name)
		}
		full := filepath.Join(dst, name)
		if f.FileInfo().IsDir() {
			_ = os.MkdirAll(full, 0755)
			continue
		}
		if err := os.MkdirAll(filepath.Dir(full), 0755); err != nil {
			return n, err
		}
		rc, err := f.Open()
		if err != nil {
			return n, err
		}
		out, err := os.Create(full)
		if err != nil {
			rc.Close()
			return n, err
		}
		_, err = io.Copy(out, rc)
		out.Close()
		rc.Close()
		if err != nil {
			return n, err
		}
		n++
	}
	return n, nil
}

func applyPendingAll(a *App) error {
	for _, p := range listPlans(a) {
		if err := applyPending(a, p); err != nil {
			return err
		}
	}
	return nil
}

// waitProcessGone 等旧进程退出（退出后文件才不会被占用）。
func waitProcessGone(pid int, d time.Duration) bool {
	if pid <= 0 {
		return true
	}
	deadline := time.Now().Add(d)
	for time.Now().Before(deadline) {
		h, err := syscall.OpenProcess(syscall.PROCESS_QUERY_INFORMATION, false, uint32(pid))
		if err != nil {
			return true // 打不开 ＝ 已经没了
		}
		var code uint32
		err = syscall.GetExitCodeProcess(h, &code)
		syscall.CloseHandle(h)
		if err != nil || code != 259 { // 259 = STILL_ACTIVE
			return true
		}
		time.Sleep(200 * time.Millisecond)
	}
	return false
}

// spawnHelper 复制自身到 .update/upd.exe 并以助手模式启动：等旧进程退出 → 替换文件
// → 重新拉起界面。助手跑的是副本，所以 xnavi.exe 本身没有被占用，可以直接覆盖。
func spawnHelper(a *App, relaunch bool) error {
	exe, err := os.Executable()
	if err != nil {
		return err
	}
	dir := filepath.Join(a.workDir, ".update")
	if err := os.MkdirAll(dir, 0755); err != nil {
		return err
	}
	helper := filepath.Join(dir, "upd.exe")
	_ = os.Remove(helper)
	if err := copyFile(exe, helper); err != nil {
		return err
	}
	args := []string{"--apply-update", fmt.Sprintf("--pid=%d", os.Getpid()), "--workdir=" + a.workDir}
	if relaunch {
		args = append(args, "--relaunch")
	}
	cmd := exec.Command(helper, args...)
	cmd.Dir = a.workDir
	cmd.SysProcAttr = &syscall.SysProcAttr{CreationFlags: 0x00000008}
	return cmd.Start()
}

// runUpdateHelper 助手模式：--apply-update [--pid=N] [--relaunch]
func runUpdateHelper() (int, bool) {
	apply, relaunch, pid := false, false, 0
	for _, s := range os.Args[1:] {
		switch {
		case s == "--apply-update":
			apply = true
		case s == "--relaunch":
			relaunch = true
		case strings.HasPrefix(s, "--pid="):
			fmt.Sscanf(strings.TrimPrefix(s, "--pid="), "%d", &pid)
		}
	}
	if !apply {
		return 0, false
	}
	a := NewApp()
	if !waitProcessGone(pid, 60*time.Second) {
		logToFile(a, "[update] helper: 旧进程 60 秒未退出，继续尝试替换")
	}
	if err := applyPendingAll(a); err != nil {
		logToFile(a, "[update] helper: apply failed: "+err.Error())
	}
	if relaunch {
		exe, err := os.Executable()
		if err == nil {
			// 助手自己不是 totknavi.exe，目标路径固定
			target := filepath.Join(a.workDir, "totknavi.exe")
			if _, err := os.Stat(target); err != nil {
				target = exe
			}
			cmd := exec.Command(target)
			cmd.Dir = a.workDir
			cmd.SysProcAttr = &syscall.SysProcAttr{CreationFlags: 0x00000008}
			_ = cmd.Start()
		}
	}
	return 0, true
}

func downloadTo(cli *http.Client, url, dst string, want int64, onBytes func(int64)) error {
	return downloadToCtx(context.Background(), cli, url, dst, want, onBytes)
}

func downloadToCtx(ctx context.Context, cli *http.Client, url, dst string, want int64, onBytes func(int64)) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return err
	}
	resp, err := cli.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return fmt.Errorf("HTTP %d", resp.StatusCode)
	}
	f, err := os.Create(dst)
	if err != nil {
		return err
	}
	defer f.Close()
	var got int64
	buf := make([]byte, 64*1024)
	for {
		n, err := resp.Body.Read(buf)
		if n > 0 {
			if _, werr := f.Write(buf[:n]); werr != nil {
				return werr
			}
			got += int64(n)
			if onBytes != nil {
				onBytes(int64(n))
			}
		}
		if err == io.EOF {
			break
		}
		if err != nil {
			return err
		}
	}
	if want > 0 && got != want {
		return fmt.Errorf("大小不符：期望 %d，实际 %d", want, got)
	}
	return nil
}

// replaceFile 先写临时文件再原子改名，避免"写一半断电"留下半个文件。
func replaceFile(src, dst string) error {
	tmp := dst + ".tmp"
	if err := copyFile(src, tmp); err != nil {
		_ = os.Remove(tmp)
		return err
	}
	if err := os.Rename(tmp, dst); err != nil {
		// Windows 上目标存在时 Rename 会失败：先删再改
		if rmErr := os.Remove(dst); rmErr == nil {
			if err2 := os.Rename(tmp, dst); err2 == nil {
				return nil
			}
		}
		_ = os.Remove(tmp)
		return err
	}
	return nil
}

func copyFile(src, dst string) error {
	in, err := os.Open(src)
	if err != nil {
		return err
	}
	defer in.Close()
	out, err := os.Create(dst)
	if err != nil {
		return err
	}
	if _, err := io.Copy(out, in); err != nil {
		out.Close()
		return err
	}
	return out.Close()
}

// UpdateState 界面轮询用。
func (a *App) UpdateState() map[string]any {
	upd.mu.Lock()
	snap := upd.snapshotLocked()
	hasRemoteFull := upd.man != nil && upd.man.Map != nil && upd.man.Tiles != nil && upd.man.Tiles.URL != ""
	var installBytes int64
	if hasRemoteFull {
		installBytes = upd.man.Map.Bytes + upd.man.Tiles.Size
	}
	upd.mu.Unlock()
	mr := a.mapRoot()
	fullLocal := hasLocalMap(mr)
	if !fullLocal {
		snap["mapLocal"] = ""
	} else if snap["mapLocal"] == "" {
		snap["mapLocal"] = "已安装"
	}
	snap["tilesInstalled"] = hasLocalTiles(mr)
	snap["mapCanInstall"] = !fullLocal && hasRemoteFull
	snap["mapInstallBytes"] = installBytes
	return snap
}

func (s *updState) snapshotLocked() map[string]any {
	out := map[string]any{
		"busy": s.busy, "kind": s.kind, "phase": s.phase, "msg": s.msg,
		"error": s.errMsg, "checkError": s.checkErr,
		"bytesDone": s.bytesDone, "bytesTotal": s.bytesTotal,
		"filesDone": s.filesDone, "filesTotal": s.filesTotal,
		"navLocal": s.navLocal, "mapLocal": s.mapLocal,
		"navLocalBuild": s.navLocalBuild, "navRemoteBuild": s.navRemoteBuild,
		"tilesLocal": s.tilesLocal, "tilesReady": s.tilesReady,
		"localTilesCount": s.localTilesCount, "localTilesBytes": s.localTilesBytes,
		"tilesExpectedCount": s.tilesExpectedCount, "tilesExpectedBytes": s.tilesExpectedBytes,
		"tilesIncomplete": s.tilesIncomplete,
		"navReady": s.navReady, "mapReady": s.mapReady,
		"pendingRestart": s.pendingRestart,
		"base":           s.baseUsed,
		"version":        appVersion,
	}
	if out["base"] == "" {
		out["base"] = updateBase(nil)
	}
	if s.man != nil {
		out["checkedAt"] = s.checkedAt.Format("2006-01-02 15:04")
		if s.man.Nav != nil {
			out["navVersion"] = s.man.Nav.Version
			out["navBuild"] = s.man.Nav.Build
			out["navNotes"] = s.man.Nav.Notes
			out["navBytes"] = s.man.Nav.Bytes
		}
		if s.man.Map != nil {
			out["mapVersion"] = s.man.Map.Version
			out["mapNotes"] = s.man.Map.Notes
			out["mapBytes"] = s.man.Map.Bytes
		}
		if s.man.Tiles != nil {
			out["tilesVersion"] = s.man.Tiles.Version
			out["tilesBytes"] = s.man.Tiles.Size
			out["tilesURL"] = s.man.Tiles.URL
		}
	}
	return out
}

// VerifyTiles 供用户在【更新】页手动触发瓦片完整性校验（平时启动检查走 state.json 零扫描快路径）。
func (a *App) VerifyTiles() map[string]any {
	mapRoot := a.mapRoot()
	present := hasLocalTiles(mapRoot)
	var count int
	var bytes int64
	if present {
		count, bytes = countLocalTiles(mapRoot)
	}
	upd.mu.Lock()
	expCount := upd.tilesExpectedCount
	expBytes := upd.tilesExpectedBytes
	ver := ""
	if upd.man != nil && upd.man.Tiles != nil {
		ver = upd.man.Tiles.Version
	}
	incomplete := !present || (expCount > 0 && count != expCount) || (expBytes > 0 && bytes != expBytes)
	upd.localTilesCount = count
	upd.localTilesBytes = bytes
	upd.tilesIncomplete = incomplete
	if ver != "" {
		upd.tilesReady = upd.tilesLocal == "" || incomplete || upd.tilesLocal != ver
	}
	upd.mu.Unlock()

	if !incomplete && count > 0 && ver != "" {
		ap := readApplied(a)
		ap.TilesVersion = ver
		ap.TilesCount = count
		writeApplied(a, ap)
	}
	return map[string]any{
		"ok":            !incomplete,
		"present":       present,
		"count":         count,
		"bytes":         bytes,
		"expectedCount": expCount,
		"expectedBytes": expBytes,
	}
}

// applyPendingExe 启动时收尾：上次把 xnavi.exe 换成了 .new/.old 的话，这里不再
// 需要做事（换名已完成），只清理残留的 .old 和多余的历史更新备份，避免目录里堆垃圾。
func applyPendingExe(a *App) {
	old := filepath.Join(a.workDir, "totknavi.exe.old")
	if _, err := os.Stat(old); err == nil {
		if err := os.Remove(old); err == nil {
			logToFile(a, "[update] cleaned previous totknavi.exe.old")
		}
	}
	pruneUpdateBackups(a, 1)
}

// pruneUpdateBackups 按 kind（nav/map）只保留最新 keep 份 .update/backup-* 目录。
func pruneUpdateBackups(a *App, keep int) {
	if a == nil || keep < 0 {
		return
	}
	updateDir := filepath.Join(a.workDir, ".update")
	entries, err := os.ReadDir(updateDir)
	if err != nil {
		return
	}
	byKind := make(map[string][]string)
	for _, e := range entries {
		if !e.IsDir() {
			continue
		}
		name := e.Name()
		if !strings.HasPrefix(name, "backup-") {
			continue
		}
		kind := "other"
		if idx := strings.LastIndex(name, "-"); idx >= 0 && idx+1 < len(name) {
			k := name[idx+1:]
			if k == "nav" || k == "map" || k == "tiles" {
				kind = k
			}
		}
		byKind[kind] = append(byKind[kind], name)
	}
	for _, list := range byKind {
		if len(list) <= keep {
			continue
		}
		sort.Strings(list)
		for _, old := range list[:len(list)-keep] {
			_ = os.RemoveAll(filepath.Join(updateDir, old))
		}
	}
}

// logToFile 更新日志追加到 GUI 日志，便于"反馈问题"带出去。
func logToFile(a *App, line string) {
	if a == nil {
		return
	}
	f, err := os.OpenFile(a.logPath, os.O_CREATE|os.O_WRONLY|os.O_APPEND, 0644)
	if err != nil {
		return
	}
	defer f.Close()
	fmt.Fprintf(f, "%s   %s\n", time.Now().Format("2006-01-02 15:04:05.000"), line)
}


// ---- 无界面自检（脚本与排查用）----
//
//	xnavi.exe --update-check            只检查，打印状态 JSON
//	xnavi.exe --update-apply=nav|map    检查并执行更新，打印结果 JSON
//
// 不改变正常启动路径；有任何 unknown 参数时照旧进界面。

func runUpdateCLI() (int, bool) {
	var check bool
	var applyKind, downloadKind string
	for _, a := range os.Args[1:] {
		switch {
		case a == "--update-check":
			check = true
		case strings.HasPrefix(a, "--update-apply="):
			applyKind = strings.TrimPrefix(a, "--update-apply=")
			check = true
		case strings.HasPrefix(a, "--update-download="):
			downloadKind = strings.TrimPrefix(a, "--update-download=")
			applyKind = downloadKind
			check = true
		}
	}
	stageOnly := downloadKind != ""
	if !check {
		return 0, false
	}

	a := NewApp()
	a.startup(nil)
	a.UpdateCheck()
	waitIdle := func(limit time.Duration) {
		deadline := time.Now().Add(limit)
		for time.Now().Before(deadline) {
			st := a.UpdateState()
			if st["busy"] == false && st["phase"] != "checking" {
				return
			}
			time.Sleep(120 * time.Millisecond)
		}
	}
	waitIdle(60 * time.Second)

	if applyKind != "" {
		a.UpdateStart(applyKind)
		time.Sleep(300 * time.Millisecond) // 等后台协程把 busy 置上，避免立刻就"看起来空闲"
		deadline := time.Now().Add(30 * time.Minute)
		for time.Now().Before(deadline) {
			st := a.UpdateState()
			if st["busy"] == false {
				ph := st["phase"]
				if ph == "done" || ph == "error" || ph == "idle" {
					break // idle = 已是最新，没有可下的
				}
			}
			time.Sleep(150 * time.Millisecond)
		}
	}
	// 下载完成后：--update-apply 立即落地；--update-download 只留待应用计划。
	// 判定看"有没有待应用计划"，不看本次检查是否成功——断网也能把已下好的应用掉。
	if applyKind != "" && !stageOnly && hasPending(a) {
		if err := applyPendingAll(a); err != nil {
			fmt.Println("apply error:", err.Error())
		}
	}
	b, _ := json.MarshalIndent(a.UpdateState(), "", "  ")
	fmt.Println(string(b))
	if st := a.UpdateState(); st["phase"] == "error" || st["checkError"] != "" {
		return 1, true
	}
	return 0, true
}

// bumpAttempts 计划尝试次数 +1；超过 3 次说明环境有问题（权限/被杀软拦），
// 不能再无限重启下去，交给调用方放弃。
func bumpAttempts(a *App) int {
	maxN := 0
	for _, p := range listPlans(a) {
		p.Attempts++
		if p.Attempts > maxN {
			maxN = p.Attempts
		}
		_ = writePlan(a, p)
	}
	return maxN
}

// abandonPending 放弃待应用更新（清掉计划与暂存文件），程序照常运行。
func abandonPending(a *App, why string) {
	_ = os.RemoveAll(pendingRoot(a))
	ap := readApplied(a)
	ap.Pending = false
	writeApplied(a, ap)
	logToFile(a, "[update] abandoned pending update: "+why)
}

// cleanupHelper 删掉上次留下的助手副本（正被占用就下次再说）。
func cleanupHelper(a *App) {
	_ = os.Remove(filepath.Join(a.workDir, ".update", "upd.exe"))
}
