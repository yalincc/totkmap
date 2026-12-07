// totknavi（TOTK live 追踪服务，合并版）
//
// 用途：在本地为互动地图 https://totk.yalin.site/ 提供实时角色追踪。
// 原理：读 Ryujinx / Eden 模拟器进程内存定位玩家坐标 → HTTP API
// （:8766 全接口，手机同 WiFi 可直达 /botw/ 镜像）→ 在线地图页跨域连接
// 显示红点/轨迹/导航。
//
// 合并自 TOTKmap live-go（Ryujinx，V1.8.7）+ live-eden（Eden，V1.1）。
// 定位核心（watch.go）是单一状态机，平台差异全部隔离在 platform*.go。
//
// 用法：totknavi-core.exe [port] [--emu=auto|ryujinx|eden] [--no-open] [--no-save] [--tls] [--tls-cert-dir=DIR]
// V2.1.1：新增 --tls —— 8766 起 HTTPS（手机镜像页 secure context，wakeLock 防息屏生效）。
// 证书默认取工作目录 certs/server.pem + server.key（certs/gen-cert.ps1 一键生成）。

package main

import (
	"bufio"
	"bytes"
	"context"
	"crypto/tls"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"syscall"
	"time"
	"unsafe"
)

const mapURL = "https://totk.yalin.site/?follow=1" // V2.4.0: 导航转跳地图直接 800% + 跟随

var primaryPort = 8766 // 实际主端口由 listenOwnedPorts 回填（8766 被占时顺延）

