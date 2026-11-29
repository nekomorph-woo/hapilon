/**
 * inbox.ts — 会话信箱：每个宿主地址一个 JSONL 文件（<HAPILON_HOME>/work-with/inbox/<地址>.jsonl），
 * 发送方 append、接收方 2s drain。team mode 的 done / decision / dispatch 与会话交接的
 * handoff / handback / ack 走同一个信箱；接收侧按 kind 分发给注册的处理方，
 * 没人处理的 kind 留在文件里不清（收方稍后可能就位，如刚建队的 owner）。
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { randomBytes } from "node:crypto";
import { Data, Effect } from "effect";
import { notify } from "../notify.js";
import { hapilonHome } from "../../config/hapilon-home.js";
import { hostAddress } from "../hpl-orchestra/host.js";
export class MailError extends Data.TaggedError("MailError") {
}
const MAIL_KINDS = ["done", "decision", "dispatch", "handoff", "handback", "ack"];
const isStringArray = (value) => Array.isArray(value) && value.every((item) => typeof item === "string");
export function isContract(value) {
    if (!value || typeof value !== "object")
        return false;
    const c = value;
    return isStringArray(c.filesChanged) && typeof c.howToVerify === "string" && typeof c.unfinished === "string";
}
export function isMailMessage(value) {
    if (!value || typeof value !== "object")
        return false;
    const msg = value;
    const optionalString = (key) => msg[key] === undefined || typeof msg[key] === "string";
    return typeof msg.id === "string"
        && typeof msg.from === "string"
        && typeof msg.to === "string"
        && typeof msg.kind === "string"
        && MAIL_KINDS.includes(msg.kind)
        && typeof msg.text === "string"
        && optionalString("reportPath")
        && optionalString("handoffId")
        && optionalString("senderSessionPath")
        && optionalString("senderName")
        && optionalString("requestedModel")
        && (msg.contract === undefined || isContract(msg.contract));
}
export function inboxDir() {
    return join(hapilonHome(), "work-with", "inbox");
}
export function mailPath(to) {
    return join(inboxDir(), `${to.replaceAll(":", "_")}.jsonl`);
}
export function newMailId() {
    return `${Date.now().toString(36)}-${randomBytes(3).toString("hex")}`;
}
/** 单行小写入走 O_APPEND：多进程并发 append 不互相截断，一行一条完整 JSON。 */
export const postMail = (msg) => Effect.try({
    try: () => {
        const path = mailPath(msg.to);
        mkdirSync(dirname(path), { recursive: true });
        appendFileSync(path, `${JSON.stringify(msg)}\n`);
    },
    catch: (error) => new MailError({ message: `写信箱失败：${String(error)}` }),
});
const readMailFile = (path) => Effect.try({
    try: () => (existsSync(path) ? readFileSync(path, "utf8") : undefined),
    catch: (error) => new MailError({ message: `读信箱失败：${String(error)}` }),
});
const rewriteMail = (path, remaining) => Effect.try({
    try: () => {
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, remaining.map((msg) => JSON.stringify(msg)).join("\n") + (remaining.length > 0 ? "\n" : ""));
    },
    catch: (error) => new MailError({ message: `重写信箱失败：${String(error)}` }),
});
/**
 * 坏行（非 JSON / 缺字段）丢弃：信箱只收自家 postMail 的写入，坏行只可能是
 * 外部垃圾或半截崩溃残留，不投也不保留。
 */
function parseMailLines(raw) {
    const messages = [];
    for (const line of raw.split("\n")) {
        const trimmed = line.trim();
        if (trimmed.length === 0)
            continue;
        try {
            const parsed = JSON.parse(trimmed);
            if (isMailMessage(parsed))
                messages.push(parsed);
        }
        catch {
            // 坏行跳过
        }
    }
    return messages;
}
/**
 * 读尽 → 逐条 deliver → 全部成功则清空；首个失败或未就绪（false）立即停，文件重写为
 * 未投递剩余（含这条），下个 tick 重试。崩溃窗口选「最多重复」不选「可能丢失」。
 */
export const drainMail = (to, deliver) => Effect.gen(function* () {
    const path = mailPath(to);
    const raw = yield* readMailFile(path);
    if (raw === undefined)
        return;
    const messages = parseMailLines(raw);
    if (messages.length === 0) {
        yield* rewriteMail(path, []);
        return;
    }
    for (let index = 0; index < messages.length; index++) {
        const delivered = yield* deliver(messages[index]);
        if (!delivered) {
            yield* rewriteMail(path, messages.slice(index));
            return;
        }
    }
    yield* rewriteMail(path, []);
});
/** 新会话启动清空：滞留邮件一律丢弃不做补投——收方上下文已换，旧邮件没有意义。 */
export const clearMail = (to) => Effect.try({
    try: () => {
        const path = mailPath(to);
        if (existsSync(path))
            writeFileSync(path, "");
    },
    catch: (error) => new MailError({ message: `清空信箱失败：${String(error)}` }),
});
// ── 进程内轮询与分发 ────────────────────────────────────────────
const handlers = new Map();
const DRAIN_INTERVAL_MS = 2000;
let drainTimer;
let drainInFlight = false;
/** 最近一次会话启动的 ctx：忙闲判断只能问它（ExtensionAPI 没有 idle 查询）。 */
let inboxCtx;
export function registerInboxHandler(kinds, deliver) {
    for (const kind of kinds)
        handlers.set(kind, deliver);
}
export function unregisterInboxHandler(kinds) {
    for (const kind of kinds)
        handlers.delete(kind);
}
function drainOnce() {
    if (drainInFlight)
        return;
    const to = hostAddress();
    // 拿不到 ctx 就不投：宁可让信留在文件里，也不拿「已送」赌一次必然失败的发送
    if (!to || !inboxCtx)
        return;
    drainInFlight = true;
    const isIdle = () => inboxCtx.isIdle();
    const result = Effect.runSync(Effect.either(drainMail(to, (msg) => handlers.get(msg.kind)?.(msg) ?? Effect.succeed(false))));
    drainInFlight = false;
    if (result._tag === "Left") {
        notify(`[inbox] 信箱 drain 失败：${result.left.message}`, "warning");
    }
}
/**
 * 会话启动即起轮询；先清空滞留邮件。幂等：多个扩展都调它也只有一个定时器，
 * ctx 以最近一次为准（reload 后旧 ctx 的 isIdle 不可靠）。
 */
export function startInboxPolling(ctx) {
    inboxCtx = ctx;
    const to = hostAddress();
    if (to) {
        const result = Effect.runSync(Effect.either(clearMail(to)));
        if (result._tag === "Left") {
            notify(`[inbox] 清空信箱失败：${result.left.message}`, "warning");
        }
    }
    if (drainTimer)
        return;
    drainTimer = setInterval(drainOnce, DRAIN_INTERVAL_MS);
    drainTimer.unref?.();
}
export function stopInboxPolling() {
    if (drainTimer)
        clearInterval(drainTimer);
    drainTimer = undefined;
    inboxCtx = undefined;
}
/** 测试用：重置进程内状态 */
export function resetInboxForTest() {
    stopInboxPolling();
    handlers.clear();
}
