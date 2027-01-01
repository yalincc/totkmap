// HTTP API：供在线地图页（https://totk.yalin.site/）跨域连接。
// 端点：GET /pos、GET/POST /target、GET /rescan、GET /progress、GET /save。
// 所有响应带 CORS 头 + Private Network Access 预检头（Chrome 对
// "公网 HTTPS 页面 → http://127.0.0.1" 的请求强制要求）。
//
// V1.0.0 合并新增：
//   - /pos 增加 lanUrl 字段（手机局域网定位镜像，BOTW V1.5.0 同款协议）
//   - /botw/ 静态托管网页（手机同 WiFi 直接访问，与 /pos 同源，
//     规避 Mixed Content / CORS / PNA；BOTW xnavi v3.0.2 同款）
//
// 蓝本：TOTKmap live-go/server.go（V1.8.7）+ BOTWmap xnavi/server.go（v3.0.2）。

package main

import (
	"compress/gzip"
	_ "embed"
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

type targetT struct {
	Id    any      `json:"id,omitempty"`
	Name  string   `json:"name"`
	X     float64  `json:"x"`
	Y     float64  `json:"y"`
	Z     *float64 `json:"z,omitempty"`
	Type  string   `json:"type"`
	Layer any      `json:"layer,omitempty"` // 18/19/20 或 null
	Ts    float64  `json:"ts"`
}

var (
	targetMu sync.Mutex
	target   *targetT
)

// lanURL 局域网镜像地址（支持 20s 懒刷新，切 Wi-Fi/手机热点无需重启核心）。
var (
	lanURLMu        sync.Mutex
	lanURL          string
	lanURLTLS       bool
	lanURLUpdatedAt time.Time
)

const lanURLRefreshInterval = 20 * time.Second

func currentLanURL() string {
	lanURLMu.Lock()
	cur := lanURL
	stale := lanURLUpdatedAt.IsZero() || time.Since(lanURLUpdatedAt) >= lanURLRefreshInterval
	tlsMode := lanURLTLS
	if stale {
		// 先前移时间戳防并发请求重复刷新
		lanURLUpdatedAt = time.Now()
	}
	lanURLMu.Unlock()
	if !stale {
		return cur
	}
	next := makeLanURL(primaryPort, "totk", tlsMode)
	lanURLMu.Lock()
	if next != "" {
		if next != lanURL && lanURL != "" {
			logInfo("[net] lanURL updated -> %s", next)
		}
		lanURL = next
	}
	res := lanURL
	lanURLMu.Unlock()
	return res
}

// corsHeaders 写入跨域 + PNA 头。
func corsHeaders(w http.ResponseWriter) {
	h := w.Header()
	h.Set("Access-Control-Allow-Origin", "*")
	h.Set("Access-Control-Allow-Private-Network", "true")
	h.Set("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
	h.Set("Access-Control-Allow-Headers", "*")
	h.Set("Access-Control-Expose-Headers", "X-Save-Slot, X-Save-Mtime")
	h.Set("Cache-Control", "no-store")
}

func writeJSON(w http.ResponseWriter, obj any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	corsHeaders(w)
	buf, _ := json.Marshal(obj)
	w.Write(buf)
}

// ---- /botw/ 静态托管 ----
// 网页目录探测顺序：exe 上一级 app/（发布布局：totknavi/ + ../app）→
// 工作目录上级 app/（开发布局：cwd=TOTKmap/totknavi，../app）→
// TOTKmap 开发目录绝对路径 + 相对兜底（BOTW xnavi 同款，release 包也能挂开发目录）。
// 全部缺失时仅 API 可用（核心导航不受影响）。

var (
	botwFSMu   sync.Mutex
	botwFS     http.Handler
	botwRoot   string
)

// mirrorFallbackHTML 手机镜像引导页（go:embed 编译进 exe，v2.1.2 Bug A）。
//
//go:embed mirror_fallback.html
var mirrorFallbackHTML string

// appStatus app/ 就绪三态（v2.1.2 A-fix：GUI 据此显示红/黄/绿提示）。
type appStatus struct {
	Ok     bool   `json:"ok"`
	Root   string `json:"root,omitempty"`
	Reason string `json:"reason"` // "ready" | "not_found" | "no_index"
}

func readMapDirConfig() string {
	exe, err := os.Executable()
	if err != nil {
		return ""
	}
	raw, err := os.ReadFile(filepath.Join(filepath.Dir(exe), "map_dir.txt"))
	if err != nil {
		return ""
	}
	return strings.TrimSpace(string(raw))
}

type gzipResponseWriter struct {
	http.ResponseWriter
	gw          *gzip.Writer
	wroteHeader bool
	useGzip     bool
}

func (g *gzipResponseWriter) WriteHeader(code int) {
	if g.wroteHeader {
		return
	}
	g.wroteHeader = true
	if code == http.StatusOK {
		g.useGzip = true
		g.Header().Set("Content-Encoding", "gzip")
		g.Header().Add("Vary", "Accept-Encoding")
		g.Header().Del("Content-Length")
	}
	g.ResponseWriter.WriteHeader(code)
}

func (g *gzipResponseWriter) Write(b []byte) (int, error) {
	if !g.wroteHeader {
		g.WriteHeader(http.StatusOK)
	}
	if !g.useGzip {
		return g.ResponseWriter.Write(b)
	}
	if g.gw == nil {
		gw, err := gzip.NewWriterLevel(g.ResponseWriter, gzip.BestSpeed)
		if err != nil {
			g.useGzip = false
			return g.ResponseWriter.Write(b)
		}
		g.gw = gw
	}
	return g.gw.Write(b)
}

func (g *gzipResponseWriter) Close() {
	if g.gw != nil {
		_ = g.gw.Close()
	}
}

func isGzipTextExt(p string) bool {
	if p == "" || strings.HasSuffix(p, "/") {
		return true
	}
	switch strings.ToLower(filepath.Ext(p)) {
	case ".html", ".htm", ".js", ".mjs", ".css", ".json", ".svg", ".txt", ".xml":
		return true
	default:
		return false
	}
}

func withStaticCacheHeaders(h http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		p := strings.TrimPrefix(r.URL.Path, "/")
		if strings.HasPrefix(p, "tiles_obj/") {
			w.Header().Set("Cache-Control", "public, max-age=604800")
		} else {
			ext := strings.ToLower(filepath.Ext(p))
			if p == "" || ext == ".html" || ext == ".js" || ext == ".css" || ext == ".json" {
				w.Header().Set("Cache-Control", "no-cache")
			}
		}
		if r.Method == http.MethodGet &&
			r.Header.Get("Range") == "" &&
			strings.Contains(r.Header.Get("Accept-Encoding"), "gzip") &&
			isGzipTextExt(p) {
			gw := &gzipResponseWriter{ResponseWriter: w}
			defer gw.Close()
			h.ServeHTTP(gw, r)
			return
		}
		h.ServeHTTP(w, r)
	})
}