func main() {
	// GUI 壳（totknavi-gui）按 "YYYY-MM-DD HH:mm:ss.SSS" 前缀解析日志时间列。
	enableLogTimestamps()
	setConsoleTitle("totknavi · TOTK Live")

	port := 8766
	autoOpen := true
	emuSel := "auto" // auto | ryujinx | eden | totkpc
	tlsMode := false // --tls：8766 起 HTTPS（V2.1.1）
	certDir := "certs"
	probeMode := false // --probe：动力学根扫描探针
	autoStart := false // --autostart：命令行调试时自动开启定位（默认 false，由 GUI /control 启停）
	for _, a := range os.Args[1:] {
		switch {
		case a == "--probe":
			probeMode = true
		case a == "--autostart":
			autoStart = true
		case a == "--no-open":
			autoOpen = false
		case a == "--no-save":
			useSaveScan = false
		case a == "--tls":
			tlsMode = true
		case strings.HasPrefix(a, "--tls-cert-dir="):
			certDir = strings.TrimPrefix(a, "--tls-cert-dir=")
		case strings.HasPrefix(a, "--emu="):
			emuSel = strings.ToLower(strings.TrimPrefix(a, "--emu="))
		case strings.HasPrefix(a, "--"):
			// ignore
		default:
			if n, err := strconv.Atoi(a); err == nil {
				port = n
			}
		}
	}
	switch emuSel {
	case "auto", "ryujinx", "eden", "totkpc":
	default:
		fmt.Printf("  unknown --emu=%s (auto|ryujinx|eden|totkpc)\n", emuSel)
		flushLog()
		os.Exit(1)
	}
	if autoStart {
		locateEnabled.Store(true)
	}
	if emuSel != "auto" {
		setForcedKey(emuSel, 0)
	}
	loadSaveDirsFile()

	// 单实例锁：避免同端口重复进程互相干扰。
	if !acquireMutex("Local\\totknavi") {
		fmt.Println("  another totknavi instance is already running - exiting")
		flushLog()
		os.Exit(1)
	}

	fmt.Println("=" + strings.Repeat("=", 61))
	fmt.Println(" totknavi · TOTK live - unified 3-key core")
	fmt.Println("=" + strings.Repeat("=", 61))
	fmt.Printf("  version = %s (core)  keys = %s\n", CoreVersion, keyIDsJoined())

	// ---- 平台/钥匙选择 ----
	autoPlatform = (emuSel == "auto")
	if emuSel != "auto" {
		if k := keyByID(emuSel); k != nil {
			setKey(k)
			if ek, ok := k.(*emuKey); ok && ek.p != nil {
				setPlatform(ek.p)
			}
		} else {
			fmt.Printf("  no key driver named %q\n", emuSel)
			flushLog()
			os.Exit(1)
		}
	}

	// M1 第二步：块世代检测（detectNewBlocks/currentSessionBase/knownBlocks）已随
	// known 快路径一起退役——游戏重启后进程 PID 变化，调度器 Attach 重连、管道以
	// 最新存档锚点重新扫描即可，无需启动前置重启检测。

	// 手机镜像静态目录（/botw/ 托管网页）。
	// --probe 探针模式：只跑动力学根扫描验证，不起 HTTP/状态机/进度服务。
	// 注意：此处绝不能调用 flushLog() —— 它会把日志管道写端关闭并停掉转发
	// 协程，探针后续所有输出将写进已关闭管道而全部丢失（2026-10-23 实测踩坑）。
	if probeMode {
		probeRun()
		flushLog() // probeRun 正常返回（仅"无平台"等提前退出路径）时才兜底刷一次
		os.Exit(0)
	}

	initBotwFS()
	if botwRoot != "" {
		fmt.Printf("  web root -> %s\n", botwRoot)
	} else {
		fmt.Println("  [warn] app dir not found - /botw/ mirror disabled (API only)")
	}

	// v3.4：神庙入口坐标表（进庙双条件判定 / 传送目的地命名）
	loadShrineEntrances()

	progress = newProgressWatcher()
	go progress.loop()

	go navClearLoop() // GUI 清除目标文件通信
	go coordsFileLoop() // GUI 坐标校准文件通信（coords-req.json）
	go stateMachine()
	go statusLoop()

	time.Sleep(500 * time.Millisecond)

	state.mu.RLock()
	st, _ := json.Marshal(map[string]any{
		"ok": state.ok, "gx": state.gx, "gy": state.gy, "gz": state.gz,
		"mx": state.mx, "my": state.my, "layer": state.layer,
		"age": state.age, "verified": state.verified, "copies": state.copies,
		"source": state.source,
	})
	state.mu.RUnlock()
	fmt.Println("")
	fmt.Printf("  serving -> %s\n", st)
	// 独占端口池 8766~8770（SO_EXCLUSIVEADDRUSE，对齐 BOTW xnavi-rc）
	tlsCfg := loadTLSCfgIfEnabled(tlsMode, certDir)
	owned, skipped := listenOwnedPorts(port, tlsCfg)
	if len(owned) == 0 {
		fmt.Printf("  !! HTTP %d~%d 全部被占用：网页端暂不可用，核心服务照常运行\n", port, port+4)
	} else {
		port = owned[0]
		primaryPort = port
		if tlsCfg != nil {
			fmt.Printf("  API -> https://127.0.0.1:%d/pos (http + https dual mode)\n", port)
		} else {
			fmt.Printf("  API -> http://127.0.0.1:%d/pos\n", port)
		}
		if len(skipped) > 0 {
			logInfo("owned ports: %s (被占用跳过: %s)", joinPorts(owned), joinPorts(skipped))
		}
	}
	lanURLMu.Lock()
	lanURLTLS = (tlsCfg != nil)
	lanURL = makeLanURL(primaryPort, "totk", lanURLTLS)
	lanURLUpdatedAt = time.Now()
	initLan := lanURL
	lanURLMu.Unlock()
	if initLan != "" {
		fmt.Printf("  phone mirror (same WiFi) -> %s\n", initLan)
	}
	fmt.Printf("  live map -> %s\n", mapURL)
	fmt.Println("  (Ctrl+C to stop)")

	if autoOpen {
		openBrowser(mapURL)
	}
	select {}
}

// exclusiveAddrControl 给 socket 设 SO_EXCLUSIVEADDRUSE（Windows 独占端口，防静默双重绑定）。
const soExclusiveAddrUse = -5

func exclusiveAddrControl(network, address string, c syscall.RawConn) error {
	if runtime.GOOS != "windows" {
		return nil
	}
	var serr error
	if err := c.Control(func(fd uintptr) {
		serr = syscall.SetsockoptInt(syscall.Handle(fd), syscall.SOL_SOCKET, soExclusiveAddrUse, 1)
	}); err != nil {
		return err
	}
	return serr
}

