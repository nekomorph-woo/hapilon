/**
 * 交接与回传：三条契约（改了哪些文件 / 怎么验证 / 没做完什么）缺一不发，
 * 投递给模型时渲染成带标签的用户消息——收方看到的是「来自某个会话的交接」，
 * 不是人打的话，原有的确认门照常生效。
 */
import { Effect } from "effect";
import type { Contract, MailMessage } from "./inbox.js";
import type { Peer } from "./peers.js";

export type ContractInput = { filesChanged?: unknown; howToVerify?: unknown; unfinished?: unknown };
export type ContractResult = { ok: true; contract: Contract } | { ok: false; error: string };

/** filesChanged 可以是空数组、unfinished 可以是空串，但三项都得在；howToVerify 必须有内容 */
export function parseContract(input: ContractInput): ContractResult {
  const filesChanged = Array.isArray(input.filesChanged) && input.filesChanged.every((f) => typeof f === "string")
    ? (input.filesChanged as string[]).map((f) => f.trim()).filter((f) => f.length > 0)
    : undefined;
  const howToVerify = typeof input.howToVerify === "string" ? input.howToVerify.trim() : "";
  const unfinished = typeof input.unfinished === "string" ? input.unfinished : undefined;
  if (!filesChanged || !howToVerify || unfinished === undefined) {
    const missing = [
      filesChanged ? undefined : "filesChanged（数组，可为空）",
      howToVerify ? undefined : "howToVerify",
      unfinished === undefined ? "unfinished（可为空串）" : undefined,
    ].filter((item): item is string => item !== undefined);
    return { ok: false, error: `交接缺契约字段：${missing.join("、")}` };
  }
  return { ok: true, contract: { filesChanged, howToVerify, unfinished } };
}

export type TargetResult = { ok: true; peer: Peer } | { ok: false; error: string };

/** 先按地址精确匹配，再按名字唯一匹配；重名或找不到都把候选列出来 */
export function resolveTarget(peers: Peer[], target: string): TargetResult {
  const key = target.trim();
  const byAddress = peers.find((p) => p.address === key);
  if (byAddress) return { ok: true, peer: byAddress };
  const byName = peers.filter((p) => p.name === key);
  if (byName.length === 1) return { ok: true, peer: byName[0]! };
  if (byName.length > 1) {
    return { ok: false, error: `名字「${key}」有 ${byName.length} 个会话：${byName.map((p) => p.address).join("、")}，请用地址` };
  }
  const candidates = peers.map((p) => `${p.name}（${p.address}）`).join("、");
  return { ok: false, error: `没有叫「${key}」的会话。当前：${candidates || "无"}` };
}

const list = (items: string[]): string => (items.length > 0 ? items.join("、") : "无");

export function renderHandoff(msg: MailMessage): string {
  const c = msg.contract;
  return [
    `<handoff from="${msg.from}" name="${msg.senderName ?? msg.from}" id="${msg.id}">`,
    `任务：${msg.text}`,
    ...(msg.requestedModel ? [`要求模型：${msg.requestedModel}`] : []),
    `改了哪些文件：${c ? list(c.filesChanged) : "（未给）"}`,
    `怎么验证：${c?.howToVerify ?? "（未给）"}`,
    `没做完什么：${c ? c.unfinished || "无" : "（未给）"}`,
    ...(msg.senderSessionPath ? [`对方会话记录：${msg.senderSessionPath}（要细节再用 read 翻，别整篇读）`] : []),
    `做完调用 ww_handback 回传给 ${msg.from}（handoffId ${msg.id}）。`,
    "</handoff>",
  ].join("\n");
}

export function renderHandback(msg: MailMessage): string {
  const c = msg.contract;
  return [
    `<handback from="${msg.from}" name="${msg.senderName ?? msg.from}" for="${msg.handoffId ?? "?"}">`,
    `做了什么：${msg.text}`,
    `改了哪些文件：${c ? list(c.filesChanged) : "（未给）"}`,
    `怎么验证的：${c?.howToVerify ?? "（未给）"}`,
    `没做完什么：${c ? c.unfinished || "无" : "（未给）"}`,
    ...(msg.reportPath ? [`提交：${msg.reportPath}`] : []),
    "</handback>",
  ].join("\n");
}

/** 空闲才投递（忙时留在信箱等下个 tick）；投递成功后可以顺带做一件事，比如回 ack */
export function deliverWhenIdle(
  isIdle: () => boolean,
  send: (text: string) => void,
  text: string,
  after?: () => void,
): Effect.Effect<boolean, never> {
  if (!isIdle()) return Effect.succeed(false);
  return Effect.sync(() => {
    send(text);
    after?.();
    return true;
  });
}
