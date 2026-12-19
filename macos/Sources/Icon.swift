import AppKit

let dir = URL(fileURLWithPath: "out/Map.iconset")
try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
for point in [16, 32, 128, 256, 512] {
  for scale in [1, 2] {
    let n = point * scale
    let bitmap = NSBitmapImageRep(
      bitmapDataPlanes: nil, pixelsWide: n, pixelsHigh: n, bitsPerSample: 8, samplesPerPixel: 4,
      hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
    NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: bitmap)
    let ctx = NSGraphicsContext.current!.cgContext
    ctx.scaleBy(x: CGFloat(n) / 1024, y: CGFloat(n) / 1024)
    func color(_ rgb: Int) -> NSColor {
      NSColor(
        srgbRed: CGFloat(rgb >> 16) / 255, green: CGFloat(rgb >> 8 & 255) / 255,
        blue: CGFloat(rgb & 255) / 255, alpha: 1)
    }
    let rect = NSBezierPath(
      roundedRect: NSRect(x: 55, y: 55, width: 914, height: 914), xRadius: 210, yRadius: 210)
    NSGradient(starting: color(0x08232e), ending: color(0x11786b))!.draw(in: rect, angle: 78)
    rect.addClip()
    ctx.translateBy(x: 512, y: 512)
    func ring(_ r: CGFloat, _ line: CGFloat, _ c: Int) {
      let p = NSBezierPath(ovalIn: NSRect(x: -r, y: -r, width: r * 2, height: r * 2))
      p.lineWidth = line
      color(c).setStroke()
      p.stroke()
    }
    for r in stride(from: CGFloat(120), through: 660, by: 62) { ring(r, 3, 0x307571) }
    ring(329, 16, 0xf3d48a)
    for i in 0..<32 {
      let h: CGFloat = i % 4 == 0 ? 44 : 14
      color(0xf3d48a).setFill()
      NSRect(x: -5, y: 305 - h, width: 10, height: h).fill()
      ctx.rotate(by: .pi / 16)
    }
    ctx.rotate(by: -0.38)
    for c in [0xffde86, 0x65ebcd] {
      let p = NSBezierPath()
      p.move(to: NSPoint(x: 0, y: 390))
      p.line(to: NSPoint(x: 119, y: 0))
      p.line(to: NSPoint(x: 0, y: 50))
      p.line(to: NSPoint(x: -119, y: 0))
      p.close()
      color(c).setFill()
      p.fill()
      ctx.rotate(by: .pi)
    }
    ring(23, 25, 0xfff5c8)
    NSGraphicsContext.current = nil
    try bitmap.representation(using: .png, properties: [:])!.write(
      to: dir.appendingPathComponent("icon_\(point)x\(point)" + (scale == 2 ? "@2x" : "") + ".png"))
  }
}