func loadTLSCfgIfEnabled(tlsMode bool, certDir string) *tls.Config {
	if !tlsMode {
		return nil
	}
	certFile := filepath.Join(certDir, "server.pem")
	keyFile := filepath.Join(certDir, "server.key")
	cert, err := tls.LoadX509KeyPair(certFile, keyFile)
	if err != nil {
		fmt.Printf("  !! --tls 证书缺失/无效（%s），已降级 http 模式\n", certFile)
		return nil
	}
	return &tls.Config{Certificates: []tls.Certificate{cert}, MinVersion: tls.VersionTLS12}
}

func listenOwnedPorts(base int, tlsCfg *tls.Config) (owned []int, skipped []int) {
	lc := net.ListenConfig{Control: exclusiveAddrControl}
	hdl := &server{}
	errLog := log.New(&errFilter{w: os.Stderr}, "", log.LstdFlags)
	for p := base; p < base+5; p++ {
		ln, err := lc.Listen(context.Background(), "tcp", fmt.Sprintf(":%d", p))
		if err != nil {
			skipped = append(skipped, p)
			continue
		}
		owned = append(owned, p)
		if tlsCfg != nil {
			dl := newDualListener(ln, tlsCfg)
			go dl.run()
			go (&http.Server{Handler: hdl, ErrorLog: log.New(io.Discard, "", 0)}).Serve(dl.secure)
			go (&http.Server{Handler: hdl, ErrorLog: errLog}).Serve(dl.plain)
		} else {
			go http.Serve(ln, hdl)
		}
		break
	}
	return owned, skipped
}

func joinPorts(ps []int) string {
	parts := make([]string, len(ps))
	for i, p := range ps {
		parts[i] = strconv.Itoa(p)
	}
	return strings.Join(parts, " ")
}

// ---- 单实例锁（BOTW xnavi 同款）----

var mutexHandle uintptr

func acquireMutex(name string) bool {
	kernel32 := syscall.NewLazyDLL("kernel32.dll")
	createMutexW := kernel32.NewProc("CreateMutexW")
	p, _ := syscall.UTF16PtrFromString(name)
	r, _, lastErr := createMutexW.Call(0, 0, uintptr(unsafe.Pointer(p)))
	if r == 0 {
		return false
	}
	if e, ok := lastErr.(syscall.Errno); ok && e == 183 { // ERROR_ALREADY_EXISTS
		return false
	}
	mutexHandle = r
	return true
}

// makeLanURL 构造移动端镜像 URL：http(s)://<IP>:<port>/botw/?follow=1&game=totk
// V2.1.1：tlsMode 时输出 https（手机镜像页 secure context，wakeLock 防息屏生效）。
func makeLanURL(port int, game string, tlsMode bool) string {
	ip := pickBestLanIPv4()
	if ip == "" {
		return ""
	}
	scheme := "http"
	if tlsMode {
		scheme = "https"
	}
	return fmt.Sprintf("%s://%s:%d/botw/?follow=1&game=%s", scheme, ip, port, game)
}

type lanCandidate struct {
	iface string
	ip    net.IP
}

// isVirtualIfaceName 过滤 Clash TUN / WSL / Docker / 虚拟机 / VPN 等常见虚拟网卡。
func isVirtualIfaceName(name string) bool {
	low := strings.ToLower(strings.TrimSpace(name))
	if low == "" {
		return false
	}
	keywords := []string{
		"clash", "mihomo", "flclash", "sing-box", "nekobox", "meta",
		"wintun", "utun", "tun", "tap", "wireguard", "tailscale", "zerotier",
		"vethernet", "hyper-v", "wsl", "docker", "vmware", "vmnet",
		"virtualbox", "vbox", "loopback", "hamachi", "radmin", "npcap",
		"bluetooth", "isatap", "teredo", "vpn", "nordlynx", "clashmeta",
	}
	for _, kw := range keywords {
		if strings.Contains(low, kw) {
			return true
		}
	}
	return false
}

