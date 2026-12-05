/**
 * host.ts — 宿主判别（唯一出处）。
 *
 * 两层判别：
 * - detectHostApp：把 hapi 装在里面的那个应用（orca / herdr / 终端），决定加载 profile。
 * - resolveHost：/team 的宿主身份。一个已解析的宿主只有三种结果：
 * - tui  ：HERDR_ENV=1 且 HERDR_PANE_ID 非空（herdr 面板内）。
 * - core ：HC_TERMINAL_ID 非空且不在 herdr 面板内（herdr-core 终端里直接跑 hapi）。
 * - none ：两者皆缺，或身份嵌套/残缺（歧义）。
 *
 * 判定只看实际宿主环境，绝不看 CLI 是否可用——herdr/hc 装没装不影响判别，
 * 传输层在调用点按宿主分流（transport.ts）。歧义一律落 none 并带原因，
 * 由调用方拒绝编排操作，不做猜测。
 */

import { createHash } from "node:crypto";

export type HostKind = "tui" | "core" | "none";

export type Host =
  | { kind: "tui"; paneId: string }
  | { kind: "core"; terminalId: string; /** 命名空间线索：server/socket 身份（可缺，缺失时命名空间退化为地址本身） */ namespace?: string }
  | { kind: "none"; reason: string };

/**
 * core 命名空间线索：HC_TERMINAL_SOCKET（实测环境变量）是 socket 路径——
 * 路径不进文件名（分隔符/长度不可控），落 sha256 前 10 位十六进制摘要。
 * core.id 跨 scratch 会话可重复，单靠终端地址不足以区分两套 socket；线索
 * 缺失时不猜——命名空间退化为地址，跨 socket 同地址的极端场景由 owner 侧
 * launch 身份校验兜底。
 */
function coreNamespace(env: HostEnv): string | undefined {
  const socket = env.HC_TERMINAL_SOCKET?.trim();
  if (socket) return `s${createHash("sha256").update(socket).digest("hex").slice(0, 10)}`;
  const serverId = env.HC_SERVER_ID?.trim();
  return serverId || undefined;
}

export type HostEnv = Readonly<Record<string, string | undefined>>;

/** 把 hapi 装在里面的那个应用；决定加载 profile（见 profile.ts）。 */
export type HostApp = "orca" | "herdr" | "terminal";

export function detectHostApp(env: HostEnv = process.env): HostApp {
  // Orca 起的每个子进程都带 ORCA_ 前缀的环境变量：结构化聊天有 ORCA_STRUCTURED_SESSION，
  // 终端面板有 ORCA_TERMINAL_HANDLE，启动前的版本探测只剩 ORCA_APP_VERSION 这类通用变量。
  // 按前缀认才不漏探测；先于 herdr 判，以最外层的容器为准。
  for (const key of Object.keys(env)) {
    if (key.startsWith("ORCA_")) return "orca";
  }
  if (env.HERDR_ENV === "1") return "herdr";
  return "terminal";
}

export function resolveHost(env: HostEnv = process.env): Host {
  const herdrActive = env.HERDR_ENV === "1";
  const paneId = env.HERDR_PANE_ID?.trim();
  const terminalId = env.HC_TERMINAL_ID?.trim();

  if (herdrActive && terminalId) {
    return { kind: "none", reason: "宿主身份歧义：herdr 面板内出现 HC_TERMINAL_ID" };
  }
  if (herdrActive) {
    if (!paneId) return { kind: "none", reason: "herdr 环境缺少 HERDR_PANE_ID" };
    return { kind: "tui", paneId };
  }
  if (terminalId) {
    const namespace = coreNamespace(env);
    return namespace
      ? { kind: "core", terminalId, namespace }
      : { kind: "core", terminalId };
  }
  return { kind: "none", reason: "非团队宿主：既无 herdr 面板身份也无 core 终端身份" };
}

/** 当前宿主的编址 id：tui 是 pane id，core 是终端 id；none 返回 undefined。 */
export function hostAddress(host: Host = resolveHost()): string | undefined {
  if (host.kind === "tui") return host.paneId;
  if (host.kind === "core") return host.terminalId;
  return undefined;
}

export function isCoreHost(host: Host = resolveHost()): boolean {
  return host.kind === "core";
}

export function isTeamCapableHost(host: Host = resolveHost()): boolean {
  return host.kind !== "none";
}
