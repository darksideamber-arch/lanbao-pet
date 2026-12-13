#!/bin/sh
#
# 把 AI 工具（Codex / Claude Code / WorkBuddy）的 hook 事件转给本机的蓝宝。
#
# 用法：lanbao-hook.sh <来源> [hook 事件的 JSON]
#   来源写 codex / claude-code / workbuddy 之一。
#   没给第二个参数时，从标准输入读 hook 事件（这几种工具都是把事件以 JSON 写到标准输入）。
#
# 这是一个“旁听”脚本，不能对工具本身产生任何影响：
#   - 任何情况下都以 0 退出，并且不向标准输出、标准错误写任何内容。
#     工具会把非 0 的退出码或输出当成 hook 的“决定”，可能因此中断正在执行的操作。
#   - 最多只等蓝宝 1 秒；蓝宝没在运行时直接结束。
#
# 蓝宝运行时会把自己的端口（配置了令牌的话还有令牌）写在数据目录的 workStatus.json 里；
# 读不到这个文件时，按默认端口 47931 试一次，连不上就算了。
# 环境变量（一般用不到，自动化测试用它们把请求指到别处）：
#   LANBAO_STATUS_FILE  状态文件的位置
#   LANBAO_STATUS_PORT  读不到状态文件时使用的端口
#
# 只依赖 sh、curl 和 sed，macOS 和 Linux 自带。Windows 没有对应的脚本。

lanbao_read_status_field() {
    # 从状态文件里取出一个字段：$1 是字段名，$2 是取值的写法（sed 脚本）
    sed -n "s/.*\"$1\"[[:space:]]*:[[:space:]]*$2.*/\\1/p" "$3" 2>/dev/null | head -n 1
}

lanbao_forward() {
    lanbao_tool="${1-}"
    lanbao_payload="${2-}"
    [ -n "$lanbao_tool" ] || return 0

    # 没给事件内容就要从标准输入读；这时标准输入不能是终端，否则会一直等着用户输入
    if [ -z "$lanbao_payload" ] && [ -t 0 ]; then
        return 0
    fi

    command -v curl >/dev/null 2>&1 || return 0

    lanbao_status_file="${LANBAO_STATUS_FILE-}"
    if [ -z "$lanbao_status_file" ]; then
        # 从源码运行时数据目录叫 lanbao-pet；打包后的 app 叫“蓝宝桌宠”
        for lanbao_candidate in \
            "$HOME/Library/Application Support/lanbao-pet/workStatus.json" \
            "$HOME/Library/Application Support/蓝宝桌宠/workStatus.json"
        do
            if [ -f "$lanbao_candidate" ]; then
                lanbao_status_file="$lanbao_candidate"
                break
            fi
        done
    fi

    lanbao_port=""
    lanbao_token=""
    if [ -n "$lanbao_status_file" ] && [ -f "$lanbao_status_file" ] && command -v sed >/dev/null 2>&1; then
        lanbao_port=$(lanbao_read_status_field port '\([0-9][0-9]*\)' "$lanbao_status_file")
        lanbao_token=$(lanbao_read_status_field token '"\([^"]*\)"' "$lanbao_status_file")
    fi
    if [ -z "$lanbao_port" ]; then
        lanbao_port="${LANBAO_STATUS_PORT-47931}"
    fi

    # 这次请求的全部参数
    set -- -s -o /dev/null --max-time 1 --connect-timeout 1 \
        -X POST "http://127.0.0.1:$lanbao_port/hook" \
        -H 'Content-Type: application/json' \
        -H "X-Lanbao-Tool: $lanbao_tool"
    if [ -n "$lanbao_token" ]; then
        set -- "$@" -H "Authorization: Bearer $lanbao_token"
    fi

    if [ -n "$lanbao_payload" ]; then
        curl "$@" --data-binary "$lanbao_payload" >/dev/null 2>&1
    else
        curl "$@" --data-binary @- >/dev/null 2>&1
    fi
    return 0
}

lanbao_forward "$@"
exit 0