// isUsableLanIPv4 判断 IPv4 是否适合作为局域网镜像地址（排除回环、链路本地、Clash TUN 198.18/15、CGNAT 100.64/10）。
func isUsableLanIPv4(ip net.IP) bool {
	if ip == nil {
		return false
	}
	v4 := ip.To4()
	if v4 == nil || v4.IsLoopback() || v4.IsLinkLocalUnicast() || v4.IsLinkLocalMulticast() || v4.IsUnspecified() {
		return false
	}
	// Clash / Mihomo TUN 默认网段 198.18.0.0/15
	if v4[0] == 198 && (v4[1] == 18 || v4[1] == 19) {
		return false
	}
	// Tailscale / 运营商 CGNAT 100.64.0.0/10
	if v4[0] == 100 && v4[1] >= 64 && v4[1] <= 127 {
		return false
	}
	return true
}

// lanCandidateScore 数值越小越优先：真实私网（192.168 > 172.16/12 > 10/8）且 WLAN/以太网优先。
func lanCandidateScore(c lanCandidate) int {
	v4 := c.ip.To4()
	score := 100
	if v4 != nil {
		switch {
		case v4[0] == 192 && v4[1] == 168:
			score = 10
		case v4[0] == 172 && v4[1] >= 16 && v4[1] <= 31:
			score = 20
		case v4[0] == 10:
			score = 30
		default:
			score = 50
		}
	}
	low := strings.ToLower(c.iface)
	if strings.Contains(low, "wi-fi") || strings.Contains(low, "wifi") || strings.Contains(low, "wlan") || strings.Contains(low, "无线") {
		score -= 5
	} else if strings.Contains(low, "ethernet") || strings.Contains(low, "以太网") || strings.Contains(low, "本地连接") {
		score -= 3
	}
	return score
}

func selectBestLanIP(cands []lanCandidate, defIP string) string {
	if defIP != "" {
		for _, c := range cands {
			if c.ip.String() == defIP {
				return defIP
			}
		}
	}
	if len(cands) == 0 {
		return ""
	}
	best := cands[0]
	bestScore := lanCandidateScore(best)
	for _, c := range cands[1:] {
		if sc := lanCandidateScore(c); sc < bestScore {
			best = c
			bestScore = sc
		}
	}
	return best.ip.String()
}

// pickBestLanIPv4 优先选真实物理网卡的局域网 IPv4，跳过 Clash TUN / 虚拟机等虚拟网卡。
func pickBestLanIPv4() string {
	defIP := defaultRouteIPv4()
	ifas, err := net.Interfaces()
	if err == nil {
		var cands []lanCandidate
		for _, ifa := range ifas {
			if ifa.Flags&net.FlagUp == 0 || ifa.Flags&net.FlagLoopback != 0 {
				continue
			}
			if isVirtualIfaceName(ifa.Name) {
				continue
			}
			addrs, err := ifa.Addrs()
			if err != nil {
				continue
			}
			for _, a := range addrs {
				var ip net.IP
				switch v := a.(type) {
				case *net.IPNet:
					ip = v.IP
				case *net.IPAddr:
					ip = v.IP
				}
				if !isUsableLanIPv4(ip) {
					continue
				}
				cands = append(cands, lanCandidate{iface: ifa.Name, ip: ip.To4()})
			}
		}
		if picked := selectBestLanIP(cands, defIP); picked != "" {
			return picked
		}
	}
	if parsed := net.ParseIP(defIP); isUsableLanIPv4(parsed) {
		return defIP
	}
	return ""
}

// defaultRouteIPv4 取本机出公网的默认路由 IPv4（UDP dial 不发包，仅选路）；
// 手机与 PC 同 WiFi 时，这个 IP 就是手机能直达的局域网地址。
func defaultRouteIPv4() string {
	conn, err := net.DialTimeout("udp4", "8.8.8.8:80", 200*time.Millisecond)
	if err != nil {
		return ""
	}
	defer conn.Close()
	if la, ok := conn.LocalAddr().(*net.UDPAddr); ok {
		if v4 := la.IP.To4(); v4 != nil {
			return v4.String()
		}
	}
	return ""
}

