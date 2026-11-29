import { hostAddress, resolveHost } from "../hpl-orchestra/host.js";
import { createGroup, defaultDirs, formatPeersTable, joinGroup, leaveGroups, listGroups, listPeers, registerPeer, unregisterPeer, } from "./peers.js";
const WIDGET_KEY = "hapi-ww";
/**
 * /ww：其他 hapi 会话的存在感与分组。只在 herdr 面板或 herdr-core 终端里启用——
 * 普通终端里没有宿主编址，会话之间互相找不到。
 */
export default function workWith(pi) {
    const host = resolveHost();
    const address = hostAddress(host);
    if (host.kind === "none" || address === undefined)
        return;
    const peerHost = host.kind;
    const dirs = defaultDirs();
    let lastUserMessage;
    let startedAt;
    let visible = false;
    const record = (ctx) => ({
        address,
        host: peerHost,
        pid: process.pid,
        name: pi.getSessionName() ?? address,
        cwd: ctx.cwd,
        model: ctx.model ? `${ctx.model.provider}/${ctx.model.id}` : "",
        sessionPath: ctx.sessionManager.getSessionFile(),
        startedAt: startedAt ?? (startedAt = new Date().toISOString()),
        ...(lastUserMessage ? { lastUserMessage } : {}),
    });
    const show = (ctx) => {
        visible = true;
        registerPeer(dirs, record(ctx));
        ctx.ui.setWidget(WIDGET_KEY, formatPeersTable(listPeers(dirs, { self: address, cwd: ctx.cwd }), ctx.cwd, listGroups(dirs)));
    };
    pi.on("session_start", (_event, ctx) => registerPeer(dirs, record(ctx)));
    // 模型切换和最近一条消息都随回合开始落盘，状态不写文件
    pi.on("input", (event) => {
        // hc send 会把文本包成 <hc from="...">…</hc>，记录里只留正文
        lastUserMessage = event.text.replace(/^<hc from="[^"]*">/, "").replace(/<\/hc>$/, "");
    });
    pi.on("turn_start", (_event, ctx) => registerPeer(dirs, record(ctx)));
    pi.on("session_shutdown", () => unregisterPeer(dirs, address));
    pi.registerCommand("ww", {
        description: "其他 hapi 会话与分组：/ww [peers | close | rename <名字> | group new <组> | group join <组> | group leave | group list]",
        handler: async (args, ctx) => {
            const [cmd = "peers", ...rest] = args.trim().split(/\s+/);
            const notifyError = (error) => ctx.ui.notify(`[ww] ${error instanceof Error ? error.message : String(error)}`, "error");
            switch (cmd) {
                case "peers":
                    show(ctx);
                    return;
                case "close":
                    visible = false;
                    ctx.ui.setWidget(WIDGET_KEY, undefined);
                    return;
                case "rename": {
                    const name = rest.join(" ").trim();
                    if (!name) {
                        ctx.ui.notify("用法：/ww rename <名字>", "warning");
                        return;
                    }
                    pi.setSessionName(name);
                    registerPeer(dirs, record(ctx));
                    ctx.ui.notify(`[ww] 已改名 ${name}`, "info");
                    return;
                }
                case "group": {
                    const [sub, ...nameParts] = rest;
                    const name = nameParts.join(" ").trim();
                    try {
                        if (sub === "new" || sub === "join") {
                            if (!name)
                                throw new Error(`用法：/ww group ${sub} <组名>`);
                            if (sub === "new")
                                createGroup(dirs, name, address);
                            else
                                joinGroup(dirs, name, address);
                            ctx.ui.notify(`[ww] ${sub === "new" ? "已建组" : "已入组"} ${name}`, "info");
                        }
                        else if (sub === "leave") {
                            leaveGroups(dirs, address);
                            ctx.ui.notify("[ww] 已退组", "info");
                        }
                        else if (sub !== undefined && sub !== "list") {
                            throw new Error(`未知子命令 ${sub}，可用：new / join / leave / list`);
                        }
                        if (visible || sub === "list")
                            show(ctx);
                    }
                    catch (error) {
                        notifyError(error);
                    }
                    return;
                }
                default:
                    ctx.ui.notify(`[ww] 未知子命令 ${cmd}，可用：peers / close / rename / group`, "warning");
            }
        },
    });
    pi.registerTool({
        name: "ww_peers",
        label: "查看其他 hapi 会话",
        description: "列出同一台机器上活着的其他 hapi 会话：地址、名字、模型、状态、工作目录、所在组和最近一条用户消息。"
            + "要把一件事交给另一个会话时先用它拿地址。",
        parameters: { type: "object", properties: {} },
        execute: async (_toolCallId, _params, _signal, _onUpdate, ctx) => {
            const peers = listPeers(dirs, { self: address, cwd: ctx.cwd });
            return {
                details: {},
                content: [{ type: "text", text: JSON.stringify({ self: address, peers, groups: listGroups(dirs) }, undefined, 2) }],
            };
        },
    });
}
