/**
 * hpl-guest — guest profile 与宿主的补位
 *
 * 1. /compact：guest 不加载 billion-context（它 cancel pi 原生压缩，宿主的 Compact 走的正是
 *    原生压缩），而 pi 内置的 /compact 被补丁 hapiCompactHide 从命令表摘了。这里注册的
 *    /compact 走 ctx.compact()，即 pi 原生压缩。master 下 billion-context 在场，不注册。
 * 2. 后台工作上报：Orca 闲置 30 分钟会回收 agent 进程，回收前问一句「还有后台活吗」——
 *    靠进程全局的 liveness 登记处。background-tasks 插件不会登记，Orca 只听到 idle，
 *    跑过 30 分钟的后台任务会被连锅端。这里按 bg-jobs 事件计数并登记，登记处不在（非 Orca）
 *    就什么都不做。
 */
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { resolveProfile } from "../../shared/profile.js";

/** Orca 托管扩展 orca-background-work.ts 放在进程全局的登记处 */
const ORCA_LIVENESS_REGISTRY = Symbol.for("@agegr/pi-web/session-liveness/v1");

interface LivenessProvider {
  name: string;
  sessionId: string;
  sessionFile?: string;
  isActive(): boolean;
}

interface LivenessRegistry {
  register(provider: LivenessProvider): () => void;
}

function orcaLivenessRegistry(): LivenessRegistry | undefined {
  const registry = (globalThis as Record<symbol, unknown>)[ORCA_LIVENESS_REGISTRY];
  return typeof (registry as LivenessRegistry | undefined)?.register === "function"
    ? (registry as LivenessRegistry)
    : undefined;
}

function bgJobId(event: unknown): number | undefined {
  const id = (event as { id?: unknown } | undefined)?.id;
  return typeof id === "number" ? id : undefined;
}

/** 首个后台任务起跑时登记一次；isActive 只看还在跑的任务数 */
function reportBackgroundWork(pi: ExtensionAPI, ctx: ExtensionContext): void {
  const running = new Set<number>();
  let release: (() => void) | undefined;
  pi.events.on("bg-jobs:started", (event) => {
    const id = bgJobId(event);
    if (id === undefined) return;
    running.add(id);
    if (release) return;
    const registry = orcaLivenessRegistry();
    if (!registry) return;
    const sessionFile = ctx.sessionManager.getSessionFile();
    release = registry.register({
      name: "hapi-background-tasks",
      sessionId: ctx.sessionManager.getSessionId(),
      ...(typeof sessionFile === "string" && sessionFile ? { sessionFile } : {}),
      isActive: () => running.size > 0,
    });
  });
  pi.events.on("bg-jobs:ended", (event) => {
    const id = bgJobId(event);
    if (id !== undefined) running.delete(id);
  });
}

function registerCompact(pi: ExtensionAPI): void {
  const profile = resolveProfile();
  if ("error" in profile || profile.profile !== "guest") return;
  pi.registerCommand("compact", {
    description: "手动压缩上下文（pi 原生压缩）",
    handler: async (args, ctx) => {
      ctx.compact({ customInstructions: args.trim() || undefined });
    },
  });
}

export default function hplGuest(pi: ExtensionAPI): void {
  registerCompact(pi);
  pi.on("session_start", (_event, ctx) => reportBackgroundWork(pi, ctx));
}
