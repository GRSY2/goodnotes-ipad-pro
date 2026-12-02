import AppKit
import CoreGraphics

let size = 1024
let image = NSImage(size: NSSize(width: size, height: size))

image.lockFocus()
guard let ctx = NSGraphicsContext.current?.cgContext else {
    exit(1)
}

let colorSpace = CGColorSpaceCreateDeviceRGB()

// 1. Deep Royal Navy -> Electric Sapphire Background Gradient
let bgColors = [
    CGColor(red: 0.04, green: 0.09, blue: 0.22, alpha: 1.0),
    CGColor(red: 0.00, green: 0.38, blue: 0.86, alpha: 1.0),
    CGColor(red: 0.02, green: 0.62, blue: 0.96, alpha: 1.0)
] as CFArray
if let bgGrad = CGGradient(colorsSpace: colorSpace, colors: bgColors, locations: [0.0, 0.55, 1.0]) {
    ctx.drawLinearGradient(
        bgGrad,
        start: CGPoint(x: 0, y: 0),
        end: CGPoint(x: size, y: size),
        options: []
    )
}

// Subtle glowing orb highlight at top-right
let glowColors = [
    CGColor(red: 0.38, green: 0.82, blue: 1.0, alpha: 0.35),
    CGColor(red: 0.38, green: 0.82, blue: 1.0, alpha: 0.0)
] as CFArray
if let glowGrad = CGGradient(colorsSpace: colorSpace, colors: glowColors, locations: [0.0, 1.0]) {
    ctx.drawRadialGradient(
        glowGrad,
        startCenter: CGPoint(x: 820, y: 830),
        startRadius: 20,
        endCenter: CGPoint(x: 820, y: 830),
        endRadius: 460,
        options: []
    )
}

// 2. Crisp White Notebook Sheet Card
ctx.saveGState()
ctx.setShadow(offset: CGSize(width: 0, height: -20), blur: 44, color: CGColor(red: 0, green: 0, blue: 0, alpha: 0.36))
let sheetRect = CGRect(x: 146, y: 148, width: 732, height: 728)
let sheetPath = CGPath(roundedRect: sheetRect, cornerWidth: 96, cornerHeight: 96, transform: nil)
ctx.setFillColor(CGColor(red: 0.99, green: 0.995, blue: 1.0, alpha: 1.0))
ctx.addPath(sheetPath)
ctx.fillPath()
ctx.restoreGState()

// Subtle grid lines inside top of notebook card
ctx.saveGState()
ctx.addPath(sheetPath)
ctx.clip()
ctx.setStrokeColor(CGColor(red: 0.84, green: 0.89, blue: 0.96, alpha: 0.7))
ctx.setLineWidth(3)
for gx in stride(from: 210, through: 830, by: 62) {
    ctx.move(to: CGPoint(x: gx, y: 148))
    ctx.addLine(to: CGPoint(x: gx, y: 876))
}
for gy in stride(from: 210, through: 830, by: 62) {
    ctx.move(to: CGPoint(x: 146, y: gy))
    ctx.addLine(to: CGPoint(x: 878, y: gy))
}
ctx.strokePath()

// Left blue notebook spine accent bar
ctx.setFillColor(CGColor(red: 0.0, green: 0.48, blue: 1.0, alpha: 1.0))
ctx.fill(CGRect(x: 146, y: 148, width: 42, height: 728))
ctx.restoreGState()

// 3. Fountain Nib Dynamic Swoosh Curve
ctx.saveGState()
ctx.setStrokeColor(CGColor(red: 0.0, green: 0.48, blue: 1.0, alpha: 0.95))
ctx.setLineCap(.round)
ctx.setLineWidth(20)
ctx.move(to: CGPoint(x: 260, y: 318))
ctx.addCurve(
    to: CGPoint(x: 785, y: 345),
    control1: CGPoint(x: 420, y: 250),
    control2: CGPoint(x: 615, y: 395)
)
ctx.strokePath()
ctx.restoreGState()

// 4. Bold "GRSY" Monogram Typography + "NOTES" Sub-label
let paragraph = NSMutableParagraphStyle()
paragraph.alignment = .center

let grsyAttrs: [NSAttributedString.Key: Any] = [
    .font: NSFont.systemFont(ofSize: 196, weight: .black),
    .foregroundColor: NSColor(calibratedRed: 0.05, green: 0.14, blue: 0.34, alpha: 1.0),
    .kern: -4.0,
    .paragraphStyle: paragraph
]
let grsyStr = NSAttributedString(string: "GRSY", attributes: grsyAttrs)
grsyStr.draw(in: NSRect(x: 168, y: 465, width: 710, height: 235))

let notesAttrs: [NSAttributedString.Key: Any] = [
    .font: NSFont.systemFont(ofSize: 64, weight: .bold),
    .foregroundColor: NSColor(calibratedRed: 0.0, green: 0.48, blue: 1.0, alpha: 1.0),
    .kern: 18.0,
    .paragraphStyle: paragraph
]
let notesStr = NSAttributedString(string: "NOTES", attributes: notesAttrs)
notesStr.draw(in: NSRect(x: 185, y: 382, width: 690, height: 86))

image.unlockFocus()

guard let tiffData = image.tiffRepresentation,
      let bitmap = NSBitmapImageRep(data: tiffData),
      let pngData = bitmap.representation(using: .png, properties: [:]) else {
    exit(1)
}

let outputPath = CommandLine.arguments.count > 1
    ? CommandLine.arguments[1]
    : "ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png"

try pngData.write(to: URL(fileURLWithPath: outputPath))
print("Generated GRSY Notes AppIcon at \(outputPath)")
