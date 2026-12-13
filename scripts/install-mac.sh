#!/bin/sh
# 打包当前架构的 macOS app，替换「应用程序」里的那一份并重启。
# 数据目录（配置 / 记忆 / 设置）不动，所以在开发里改完功能能马上在自己日常用的桌宠上看到。
set -eu

cd "$(dirname "$0")/.."

# 认一下当前架构：electron-builder 要 arm64 或 x64
case "$(uname -m)" in
    arm64) ARCH=arm64 ;;
    x86_64) ARCH=x64 ;;
    *) echo "不认识的架构: $(uname -m)" >&2; exit 1 ;;
esac

echo "== 1/5 语法检查 =="
npm run check --silent

echo "== 2/5 单元测试 =="
npm test --silent

echo "== 3/5 生成图标并打包（${ARCH}）=="
npm run icons --silent
npx electron-builder --mac "--${ARCH}" --publish never

APP="dist/mac-${ARCH}/蓝宝桌宠.app"
if [ ! -d "$APP" ]; then
    echo "打包失败：找不到 $APP" >&2
    exit 1
fi

echo "== 4/5 替换 /Applications 里的旧版本 =="
pkill -f "蓝宝桌宠.app/Contents/MacOS/蓝宝桌宠" 2>/dev/null || true
sleep 1
rm -rf "/Applications/蓝宝桌宠.app"
cp -R "$APP" "/Applications/蓝宝桌宠.app"

echo "== 5/5 启动 =="
# 带上 ELECTRON_RUN_AS_NODE 时 open 会把 app 当成 Node 跑，窗口一闪就没
env -u ELECTRON_RUN_AS_NODE open "/Applications/蓝宝桌宠.app"
echo "完成：/Applications/蓝宝桌宠.app 已更新并启动"
