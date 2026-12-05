import { resolveProfile } from "../../shared/profile.js";
export default function hplGuest(pi) {
    const profile = resolveProfile();
    if ("error" in profile || profile.profile !== "guest")
        return;
    pi.registerCommand("compact", {
        description: "手动压缩上下文（pi 原生压缩）",
        handler: async (args, ctx) => {
            ctx.compact({ customInstructions: args.trim() || undefined });
        },
    });
}
