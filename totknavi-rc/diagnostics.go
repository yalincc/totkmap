package main

import (
	"archive/zip"
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"path/filepath"
	stdruntime "runtime"
	"strings"
	"time"

	"github.com/wailsapp/wails/v2/pkg/runtime"
)

// defaultDiagUploadURL 诊断日志直发接口（EdgeOne Pages Node Function，沿用旧版）。
const defaultDiagUploadURL = "https://botw.yalin.site/api/diag"

var diagUploadURL = defaultDiagUploadURL

// hostname 机器名（best effort）。
func hostname() string {
	h, err := os.Hostname()
	if err != nil {
		return "unknown"
	}
	return h
}

// tailLinesText 取文件末尾 maxLines 行（诊断包只带尾部，避免上传整套日志）。
func tailLinesText(path string, maxLines int) string {
	buf, err := os.ReadFile(path)
	if err != nil {
		return ""
	}
	lines := strings.Split(strings.ReplaceAll(string(buf), "\r\n", "\n"), "\n")
	if len(lines) > maxLines {
		lines = lines[len(lines)-maxLines:]
	}
	return strings.Join(lines, "\n")
}

// coreLogPath 与 NewApp 里的 logPath 一致（core 输出日志）。
func (a *App) coreLogPath() string { return filepath.Join(a.workDir, "totknavi-core-out.log") }

// buildDiagInfoText 系统信息摘要（含离线地图完整性与小窗浮窗状态一行，方便定位黑屏）。
func (a *App) buildDiagInfoText() string {
	mr := a.mapRoot()
	hasMap := hasLocalMap(mr)
	tilesCnt, tilesBytes := countLocalTiles(mr)
	tilesInfo := fmt.Sprintf("hasLocalMap=%v tilesCount=%d tilesBytes=%d", hasMap, tilesCnt, tilesBytes)
	upd.mu.Lock()
	if upd.tilesExpectedCount > 0 {
		tilesInfo += fmt.Sprintf(" expected=%d/%d incomplete=%v", upd.tilesExpectedCount, upd.tilesExpectedBytes, upd.tilesIncomplete)
	}
	upd.mu.Unlock()

	ovLine := "open=false"
	if a.overlay != nil {
		st := a.overlay.Status()
		ovLine = fmt.Sprintf("open=%v visible=%v source=%s url=%q err=%q", st.Open, st.Visible, st.ActualSource, st.URL, st.Error)
	}
	return fmt.Sprintf(
		"totknavi diagnostics\n====================\nGUI version: %s\nOS: %s/%s\nCPU cores: %d\nHostname: %s\nTime: %s\nworkDir: %s\nmapRoot: %s (%s)\noverlay: %s\n\n",
		appVersion, stdruntime.GOOS, stdruntime.GOARCH, stdruntime.NumCPU(), hostname(),
		time.Now().Format("2006-01-02 15:04:05"), a.workDir, mr, tilesInfo, ovLine,
	)
}

// corePort 从 status.json 读 core 实际监听端口（被占时会顺延），读不到按 8766。
func (a *App) corePort() int {
	buf, err := os.ReadFile(filepath.Join(a.workDir, "status.json"))
	if err == nil {
		var st struct {
			Port int `json:"port"`
		}
		if json.Unmarshal(buf, &st) == nil && st.Port > 0 {
			return st.Port
		}
	}
	return 8766
}

