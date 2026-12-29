package main

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"syscall"
	"time"

	"github.com/wailsapp/wails/v2/pkg/runtime"
)

// appVersion 只在发布那一刻改（项目铁律：没 push 前不另起版本号）。
const appVersion = "v4.1.6"

// App Wails 外壳：只做三件事——拉起/停止 core、把 core 日志转给界面、报版本。
// 定位与存档的开关全部走 core 的 /control，外壳不掺和业务。
type App struct {
	mu      sync.Mutex
	ctx     context.Context
	workDir string
	cmd     *exec.Cmd
	logPath string
	logOff  int64
	overlay *overlayManager
}

func NewApp() *App {
	dir := "."
	if wd := argValue("--workdir="); wd != "" {
		dir = wd // 助手进程（.update/upd.exe）从父目录运行，必须显式指定
	} else if exe, err := os.Executable(); err == nil {
		dir = filepath.Dir(exe)
		if filepath.Base(dir) == ".update" { // 没传参数也不能把 .update 当工作目录
			dir = filepath.Dir(dir)
		}
	}
	return &App{
		workDir: dir,
		logPath: filepath.Join(dir, "totknavi-core-out.log"),
		overlay: newOverlayManager(dir),
	}
}

func (a *App) startup(ctx context.Context) {
	a.ctx = ctx
	applyPendingExe(a) // 上次更新把 totknavi.exe 换掉了，这里清残留
	a.rotateCoreLog()  // GUI 启动即归档上次日志
	go a.SyncCloudProfiles() // 静默同步云端 PC L1 配置单（失败不打扰）
}

func (a *App) onShutdown(ctx context.Context) {
	if a.overlay != nil {
		a.overlay.Shutdown()
	}
	a.StopCore()
}

// Version 供界面显示（也写进 /pos 之外的地方）。
func (a *App) Version() string { return appVersion }

func (a *App) corePath() string { return filepath.Join(a.workDir, "totknavi-core.exe") }

// rotateCoreLog 每次启动 core 前把上次日志归档为带时间戳的 .log，最多保留 7 份。
func (a *App) rotateCoreLog() {
	const keep = 7
	if st, e := os.Stat(a.logPath); e != nil || st.Size() == 0 {
		return
	}
	stamp := time.Now().Format("20060102-150405")
	archived := filepath.Join(a.workDir, "totknavi-core-out-"+stamp+".log")
	if err := os.Rename(a.logPath, archived); err != nil {
		return
	}
	matches, _ := filepath.Glob(filepath.Join(a.workDir, "totknavi-core-out-*.log"))
	if len(matches) > keep {
		sort.Strings(matches)
		for _, old := range matches[:len(matches)-keep] {
			_ = os.Remove(old)
		}
	}
}

// StartCore 拉起核心。**不带 --autostart**：定位由界面经 /control 开启（Q3）。
func (a *App) StartCore() string {
	a.mu.Lock()
	defer a.mu.Unlock()
	if a.cmd != nil && a.cmd.Process != nil {
		return "already running"
	}
	exe := a.corePath()
	if _, err := os.Stat(exe); err != nil {
		return "找不到核心程序 totknavi-core.exe（应与本程序同目录）"
	}
	// 日志按会话轮转：每次启动 core 前归档上次日志，最多保留 7 份，本次日志干净。
	a.rotateCoreLog()
	f, err := os.OpenFile(a.logPath, os.O_CREATE|os.O_WRONLY|os.O_APPEND, 0644)
	if err != nil {
		return "无法写日志: " + err.Error()
	}
	cmd := exec.Command(exe, "--no-open")
	cmd.Dir = a.workDir
	// 隐藏控制台窗口，避免弹黑框；输出走上面的日志文件。
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true, CreationFlags: 0x08000000}
	cmd.Stdout = f
	cmd.Stderr = f
	if err := cmd.Start(); err != nil {
		f.Close()
		return "启动失败: " + err.Error()
	}
	a.cmd = cmd
	go func() {
		cmd.Wait()
		f.Close()
		a.mu.Lock()
		if a.cmd == cmd {
			a.cmd = nil
		}
		a.mu.Unlock()
	}()
	return "started"
}

