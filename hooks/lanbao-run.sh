#!/bin/sh
#
# 通用长命令监控包装脚本：让蓝宝帮你盯住任意终端长任务（打包、测试、训练、脚本等）。
#
# 用法：
#   ./hooks/lanbao-run.sh npm run dist:mac
#   ./hooks/lanbao-run.sh pytest -v
#
# 特性：
#   - 执行前向本机蓝宝上报 working，结束后按退出码上报 done 或 error。
#   - 原样保留原命令的标准输出、标准错误和退出码；蓝宝未运行时静默跳过，不影响命令执行。

if [ "$#" -eq 0 ]; then
    echo "用法: $0 <命令> [参数...]" >&2
    exit 2
fi

lanbao_read_status_field() {
    sed -n "s/.*\"$1\"[[:space:]]*:[[:space:]]*$2.*/\\1/p" "$3" 2>/dev/null | head -n 1
}

lanbao_json_escape() {
    printf '%s' "$1" | sed 's/\\/\\\\/g; s/"/\\"/g' | tr '\n' ' '
}

lanbao_report() {
    lanbao_body="$1"
    command -v curl >/dev/null 2>&1 || return 0

    lanbao_status_file="${LANBAO_STATUS_FILE-}"
    if [ -z "$lanbao_status_file" ]; then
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

    set -- -s -o /dev/null --max-time 1 --connect-timeout 1 \
        -X POST "http://127.0.0.1:$lanbao_port/status" \
        -H 'Content-Type: application/json'
    if [ -n "$lanbao_token" ]; then
        set -- "$@" -H "Authorization: Bearer $lanbao_token"
    fi

    curl "$@" --data-binary "$lanbao_body" >/dev/null 2>&1
}

LANBAO_JOB_ID="run-$$"
LANBAO_TASK=$(lanbao_json_escape "$*")

lanbao_report "{\"state\":\"working\",\"source\":\"Terminal\",\"id\":\"$LANBAO_JOB_ID\",\"task\":\"$LANBAO_TASK\"}"

"$@"
LANBAO_EXIT=$?

if [ "$LANBAO_EXIT" -eq 0 ]; then
    lanbao_report "{\"state\":\"done\",\"source\":\"Terminal\",\"id\":\"$LANBAO_JOB_ID\",\"detail\":\"命令执行成功\"}"
else
    lanbao_report "{\"state\":\"error\",\"source\":\"Terminal\",\"id\":\"$LANBAO_JOB_ID\",\"detail\":\"退出码 $LANBAO_EXIT\"}"
fi

exit "$LANBAO_EXIT"