// resolveBotwFS 惰性解析离线地图目录（优先 map_dir.txt 热切换，未设时回退 app/ 等候选）。
func resolveBotwFS() http.Handler {
	botwFSMu.Lock()
	defer botwFSMu.Unlock()

	roots := []string{}
	if custom := readMapDirConfig(); custom != "" {
		roots = append(roots, custom)
	}
	if exe, err := os.Executable(); err == nil {
		roots = append(roots,
			filepath.Join(filepath.Dir(exe), "app"),
			filepath.Join(filepath.Dir(exe), "..", "app"),
		)
	}
	if wd, err := os.Getwd(); err == nil {
		roots = append(roots, filepath.Join(wd, "app"), filepath.Join(wd, "..", "app"))
	}
	roots = append(roots,
		`E:\WorkSpace\TOTKmap\app`,
		`..\TOTKmap\app`,
		`..\..\TOTKmap\app`,
	)
	for _, r := range roots {
		fi, e := os.Stat(r)
		if e == nil && fi.IsDir() {
			if _, idxErr := os.Stat(filepath.Join(r, "index.html")); idxErr == nil {
				if botwFS != nil && strings.EqualFold(botwRoot, r) {
					return botwFS
				}
				botwRoot = r
				botwFS = http.StripPrefix("/botw/", withStaticCacheHeaders(http.FileServer(http.Dir(r))))
				return botwFS
			}
		}
	}
	botwRoot = ""
	botwFS = nil
	return nil
}

func currentAppStatus() appStatus {
	resolveBotwFS()
	botwFSMu.Lock()
	r := botwRoot
	botwFSMu.Unlock()
	if r == "" {
		return appStatus{Ok: false, Reason: "not_found"}
	}
	if _, err := os.Stat(filepath.Join(r, "index.html")); err != nil {
		return appStatus{Ok: false, Root: r, Reason: "no_index"}
	}
	return appStatus{Ok: true, Root: r, Reason: "ready"}
}

