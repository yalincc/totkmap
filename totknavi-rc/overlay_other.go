//go:build !windows

package main

type overlayManager struct {
	workDir string
	cfg     OverlayConfig
}

func newOverlayManager(workDir string) *overlayManager {
	return &overlayManager{workDir: workDir, cfg: loadOverlayConfig(workDir)}
}

func (m *overlayManager) Shutdown() {}

func (a *App) OverlayStatus() OverlayStatus {
	return OverlayStatus{Error: "仅支持 Windows 平台", Config: defaultOverlayConfig()}
}
func (a *App) OpenOverlay() OverlayStatus          { return a.OverlayStatus() }
func (a *App) CloseOverlay() OverlayStatus         { return a.OverlayStatus() }
func (a *App) ToggleOverlayVisible() OverlayStatus { return a.OverlayStatus() }
func (a *App) SetOverlayLocked(bool) OverlayStatus { return a.OverlayStatus() }
func (a *App) UpdateOverlayConfig(c OverlayConfig) OverlayStatus {
	c = normalizeOverlayConfig(c)
	saveOverlayConfig(a.workDir, c)
	return OverlayStatus{Error: "仅支持 Windows 平台", Config: c}
}
func (a *App) ResetOverlayPosition() OverlayStatus { return a.OverlayStatus() }
