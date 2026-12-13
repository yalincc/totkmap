package main

import (
	"os"
	"path/filepath"
	"testing"
)

func TestOverlayConfigNormalizeAndPersist(t *testing.T) {
	dir := t.TempDir()

	// 默认配置
	def := loadOverlayConfig(dir)
	if def.Source != "local" || def.Width != 380 || def.Height != 380 || def.Opacity != 100 || def.Hotkey != "F8" {
		t.Fatalf("unexpected default config: %+v", def)
	}

	// 越界值归一化 + 持久化
	saveOverlayConfig(dir, OverlayConfig{
		Source:       "invalid",
		X:            100,
		Y:            200,
		Width:        50,   // 过小 -> 380
		Height:       9999, // 过大 -> 380
		Opacity:      10,   // <30 -> 30
		ClickThrough: true,
		Hotkey:       "alt+m",
	})

	loaded := loadOverlayConfig(dir)
	if loaded.Source != "local" {
		t.Fatalf("expected source local, got %q", loaded.Source)
	}
	if loaded.X != 100 || loaded.Y != 200 {
		t.Fatalf("expected pos (100,200), got (%d,%d)", loaded.X, loaded.Y)
	}
	if loaded.Width != 380 || loaded.Height != 380 {
		t.Fatalf("expected normalized size 380x380, got %dx%d", loaded.Width, loaded.Height)
	}
	if loaded.Opacity != 30 {
		t.Fatalf("expected opacity clamped to 30, got %d", loaded.Opacity)
	}
	if !loaded.ClickThrough {
		t.Fatalf("expected clickThrough true")
	}
	if loaded.Hotkey != "ALT+M" {
		t.Fatalf("expected hotkey ALT+M, got %q", loaded.Hotkey)
	}
}

func TestParseHotkeySpec(t *testing.T) {
	if _, _, ok := parseHotkeySpec("NONE"); ok {
		t.Fatalf("NONE should disable hotkey")
	}
	mods, vk, ok := parseHotkeySpec("F8")
	if !ok || mods != 0 || vk != 0x77 {
		t.Fatalf("F8 mismatch: mods=%x vk=%x ok=%v", mods, vk, ok)
	}
	mods, vk, ok = parseHotkeySpec("Alt+M")
	if !ok || mods != 0x0001 || vk != 0x4D {
		t.Fatalf("Alt+M mismatch: mods=%x vk=%x ok=%v", mods, vk, ok)
	}
}

func TestResolveOverlayURLFallbackToOnline(t *testing.T) {
	dir := t.TempDir()
	a := &App{workDir: dir}

	// 强制在线
	u, src := a.resolveOverlayURL("online")
	if u != onlineMapURL || src != "online" {
		t.Fatalf("expected online fallback, got %q (%q)", u, src)
	}

	// 优先本地但目录无 app/index.html -> 自动回退在线
	u, src = a.resolveOverlayURL("local")
	if u != onlineMapURL || src != "online" {
		t.Fatalf("expected fallback to online when no local map, got %q (%q)", u, src)
	}

	// 优先本地且仅有残缺 app/index.html（缺 tiles_obj 三层瓦片）-> 自动回退在线
	appDir := filepath.Join(dir, "app")
	if err := os.MkdirAll(appDir, 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(appDir, "index.html"), []byte("<html></html>"), 0644); err != nil {
		t.Fatal(err)
	}
	u, src = a.resolveOverlayURL("local")
	if u != onlineMapURL || src != "online" {
		t.Fatalf("expected fallback to online when tiles_obj missing, got %q (%q)", u, src)
	}
}