func initBotwFS() {
	resolveBotwFS()
}

type server struct{}

func (s *server) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	path := r.URL.Path
	if path == "" {
		path = "/"
	}
	if r.Method == http.MethodOptions {
		w.Header().Set("Access-Control-Allow-Origin", "*")
		w.Header().Set("Access-Control-Allow-Private-Network", "true")
		w.Header().Set("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
		w.Header().Set("Access-Control-Allow-Headers", "Content-Type")
		w.WriteHeader(http.StatusOK)
		return
	}

	// 手机镜像静态页（/botw/ 前缀，与 app/js/live.js 契约对齐，支持 map_dir.txt 热切换）
	if path == "/botw" || strings.HasPrefix(path, "/botw/") {
		if path == "/botw" {
			http.Redirect(w, r, "/botw/?follow=1&game=totk", http.StatusFound)
			return
		}
		if fs := resolveBotwFS(); fs != nil {
			fs.ServeHTTP(w, r)
			return
		}
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		_, _ = w.Write([]byte(mirrorFallbackHTML))
		return
	}

	if path == "/" {
		if resolveBotwFS() != nil {
			http.Redirect(w, r, "/botw/?follow=1&game=totk", http.StatusFound)
			return
		}
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		_, _ = w.Write([]byte(mirrorFallbackHTML))
		return
	}

	switch path {
	case "/control":
		s.handleControl(w, r)
	case "/processes":
		s.handleProcesses(w, r)
	case "/profiles":
		s.handleProfiles(w, r)
	case "/save-dirs":
		s.handleSaveDirs(w, r)
	case "/pos":
		s.handlePos(w, r)
	case "/dragons":
		s.handleDragons(w, r)
	case "/target":
		if r.Method == http.MethodPost {
			s.handleTargetPost(w, r)
		} else {
			if t := getTarget(); t != nil {
				writeJSON(w, t)
			} else {
				writeJSON(w, map[string]any{"ok": false})
			}
		}
	case "/rescan":
		if r.Method == http.MethodGet || r.Method == http.MethodPost {
			requestRescan()
			writeJSON(w, map[string]any{"ok": true, "started": true})
		} else {
			writeJSON(w, map[string]any{"ok": false})
		}
	case "/deep-scan":
		s.handleDeepScan(w, r)
	case "/progress":
		s.handleProgress(w, r)
	case "/save":
		s.handleSave(w, r)
	case "/save/write":
		s.handleSaveWrite(w, r)
	case "/save-info":
		s.handleSaveInfo(w, r)
	case "/manual-marks":
		s.handleManualMarks(w, r)
	case "/ui-prefs":
		s.handleUiPrefs(w, r)
	case "/set-coords":
		if r.Method == http.MethodPost {
			s.handleSetCoords(w, r)
		} else {
			writeJSON(w, map[string]any{"ok": false})
		}
	default:
		writeJSON(w, map[string]any{"ok": false, "error": "unknown endpoint"})
	}
}

// handleSave 原样返回最新 progress.sav 的字节（2026-10-28 新增，对齐 BOTWmap 的 /save）。
//
// 为什么要这个接口：浏览器有安全沙箱，网页**不能**自己打开 G:\...\progress.sav。
// 手动加载是玩家选文件递给网页；自动同步就得由核心把文件字节递过去 ——
// 两边拿到的是同一种 ArrayBuffer，之后都交给 app/js/save-parser.js 在内存里解析。
//
// ★ 这样核心不再承担"统计"职责：新增任何统计项（图鉴、材料、新类别）只改前端一处，
//   核心只负责「找到最新存档 → 原样吐出去」，不必重新编译。
// ★ 兼容：老网页不请求本接口，行为不变；新网页拿不到（老核心 404）会退回 /progress 的 counts。
func (s *server) handleSave(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeJSON(w, map[string]any{"ok": false, "error": "GET only"})
		return
	}
	mt, path := findLatestProgress()
	if path == "" {
		w.WriteHeader(http.StatusNotFound)
		writeJSON(w, map[string]any{"ok": false, "error": "save not found"})
		return
	}
	buf, err := readFileShared(path)
	if err != nil {
		w.WriteHeader(http.StatusInternalServerError)
		writeJSON(w, map[string]any{"ok": false, "error": err.Error()})
		return
	}
	corsHeaders(w)
	w.Header().Set("Content-Type", "application/octet-stream")
	// 槽位与 mtime 放头里：网页要用它显示「存档自动同步 ✓ (slot_00)」与数据新鲜度
	w.Header().Set("X-Save-Slot", filepath.Base(filepath.Dir(path)))
	w.Header().Set("X-Save-Mtime", fmt.Sprintf("%.0f", mt))
	w.Write(buf)
}

