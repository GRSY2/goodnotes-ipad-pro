import AppKit
import CoreGraphics

let size = 1024
let colorSpace = CGColorSpaceCreateDeviceRGB()
guard let ctx = CGContext(
    data: nil,
    width: size,
    height: size,
    bitsPerComponent: 8,
    bytesPerRow: 0,
    space: colorSpace,
    bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
) else {
    exit(1)
}

// Background gradient (GoodNotes Blue-Teal)
let colors = [
    CGColor(red: 0.05, green: 0.48, blue: 0.92, alpha: 1.0),
    CGColor(red: 0.02, green: 0.72, blue: 0.85, alpha: 1.0)
] as CFArray
if let gradient = CGGradient(colorsSpace: colorSpace, colors: colors, locations: [0.0, 1.0]) {
    ctx.drawLinearGradient(
        gradient,
        start: CGPoint(x: 0, y: size),
        end: CGPoint(x: size, y: 0),
        options: []
    )
}

// Cream notebook page card
let cardRect = CGRect(x: 190, y: 150, width: 644, height: 724)
let cardPath = CGPath(roundedRect: cardRect, cornerWidth: 64, cornerHeight: 64, transform: nil)
ctx.saveGState()
ctx.setShadow(offset: CGSize(width: 0, height: -18), blur: 36, color: CGColor(red: 0, green: 0, blue: 0, alpha: 0.25))
ctx.setFillColor(CGColor(red: 1.0, green: 0.985, blue: 0.93, alpha: 1.0))
ctx.addPath(cardPath)
ctx.fillPath()
ctx.restoreGState()

// Ruled lines on notebook card
ctx.setStrokeColor(CGColor(red: 0.72, green: 0.84, blue: 0.95, alpha: 0.8))
ctx.setLineWidth(6)
for i in 0..<6 {
    let y = CGFloat(290 + i * 86)
    ctx.move(to: CGPoint(x: 260, y: y))
    ctx.addLine(to: CGPoint(x: 764, y: y))
    ctx.strokePath()
}

// Stylized calligraphic fountain pen nib / stroke
ctx.setStrokeColor(CGColor(red: 0.07, green: 0.35, blue: 0.82, alpha: 1.0))
ctx.setLineCap(.round)
ctx.setLineWidth(26)
ctx.move(to: CGPoint(x: 295, y: 550))
ctx.addCurve(to: CGPoint(x: 675, y: 630), control1: CGPoint(x: 410, y: 700), control2: CGPoint(x: 530, y: 460))
ctx.strokePath()

// Stylus body diagonal
ctx.saveGState()
ctx.translateBy(x: 685, y: 420)
ctx.rotate(by: -0.68)
let penBody = CGPath(roundedRect: CGRect(x: -28, y: -180, width: 56, height: 380), cornerWidth: 26, cornerHeight: 26, transform: nil)
ctx.setFillColor(CGColor(red: 0.14, green: 0.18, blue: 0.28, alpha: 1.0))
ctx.addPath(penBody)
ctx.fillPath()

ctx.setFillColor(CGColor(red: 0.98, green: 0.76, blue: 0.18, alpha: 1.0))
ctx.move(to: CGPoint(x: -24, y: -180))
ctx.addLine(to: CGPoint(x: 24, y: -180))
ctx.addLine(to: CGPoint(x: 0, y: -245))
ctx.closePath()
ctx.fillPath()
ctx.restoreGState()

if let cgImage = ctx.makeImage() {
    let bitmapRep = NSBitmapImageRep(cgImage: cgImage)
    if let pngData = bitmapRep.representation(using: .png, properties: [:]) {
        let outputPath = CommandLine.arguments.count > 1
            ? CommandLine.arguments[1]
            : "ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png"
        try pngData.write(to: URL(fileURLWithPath: outputPath))
        print("Generated AppIcon at \(outputPath)")
    }
}