func openBrowser(url string) {
	// 用默认浏览器打开
	cmd := exec.Command("rundll32", "url.dll,FileProtocolHandler", url)
	if err := cmd.Start(); err != nil {
		fmt.Printf("  (could not open browser: %v)\n", err)
	}
}

// portOwner 返回占用端口的进程描述（netstat + tasklist）。
func portOwner(port int) string {
	out, err := exec.Command("netstat", "-ano").Output()
	if err != nil {
		return ""
	}
	pat := fmt.Sprintf(":%d", port)
	for _, line := range strings.Split(string(out), "\n") {
		if strings.Contains(line, pat) && strings.Contains(line, "LISTENING") {
			f := strings.Fields(line)
			if len(f) >= 5 {
				pid := f[4]
				pout, perr := exec.Command("tasklist", "/FI", "PID eq "+pid, "/FO", "CSV", "/NH").Output()
				if perr == nil {
					name := strings.Trim(strings.SplitN(string(pout), ",", 2)[0], "\"")
					return fmt.Sprintf("%s (pid %s)", name, pid)
				}
				return "pid " + pid
			}
		}
	}
	return ""
}

// ---- 双协议监听（V2.1.1）：同端口 http + https 共存 ----
// 原理：Accept 后预读首字节；0x16（TLS 记录头）→ TLS 通道，否则明文 HTTP 通道。
// 连接被立即关闭（如 GUI 的 TCP 端口探测）→ 首字节读取失败 → 静默丢弃，
// 不再走到 TLS 握手，因此不产生 "TLS handshake error: EOF" 之类刷屏日志。

// bufConn 保存预读缓冲的 bufio.Reader，首字节已在其中。
type bufConn struct {
	net.Conn
	r *bufio.Reader
}

func (c *bufConn) Read(p []byte) (int, error) { return c.r.Read(p) }

// chanListener 从 channel 接收连接（http.Server.Serve 的 listener 接口）。
type chanListener struct {
	addr net.Addr
	ch   chan net.Conn
	done chan struct{}
}

func (l *chanListener) Accept() (net.Conn, error) {
	select {
	case c := <-l.ch:
		return c, nil
	case <-l.done:
		return nil, net.ErrClosed
	}
}
func (l *chanListener) Close() error {
	select {
	case <-l.done:
	default:
		close(l.done)
	}
	return nil
}
func (l *chanListener) Addr() net.Addr { return l.addr }

// dualListener 分派器：底层 tcp 监听 → 按首字节分派到明文/TLS 通道。
type dualListener struct {
	ln     net.Listener
	tlsCfg *tls.Config
	plain  *chanListener
	secure *chanListener
}

func newDualListener(ln net.Listener, tlsCfg *tls.Config) *dualListener {
	return &dualListener{
		ln:     ln,
		tlsCfg: tlsCfg,
		plain:  &chanListener{addr: ln.Addr(), ch: make(chan net.Conn, 16), done: make(chan struct{})},
		secure: &chanListener{addr: ln.Addr(), ch: make(chan net.Conn, 16), done: make(chan struct{})},
	}
}

func (d *dualListener) run() {
	for {
		c, err := d.ln.Accept()
		if err != nil {
			d.plain.Close()
			d.secure.Close()
			return
		}
		go d.dispatch(c)
	}
}

func (d *dualListener) dispatch(c net.Conn) {
	br := bufio.NewReader(c)
	first, err := br.Peek(1)
	if err != nil {
		c.Close() // 连接立即关闭（探测类）→ 静默丢弃
		return
	}
	if first[0] == 0x16 { // TLS ClientHello 首字节
		select {
		case d.secure.ch <- tls.Server(&bufConn{Conn: c, r: br}, d.tlsCfg):
		default:
			c.Close()
		}
		return
	}
	select {
	case d.plain.ch <- &bufConn{Conn: c, r: br}:
	default:
		c.Close()
	}
}

// errFilter 过滤预期内的 TLS 握手错误日志，其余原样输出。
type errFilter struct{ w io.Writer }

func (f *errFilter) Write(p []byte) (int, error) {
	if bytes.Contains(p, []byte("TLS handshake error")) {
		return len(p), nil
	}
	return f.w.Write(p)
}