// StopCore 仅用于退出程序时收尾；日常"停止导航"必须走 /control，不能杀进程。
func (a *App) StopCore() string {
	a.mu.Lock()
	defer a.mu.Unlock()
	if a.cmd != nil && a.cmd.Process != nil {
		_ = a.cmd.Process.Kill()
		a.cmd = nil
	}
	return "stopped"
}

func (a *App) CoreRunning() bool {
	a.mu.Lock()
	defer a.mu.Unlock()
	return a.cmd != nil && a.cmd.Process != nil
}

// PollLogs 增量读取核心日志（界面日志面板用）。
func (a *App) PollLogs() []string {
	a.mu.Lock()
	defer a.mu.Unlock()
	fi, err := os.Stat(a.logPath)
	if err != nil {
		return nil
	}
	if fi.Size() < a.logOff {
		a.logOff = 0 // 文件被重建
	}
	if fi.Size() == a.logOff {
		return nil
	}
	f, err := os.Open(a.logPath)
	if err != nil {
		return nil
	}
	defer f.Close()
	if _, err := f.Seek(a.logOff, 0); err != nil {
		return nil
	}
	buf := make([]byte, fi.Size()-a.logOff)
	n, _ := f.Read(buf)
	a.logOff += int64(n)
	if n == 0 {
		return nil
	}
	var out []string
	start := 0
	for i := 0; i < n; i++ {
		if buf[i] == '\n' {
			line := string(buf[start:i])
			if line != "" {
				out = append(out, line)
			}
			start = i + 1
		}
	}
	a.logOff -= int64(n - start) // 不完整的尾行留到下次
	return out
}

// argValue 取 --key=value 形式的参数值。
func argValue(prefix string) string {
	for _, a := range os.Args[1:] {
		if strings.HasPrefix(a, prefix) {
			return strings.TrimPrefix(a, prefix)
		}
	}
	return ""
}

// RestartApp 用当前 exe 重新拉起自己并退出（更新程序本体后生效用）。
// 先停 core：core 的 exe 可能刚被换过，让新进程重新拉起新的 core。
func (a *App) RestartApp() string {
	a.StopCore()
	if hasPending(a) {
		bumpAttempts(a)
	}
	// 统一交给助手（等旧进程完全退出释放单实例锁 → 如有 pending 则替换 → 再启动 xnavi.exe），
	// 避免无 pending 时直接拉起新进程撞到旧进程的 SingleInstanceLock 后双双退出。
	if err := spawnHelper(a, true); err != nil {
		return "重启失败：" + err.Error()
	}
	if a.ctx != nil {
		runtime.Quit(a.ctx)
	}
	time.Sleep(500 * time.Millisecond)
	os.Exit(0)
	return "restarting"
}

// WorkDir 程序所在目录（连接页显示离线地图路径用）。
func (a *App) WorkDir() string { return a.workDir }

// SetZoom 按缩放档位等比调整窗口尺寸（基准 520×375）。
// 前端 CSS zoom 已把内容等比放大，这里同步放大窗口，避免"大字挤在小窗里"。
func (a *App) SetZoom(v float64) {
	if v <= 0 || v > 3 || a.ctx == nil {
		return
	}
	baseW, baseH := 520, 375
	w, h := int(float64(baseW)*v), int(float64(baseH)*v)
	// 每档的最小尺寸 = 该档默认尺寸：可放大，但不能缩回小档（否则排版被压坏）。
	// 切回标准档时 min 也跟着降回 520×375。
	runtime.WindowSetMinSize(a.ctx, w, h)
	runtime.WindowSetSize(a.ctx, w, h)
}

// OpenMap 用系统默认浏览器打开地图（与小地图浮窗共用「优先本地 / 在线」配置）。
// 本地存在离线地图且配置为优先本地时，自动按需拉起 core 并打开 http://127.0.0.1:<port>/botw/?follow=1；
// 否则自动回退到在线地图 https://totk.yalin.site/?follow=1。
func (a *App) OpenMap() string {
	src := "local"
	if a.overlay != nil {
		src = a.overlay.Status().Config.Source
	}
	url, _ := a.resolveMapURL(src, false, true, "rect")
	runtime.BrowserOpenURL(a.ctx, url)
	return url
}

