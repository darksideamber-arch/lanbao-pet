#!/bin/zsh
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
SOURCE_IMAGE="${1:-$ROOT_DIR/assets/icon/lanbao-1024.png}"
BUILD_DIR="$ROOT_DIR/build"
ICONSET_DIR="$BUILD_DIR/icon.iconset"

if [[ ! -f "$SOURCE_IMAGE" ]]; then
  echo "Source image not found: $SOURCE_IMAGE" >&2
  exit 1
fi

mkdir -p "$BUILD_DIR"
rm -rf "$ICONSET_DIR" "$BUILD_DIR/icon.icns" "$BUILD_DIR/icon.png"
mkdir -p "$ICONSET_DIR"

cp "$SOURCE_IMAGE" "$BUILD_DIR/icon.png"

for size in 16 32 128 256 512; do
  sips -z "$size" "$size" "$SOURCE_IMAGE" --out "$ICONSET_DIR/icon_${size}x${size}.png" >/dev/null
  double_size=$((size * 2))
  sips -z "$double_size" "$double_size" "$SOURCE_IMAGE" --out "$ICONSET_DIR/icon_${size}x${size}@2x.png" >/dev/null
done

if command -v iconutil >/dev/null 2>&1; then
  iconutil -c icns "$ICONSET_DIR" -o "$BUILD_DIR/icon.icns"
fi

# Windows CI 直接使用仓库里的多尺寸 ICO，和 Mac 共用同一张母图。
for size in 24 48; do
  sips -z "$size" "$size" "$SOURCE_IMAGE" --out "$BUILD_DIR/icon-$size.png" >/dev/null
done
node "$ROOT_DIR/scripts/pack-windows-icon.cjs" "$BUILD_DIR"
if [[ $# -eq 0 ]]; then
  cp "$BUILD_DIR/icon.ico" "$ROOT_DIR/assets/icon/lanbao.ico"
  cp "$ICONSET_DIR/icon_256x256.png" "$ROOT_DIR/assets/icon/lanbao-256.png"
fi

echo "Generated icons in $BUILD_DIR"
