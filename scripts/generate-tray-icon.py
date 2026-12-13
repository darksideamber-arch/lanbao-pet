#!/usr/bin/env python3
"""从蓝宝本体原图裁出头部，生成菜单栏托盘用的彩色图标。

系统模板图会把细节抹成纯轮廓，蓝宝的头部只剩一个拱形、认不出来，
所以这里保留原色：蓝帽兜、白脸、红鼻子在明暗菜单栏上都能认出来。
同目录的 trayIcon@2x.png 会在 Retina 下被自动选用。

用法：
    python3 scripts/generate-tray-icon.py [--preview 预览图.png]

输出：
    assets/tray/trayIcon.png      16×16
    assets/tray/trayIcon@2x.png   32×32

依赖：Pillow、numpy
"""

import argparse
import importlib.util
import sys
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
SOURCE = ROOT / "assets" / "source" / "pet_idle.png"
OUTPUT_DIR = ROOT / "assets" / "tray"

# 头部在原图里的位置：实测头部占 x 0.355–0.705、y 0.165–0.52，四周各留一点空，底部避开红色项圈
HEAD_BOX = (0.335, 0.125, 0.725, 0.515)

SIZES = {16: "trayIcon.png", 32: "trayIcon@2x.png"}

# 缩放复用 optimize-sprites.py 里的预乘 alpha 缩放，避免边缘发黑
_spec = importlib.util.spec_from_file_location("optimize_sprites", Path(__file__).with_name("optimize-sprites.py"))
_optimize_sprites = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(_optimize_sprites)
resize_premultiplied = _optimize_sprites.resize_premultiplied


def crop_head(image):
    width, height = image.size
    left, top, right, bottom = HEAD_BOX
    return image.crop((round(width * left), round(height * top), round(width * right), round(height * bottom)))


def save_preview(image, target):
    """把 1x 图放大 8 倍，分别放在浅色和深色底上，方便肉眼检查。"""
    scale = 8
    upscaled = image.resize((image.size[0] * scale, image.size[1] * scale), Image.LANCZOS)
    width, height = upscaled.size
    canvas = Image.new("RGBA", (width * 2 + 24, height), (0, 0, 0, 0))

    for index, background in enumerate(((236, 236, 236, 255), (40, 40, 40, 255))):
        tile = Image.new("RGBA", (width, height), background)
        tile.alpha_composite(upscaled)
        canvas.paste(tile, (index * (width + 24), 0))

    canvas.save(target)


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--preview", type=Path, default=None, help="另存一张放大预览图，便于检查")
    args = parser.parse_args()

    with Image.open(SOURCE) as opened:
        head = crop_head(opened.convert("RGBA"))

    OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
    images = []
    for size, name in SIZES.items():
        shrunk = resize_premultiplied(head, size)
        image = shrunk if shrunk.size == (size, size) else shrunk.resize((size, size), Image.LANCZOS)
        target = OUTPUT_DIR / name
        image.save(target, "PNG")
        images.append(image)
        print(f"{name:<20} {size}x{size}  {target.stat().st_size} bytes")

    if args.preview:
        save_preview(images[0], args.preview)
        print(f"preview: {args.preview}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
