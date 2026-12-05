/**
 * hpl-guest — guest profile 的补位：把 /compact 还给命令表
 *
 * guest 不加载 billion-context（它 cancel pi 原生压缩，宿主的 Compact 走的正是原生压缩），
 * 而 pi 内置的 /compact 被补丁 hapiCompactHide 从命令表摘了。这里注册的 /compact 走
 * ctx.compact()，即 pi 原生压缩。master 下 billion-context 在场，什么都不注册。
 */
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { resolveProfile } from "../../shared/profile.js";

export default function hplGuest(pi: ExtensionAPI): void {
  const profile = resolveProfile();
  if ("error" in profile || profile.profile !== "guest") return;
  pi.registerCommand("compact", {
    description: "手动压缩上下文（pi 原生压缩）",
    handler: async (args, ctx) => {
      ctx.compact({ customInstructions: args.trim() || undefined });
    },
  });
}