// OpenSaveEditor 用系统默认浏览器打开存档修改器（优先本地 /botw/save-edit/editor.html，否则回退在线站）。
func (a *App) OpenSaveEditor() string {
	src := "local"
	if a.overlay != nil {
		src = a.overlay.Status().Config.Source
	}
	mapURL, _ := a.resolveMapURL(src, false, true, "rect")
	base := strings.TrimSuffix(strings.Split(mapURL, "?")[0], "/")
	u := base + "/save-edit/editor.html?from=navi"
	runtime.BrowserOpenURL(a.ctx, u)
	return u
}

// OpenUrl 用系统默认浏览器打开任意链接（网盘 / GitHub / 官网），仅允许 http/https 协议。
func (a *App) OpenUrl(url string) string {
	u := strings.TrimSpace(url)
	low := strings.ToLower(u)
	if !strings.HasPrefix(low, "https://") && !strings.HasPrefix(low, "http://") {
		return ""
	}
	runtime.BrowserOpenURL(a.ctx, u)
	return u
}

// OpenLogDir 打开程序目录（日志与状态都在这里）。
func (a *App) OpenLogDir() string {
	_ = exec.Command("explorer", a.workDir).Start()
	return a.workDir
}

// OpenSaveDir 打开当前存档所在目录（传入为空时从 status.json 兜底）。
func (a *App) OpenSaveDir(savePath string) string {
	p := strings.TrimSpace(savePath)
	if p == "" {
		if sv, ok := a.SaveInfo()["save"].(string); ok {
			p = strings.TrimSpace(sv)
		}
	}
	if p == "" {
		return "未检测到存档"
	}
	dir := p
	if st, err := os.Stat(p); err != nil || !st.IsDir() {
		dir = filepath.Dir(p)
	}
	if st, err := os.Stat(dir); err != nil || !st.IsDir() {
		return "存档目录不存在"
	}
	_ = exec.Command("explorer", dir).Start()
	return dir
}

// CleanupStaleCore 结束上次残留的 core 进程。
// 新版设计：GUI 启动只显示界面，core 只在用户点定位时才拉起。所以启动时若发现
// 上一次会话遗留的 core，直接结束它，保证下一次定位跑的是全新进程（避免旧代码/旧状态）。
// 本 GUI 自己启动的 core（a.cmd）不在这里处理。
func (a *App) CleanupStaleCore() string {
	buf, err := os.ReadFile(filepath.Join(a.workDir, "status.json"))
	if err != nil {
		return ""
	}
	var st map[string]any
	if json.Unmarshal(buf, &st) != nil {
		return ""
	}
	// GUI 启动即清空上次会话的存档字段，避免显示上一次的 Ryujinx 目录/时间/来源标签。
	// 新 core 定位后会重新写入，界面自然更新。
	for _, k := range []string{"save", "saveSource", "saveMtime", "playtime", "koroks"} {
		delete(st, k)
	}
	if p, ok := st["progress"].(map[string]any); ok {
		for _, k := range []string{"save", "saveSource", "saveMtime", "playtime", "koroks"} {
			delete(p, k)
		}
	}
	if clean, e := json.Marshal(st); e == nil {
		_ = os.WriteFile(filepath.Join(a.workDir, "status.json"), clean, 0644)
	}
	pidF, _ := st["corePid"].(float64)
	pid := int(pidF)
	if pid <= 0 {
		return ""
	}
	a.mu.Lock()
	self := a.cmd != nil && a.cmd.Process != nil && a.cmd.Process.Pid == pid
	a.mu.Unlock()
	if self {
		return "" // 本进程启动的，不动
	}
	if !isStaleCoreProcess(pid, a.workDir) {
		return "" // PID 已被其他程序复用或已退出，绝不误杀
	}
	p, err := os.FindProcess(pid)
	if err != nil {
		return ""
	}
	_ = p.Kill()
	return fmt.Sprintf("已结束残留 core %d", pid)
}