// handleSaveInfo 返回最新存档锚点信息（caption.sav 时间戳 + HUD 坐标）。
func (s *server) handleSaveInfo(w http.ResponseWriter, r *http.Request) {
	mt, path := findLatestProgress()
	if path == "" {
		writeJSON(w, map[string]any{"ok": false, "error": "未检测到存档"})
		return
	}
	writeJSON(w, map[string]any{
		"ok":    true,
		"path":  path,
		"slot":  filepath.Base(filepath.Dir(path)),
		"mtime": mt,
		"time":  time.Unix(int64(mt), 0).Format("2006-01-02 15:04:05"),
	})
}

// handleDeepScan 触发 PC 版扩大范围扫描（支持可选 HUD 坐标）。
func (s *server) handleDeepScan(w http.ResponseWriter, r *http.Request) {
	var obj map[string]any
	hasHUD := false
	var hud [3]float32
	if r.Body != nil {
		if json.NewDecoder(r.Body).Decode(&obj) == nil && obj != nil {
			gx, gy, gz := flt(obj["x"]), flt(obj["y"]), flt(obj["z"])
			if gx != 0 || gy != 0 || gz != 0 {
				hasHUD = true
				hud = [3]float32{float32(gx), float32(gy), float32(gz)}
			}
		}
	}
	RequestDeepScan(hasHUD, hud)
	writeJSON(w, map[string]any{"ok": true, "started": true, "wide": true})
}

// handleSetCoords 坐标校准 HTTP 入口：PC 版走 L1 校准适配，Eden 走全 RAM 精确扫描。
func (s *server) handleSetCoords(w http.ResponseWriter, r *http.Request) {
	var obj map[string]any
	if err := json.NewDecoder(r.Body).Decode(&obj); err != nil {
		writeJSON(w, map[string]any{"ok": false, "error": "bad json"})
		return
	}
	gx, gy, gz := flt(obj["x"]), flt(obj["y"]), flt(obj["z"])
	if gx == 0 && gy == 0 && gz == 0 {
		writeJSON(w, map[string]any{"ok": false, "error": "empty coords"})
		return
	}
	if selectedKeyID() == "totkpc" {
		RequestSetCoords([3]float32{float32(gx), float32(gy), float32(gz)})
		writeJSON(w, map[string]any{"ok": true, "message": "calibrating"})
		return
	}
	cs, ok := currentPlatform().(coordsStarter)
	if !ok {
		writeJSON(w, map[string]any{"ok": false, "error": "当前平台不支持坐标校准（支持 TotK-PC / Eden）"})
		return
	}
	resp := cs.coordsLocate(float32(gx), float32(gy), float32(gz))
	writeJSON(w, map[string]any{
		"ok": resp.Ok, "addr": resp.Addr,
		"gx": resp.Gx, "gy": resp.Gy, "gz": resp.Gz,
		"copies": resp.Copies, "error": resp.Error, "durMs": resp.DurMs,
	})
}

