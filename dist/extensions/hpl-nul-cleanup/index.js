import { existsSync, unlinkSync } from "node:fs";
import { win32 } from "node:path";
/** Windows 把裸路径 nul 解析成空设备，判断「真有这个文件」必须走 \\?\ 前缀绕过设备名映射 */
export const realNulPath = (cwd) => `\\\\?\\${win32.resolve(cwd, "nul")}`;
const nodeFs = { exists: existsSync, unlink: (path) => unlinkSync(path) };
/**
 * bash 工具在 Windows 上是 Git Bash，模型照 cmd 的习惯写 `> nul 2>&1` 就会在 cwd 留下一个
 * 叫 nul 的普通文件（资源管理器里还删不掉）。这个文件没有正当用途，见到就删。
 */
export function sweepStrayNul(cwd, fs = nodeFs) {
    const path = realNulPath(cwd);
    if (!fs.exists(path))
        return "absent";
    try {
        fs.unlink(path);
        return "removed";
    }
    catch (cause) {
        return { failed: cause instanceof Error ? cause.message : String(cause) };
    }
}
// 只在 Windows 生效：会话开始时清掉上次留下的，每条 shell 命令跑完再查一次
export default function nulCleanup(pi) {
    if (process.platform !== "win32")
        return;
    const sweep = (cwd, notify) => {
        if (!cwd)
            return;
        const result = sweepStrayNul(cwd);
        if (result === "removed") {
            notify("已删除误建的 nul 文件。Git Bash 里丢弃输出写 > /dev/null 2>&1，不要写 > nul。", "info");
        }
        else if (typeof result === "object") {
            notify(`nul 文件删除失败：${result.failed}。手动删：del "${realNulPath(cwd)}"`, "warning");
        }
    };
    pi.on("session_start", (_event, ctx) => sweep(ctx.cwd, ctx.ui.notify));
    pi.on("tool_result", (event, ctx) => {
        if (event.toolName === "bash" || event.toolName === "powershell")
            sweep(ctx.cwd, ctx.ui.notify);
    });
}
