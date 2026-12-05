/**
 * mail-inbox.ts — team mode 的信箱接收侧：把 done / decision / dispatch 三种信
 * 注册进共享信箱（hpl-work-with/inbox.ts），经 pi.sendUserMessage 投递。只在会话空闲时投：
 * 忙时信件留在文件里等下一个 tick。全程不碰输入框，与人打键不冲突。
 */
import { existsSync } from "node:fs";
import { Effect } from "effect";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { hostAddress } from "../../shared/host.js";
import { registerInboxHandler, unregisterInboxHandler, MailError, type MailMessage } from "../hpl-work-with/inbox.js";
import { allInstances, findTeamStateForPane, isTeamOwner, readTeamState, teamsDir, type TeamState } from "./state.js";

const TEAM_KINDS = ["done", "decision", "dispatch"] as const;

export interface OwnMailbox {
  paneId: string;
  state: TeamState;
}

/** 自己的信箱定位：owner 读自己宿主的状态文件，role 实例在花名册里找自己。非团队成员返回 undefined。 */
export function ownMailbox(): OwnMailbox | undefined {
  const paneId = hostAddress();
  if (!paneId || !existsSync(teamsDir())) return undefined;
  const own = readTeamState();
  if (own.enabled && isTeamOwner(own)) return { paneId, state: own };
  const state = findTeamStateForPane(paneId);
  if (!state || !("roles" in state)) return undefined;
  const instance = allInstances(state).find((candidate) => candidate.paneId === paneId);
  return instance ? { paneId, state } : undefined;
}

/** 发送方显示名：花名册昵称优先，owner 用自己的昵称，未知发送方退回 pane id。 */
export function senderLabel(state: TeamState, fromPaneId: string): string {
  const instance = allInstances(state).find((candidate) => candidate.paneId === fromPaneId);
  if (instance?.nickname) return instance.nickname;
  if (state.owner.paneId === fromPaneId) return state.owner.nickname ?? fromPaneId;
  return fromPaneId;
}

/** 单封信投递：忙时返回 false（排队重试），真正失败才是 MailError。 */
export const deliverMail = (
  pi: ExtensionAPI,
  state: TeamState,
  isIdle: () => boolean,
) =>
(msg: MailMessage): Effect.Effect<boolean, MailError> => {
  // 忙时返回 false 而不报错：drainMail 据此把剩余信件写回文件、下个 tick 重试。
  // 不能靠 sendUserMessage 的 rejection——ExtensionAPI 版本返回 void 并在 pi 内部
  // 自行 catch，流式期间抛的「Agent is already processing」根本到不了调用方。
  if (!isIdle()) return Effect.succeed(false);
  return Effect.try({
    try: () => {
      const report = msg.reportPath ? `（报告：${msg.reportPath}）` : "";
      // followUp 兜住 isIdle 与 pi 内部 isStreaming 检查之间的毫秒级窗口：那一瞬起跑的话
      // 无选项发送会抛错并被 pi 内部 catch 吞掉（信已标已送、实际丢失）；忙时进队由循环拉取永不 reject
      pi.sendUserMessage(`[${senderLabel(state, msg.from)} ${msg.from}] ${msg.text}${report}`, {
        deliverAs: "followUp",
      });
      return true;
    },
    catch: (error) => new MailError({ message: `投递信件 ${msg.id} 失败：${String(error)}` }),
  });
};

/**
 * 会话启动即注册；非团队成员的信件原样留在文件里（owner 可能正在建队，几秒后就位）。
 * 轮询与清空由共享信箱负责。
 */
export function startMailInbox(pi: ExtensionAPI, ctx: ExtensionContext): void {
  const isIdle = () => ctx.isIdle();
  registerInboxHandler(TEAM_KINDS, (msg) => {
    const own = ownMailbox();
    if (!own) return Effect.succeed(false);
    return deliverMail(pi, own.state, isIdle)(msg);
  });
}

export function stopMailInbox(): void {
  unregisterInboxHandler(TEAM_KINDS);
}
