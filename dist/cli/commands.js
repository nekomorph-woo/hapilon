// ─── Command Registry ────────────────────────────────────────────────
// Single source of truth for hapilon CLI commands.
// Used by help.ts for help text display and cli.ts for routing.
// handler 内 lazy import，保持启动开销不增加。
import { deriveCliIdentity } from "./identity.js";
const cliIdentity = deriveCliIdentity();
export const GLOBAL_FLAGS = [
    {
        name: "--help, -h",
        description: "显示此帮助",
    },
    {
        name: "--no-safety",
        description: "临时关闭所有安全检查（危险命令拦截 + 文件路径保护）",
    },
    {
        name: "--sandbox",
        description: "OS 内核级沙箱隔离（macOS/Linux，Windows 暂不支持）",
    },
];
export const COMMANDS = [
    {
        name: "setup-herdr",
        description: "初始化 herdr-app 集成（start-agent 菜单 + 图标 + 启动 shim）",
        usage: `${cliIdentity.cliName} setup-herdr`,
        handler: async () => {
            const { setupHerdr } = await import("./setup-herdr.js");
            await setupHerdr();
        },
    },
    {
        name: "setup-orca",
        description: "接入 Orca：生成启动入口、把会话历史软链给 Orca、按 Orca 的方式自检版本探测",
        usage: `${cliIdentity.cliName} setup-orca`,
        handler: async () => {
            const { setupOrca } = await import("./setup-orca.js");
            await setupOrca();
        },
    },
    {
        name: "doctor",
        description: "诊断 hapilon 配置状态（版本、目录、provider 认证）",
        usage: `${cliIdentity.cliName} doctor`,
        handler: async () => {
            const { doctor } = await import("./setup.js");
            doctor();
        },
    },
    {
        name: "wait-pane",
        description: "等待某个 pane 收敛（团队模式派发的等待原语，供 orchestrator 后台调用）",
        usage: `${cliIdentity.cliName} wait-pane <pane-id> [--timeout <秒>]`,
        subcommands: [
            {
                name: "--timeout <秒>",
                description: `多久未收敛就放弃（默认 900）；退出码 0 收敛 / 2 等待输入 / 3 超时 / 4 用法错误`,
            },
        ],
        handler: async (args) => {
            // 同步阻塞轮询：background 工具以退出码唤醒 orchestrator，故码表即结果
            const { runWaitPaneCommand } = await import("../extensions/hpl-orchestra/wait-pane.js");
            process.exitCode = runWaitPaneCommand(args.slice(1));
        },
    },
    {
        name: "team-status",
        description: "看本团队各角色 pane 的状态、任务进度与回执（只读，替掉逐 pane 轮询）",
        usage: `${cliIdentity.cliName} team-status`,
        handler: async (args) => {
            const { runTeamStatusCommand } = await import("../extensions/hpl-orchestra/team-cli.js");
            process.exitCode = runTeamStatusCommand(args.slice(1));
        },
    },
    {
        name: "wake-owner",
        description: "角色 pane 一轮结束/需要决策时给 owner 写信箱（退出码 0 已入队 / 1 用法 / 2 无归属团队 / 3 owner 不可用）",
        usage: `${cliIdentity.cliName} wake-owner --message "<一句话结果>" [--report <报告绝对路径>]`,
        subcommands: [
            {
                name: "--message <一句话结果>",
                description: "给 owner 的一句话人读结果（必填）",
            },
            {
                name: "--report <报告绝对路径>",
                description: "完整报告的绝对路径，文件必须已存在（可选）",
            },
        ],
        handler: async (args) => {
            const { runWakeOwnerCommand } = await import("../extensions/hpl-orchestra/team-cli.js");
            process.exitCode = runWakeOwnerCommand(args.slice(1));
        },
    },
    {
        name: "send-mail",
        description: "向团队 pane 信箱投派发信：忙时排队不拒绝（退出码 0 已入队/--wait 已收敛、2 无归属或 blocked、3 到时未收敛、4 用法）",
        usage: `${cliIdentity.cliName} send-mail <pane-id> --text "<一行>" [--wait] [--timeout <秒>]`,
        subcommands: [
            {
                name: "--text <一行>",
                description: "派发的任务简报（单行，报告写绝对路径）",
            },
            {
                name: "--wait",
                description: "投递后等这一轮收敛再返回（超时缺省 900s）",
            },
        ],
        handler: async (args) => {
            const { runSendMailCommand } = await import("../extensions/hpl-orchestra/team-cli.js");
            process.exitCode = runSendMailCommand(args.slice(1));
        },
    },
    {
        name: "help",
        description: "显示帮助信息",
        usage: `${cliIdentity.cliName} help [command]`,
        handler: async (args) => {
            const { printHelp, printHelpFor } = await import("./help.js");
            const cmdName = args[1];
            if (cmdName) {
                printHelpFor(cmdName);
            }
            else {
                printHelp();
            }
        },
    },
];