// readProfilePlaytime 从 PC 版 profile\playtime.txt（"total_seconds N"）读取累计游玩秒数。
func readProfilePlaytime(savePath string) int {
	clean := filepath.Clean(savePath)
	low := strings.ToLower(clean)
	idx := strings.Index(low, string(filepath.Separator)+"profile"+string(filepath.Separator))
	if idx < 0 {
		return 0
	}
	ptPath := filepath.Join(clean[:idx], "profile", "playtime.txt")
	raw, err := os.ReadFile(ptPath)
	if err != nil {
		return 0
	}
	fields := strings.Fields(string(raw))
	for i := 0; i < len(fields)-1; i++ {
		if fields[i] == "total_seconds" {
			var sec int
			if _, err := fmt.Sscanf(fields[i+1], "%d", &sec); err == nil && sec > 0 {
				return sec
			}
		}
	}
	return 0
}

// SaveInfo 从 status.json 读当前存档信息（对齐 v3.3.4：一次拿全 save/playtime/saveMtime/saveSource）。
// 直接读状态文件而不是走 /pos，避免 core 版本差异导致字段缺失。
func (a *App) SaveInfo() map[string]any {
	out := map[string]any{"save": "", "saveSource": "", "saveMtime": 0, "playtime": 0, "key": "", "emuVer": ""}
	buf, err := os.ReadFile(filepath.Join(a.workDir, "status.json"))
	if err != nil {
		return out
	}
	var st map[string]any
	if json.Unmarshal(buf, &st) != nil {
		return out
	}
	if v, ok := st["key"].(string); ok {
		out["key"] = v
	}
	if v, ok := st["emuVer"].(string); ok {
		out["emuVer"] = v
	}
	if v, ok := st["save"].(string); ok {
		out["save"] = v
	}
	if v, ok := st["saveSource"].(string); ok {
		out["saveSource"] = v
	}
	if v, ok := st["saveMtime"].(float64); ok {
		out["saveMtime"] = int64(v)
	}
	if p, ok := st["progress"].(map[string]any); ok {
		for _, k := range []string{"save", "saveSource", "saveMtime", "playtime", "koroks"} {
			if v, exists := p[k]; exists {
				out[k] = v
			}
		}
		// 18 项探索度：进度 tab 也走 status.json，避免 /progress 接口偶发 503。
		// 但必须以"当前存档存在"为门禁：core 停了以后 status.json 是残留快照，
		// 里面 counts/stats 是上一个存档的数据，save 已清空——此时不能带出，
		// 否则进度 tab 显示旧档数字、存档 tab 却显示无档，两边不同步。
		if sv, ok := p["save"].(string); ok && sv != "" {
			if v, exists := p["counts"]; exists {
				out["counts"] = v
			}
			if v, exists := p["stats"]; exists {
				out["stats"] = v
			}
		}
	}
	if sv, ok := out["save"].(string); ok && sv != "" {
		// 若核心未上报 playtime，尝试读取 PC 版 profile\playtime.txt
		if pt, ok := out["playtime"].(float64); !ok || pt <= 0 {
			if ptI, ok2 := out["playtime"].(int); !ok2 || ptI <= 0 {
				if sec := readProfilePlaytime(sv); sec > 0 {
					out["playtime"] = sec
				}
			}
		}
		// 缓存最近一次成功读到的存档元数据，下次启动导航无活动定位时也能展示
		cache := map[string]any{
			"save":       out["save"],
			"saveSource": out["saveSource"],
			"saveMtime":  out["saveMtime"],
			"playtime":   out["playtime"],
			"key":        out["key"],
			"emuVer":     out["emuVer"],
		}
		if b, err := json.MarshalIndent(cache, "", "  "); err == nil {
			_ = os.WriteFile(filepath.Join(a.workDir, "last_save.json"), b, 0o644)
		}
	} else {
		if lb, err := os.ReadFile(filepath.Join(a.workDir, "last_save.json")); err == nil {
			var last map[string]any
			if json.Unmarshal(lb, &last) == nil {
				if lsv, ok := last["save"].(string); ok && lsv != "" {
					for _, k := range []string{"save", "saveSource", "saveMtime", "playtime", "key", "emuVer"} {
						if v, exists := last[k]; exists {
							out[k] = v
						}
					}
					out["isLast"] = true
				}
			}
		}
	}
	return out
}

// PickDir 让用户选一个目录（模拟器存档目录用）。
func (a *App) PickDir(title string) string {
	if title == "" {
		title = "选择目录"
	}
	dir, err := runtime.OpenDirectoryDialog(a.ctx, runtime.OpenDialogOptions{Title: title})
	if err != nil {
		return ""
	}
	return dir
}

