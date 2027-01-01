//go:build !windows

package main

// systemProxy 非 Windows 平台没有注册表，返回"未启用代理"。
func systemProxy() (enabled bool, server string, bypassLocal bool) {
	return false, "", true
}

// networkEnvDiag 非 Windows 平台返回空诊断。
func networkEnvDiag(port int) (netProfile string, firewallSummary string) {
	return "", ""
}
