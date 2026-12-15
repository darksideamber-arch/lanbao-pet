#!/usr/bin/env python3
"""给托盘图标加一枚小月亮：勿扰模式开启时用（trayIcon-dnd.png / @2x）。

在已有的 trayIcon.png 右下角叠一弯黄色月牙，表示「勿扰中」。
用法：python3 scripts/generate-tray-icon-dnd.py
"""

from pathlib import Path

from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
ICONS = ROOT / "assets" / "tray"

SIZES = {16: ("trayIcon.png", "trayIcon-dnd.png"), 32: ("trayIcon@2x.png", "trayIcon-dnd@2x.png")}


def add_moon(icon: Image.Image) -> Image.Image:
    size = icon.size[0]
    scale = size / 16

    moon = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    draw = ImageDraw.Draw(moon)

    cx, cy, r = 11.9 * scale, 12.0 * scale, 4.6 * scale

    # 一轮圆月，再用一块透明的圆把它咬成月牙
    draw.ellipse([cx - r, cy - r, cx + r, cy + r], fill=(255, 214, 10, 255))
    draw.ellipse(
        [cx - r + 2.4 * scale, cy - r - 1.6 * scale, cx + r + 2.4 * scale, cy + r - 1.6 * scale],
        fill=(0, 0, 0, 0),
    )

    canvas = icon.copy()
    canvas.alpha_composite(moon)
    return canvas


def main():
    for size, (src_name, out_name) in SIZES.items():
        src = Image.open(ICONS / src_name).convert("RGBA")
        if src.size[0] != size:
            src = src.resize((size, size), Image.LANCZOS)
        add_moon(src).save(ICONS / out_name)
        print("写入", ICONS / out_name)


if __name__ == "__main__":
    main()
