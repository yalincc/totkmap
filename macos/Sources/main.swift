import AppKit
import Carbon.HIToolbox
import CoreImage
import WebKit

let defaults = UserDefaults.standard
let origin = "http://127.0.0.1:18766"
let title = "王国地图"
let root = Bundle.main.bundleURL.deletingLastPathComponent()
let resources = Bundle.main.resourceURL!
final class Panel: NSPanel {
  override var canBecomeKey: Bool { false }
}
final class Controller: NSObject, NSWindowDelegate, NSApplicationDelegate, WKNavigationDelegate,
  WKUIDelegate, WKScriptMessageHandler
{
  let window = NSWindow(
    contentRect: NSRect(x: 0, y: 0, width: 1240, height: 790),
    styleMask: [.titled, .closable, .resizable, .miniaturizable], backing: .buffered, defer: false)
  let panel = Panel(
    contentRect: NSRect(x: 80, y: 100, width: 340, height: 340),
    styleMask: [.titled, .nonactivatingPanel, .resizable, .closable, .utilityWindow],
    backing: .buffered, defer: false)
  let status = NSTextField(labelWithString: "正在载入离线地图…")
  let server = Process(), input = Pipe(), output = Pipe()
  var main: WKWebView!, mini: WKWebView?
  var link = "", line = Data(), quitting = false
  var syncButton: NSButton!, shareButton: NSButton!
  var hotkeys = [EventHotKeyRef]()
  var menuItems = [String: NSMenuItem]()
  var sync: Bool { defaults.bool(forKey: "autoSync") }
  func message(_ heading: String, _ body: String) {
    let a = NSAlert()
    a.messageText = heading
    a.informativeText = body
    a.runModal()
  }
  func makeWeb(_ hud: Bool = false) -> WKWebView {
    let c = WKWebViewConfiguration()
    c.preferences.isElementFullscreenEnabled = true
    c.preferences.javaScriptCanOpenWindowsAutomatically = false
    if !hud { c.userContentController.add(self, name: "mapStatus") }
    let web = WKWebView(frame: .zero, configuration: c)
    web.navigationDelegate = self
    web.uiDelegate = self
    web.underPageBackgroundColor = NSColor(calibratedRed: 0.07, green: 0.12, blue: 0.13, alpha: 1)
    web.allowsMagnification = false
    return web
  }
  func menu(_ bar: NSMenu, _ name: String) -> NSMenu {
    let m = NSMenu(title: name)
    let item = NSMenuItem()
    item.submenu = m
    bar.addItem(item)
    return m
  }
  @discardableResult func add(
    _ m: NSMenu, _ label: String, _ action: Selector, _ key: String = "",
    _ mods: NSEvent.ModifierFlags = [.command]
  ) -> NSMenuItem {
    let item = m.addItem(withTitle: label, action: action, keyEquivalent: key)
    item.keyEquivalentModifierMask = mods
    item.target = self
    menuItems[label] = item
    return item
  }
  func setupMenu() {
    let bar = NSMenu()
    let app = menu(bar, title)
    add(app, "使用说明", #selector(help))
    add(app, "退出王国地图", #selector(quit), "q")
    let edit = menu(bar, "编辑")
    for (label, key, sel) in [
      ("撤销", "z", "undo:"), ("剪切", "x", "cut:"), ("复制", "c", "copy:"), ("粘贴", "v", "paste:"),
      ("全选", "a", "selectAll:"),
    ] {
      edit.addItem(withTitle: label, action: Selector(sel), keyEquivalent: key)
    }
    let m = menu(bar, "地图")
    add(m, "显示主地图", #selector(showMain), "1")
    add(m, "启动联动游戏", #selector(play), "g")
    add(m, "跟随林克", #selector(follow), "f")
    add(m, "同步最新存档", #selector(toggleSync))
    add(m, "手机镜像", #selector(share))
    add(m, "重新载入", #selector(reload), "r")
    let h = menu(bar, "小地图")
    add(h, "显示或隐藏小地图   ⌥⌘M", #selector(toggleHUD))
    add(h, "鼠标穿透   ⌥⌘L", #selector(lock))
    for (label, tag) in [("放大", 40), ("缩小", -40), ("提高不透明度", 1), ("降低不透明度", -1)] {
      add(h, label, #selector(adjust(_:))).tag = tag
    }
    add(h, "恢复初始位置", #selector(resetPanel))
    let w = menu(bar, "窗口")
    w.addItem(
      withTitle: "最小化", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
    w.addItem(withTitle: "关闭", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
    NSApp.windowsMenu = w
    NSApp.mainMenu = bar
  }
  func button(_ name: String, _ icon: String, _ action: Selector) -> NSButton {
    let b = NSButton(title: name, target: self, action: action)
    b.image = NSImage(systemSymbolName: icon, accessibilityDescription: name)
    b.imagePosition = .imageLeading
    b.bezelStyle = .rounded
    b.controlSize = .regular
    return b
  }
  func applicationDidFinishLaunching(_ n: Notification) {
    setupMenu()
    NSApp.appearance = NSAppearance(named: .darkAqua)
    window.title = "王国地图   ·   Tears of the Kingdom"
    window.minSize = NSSize(width: 900, height: 575)
    window.center()
    window.setFrameAutosaveName("MainMap")
    window.isReleasedWhenClosed = false
    window.tabbingMode = .disallowed
    main = makeWeb()
    let base = NSView()
    window.contentView = base
    let row = NSStackView()
    row.orientation = .horizontal
    row.spacing = 10
    let name = NSTextField(labelWithString: "  MNG   /   NS2")
    name.font = .systemFont(ofSize: 12, weight: .bold)
    name.textColor = NSColor(calibratedRed: 0.88, green: 0.77, blue: 0.53, alpha: 1)
    row.addArrangedSubview(name)
    status.font = .monospacedDigitSystemFont(ofSize: 12, weight: .medium)
    status.lineBreakMode = .byTruncatingTail
    status.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
    status.setContentHuggingPriority(.defaultLow, for: .horizontal)
    row.addArrangedSubview(status)
    syncButton = button("存档同步", "externaldrive", #selector(toggleSync))
    shareButton = button("手机镜像", "iphone", #selector(share))
    for b in [
      button("联动启动", "play.fill", #selector(play)),
      button("跟随", "location.fill", #selector(follow)), syncButton!,
      button("小地图", "pip", #selector(toggleHUD)), shareButton!,
      button("", "questionmark.circle", #selector(help)),
    ] { row.addArrangedSubview(b) }
    for v: NSView in [row, main!] {
      base.addSubview(v)
      v.translatesAutoresizingMaskIntoConstraints = false
    }
    NSLayoutConstraint.activate([
      row.leadingAnchor.constraint(equalTo: base.leadingAnchor, constant: 12),
      row.trailingAnchor.constraint(equalTo: base.trailingAnchor, constant: -12),
      row.topAnchor.constraint(equalTo: base.topAnchor),
      row.heightAnchor.constraint(equalToConstant: 44),
      main.topAnchor.constraint(equalTo: row.bottomAnchor),
      main.bottomAnchor.constraint(equalTo: base.bottomAnchor),
      main.leadingAnchor.constraint(equalTo: base.leadingAnchor),
      main.trailingAnchor.constraint(equalTo: base.trailingAnchor),
    ])
    panel.delegate = self
    panel.title = "海拉鲁   ·   ⌥⌘M"
    panel.level = .floating
    panel.isFloatingPanel = true
    panel.hidesOnDeactivate = false
    panel.isReleasedWhenClosed = false
    panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .ignoresCycle]
    panel.minSize = NSSize(width: 215, height: 236)
    panel.contentAspectRatio = NSSize(width: 1, height: 1)
    panel.alphaValue = defaults.object(forKey: "opacity") as? CGFloat ?? 0.95
    resetPanel()
    panel.setFrameAutosaveName("MiniMap")
    applyLock()
    showMain()
    registerKeys()
    start()
  }
  func start() {
    let python = [
      "/opt/homebrew/bin/python3.14", "/opt/homebrew/bin/python3", "/usr/local/bin/python3",
      "/usr/bin/python3",
    ].first { FileManager.default.isExecutableFile(atPath: $0) }
    guard let python else {
      message("缺少 Python 3", "请安装 Python 3.10 或更高版本。")
      return
    }
    server.executableURL = URL(fileURLWithPath: python)
    server.arguments = ["-I", "-B", "-u", resources.appendingPathComponent("service.py").path]
    server.standardInput = input
    server.standardOutput = output
    output.fileHandleForReading.readabilityHandler = { [weak self] file in
      let data = file.availableData
      if data.isEmpty {
        file.readabilityHandler = nil
        return
      }
      DispatchQueue.main.async { self?.receive(data) }
    }
    server.terminationHandler = { _ in
      DispatchQueue.main.async {
        if !self.quitting { self.message("地图服务已退出", "请确认端口 18766 未被占用，再重新打开应用。") }
      }
    }
    do { try server.run() } catch { message("无法运行本机服务", error.localizedDescription) }
  }
  func send(_ command: String) {
    if server.isRunning {
      try? input.fileHandleForWriting.write(contentsOf: Data((command + "\n").utf8))
    }
  }
  func receive(_ data: Data) {
    line.append(data)
    while let end = line.firstIndex(of: 10) {
      let raw = line.prefix(upTo: end)
      line.removeSubrange(...end)
      guard let d = try? JSONDecoder().decode([String: String].self, from: Data(raw)) else {
        continue
      }
      if let address = d["url"], let url = URL(string: address) {
        syncUI()
        main.load(URLRequest(url: url))
      }
      if let address = d["link"] {
        link = address
        shareButton.title = "共享中"
        showQR()
      }
      if let slot = d["slot"], slot.isEmpty {
        message("未找到有效存档", "请先在 MNG NS2 版保存一次。应用只读取当前 profile 下的进度文件。")
      }
      if d["error"] != nil { message("无法开启镜像", "请检查局域网地址与网络权限。") }
    }
  }
  func applicationShouldHandleReopen(_ app: NSApplication, hasVisibleWindows: Bool) -> Bool {
    showMain()
    return true
  }
  func applicationWillTerminate(_ n: Notification) {
    quitting = true
    send("stop")
    try? input.fileHandleForWriting.close()
    for h in hotkeys { UnregisterEventHotKey(h) }
  }
  @objc func quit() { NSApp.terminate(nil) }
  @objc func showMain() {
    window.makeKeyAndOrderFront(nil)
    NSApp.activate(ignoringOtherApps: true)
  }
  @objc func reload() { main.load(URLRequest(url: URL(string: origin + "/")!)) }
  @objc func follow() { main.evaluateJavaScript("window.LIVENAV?.toggleFollow()") }
  @objc func help() {
    message(
      "王国地图  ·  使用说明",
      "地图可离线浏览。点击「联动启动」启动 NS2 版，进入可操作场景后点击「跟随」。选择地图标记即可设置导航目标。\n\n「存档同步」只读取最新 progress.sav，会刷新本机地图进度。可随时关闭。\n\n⌥⌘M 显示或隐藏小地图，⌥⌘L 切换鼠标穿透。拖动标题栏调整位置，拖动边缘缩放，菜单可调透明度。\n\n「手机镜像」仅在可信局域网使用，关闭共享或退出应用后失效。⌘Q 退出。\n\n地图及数据来自 yalincc/totkmap，本地适配版。"
    )
  }
  func syncUI() {
    syncButton.title = sync ? "同步中" : "存档同步"
    menuItems["同步最新存档"]?.state = sync ? .on : .off
    send(sync ? "sync" : "nosync")
  }
  @objc func toggleSync() {
    if !sync {
      let a = NSAlert()
      a.messageText = "同步 NS2 版最新进度？"
      a.informativeText =
        "仅读取 MNG 当前 profile 的最新 progress.sav，自动更新地图上的收集进度和勾选状态。手机镜像开启时，已配对设备会收到完成进度。不会写入或发送原始存档。"
      a.addButton(withTitle: "开启同步")
      a.addButton(withTitle: "取消")
      if a.runModal() != .alertFirstButtonReturn { return }
    }
    defaults.set(!sync, forKey: "autoSync")
    syncUI()
    if !sync { syncButton.title = "存档同步" }
  }
  @objc func play() {
    let u = root.appendingPathComponent("联动启动.app")
    guard FileManager.default.fileExists(atPath: u.path) else {
      message("联动入口尚未生成", "请先构建与当前游戏版本匹配的联动入口。")
      return
    }
    guard
      let path = NSDictionary(contentsOf: u.appendingPathComponent("Contents/Info.plist"))?[
        "MapGamePath"] as? String
    else {
      message("联动入口配置无效", "请重新构建联动入口。")
      return
    }
    let original = URL(fileURLWithPath: path)
    guard
      let game = NSDictionary(contentsOf: original.appendingPathComponent("Contents/Info.plist")),
      let bridge = NSDictionary(contentsOf: u.appendingPathComponent("Contents/Info.plist")),
      let commit = game["MNGSourceCommit"] as? String, commit == bridge["MapBaseCommit"] as? String,
      let version = game["CFBundleShortVersionString"] as? String,
      version == bridge["CFBundleShortVersionString"] as? String
    else {
      message("游戏版本或位置已变化", "请保留原游戏的位置，并为当前版本重新构建联动入口。")
      return
    }
    if !NSRunningApplication.runningApplications(withBundleIdentifier: "org.macnativegames.totk2")
      .isEmpty
    {
      message("原版游戏正在运行", "请先在游戏中保存并退出，再使用联动启动。")
      return
    }
    let conf = NSWorkspace.OpenConfiguration()
    conf.activates = true
    NSWorkspace.shared.openApplication(at: u, configuration: conf) { _, e in
      if let e { DispatchQueue.main.async { self.message("启动失败", e.localizedDescription) } }
    }
  }
  func windowWillClose(_ notification: Notification) {
    if notification.object as? NSWindow === panel {
      mini?.stopLoading()
      panel.contentView = nil
      mini = nil
    }
  }
  @objc func toggleHUD() {
    if panel.isVisible {
      panel.orderOut(nil)
      mini?.loadHTMLString("", baseURL: nil)
      panel.contentView = nil
      mini = nil
      return
    }
    mini = makeWeb(true)
    panel.contentView = mini
    mini?.load(URLRequest(url: URL(string: origin + "/?hud=1&follow=1")!))
    panel.orderFrontRegardless()
  }
  @objc func resetPanel() {
    let r = window.screen?.visibleFrame ?? NSScreen.main!.visibleFrame
    panel.setFrame(NSRect(x: r.maxX - 364, y: r.minY + 24, width: 340, height: 360), display: true)
  }
  @objc func lock() {
    defaults.set(!panel.ignoresMouseEvents, forKey: "pass")
    applyLock()
  }
  func applyLock() {
    panel.ignoresMouseEvents = defaults.bool(forKey: "pass")
    menuItems["鼠标穿透   ⌥⌘L"]?.state = panel.ignoresMouseEvents ? .on : .off
    panel.title = panel.ignoresMouseEvents ? "已穿透   ·   ⌥⌘L 解锁" : "海拉鲁   ·   ⌥⌘M"
  }
  @objc func adjust(_ sender: NSMenuItem) {
    if !panel.isVisible { toggleHUD() }
    if abs(sender.tag) == 1 {
      panel.alphaValue = max(0.25, min(1, panel.alphaValue + CGFloat(sender.tag) * 0.1))
      defaults.set(Double(panel.alphaValue), forKey: "opacity")
    } else {
      let s = min(720, max(215, panel.frame.width + CGFloat(sender.tag)))
      panel.setContentSize(NSSize(width: s, height: s))
    }
  }
  func registerKeys() {
    var spec = EventTypeSpec(
      eventClass: OSType(kEventClassKeyboard), eventKind: UInt32(kEventHotKeyPressed))
    InstallEventHandler(
      GetApplicationEventTarget(),
      { _, event, context in
        guard let context else { return noErr }
        var id = EventHotKeyID()
        GetEventParameter(
          event, EventParamName(kEventParamDirectObject), EventParamType(typeEventHotKeyID), nil,
          MemoryLayout<EventHotKeyID>.size, nil, &id)
        let c = Unmanaged<Controller>.fromOpaque(context).takeUnretainedValue()
        if id.id == 1 { c.toggleHUD() } else { c.lock() }
        return noErr
      }, 1, &spec, Unmanaged.passUnretained(self).toOpaque(), nil)
    for (i, key) in [kVK_ANSI_M, kVK_ANSI_L].enumerated() {
      var ref: EventHotKeyRef?
      if RegisterEventHotKey(
        UInt32(key), UInt32(cmdKey | optionKey),
        EventHotKeyID(signature: 0x544b_4d50, id: UInt32(i + 1)), GetApplicationEventTarget(), 0,
        &ref) == noErr, let ref
      {
        hotkeys.append(ref)
      }
    }
  }
  @objc func share() {
    if !link.isEmpty {
      showQR()
      return
    }
    var ptr: UnsafeMutablePointer<ifaddrs>?
    guard getifaddrs(&ptr) == 0, let ptr else { return }
    defer { freeifaddrs(ptr) }
    var ips = [String]()
    for cur in sequence(first: ptr, next: { $0.pointee.ifa_next }) {
      guard String(cString: cur.pointee.ifa_name).hasPrefix("en"), let a = cur.pointee.ifa_addr,
        a.pointee.sa_family == AF_INET
      else { continue }
      var buf = [CChar](repeating: 0, count: Int(NI_MAXHOST))
      if getnameinfo(
        a, socklen_t(a.pointee.sa_len), &buf, socklen_t(buf.count), nil, 0, NI_NUMERICHOST) == 0
      {
        ips.append(String(cString: buf))
      }
    }
    guard !ips.isEmpty else {
      message("没有局域网地址", "请连接 Wi-Fi 或有线网络。")
      return
    }
    let a = NSAlert()
    a.messageText = "允许手机同步地图并控制导航？"
    a.informativeText = "仅在信任的网络开启。局域网使用 HTTP，拥有配对链接的设备可查看位置、设置或取消 Mac 导航。开启存档同步后，还会共享完成进度。"
    let popup = NSPopUpButton(frame: NSRect(x: 0, y: 0, width: 260, height: 28))
    popup.addItems(withTitles: ips)
    a.accessoryView = popup
    a.addButton(withTitle: "开启共享")
    a.addButton(withTitle: "取消")
    if a.runModal() == .alertFirstButtonReturn { send("share " + popup.titleOfSelectedItem!) }
  }
  func showQR() {
    let a = NSAlert()
    a.messageText = "同一网络下扫码打开地图"
    a.informativeText = "手机与 Mac 可互设或取消导航。打开「存档同步」可同步完成进度，不会发送原始存档。"
    let qr = CIFilter(name: "CIQRCodeGenerator")!
    qr.setValue(Data(link.utf8), forKey: "inputMessage")
    let img = qr.outputImage!.transformed(by: CGAffineTransform(scaleX: 6, y: 6))
    let v = NSImageView(frame: NSRect(x: 0, y: 0, width: 280, height: 280))
    v.wantsLayer = true
    v.layer?.backgroundColor = NSColor.white.cgColor
    v.image = NSImage(
      cgImage: CIContext().createCGImage(img, from: img.extent)!,
      size: NSSize(width: 240, height: 240))
    a.accessoryView = v
    a.addButton(withTitle: "保持共享")
    a.addButton(withTitle: "复制链接")
    a.addButton(withTitle: "停止共享")
    switch a.runModal() {
    case .alertSecondButtonReturn:
      NSPasteboard.general.clearContents()
      NSPasteboard.general.setString(link, forType: .string)
    case .alertThirdButtonReturn:
      send("unshare")
      link = ""
      shareButton.title = "手机镜像"
    default: break
    }
  }
  func userContentController(_ c: WKUserContentController, didReceive msg: WKScriptMessage) {
    guard let d = msg.body as? [String: Any] else { return }
    if let error = d["error"] as? String {
      NSLog("Map JS %@", error)
      return
    }
    status.stringValue = [d["label"] as? String, d["target"] as? String].compactMap { $0 }.filter {
      !$0.isEmpty
    }.joined(separator: "    ")
    status.textColor = (d["live"] as? Bool) == true ? .systemMint : .secondaryLabelColor
    if sync, let slot = d["slot"] as? String, !slot.isEmpty {
      syncButton.title = "已同步 " + slot.suffix(2)
    }
  }
  func webView(
    _ w: WKWebView, decidePolicyFor action: WKNavigationAction,
    decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
  ) {
    guard let u = action.request.url else {
      decisionHandler(.cancel)
      return
    }
    if u.absoluteString.hasPrefix(origin + "/") || u.absoluteString == "about:blank" {
      if action.targetFrame == nil {
        w.load(action.request)
        decisionHandler(.cancel)
      } else {
        decisionHandler(.allow)
      }
    } else {
      if action.navigationType == .linkActivated && u.scheme == "https" {
        NSWorkspace.shared.open(u)
      }
      decisionHandler(.cancel)
    }
  }
  func webView(
    _ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters,
    initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void
  ) {
    let p = NSOpenPanel()
    p.allowsMultipleSelection = parameters.allowsMultipleSelection
    p.begin { result in completionHandler(result == .OK ? p.urls : nil) }
  }
  func webView(
    _ webView: WKWebView, runJavaScriptAlertPanelWithMessage text: String,
    initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void
  ) {
    message(title, text)
    completionHandler()
  }
  func webView(
    _ webView: WKWebView, runJavaScriptConfirmPanelWithMessage text: String,
    initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void
  ) {
    let a = NSAlert()
    a.messageText = text
    a.addButton(withTitle: "确定")
    a.addButton(withTitle: "取消")
    completionHandler(a.runModal() == .alertFirstButtonReturn)
  }
}
let app = NSApplication.shared
let delegate = Controller()
app.delegate = delegate
app.setActivationPolicy(.regular)
app.run()
