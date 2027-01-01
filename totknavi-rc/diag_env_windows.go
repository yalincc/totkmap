//go:build windows

package main

import (
	"context"
	"fmt"
	"os/exec"
	"strings"
	"syscall"
	"time"

	"golang.org/x/sys/windows/registry"
)

// systemProxy 读 Windows 系统代理设置（网络自检 / 诊断包用）。
// bypassLocal = 是否绕过 127.0.0.1 / localhost；没开代理时视为 true。
func systemProxy() (enabled bool, server string, bypassLocal bool) {
	k, err := registry.OpenKey(registry.CURRENT_USER,
		`Software\Microsoft\Windows\CurrentVersion\Internet Settings`, registry.QUERY_VALUE)
	if err != nil {
		return false, "", true
	}
	defer k.Close()
	on, _, e1 := k.GetIntegerValue("ProxyEnable")
	srv, _, _ := k.GetStringValue("ProxyServer")
	ovr, _, _ := k.GetStringValue("ProxyOverride")
	if e1 != nil || on != 1 {
		return false, srv, true
	}
	lower := strings.ToLower(ovr)
	bypass := strings.Contains(lower, "127.0.0.1") || strings.Contains(lower, "<local>") || strings.Contains(lower, "localhost")
	return true, srv, bypass
}

func runHiddenCmd(ctx context.Context, name string, args ...string) string {
	cmd := exec.CommandContext(ctx, name, args...)
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true, CreationFlags: 0x08000000}
	out, err := cmd.Output()
	if err != nil && len(out) == 0 {
		return ""
	}
	return strings.TrimSpace(string(out))
}

// networkEnvDiag 采集 Windows 网络配置文件类别（Public/Private/Domain）与入站防火墙放行概要。
// 只读、隐藏黑框、限时 2.5s，失败返回空字符串不影响主流程。
func networkEnvDiag(port int) (netProfile string, firewallSummary string) {
	ctx, cancel := context.WithTimeout(context.Background(), 2500*time.Millisecond)
	defer cancel()

	// 1. 当前活动网络配置文件（Public 常会拦截手机局域网访问）
	prof := runHiddenCmd(ctx, "powershell", "-NoProfile", "-NonInteractive", "-Command",
		`@(Get-NetConnectionProfile -ErrorAction SilentlyContinue | ForEach-Object { "$($_.InterfaceAlias)=$($_.NetworkCategory)" }) -join ', '`)
	netProfile = strings.TrimSpace(prof)

	// 2. 防火墙入站规则排查（按 totknavi-core.exe 程序或监听端口筛选）
	psFW := fmt.Sprintf(`$rules = @(Get-NetFirewallRule -Direction Inbound -Enabled True -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName -match 'totknavi' }); $portRules = @(Get-NetFirewallPortFilter -ErrorAction SilentlyContinue | Where-Object { $_.LocalPort -eq '%d' } | ForEach-Object { Get-NetFirewallRule -AssociatedNetFirewallPortFilter $_ -ErrorAction SilentlyContinue | Where-Object { $_.Direction -eq 'Inbound' -and $_.Enabled -eq 'True' } }); $all = @($rules + $portRules | Sort-Object -Property Name -Unique); if ($all.Count -eq 0) { 'none' } else { ($all | ForEach-Object { "$($_.DisplayName):$($_.Action)/$($_.Profile)" }) -join '; ' }`, port)
	fw := runHiddenCmd(ctx, "powershell", "-NoProfile", "-NonInteractive", "-Command", psFW)
	firewallSummary = strings.TrimSpace(fw)
	if len(firewallSummary) > 300 {
		firewallSummary = firewallSummary[:300] + "..."
	}
	return netProfile, firewallSummary
}
