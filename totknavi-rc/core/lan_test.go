package main

import (
	"net"
	"testing"
)

func TestIsVirtualIfaceName(t *testing.T) {
	virtuals := []string{
		"Clash", "Meta", "Mihomo", "vEthernet (WSL)", "vEthernet (Default Switch)",
		"VMware Network Adapter VMnet8", "DockerNAT", "Tailscale", "ZeroTier One",
		"utun3", "WireGuard Tunnel", "Bluetooth Network Connection",
	}
	for _, n := range virtuals {
		if !isVirtualIfaceName(n) {
			t.Errorf("expected %q to be detected as virtual interface", n)
		}
	}
	physicals := []string{"WLAN", "Wi-Fi", "以太网", "Ethernet", "本地连接", "en0"}
	for _, n := range physicals {
		if isVirtualIfaceName(n) {
			t.Errorf("expected %q to be treated as physical interface", n)
		}
	}
}

func TestIsUsableLanIPv4(t *testing.T) {
	bad := []string{
		"127.0.0.1",
		"169.254.12.34",
		"198.18.0.1",
		"198.19.255.254",
		"100.64.0.1",
		"100.100.2.3",
		"0.0.0.0",
		"::1",
	}
	for _, s := range bad {
		if isUsableLanIPv4(net.ParseIP(s)) {
			t.Errorf("expected %s to be unusable", s)
		}
	}
	good := []string{"192.168.1.100", "192.168.137.1", "10.0.0.8", "172.20.10.2"}
	for _, s := range good {
		if !isUsableLanIPv4(net.ParseIP(s)) {
			t.Errorf("expected %s to be usable", s)
		}
	}
}

func TestSelectBestLanIP(t *testing.T) {
	cands := []lanCandidate{
		{iface: "以太网", ip: net.ParseIP("10.0.0.5").To4()},
		{iface: "WLAN", ip: net.ParseIP("192.168.31.88").To4()},
	}
	// 默认路由被 Clash TUN 劫持（198.18.0.1 不在 cands 中）→ 应选 WLAN 192.168.31.88
	if got := selectBestLanIP(cands, "198.18.0.1"); got != "192.168.31.88" {
		t.Fatalf("clash tun fallback: got %q, want 192.168.31.88", got)
	}
	// 默认路由就是物理以太网 → 应尊重默认路由 10.0.0.5
	if got := selectBestLanIP(cands, "10.0.0.5"); got != "10.0.0.5" {
		t.Fatalf("respect physical default route: got %q, want 10.0.0.5", got)
	}
}
