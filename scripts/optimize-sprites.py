#!/usr/bin/env python3
"""把 assets/source 下的原始 PNG 缩到运行时尺寸，并转成 WebP 放到 assets/sprites。

桌面上实际最多只画 330px（220px 舞台放大到 150%），Retina 下 660 设备像素，
所以运行时图最长边 768 就够用；原图留在 assets/source 备查，不参与打包。

用法：
    python3 scripts/optimize-sprites.py [--max-side 768] [--quality 88]

依赖：Pillow、numpy（pip3 install Pillow numpy）
"""

import argparse
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageChops

ROOT = Path(__file__).resolve().parent.parent
SOURCE_DIR = ROOT / "assets" / "source"
OUTPUT_DIR = ROOT / "assets" / "sprites"


def resize_premultiplied(image, max_side):
    """先预乘 alpha 再缩放，避免透明像素把边缘拉出一圈黑边。"""
    width, height = image.size
    scale = min(1.0, max_side / max(width, height))
    if scale >= 1.0:
        return image.copy()

    size = (max(1, round(width * scale)), max(1, round(height * scale)))
    alpha = image.getchannel("A")
    premultiplied = ImageChops.multiply(image.convert("RGB"), Image.merge("RGB", (alpha, alpha, alpha)))
    resized_rgb = np.asarray(premultiplied.resize(size, Image.LANCZOS), dtype=np.float32)
    resized_alpha = np.asarray(alpha.resize(size, Image.LANCZOS), dtype=np.float32)[..., None]

    # 反预乘；alpha 接近 0 时不要让除法放大噪声
    rgb = np.clip(resized_rgb * 255.0 / np.maximum(resized_alpha, 1.0), 0, 255)
    rgb[resized_alpha[..., 0] == 0] = 0
    return Image.fromarray(np.round(np.concatenate([rgb, resized_alpha], axis=2)).astype(np.uint8), "RGBA")


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--max-side", type=int, default=768, help="运行时图最长边，默认 768")
    parser.add_argument("--quality", type=int, default=88, help="WebP 质量，默认 88")
    args = parser.parse_args()

    sources = sorted(SOURCE_DIR.glob("*.png"))
    if not sources:
        print(f"no png found in {SOURCE_DIR}", file=sys.stderr)
        return 1

    OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
    source_total = output_total = 0

    for source in sources:
        with Image.open(source) as opened:
            image = opened.convert("RGBA")
        source_total += source.stat().st_size

        optimized = resize_premultiplied(image, args.max_side)
        target = OUTPUT_DIR / f"{source.stem}.webp"
        optimized.save(target, "WEBP", quality=args.quality, method=6)
        output_total += target.stat().st_size
        print(f"{source.name:<18} {image.size[0]}x{image.size[1]:<5} -> {optimized.size[0]}x{optimized.size[1]:<4} "
              f"{source.stat().st_size / 1024:>6.0f} KB -> {target.stat().st_size / 1024:>5.0f} KB")

    print(f"total {source_total / 1024 / 1024:.1f} MB -> {output_total / 1024 / 1024:.2f} MB ({len(sources)} sprites)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
