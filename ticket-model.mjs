// The journal holds local calendar days in descending order. Keep a stable
// seven-day chart when a user selects a bar, even across a month or year.
export function ticketModel(report, anchor) {
    const { options, date, total, history, rows } = report;
    const index = options.indexOf(date);
    let start = options.indexOf(anchor);
    if (start < 0 || index < start || index >= start + 7) start = Math.max(0, index - 6);
    start = Math.min(start, Math.max(0, options.length - 7));
    const week = history.slice(start, start + 7).reverse();
    const tools = rows.filter((r) => r.done > 0).sort((a, b) => b.done - a.done);
    const printed =
        tools.length <= 2
            ? tools
            : [
                  tools[0],
                  {
                      name: '其余 ' + (tools.length - 1) + ' 个工具',
                      done: total.done - tools[0].done,
                  },
              ];
    return {
        date,
        total,
        week,
        tools,
        printed,
        today: index === 0,
        anchor: options[start],
        previous: options[index + 1],
        next: options[index - 1],
        sum: week.reduce((n, day) => n + day.done, 0),
        max: Math.max(1, ...week.map((day) => day.done)),
        duration: duration(total),
        unsaved: report.unsaved,
    };
}

function duration({ elapsed, timed }) {
    if (!timed) return '—';
    const sec = Math.floor(elapsed / 1000);
    if (sec < 60) return (sec || (elapsed ? '<1' : '0')) + '秒';
    const minutes = Math.floor(sec / 60);
    if (minutes < 60) return minutes + '分';
    return Math.floor(minutes / 60) + '小时' + String(minutes % 60).padStart(2, '0') + '分';
}

export function summary({ date, total, tools, duration, week, sum }) {
    return [
        'Blumi · AI 工作小票  ' + date,
        '完成 ' + total.done + ' 项任务',
        ...tools.map((t) => t.name + ' ' + t.done + ' 项'),
        '耗时 ' + duration + '，等待确认 ' + total.waiting + ' 次，出错 ' + total.error + ' 次',
        week[0].date + ' 至 ' + week.at(-1).date + ' 共完成 ' + sum + ' 项',
    ].join('\n');
}
