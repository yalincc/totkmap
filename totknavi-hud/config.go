package main

import (
	"encoding/json"
	"os"
	"path/filepath"
)

// HUD 本地配置：位置 / 尺寸 / 透明度 / 上次穿透状态。
// 与 xnavi-gui-config.json 同目录（exe 旁），互不干扰。
type hudConfig struct {
	X       int     `json:"x"`
	Y       int     `json:"y"`
	Width   int     `json:"width"`
	Height  int     `json:"height"`
	Opacity float64 `json:"opacity"`
}

func defaultHudConfig() *hudConfig {
	return &hudConfig{
		X: -1, Y: -1, // -1 = 未校准，交给系统默认位置
		Width: 420, Height: 420, Opacity: 1.0,
	}
}

func configPath() string {
	exe, err := os.Executable()
	if err != nil {
		return "hud-config.json"
	}
	return filepath.Join(filepath.Dir(exe), "hud-config.json")
}

func loadConfig() *hudConfig {
	cfg := defaultHudConfig()
	buf, err := os.ReadFile(configPath())
	if err != nil {
		return cfg
	}
	if e := json.Unmarshal(buf, cfg); e != nil {
		return defaultHudConfig()
	}
	if cfg.Width < 200 || cfg.Width > 1200 {
		cfg.Width = 420
	}
	if cfg.Height < 200 || cfg.Height > 1200 {
		cfg.Height = 420
	}
	if cfg.Opacity < 0.2 || cfg.Opacity > 1.0 {
		cfg.Opacity = 1.0
	}
	return cfg
}

func (c *hudConfig) save() {
	buf, err := json.MarshalIndent(c, "", "  ")
	if err == nil {
		_ = os.WriteFile(configPath(), buf, 0644)
	}
}
