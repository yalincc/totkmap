//go:build windows

package main

import (
	"strings"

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
