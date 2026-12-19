import AppKit
import WebKit

let app = NSApplication.shared
final class Probe: NSObject, WKScriptMessageHandler {
  var layers = Set<Int>()
  func userContentController(_ c: WKUserContentController, didReceive msg: WKScriptMessage) {
    guard let d = msg.body as? [String: Any] else { return }
    if let e = d["error"] { print(e) }
    if let label = d["label"] as? String, let n = d["canvas"] as? Int,
      let layer = d["layer"] as? Int, n > 0
    {
      print(label, layer, n, d["slot"] ?? "", d["target"] ?? "")
      if d["live"] as? Bool == true && !(d["target"] as? String ?? "").isEmpty {
        layers.insert(layer)
      }
      if layers == [18, 19, 20] && (!CommandLine.arguments.contains("--save") || !(d["slot"] as? String ?? "").isEmpty) { exit(0) }
    }
  }
}
let config = WKWebViewConfiguration()
config.websiteDataStore = .nonPersistent()
config.userContentController.add(Probe(), name: "mapStatus")
let web = WKWebView(frame: NSRect(x: 0, y: 0, width: 700, height: 600), configuration: config)
let win = NSWindow(
  contentRect: web.frame, styleMask: [.borderless], backing: .buffered, defer: false)
win.contentView = web
web.load(URLRequest(url: URL(string: readLine()!)!))
DispatchQueue.main.asyncAfter(deadline: .now() + 16) { exit(1) }
app.run()