// collectEnvDiag 环境自检：回环 HTTP + 系统代理 + 局域网地址。
// 返回给前端「网络自检」用，也写进诊断包。
func (a *App) collectEnvDiag() map[string]any {
	port := a.corePort()
	res := map[string]any{
		"port":             port,
		"loopbackOk":       false,
		"loopbackErr":      "",
		"proxyEnabled":     false,
		"proxyServer":      "",
		"proxyBypassLocal": true,
		"lanIP":            "",
	}

	client := http.Client{
		Timeout:   1500 * time.Millisecond,
		Transport: &http.Transport{Proxy: nil}, // 回环探测强制绕过系统代理
	}
	resp, err := client.Get(fmt.Sprintf("http://127.0.0.1:%d/pos?who=gui-diag", port))
	if err != nil {
		res["loopbackErr"] = err.Error()
	} else {
		resp.Body.Close()
		res["loopbackOk"] = resp.StatusCode == http.StatusOK
		if resp.StatusCode != http.StatusOK {
			res["loopbackErr"] = fmt.Sprintf("HTTP %d", resp.StatusCode)
		}
	}

	enabled, server, bypass := systemProxy()
	res["proxyEnabled"] = enabled
	res["proxyServer"] = server
	res["proxyBypassLocal"] = bypass
	if ip := lanIPv4(); ip != "" {
		res["lanIP"] = ip
		res["lanUrl"] = fmt.Sprintf("http://%s:%d/botw/?follow=1&game=totk", ip, port)
		// 实测局域网 IP 访问 /pos（绕过系统代理），区分本机回环通但 LAN IP 被拦截的情况
		lanOk := false
		lanErr := ""
		if lResp, err := client.Get(fmt.Sprintf("http://%s:%d/pos?who=gui-diag-lan", ip, port)); err != nil {
			lanErr = err.Error()
		} else {
			lResp.Body.Close()
			lanOk = lResp.StatusCode == http.StatusOK
			if !lanOk {
				lanErr = fmt.Sprintf("HTTP %d", lResp.StatusCode)
			}
		}
		res["lanPosOk"] = lanOk
		res["lanPosErr"] = lanErr
	}

	netProfile, fwSummary := networkEnvDiag(port)
	if netProfile != "" {
		res["netProfile"] = netProfile
	}
	if fwSummary != "" {
		res["firewall"] = fwSummary
	}

	var lines []string
	lines = append(lines, fmt.Sprintf("port=%d loopbackOk=%v err=%q", port, res["loopbackOk"], res["loopbackErr"]))
	lines = append(lines, fmt.Sprintf("proxyEnabled=%v server=%q bypassLocal=%v", res["proxyEnabled"], res["proxyServer"], res["proxyBypassLocal"]))
	lines = append(lines, fmt.Sprintf("lanIP=%v lanPosOk=%v lanPosErr=%q", res["lanIP"], res["lanPosOk"], res["lanPosErr"]))
	if netProfile != "" || fwSummary != "" {
		lines = append(lines, fmt.Sprintf("netProfile=%q firewall=%q", netProfile, fwSummary))
	}
	res["summary"] = strings.Join(lines, "\n")
	return res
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

// isUsableLanIPv4 排除回环、链路本地、Clash TUN 198.18/15、CGNAT 100.64/10。
func isUsableLanIPv4(ip net.IP) bool {
	if ip == nil {
		return false
	}
	v4 := ip.To4()
	if v4 == nil || v4.IsLoopback() || v4.IsLinkLocalUnicast() || v4.IsLinkLocalMulticast() || v4.IsUnspecified() {
		return false
	}
	if v4[0] == 198 && (v4[1] == 18 || v4[1] == 19) {
		return false
	}
	if v4[0] == 100 && v4[1] >= 64 && v4[1] <= 127 {
		return false
	}
	return true
}

// lanIPv4 优先取真实物理网卡的局域网 IPv4（跳过 Clash TUN / WSL / Docker / VMware 等虚拟网卡）。
func lanIPv4() string {
	defIP := ""
	if conn, err := net.DialTimeout("udp4", "8.8.8.8:80", 200*time.Millisecond); err == nil {
		localAddr, ok := conn.LocalAddr().(*net.UDPAddr)
		conn.Close()
		if ok && localAddr.IP != nil {
			if v4 := localAddr.IP.To4(); v4 != nil {
				defIP = v4.String()
			}
		}
	}
	ifaces, err := net.Interfaces()
	if err == nil {
		type cand struct {
			name string
			ip   net.IP
		}
		var cands []cand
		for _, iface := range ifaces {
			if iface.Flags&net.FlagUp == 0 || iface.Flags&net.FlagLoopback != 0 || isVirtualIfaceName(iface.Name) {
				continue
			}
			addrs, err := iface.Addrs()
			if err != nil {
				continue
			}
			for _, addr := range addrs {
				var ip net.IP
				switch v := addr.(type) {
				case *net.IPNet:
					ip = v.IP
				case *net.IPAddr:
					ip = v.IP
				}
				if isUsableLanIPv4(ip) {
					cands = append(cands, cand{name: iface.Name, ip: ip.To4()})
				}
			}
		}
		if defIP != "" {
			for _, c := range cands {
				if c.ip.String() == defIP {
					return defIP
				}
			}
		}
		bestIP := ""
		bestScore := 999
		for _, c := range cands {
			v4 := c.ip
			sc := 50
			switch {
			case v4[0] == 192 && v4[1] == 168:
				sc = 10
			case v4[0] == 172 && v4[1] >= 16 && v4[1] <= 31:
				sc = 20
			case v4[0] == 10:
				sc = 30
			}
			low := strings.ToLower(c.name)
			if strings.Contains(low, "wi-fi") || strings.Contains(low, "wifi") || strings.Contains(low, "wlan") || strings.Contains(low, "无线") {
				sc -= 5
			} else if strings.Contains(low, "ethernet") || strings.Contains(low, "以太网") || strings.Contains(low, "本地连接") {
				sc -= 3
			}
			if sc < bestScore {
				bestScore = sc
				bestIP = v4.String()
			}
		}
		if bestIP != "" {
			return bestIP
		}
	}
	if isUsableLanIPv4(net.ParseIP(defIP)) {
		return defIP
	}
	return ""
}

// NetworkCheck 给前端「网络自检」按钮：一次性返回回环 / 代理 / 局域网结论。
func (a *App) NetworkCheck() map[string]any {
	return a.collectEnvDiag()
}

// UploadDiagnostics 把脱敏诊断摘要 POST 到中转接口发往作者（沿用旧版 API）。
// tags = 用户选的问题标签，note = 补充说明，contact = 可选回复邮箱。
func (a *App) UploadDiagnostics(tags, note, contact string) string {
	env := a.collectEnvDiag()
	diagText, _ := env["summary"].(string)
	// status.json 只带排障需要的字段，避免整包历史和坐标刷屏
	statusBrief := ""
	edition := ""
	emulator := ""
	if buf, e := os.ReadFile(filepath.Join(a.workDir, "status.json")); e == nil {
		var st map[string]any
		if json.Unmarshal(buf, &st) == nil {
			if v, ok := st["family"].(string); ok {
				edition = strings.TrimSpace(v)
			}
			if v, ok := st["emulator"].(string); ok && strings.TrimSpace(v) != "" {
				emulator = strings.TrimSpace(v)
			} else if v, ok := st["key"].(string); ok && strings.TrimSpace(v) != "" {
				emulator = strings.TrimSpace(v)
			}
			keep := map[string]bool{"phase": true, "key": true, "family": true, "emulator": true, "pid": true, "port": true, "ok": true, "verified": true, "save": true, "saveSource": true, "ageSec": true}
			brief := map[string]any{}
			for k, v := range st {
				if keep[k] {
					brief[k] = v
				}
			}
			if b, e := json.Marshal(brief); e == nil {
				statusBrief = string(b)
			}
		}
	}

	payload := map[string]any{
		"game":     "totk",
		"edition":  edition,
		"emulator": emulator,
		"version":  appVersion,
		"tags":     strings.TrimSpace(tags),
		"note":     strings.TrimSpace(note),
		"contact":  strings.TrimSpace(contact),
		"info":     a.buildDiagInfoText(),
		"diag":     diagText,
		"status":   statusBrief,
		"coreLog":  tailLinesText(a.coreLogPath(), 120), // 只带本次会话尾部（配合日志轮转）
	}
	body, err := json.Marshal(payload)
	if err != nil {
		return "打包失败: " + err.Error()
	}
	client := http.Client{Timeout: 10 * time.Second}
	resp, err := client.Post(diagUploadURL, "application/json", bytes.NewReader(body))
	if err != nil {
		return "上传失败: " + err.Error()
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		rb, _ := io.ReadAll(io.LimitReader(resp.Body, 512))
		return fmt.Sprintf("上传失败 (HTTP %d): %s", resp.StatusCode, strings.TrimSpace(string(rb)))
	}
	return "已发送给作者，感谢反馈"
}

// ExportDiagnostics 导出诊断包（zip）：系统信息 + 环境自检 + status.json + core 日志。
// 用户在反馈前点它，选保存位置，把 zip 发回来即可。
func (a *App) ExportDiagnostics() string {
	path, err := runtime.SaveFileDialog(a.ctx, runtime.SaveDialogOptions{
		Title:           "导出诊断包",
		DefaultFilename: fmt.Sprintf("totknavi-diag-%s.zip", time.Now().Format("20060102-150405")),
		Filters:         []runtime.FileFilter{{DisplayName: "ZIP 压缩包", Pattern: "*.zip"}},
	})
	if err != nil || path == "" {
		return "已取消"
	}
	if !strings.HasSuffix(strings.ToLower(path), ".zip") {
		path += ".zip"
	}
	zf, err := os.Create(path)
	if err != nil {
		return "创建失败: " + err.Error()
	}
	defer zf.Close()
	w := zip.NewWriter(zf)

	info := a.buildDiagInfoText()
	if env := a.collectEnvDiag(); env["summary"] != nil {
		info += "=== Env Check ===\n" + env["summary"].(string) + "\n"
	}
	if bw, e := w.Create("info.txt"); e == nil {
		_, _ = bw.Write([]byte(info))
	}
	for _, name := range []string{"status.json", "totknavi-core-out.log"} {
		buf, err := os.ReadFile(filepath.Join(a.workDir, name))
		if err != nil {
			continue
		}
		if bw, e := w.Create(name); e == nil {
			_, _ = bw.Write(buf)
		}
	}
	if err := w.Close(); err != nil {
		return "写入失败: " + err.Error()
	}
	return "已导出: " + path
}
