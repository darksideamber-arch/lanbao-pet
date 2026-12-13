#!/bin/sh
# 开发模式：先退出正在运行的蓝宝（打包版和之前的开发版都退掉），再用源码目录跑起来。
# 有这个脚本是因为应用用了单实例锁：旧进程不退，新进程会直接退出并唤醒旧的那个。
set -eu

cd "$(dirname "$0")/.."
ROOT=$(pwd)

# 打包版
pkill -f "蓝宝桌宠.app/Contents/MacOS/蓝宝桌宠" 2>/dev/null || true
# 之前的开发版（命令行末尾是 "Electron ." 的那个）
pkill -f "Electron.app/Contents/MacOS/Electron \.$" 2>/dev/null || true

sleep 1

echo "用源码启动: $ROOT"
# 有些终端（比如 IDE 内置终端）会带 ELECTRON_RUN_AS_NODE，
# 那样 Electron 会被当成普通 Node 跑，窗口不会出现。
exec env -u ELECTRON_RUN_AS_NODE "$ROOT/node_modules/.bin/electron" "$ROOT"
