// Renders the VaultSpec Pass icons from one geometry: the twelve-bar VaultSpec mark with a keyhole cut out,
// white on an Ember → Magenta gradient. Run from FE/: `swift brand/render-icons.swift`
// The same shapes are drawn in vaultspec-pass-logo.svg, Android's LogoMark and iOS's LogoMark.

import CoreGraphics
import Foundation
import ImageIO
import UniformTypeIdentifiers

// ─── Geometry (108-unit space, mark centred on 54,54) ────────────────────────

let barCenters: [CGFloat] = [21, 27, 33, 39, 45, 51, 57, 63, 69, 75, 81, 87]
let barHeights: [CGFloat] = [34, 42, 52, 62, 72, 78, 78, 72, 62, 52, 42, 34]
let barWidth: CGFloat = 4

/// The keyhole: a round head over a slot that widens towards the bottom.
func keyhole() -> CGPath {
    let path = CGMutablePath()
    path.addEllipse(in: CGRect(x: 54 - 7.5, y: 47 - 7.5, width: 15, height: 15))
    path.addLines(between: [CGPoint(x: 51, y: 50), CGPoint(x: 57, y: 50), CGPoint(x: 59.5, y: 70), CGPoint(x: 48.5, y: 70)])
    path.closeSubpath()
    return path
}

let ember = CGColor(srgbRed: 1.0, green: 0x5A / 255.0, blue: 0x36 / 255.0, alpha: 1)
let magenta = CGColor(srgbRed: 1.0, green: 0x2E / 255.0, blue: 0x7E / 255.0, alpha: 1)
let white = CGColor(srgbRed: 1, green: 1, blue: 1, alpha: 1)

enum Tile { case none, square, rounded, circle }

/// Draws the mark (scaled by `scale` around the centre) on an optional gradient tile, `pixels` square.
func render(pixels: Int, tile: Tile, scale: CGFloat, opaque: Bool = false) -> CGImage {
    let space = CGColorSpace(name: CGColorSpace.sRGB)!
    let info = opaque ? CGImageAlphaInfo.noneSkipLast.rawValue : CGImageAlphaInfo.premultipliedLast.rawValue
    let ctx = CGContext(data: nil, width: pixels, height: pixels, bitsPerComponent: 8, bytesPerRow: 0, space: space, bitmapInfo: info)!
    let size = CGFloat(pixels)
    // Flip to a top-left origin so coordinates match the SVG and Android
    ctx.translateBy(x: 0, y: size)
    ctx.scaleBy(x: 1, y: -1)
    ctx.setShouldAntialias(true)
    ctx.interpolationQuality = .high

    let bounds = CGRect(x: 0, y: 0, width: size, height: size)
    if tile != .none {
        ctx.saveGState()
        switch tile {
        case .rounded: ctx.addPath(CGPath(roundedRect: bounds, cornerWidth: size * 0.225, cornerHeight: size * 0.225, transform: nil)); ctx.clip()
        case .circle: ctx.addEllipse(in: bounds); ctx.clip()
        default: break
        }
        let gradient = CGGradient(colorsSpace: space, colors: [ember, magenta] as CFArray, locations: [0, 1])!
        ctx.drawLinearGradient(gradient, start: .zero, end: CGPoint(x: size, y: size), options: [.drawsBeforeStartLocation, .drawsAfterEndLocation])
        ctx.restoreGState()
    }

    // The mark in its own layer, so the keyhole can be cleared out of it without touching the tile
    let layer = CGLayer(ctx, size: bounds.size, auxiliaryInfo: nil)!
    let lc = layer.context!
    let unit = size / 108 * scale
    lc.translateBy(x: size / 2, y: size / 2)
    lc.scaleBy(x: unit, y: unit)
    lc.translateBy(x: -54, y: -54)
    lc.setFillColor(white)
    for (cx, h) in zip(barCenters, barHeights) {
        lc.addPath(CGPath(roundedRect: CGRect(x: cx - barWidth / 2, y: 54 - h / 2, width: barWidth, height: h),
                          cornerWidth: 2, cornerHeight: 2, transform: nil))
    }
    lc.fillPath()
    lc.setBlendMode(.clear)
    lc.addPath(keyhole())
    lc.fillPath()
    ctx.draw(layer, at: .zero)
    return ctx.makeImage()!
}

func save(_ image: CGImage, _ path: String) {
    let url = URL(fileURLWithPath: path)
    try? FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
    let dest = CGImageDestinationCreateWithURL(url as CFURL, UTType.png.identifier as CFString, 1, nil)!
    CGImageDestinationAddImage(dest, image, nil)
    guard CGImageDestinationFinalize(dest) else { fatalError("couldn't write \(path)") }
    print("wrote \(path) (\(image.width)px)")
}

// Mark height is 78 units: 0.70 keeps an adaptive foreground inside Android's 66dp safe circle;
// 0.75 fills an app tile to about 54% of its height.

// Brand masters and previews
save(render(pixels: 1024, tile: .square, scale: 0.75, opaque: true), "brand/vaultspec-pass-icon-1024.png")
save(render(pixels: 1024, tile: .rounded, scale: 0.75), "brand/vaultspec-pass-icon-rounded-1024.png")
save(render(pixels: 1024, tile: .none, scale: 1.2), "brand/vaultspec-pass-mark-white-1024.png")

// iOS / iPadOS / Mac Catalyst: one 1024 icon, square and opaque (the system applies the mask)
save(render(pixels: 1024, tile: .square, scale: 0.75, opaque: true), "ios/VaultSpecPass/Assets.xcassets/AppIcon.appiconset/AppIcon.png")

// Android: adaptive foreground and themed (monochrome) layers at 108dp, legacy icons at 48dp
for (folder, density) in [("mdpi", 1.0), ("hdpi", 1.5), ("xhdpi", 2.0), ("xxhdpi", 3.0), ("xxxhdpi", 4.0)] {
    let res = "android/app/src/main/res/mipmap-\(folder)"
    let layer = Int(108 * density), legacy = Int(48 * density)
    save(render(pixels: layer, tile: .none, scale: 0.70), "\(res)/ic_launcher_foreground.png")
    save(render(pixels: layer, tile: .none, scale: 0.70), "\(res)/ic_launcher_monochrome.png")
    save(render(pixels: legacy, tile: .rounded, scale: 0.75), "\(res)/ic_launcher.png")
    save(render(pixels: legacy, tile: .circle, scale: 0.70), "\(res)/ic_launcher_round.png")
}
