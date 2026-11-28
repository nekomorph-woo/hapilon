import { Text } from "@earendil-works/pi-tui";
import { TimeLine } from "../../shared/time-line.js";
export function formatElapsed(ms) {
    const total = Math.max(0, Math.floor(ms / 1000));
    if (total < 60)
        return `${total}s`;
    return `${Math.floor(total / 60)}m${String(total % 60).padStart(2, "0")}s`;
}
const pad2 = (n) => String(n).padStart(2, "0");
/** 本地时间 HH:mm:ss；pi 的时刻实时路径给 ISO 字串，回放路径给毫秒数 */
export function formatClock(ts) {
    const d = new Date(ts);
    return `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
}
function runFor(comp, runIndex) {
    const runs = (comp.__hapiThinkingRuns ??= new Map());
    let run = runs.get(runIndex);
    if (!run) {
        // start = 折叠块首次渲染的时刻；非流式（历史消息）同刻封口，不显示耗时
        const start = Date.now();
        run = { start, timed: comp.isStreaming, end: comp.isStreaming ? undefined : start };
        runs.set(runIndex, run);
    }
    else if (run.timed && run.end === undefined && !comp.isStreaming) {
        // 流式结束那一刻冻结耗时
        run.end = Date.now();
    }
    return run;
}
/** 思考块上方那一行：开始时刻。历史消息取消息创建时刻；没有就不出 */
export function thinkingTimeText(comp, run) {
    const startAt = run.timed ? run.start : comp.lastMessage?.timestamp;
    return startAt === undefined ? undefined : formatClock(startAt);
}
/**
 * 产出补丁（assistant-message.js）调用的三个 globalThis 钩子：
 * - time(comp, runIndex)：折叠思考块上方的空行换成开始时刻那一行，顺带登记计时状态；
 * - node(comp, runIndex)：折叠思考块的标签节点改由这里构造，标签带实时耗时；
 * - tick(comp)：TUI 每帧回调，流式期间让秒数走表（工作 spinner 已在 80ms 节拍驱动重绘）。
 */
export function attachThinkingHooks(theme) {
    const style = (text) => theme.italic(theme.fg("thinkingText", text));
    const label = (comp, run) => run.timed ? `${comp.hiddenThinkingLabel} ${formatElapsed((run.end ?? Date.now()) - run.start)}` : comp.hiddenThinkingLabel;
    return {
        time(comp, runIndex) {
            const run = runFor(comp, runIndex);
            return (run.line ??= new TimeLine(() => thinkingTimeText(comp, run), comp.outputPad, (text) => theme.fg("dim", text)));
        },
        node(comp, runIndex) {
            const run = runFor(comp, runIndex);
            const text = style(label(comp, run));
            const node = new Text(text, comp.outputPad, 0);
            run.node = node;
            run.lastText = text;
            return node;
        },
        tick(comp) {
            if (!comp.isStreaming)
                return;
            for (const run of comp.__hapiThinkingRuns?.values() ?? []) {
                if (!run.timed || run.end !== undefined || !run.node)
                    continue;
                const text = style(label(comp, run));
                // Text 按 text 判等缓存，秒数没变就不动缓存
                if (run.lastText !== text) {
                    run.node.setText(text);
                    run.lastText = text;
                }
            }
        },
    };
}
