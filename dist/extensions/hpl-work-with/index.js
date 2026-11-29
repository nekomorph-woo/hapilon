import { Effect } from "effect";
import { hostAddress, resolveHost } from "../hpl-orchestra/host.js";
import { newMailId, postMail, registerInboxHandler, startInboxPolling, stopInboxPolling } from "./inbox.js";
import { deliverWhenIdle, parseContract, renderHandback, renderHandoff, resolveTarget } from "./handoff.js";
import { launchPeer, parseAt, requestedModelSpec, takePendingName, waitForPeer } from "./address.js";
import { resolveRoleModel } from "../hpl-orchestra/herdr.js";
import { createGroup, defaultDirs, formatPeersTable, groupOf, joinGroup, leaveGroups, listGroups, listPeers, recordSentHandoff, registerPeer, repoHint, unregisterPeer, } from "./peers.js";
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
    const me = address;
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
    pi.on("session_start", (_event, ctx) => {
        // @new 开出来的会话把自己点名带过来的名字设成 session 名，只在没有名字时用
        if (!pi.getSessionName()) {
            const pending = takePendingName(dirs, address);
            if (pending)
                pi.setSessionName(pending);
        }
        registerPeer(dirs, record(ctx));
        registerInbox(pi, ctx, () => record(ctx));
    });
    // 模型切换和最近一条消息都随回合开始落盘，状态不写文件
    pi.on("input", async (event, ctx) => {
        // hc send 会把文本包成 <hc from="...">…</hc>，先剥掉再解析和记录
        const text = event.text.replace(/^<hc from="[^"]*">/, "").replace(/<\/hc>$/, "");
        const at = parseAt(text);
        if (!at) {
            lastUserMessage = text;
            return { action: "continue" };
        }
        // @ 语法不进本会话模型的原样文本，改写成「让模型调 ww_handoff」：契约由模型从任务里整理，只有一条校验路径
        let target = at.target;
        let label = "会话";
        if (at.kind === "new") {
            const model = at.model ? resolveRoleModel(at.model) : undefined;
            const launched = launchPeer(dirs, { host: peerHost, cwd: ctx.cwd, name: at.target, model });
            if ("error" in launched) {
                ctx.ui.notify(`[ww] ${launched.error}`, "error");
                return { action: "handled" };
            }
            await waitForPeer(dirs, launched.address);
            const mine = groupOf(dirs, me);
            if (mine)
                joinGroup(dirs, mine.name, launched.address);
            target = launched.address;
            label = "新会话";
            ctx.ui.notify(`[ww] 已开新会话 ${at.target}（${launched.address}）${at.model ? `，模型 ${model ?? "默认"}` : ""}`, "info");
        }
        // @new 的模型已经在拉起时给了新会话，交接里不再要求；只有交给已有会话时才带
        const modelLine = at.model && at.kind === "peer" ? `，要求模型 ${at.model}` : "";
        return {
            action: "transform",
            text: `用 ww_handoff 把下面这件事交给${label}「${at.target}」（地址 ${target}）${modelLine}。三条契约从任务描述里整理，整理不出的在字段里写明「用户未指定」。只做这一件事。\n任务：${at.task}`,
        };
    });
    pi.on("turn_start", (_event, ctx) => registerPeer(dirs, record(ctx)));
    pi.on("session_shutdown", () => {
        stopInboxPolling();
        unregisterPeer(dirs, address);
    });
    /** 信箱接收侧：交接和回传空闲时投成用户消息，送达后给发方回一条 ack */
    function registerInbox(api, ctx, self) {
        const isIdle = () => ctx.isIdle();
        const send = (text) => api.sendUserMessage(text, { deliverAs: "followUp" });
        const post = (msg) => Effect.runSync(Effect.either(postMail(msg)));
        startInboxPolling(ctx);
        registerInboxHandler(["handoff"], (msg) => {
            // 用户点名的模型和当前不同：只提示，不替人切。tier 指代先解析成具体模型再比
            const current = ctx.model ? `${ctx.model.provider}/${ctx.model.id}` : "";
            const wanted = msg.requestedModel ? requestedModelSpec(msg.requestedModel, (spec) => resolveRoleModel(spec)) : undefined;
            if (wanted && current && !wanted.startsWith(current)) {
                ctx.ui.notify(`[ww] 交接要求模型 ${msg.requestedModel}，当前 ${current}，请 /model 切换`, "warning");
            }
            return deliverWhenIdle(isIdle, send, renderHandoff(msg), () => {
                post({ id: newMailId(), from: me, to: msg.from, kind: "ack", text: "已送达", handoffId: msg.id, senderName: self().name });
            });
        });
        registerInboxHandler(["handback"], (msg) => deliverWhenIdle(isIdle, send, renderHandback(msg)));
        registerInboxHandler(["ack"], (msg) => Effect.sync(() => {
            ctx.ui.notify(`[ww] 交接 ${msg.handoffId} 已送达 ${msg.senderName ?? msg.from}（${msg.from}）`, "info");
            return true;
        }));
    }
    // 提交前只提示不拦：人在状态行看到，模型在工具输出末尾看到
    const isCommit = (toolName, input) => toolName === "bash" && typeof input.command === "string" && /\bgit\b[^\n|;&]*\bcommit\b/.test(input.command);
    pi.on("tool_call", (event, ctx) => {
        if (!isCommit(event.toolName, event.input))
            return;
        const hint = repoHint(dirs, { self: me, cwd: ctx.cwd });
        if (hint)
            ctx.ui.notify(`[ww] 提交前看一眼：${hint}`, "warning");
    });
    pi.on("tool_result", (event, ctx) => {
        if (!isCommit(event.toolName, event.input))
            return;
        const hint = repoHint(dirs, { self: me, cwd: ctx.cwd });
        if (!hint)
            return;
        return { content: [...event.content, { type: "text", text: `[ww] 提交前提示：${hint}` }] };
    });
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
    const error = (text) => ({ details: {}, content: [{ type: "text", text: `错误：${text}` }] });
    const sendContract = (ctx, kind, target, task, params) => {
        const resolved = resolveTarget(listPeers(dirs, { self: address, cwd: ctx.cwd }), String(target ?? ""));
        if (!resolved.ok)
            return error(resolved.error);
        const contract = parseContract(params);
        if (!contract.ok)
            return error(contract.error);
        const text = typeof task === "string" ? task.trim() : "";
        if (!text)
            return error(kind === "handoff" ? "任务（task）不能为空" : "总结（summary）不能为空");
        const base = {
            id: newMailId(),
            from: me,
            to: resolved.peer.address,
            kind,
            text,
            contract: contract.contract,
            senderName: pi.getSessionName() ?? address,
            ...(kind === "handoff" ? { senderSessionPath: ctx.sessionManager.getSessionFile() } : {}),
        };
        const msg = kind === "handback"
            ? { ...base, handoffId: typeof params.handoffId === "string" ? params.handoffId : undefined, ...(typeof params.commit === "string" && params.commit.trim() ? { reportPath: params.commit.trim() } : {}) }
            : { ...base, ...(typeof params.requestedModel === "string" && params.requestedModel.trim() ? { requestedModel: params.requestedModel.trim() } : {}) };
        const posted = Effect.runSync(Effect.either(postMail(msg)));
        if (posted._tag === "Left")
            return error(posted.left.message);
        // 发方在组里而收方没组时，收方自动入组：交接过的会话就是一组
        const mine = kind === "handoff" ? groupOf(dirs, address) : undefined;
        if (mine && !resolved.peer.group)
            joinGroup(dirs, mine.name, resolved.peer.address);
        if (kind === "handoff")
            recordSentHandoff(dirs, resolved.peer.address, { handoffId: msg.id, filesChanged: contract.contract.filesChanged, at: new Date().toISOString() });
        return {
            details: {},
            content: [{
                    type: "text",
                    text: kind === "handoff"
                        ? `已交给 ${resolved.peer.name}（${resolved.peer.address}）${mine && !resolved.peer.group ? `，并加入组 ${mine.name}` : ""}。送达后会提示，做完会回传。`
                        : `已回传给 ${resolved.peer.name}（${resolved.peer.address}）。`,
                }],
        };
    };
    pi.registerTool({
        name: "ww_handoff",
        label: "把一件事交给另一个会话",
        description: "把一件事连同三条契约交给另一个 hapi 会话去做，对方做完会 ww_handback 回传。先用 ww_peers 拿地址或名字。"
            + "三条契约缺一不发：filesChanged 预计改哪些文件（可为空数组）、howToVerify 怎么验证、unfinished 不包含什么（可为空串）。",
        parameters: {
            type: "object",
            properties: {
                target: { type: "string", description: "对方地址（如 t78）或名字" },
                task: { type: "string", description: "要做的事，说清楚" },
                filesChanged: { type: "array", items: { type: "string" }, description: "预计改哪些文件" },
                howToVerify: { type: "string", description: "怎么验证" },
                unfinished: { type: "string", description: "不包含什么" },
                requestedModel: { type: "string", description: "可选：用户点名的模型（tier 指代或 provider/id），收方当前不同会提示切换" },
            },
            required: ["target", "task", "filesChanged", "howToVerify", "unfinished"],
        },
        execute: async (_id, params, _signal, _onUpdate, ctx) => sendContract(ctx, "handoff", params.target, params.task, params),
    });
    pi.registerTool({
        name: "ww_handback",
        label: "把结果回传给交办的会话",
        description: "交接做完后把结果回传给交办的会话（handoff 消息里 from 那个地址）。契约同样三项缺一不发。",
        parameters: {
            type: "object",
            properties: {
                to: { type: "string", description: "交办方地址或名字" },
                handoffId: { type: "string", description: "handoff 消息里的 id" },
                summary: { type: "string", description: "做了什么" },
                filesChanged: { type: "array", items: { type: "string" }, description: "实际改了哪些文件" },
                howToVerify: { type: "string", description: "怎么验证的，结果如何" },
                unfinished: { type: "string", description: "没做完什么" },
                commit: { type: "string", description: "可选：提交哈希" },
            },
            required: ["to", "summary", "filesChanged", "howToVerify", "unfinished"],
        },
        execute: async (_id, params, _signal, _onUpdate, ctx) => sendContract(ctx, "handback", params.to, params.summary, params),
    });
    // 成员先全部解析再动手：有一个找不到就不改任何组
    const groupAction = (ctx, params) => {
        const action = String(params.action ?? "");
        if (action === "list") {
            return { details: {}, content: [{ type: "text", text: JSON.stringify(listGroups(dirs), undefined, 2) }] };
        }
        const group = typeof params.group === "string" ? params.group.trim() : "";
        if (!group)
            return error(`${action} 要带组名（group）`);
        const wanted = Array.isArray(params.members) ? params.members.map(String) : [];
        const targets = wanted.length > 0 ? wanted : [address];
        const peers = listPeers(dirs, { self: address, cwd: ctx.cwd });
        const resolved = [];
        for (const target of targets) {
            // 自己不在 peers 列表里（列表排除本会话），点名自己或写 me 都直接认
            if (target === address || target === "me" || target === me) {
                resolved.push(address);
                continue;
            }
            const found = resolveTarget(peers, target);
            if (!found.ok)
                return error(`成员 ${target} 没解析：${found.error}`);
            resolved.push(found.peer.address);
        }
        try {
            if (action === "new")
                createGroup(dirs, group, address);
            else if (action !== "join" && action !== "leave")
                return error(`未知 action ${action}，可用：new / join / leave / list`);
            for (const member of resolved) {
                if (action === "leave")
                    leaveGroups(dirs, member);
                else
                    joinGroup(dirs, group, member);
            }
        }
        catch (err) {
            return error(err instanceof Error ? err.message : String(err));
        }
        const after = action === "leave" ? undefined : listGroups(dirs).find((g) => g.name === group);
        return {
            details: {},
            content: [{
                    type: "text",
                    text: action === "leave"
                        ? `已退组：${resolved.join("、")}`
                        : `组 ${group}：${after?.members.map((m) => peers.find((p) => p.address === m)?.name ?? m).join("、") ?? ""}`,
                }],
        };
    };
    pi.registerTool({
        name: "ww_group",
        label: "把会话编成一组",
        description: "把几个 hapi 会话编成一组（new），把会话加进已有的组（join），或让会话退组（leave）；list 列出所有组。"
            + "成员用地址或名字（ww_peers 里拿），可以一次给多个；不给 members 就是自己。一个会话同时只在一个组里，加进新组即离开旧组。",
        parameters: {
            type: "object",
            properties: {
                action: { type: "string", description: "new / join / leave / list" },
                group: { type: "string", description: "组名，list 以外的动作必填" },
                members: { type: "array", items: { type: "string" }, description: "成员地址或名字；不给、或写自己的地址，就是自己" },
            },
            required: ["action"],
        },
        execute: async (_id, params, _signal, _onUpdate, ctx) => groupAction(ctx, params),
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
                content: [{ type: "text", text: JSON.stringify({ self: me, peers, groups: listGroups(dirs) }, undefined, 2) }],
            };
        },
    });
}