func (s *server) handlePos(w http.ResponseWriter, r *http.Request) {
	state.mu.RLock()
	var heading any
	if state.hasHeading {
		heading = state.heading
	}
	var camFacing any
	if state.hasCamFacing {
		camFacing = state.camFacing
	}
	payload := map[string]any{
		"ok":        state.ok,
		"gx":        state.gx,
		"gy":        state.gy,
		"gz":        state.gz,
		"mx":        state.mx,
		"my":        state.my,
		"heading":   heading,
		"camFacing": camFacing,
		"layer":     state.layer,
		"age":       state.age,
		"verified":  state.verified,
		"copies":    state.copies,
		"source":    state.source,
		"locks":     state.locks,
		"rescans":   state.rescans,
		"game":      "totk",
		"app":       "totknavi",
	}
	state.mu.RUnlock()
	// 必须在释放 state.mu.RLock() 后再调 currentPhase()（其内部会再次 RLock state.mu），
	// 否则与定位线程的 state.mu.Lock() 并发时会触发 Go sync.RWMutex 递归读锁死锁。
	payload["phase"] = currentPhase()
	payload["key"] = selectedKeyID()
	payload["family"] = selectedFamily()
	if payload["key"] == "totkpc" {
		if ap := getActiveProfile(); ap != nil && ap.Name != "" {
			payload["profileName"] = ap.Name
		}
	}
	if u := currentLanURL(); u != "" {
		payload["lanUrl"] = u // 手机镜像入口（BOTW V1.5.0 协议，20s 懒刷新）
	}
	payload["appReady"] = currentAppStatus() // v2.1.2 A-fix：app/ 就绪三态（GUI 三色提示）
	targetMu.Lock()
	payload["target"] = target
	targetMu.Unlock()
	if progress != nil {
		_, gen, mt, updated := progress.snapshotPos()
		payload["progressGen"] = gen
		payload["save_mtime"] = mt
		payload["save_updated"] = updated
	}
	payload["manualMarksGen"] = getManualMarksGen()
	payload["uiPrefsGen"] = getUiPrefsGen()
	writeJSON(w, payload)
}

// handleProfiles 列出/切换 PC 版 L1 配置单（GET 返回列表与当前项；POST 按 id 切换，id="auto" 恢复自动识别）。
func (s *server) handleProfiles(w http.ResponseWriter, r *http.Request) {
	if r.Method == http.MethodPost {
		var req struct {
			ID string `json:"id"`
		}
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			writeJSON(w, map[string]any{"ok": false, "error": "invalid json"})
			return
		}
		p, ok := selectProfileByID(req.ID)
		if !ok {
			writeJSON(w, map[string]any{"ok": false, "error": "profile not found"})
			return
		}
		selected := "auto"
		if isActiveProfileForced() {
			selected = p.ID
		}
		writeJSON(w, map[string]any{
			"ok":         true,
			"selected":   selected,
			"activeId":   p.ID,
			"activeName": p.Name,
			"items":      listAvailableProfiles(),
		})
		return
	}
	ap := getActiveProfile()
	selected := "auto"
	if isActiveProfileForced() && ap != nil {
		selected = ap.ID
	}
	activeID, activeName := "", ""
	if ap != nil {
		activeID, activeName = ap.ID, ap.Name
	}
	writeJSON(w, map[string]any{
		"ok":         true,
		"selected":   selected,
		"activeId":   activeID,
		"activeName": activeName,
		"items":      listAvailableProfiles(),
	})
}

// handleProgress 返回 TOTK 服务端现算进度（doneIds + counts，与 live-python 同构）。
func (s *server) handleProgress(w http.ResponseWriter, r *http.Request) {
	if progress == nil {
		writeJSON(w, map[string]any{"ok": false})
		return
	}
	ok, body, _ := progress.snapshot()
	progress.clearUpdated()
	if !ok || len(body) == 0 {
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		corsHeaders(w)
		w.WriteHeader(http.StatusServiceUnavailable)
		w.Write([]byte(`{"ok":false}`))
		return
	}
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	corsHeaders(w)
	w.Write(body)
}

func (s *server) handleTargetPost(w http.ResponseWriter, r *http.Request) {
	var obj map[string]any
	if err := json.NewDecoder(r.Body).Decode(&obj); err != nil {
		obj = map[string]any{}
	}
	if clear, _ := obj["clear"].(bool); clear {
		clearTarget()
		writeJSON(w, map[string]any{"ok": true, "target": nil})
		return
	}
	var zPtr *float64
	if obj["z"] != nil {
		zv := flt(obj["z"])
		zPtr = &zv
	}
	t := &targetT{
		Id:    obj["id"],
		Name:  str(obj["name"]),
		X:     flt(obj["x"]),
		Y:     flt(obj["y"]),
		Z:     zPtr,
		Type:  str(obj["type"]),
		Layer: obj["layer"],
		Ts:    float64(time.Now().UnixNano()) / 1e9,
	}
	setTarget(t)
	writeJSON(w, map[string]any{"ok": true, "target": t})
}

func str(v any) string {
	if s, ok := v.(string); ok {
		return s
	}
	return ""
}

func flt(v any) float64 {
	switch n := v.(type) {
	case float64:
		return n
	case float32:
		return float64(n)
	case int:
		return float64(n)
	}
	return 0
}
