# 王国地图 macOS 测试版

使用 AppKit 和 WKWebView 加载本仓库的地图。构建只修改打包副本，不需要游戏即可浏览。界面为简体中文。

## 构建

需要 macOS 14 或更高版本、Xcode 命令行工具和 Python 3.10+。运行时从 Homebrew 或系统常用路径查找 Python。请在 macos 目录执行。

```sh
python3 icon.py
python3 build.py
open out/王国地图.app
```

地图服务监听 127.0.0.1 的 18766 端口。⌥⌘M 切换小地图，⌥⌘L 切换鼠标穿透。拖动标题栏移动，拖边缘缩放，菜单可调透明度。

手机镜像默认关闭。仅在可信局域网开启，选取网卡地址后扫码。配对链接使用明文 HTTP，持有者可以查看位置，在定位后设置或取消 Mac 导航目标。开启「存档同步」后，手机还会收到收集统计、已完成标点和任务状态。手机不能获取原始存档或改写进度。停止共享不会擦除已显示或缓存的信息。点「共享中」停止共享，或退出地图。

## 可选 MNG 联动

适配 NS2 1.4.3 的 MNG cdac199 和 b507ed2，需要 macOS 26 和本机已完成的匹配构建。脚本会重用本机 runtime.log 中的编译参数和构建产物，请只使用自己构建的可信工作目录。脚本在 out 中生成临时源码副本和独立启动入口，不覆盖原游戏或 MNG 源文件。生成物包含本机路径，请勿分发。

```sh
python3 build_bridge.py "/path/to/Tears of the Kingdom NS2.app" "/path/to/MacNativeGames-work/tk2/totk"
out/联动启动.app/Contents/MacOS/TOTK2 --check
```

两个应用保留在同一 out 目录。先退出原版游戏，再点「联动启动」。通过本机 Unix 数据报传递玩家位置。⌘F 切换跟随，点标记设置目标。联动游戏共用原游戏资源和存档，会正常保存游戏。地图的「存档同步」默认关闭，开启时只读最新的 TOTK2 profile 存档并刷新地图完成标记，可能覆盖地图上的手动完成状态。

## 四龙实时定位

使用 MNG b507ed2 构建联动入口并进入游戏，在「位置」中勾选「龙的轨迹」。地面和地下显示费罗龙、奥尔龙、聂尔龙，天空显示白龙。点击头像查看实时坐标。配对手机可独立开启图层，无需开启存档同步。

联动入口按需只读采集四龙位置，使用仓库中的轨道数据校验坐标。载入期间保留已识别的字段表，每秒重试，坐标就绪后才显示。数据过期时恢复静态轨迹。cdac199 仍支持玩家定位，四龙仅显示静态轨迹。

## 测试

四龙测试使用模拟内存和临时配对服务，不需要游戏或存档。

```sh
python3 Tests/check.py
swiftc Tests/Web.swift -o out/webtest
python3 Tests/web.py
python3 Tests/web.py --hud
python3 Tests/dragons.py
```

也可以运行 `python3 Tests/paired.py`，需要有效的本机存档，使用两个隔离的 WebKit 客户端测试进度和导航。以上使用模拟位置。添加 --save 可测试本机存档，需已有有效存档，check.py 的存档解析还需要 Node.js。WebKit 测试使用临时网站数据存储。游戏内定位、全屏覆盖和实体手机连接仍需手动验证。
