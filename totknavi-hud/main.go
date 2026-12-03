// TOTKnavi HUD · 游戏内叠层地图窗口壳
//
// 与 totknavi-rc 同技术栈（Go + Wails v2 / WebView2），独立成项目：
//   - 显示层：透明置顶窗口，叠在 Eden 游戏画面右下角
//   - 内容：iframe 加载 http://127.0.0.1:8766/botw/?hud=1（核心已在托管 app/）
//   - 交互：全局热键 Ctrl+Alt+H 切换「可操作 / 纯显示穿透」
//
// 不做真 mod：游戏内 UI 无法替换，改游戏文件违反兼容性铁律。
package main

import (
	"embed"
	"os"

	"github.com/wailsapp/wails/v2"
	"github.com/wailsapp/wails/v2/pkg/options"
	"github.com/wailsapp/wails/v2/pkg/options/assetserver"
	"github.com/wailsapp/wails/v2/pkg/options/windows"
)

//go:embed all:frontend/dist
var assets embed.FS

func main() {
	app := NewApp()

	err := wails.Run(&options.App{
		Title:       "TOTKnavi HUD",
		Width:       app.cfg.Width,
		Height:      app.cfg.Height,
		MinWidth:    200,
		MinHeight:   200,
		Frameless:   true,
		BackgroundColour: &options.RGBA{R: 0, G: 0, B: 0, A: 0},
		Windows: &windows.Options{
			WebviewIsTransparent: true,
			WindowIsTranslucent:  true,
			IsZoomControlEnabled: false,
		},
		AssetServer: &assetserver.Options{Assets: assets},
		OnStartup:   app.startup,
		OnShutdown:  app.onShutdown,
		Bind:        []interface{}{app},
	})
	if err != nil {
		os.Stderr.WriteString("HUD error: " + err.Error() + "\n")
	}
}
