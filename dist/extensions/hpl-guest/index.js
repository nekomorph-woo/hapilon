import { resolveProfile } from "../../shared/profile.js";
/** Orca 托管扩展 orca-background-work.ts 放在进程全局的登记处 */
const ORCA_LIVENESS_REGISTRY = Symbol.for("@agegr/pi-web/session-liveness/v1");
function orcaLivenessRegistry() {
    const registry = globalThis[ORCA_LIVENESS_REGISTRY];
    return typeof registry?.register === "function"
        ? registry
        : undefined;
}
function bgJobId(event) {
    const id = event?.id;
    return typeof id === "number" ? id : undefined;
}
/** 首个后台任务起跑时登记一次；isActive 只看还在跑的任务数 */
function reportBackgroundWork(pi, ctx) {
    const running = new Set();
    let release;
    pi.events.on("bg-jobs:started", (event) => {
        const id = bgJobId(event);
        if (id === undefined)
            return;
        running.add(id);
        if (release)
            return;
        const registry = orcaLivenessRegistry();
        if (!registry)
            return;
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
        if (id !== undefined)
            running.delete(id);
    });
}
function registerCompact(pi) {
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
export default function hplGuest(pi) {
    registerCompact(pi);
    pi.on("session_start", (_event, ctx) => reportBackgroundWork(pi, ctx));
}
