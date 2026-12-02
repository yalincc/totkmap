package main

import (
	"embed"
	"os"

	"github.com/wailsapp/wails/v2"
	"github.com/wailsapp/wails/v2/pkg/options"
	"github.com/wailsapp/wails/v2/pkg/options/assetserver"
	"github.com/wailsapp/wails/v2/pkg/options/windows"
	"github.com/wailsapp/wails/v2/pkg/runtime"
)

//go:embed all:frontend/dist
var assets embed.FS

func main() {
	// 无界面自检：--update-check / --update-apply=nav|map（跑完即退，不进界面）
	if code, done := runUpdateCLI(); done {
		os.Exit(code)
	}

	// 助手模式：等旧进程退出 → 替换文件 → 重启界面（跑完即退）
	if code, done := runUpdateHelper(); done {
		os.Exit(code)
	}

	// 任务栏身份：新版本线独立成组，不与老的 totknavi 混在一起。
	setAppUserModelID("Yalincc.Totknavi.RC")

	app := NewApp()
	cleanupHelper(app)

	// 有待应用的更新：交给助手去换文件并重启，本进程不进界面（避免"换了但还在跑旧代码"）
	if hasPending(app) {
		if n := bumpAttempts(app); n > 3 {
			abandonPending(app, "连续 3 次未能应用，请手动下载覆盖")
		} else if err := spawnHelper(app, true); err == nil {
			return
		} else {
			logToFile(app, "[update] spawn helper failed: "+err.Error())
		}
	}

	err := wails.Run(&options.App{
		Title:     "TOTKnavi",
		Width:     520,
		Height:    375,
		// 默认尺寸即最小尺寸：可拖动放大，但不能再缩小（缩小会破坏排版）。
		MinWidth:  520,
		MinHeight: 375,
		Frameless: true, // 无边框：界面自绘标题栏
		AssetServer: &assetserver.Options{
			Assets: assets,
		},
		BackgroundColour: &options.RGBA{R: 22, G: 25, B: 30, A: 1}, // 默认王国暗金底色，避免启动白闪
		Windows: &windows.Options{
			WebviewIsTransparent: false,
			WindowIsTranslucent:  false,
			// 界面缩放由前端 CSS zoom 控制（设置里标准/大/超大），即时生效、无需重启。
			// 这里不再设 ZoomFactor，避免两层缩放叠加。
		},
		DragAndDrop: &options.DragAndDrop{EnableFileDrop: false},
		// 单实例锁：与 TOTKnavi v3.4.0 统一技术。再开一个不新起窗口，而是把已有窗口恢复置前。
		SingleInstanceLock: &options.SingleInstanceLock{
			UniqueId: "totknavi-gui-v4",
			OnSecondInstanceLaunch: func(secondInstanceData options.SecondInstanceData) {
				if app.ctx != nil {
					runtime.WindowUnminimise(app.ctx)
					runtime.Show(app.ctx)
				}
			},
		},
		OnStartup:   app.startup,
		OnShutdown:  app.onShutdown,
		Bind:        []interface{}{app},
	})
	if err != nil {
		println("Error:", err.Error())
	}
}
