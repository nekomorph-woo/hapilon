/**
 * profile.ts — 加载 profile（master / guest）。
 *
 * - master：herdr / 终端里的主控 hapi，全量加载。
 * - guest：外部编排器里的客人，关掉与宿主重叠的编排能力（team、会话互联）。
 *
 * 宿主是 orca 即 guest；HAPILON_PROFILE 显式指定优先——既给其它编排器留口子，
 * 也是在 Orca 里强制全开的逃生口。
 */

import { resolve } from "node:path";
import { hapilonHome } from "../config/hapilon-home.js";
import { detectHostApp, type HostApp, type HostEnv } from "./host.js";

export type Profile = "master" | "guest";

export interface ResolvedProfile {
  profile: Profile;
  hostApp: HostApp;
}

export type ProfileResult = ResolvedProfile | { error: string };

export function resolveProfile(env: HostEnv = process.env): ProfileResult {
  const hostApp = detectHostApp(env);
  const explicit = env.HAPILON_PROFILE?.trim();
  if (explicit) {
    if (explicit !== "master" && explicit !== "guest") {
      return { error: `HAPILON_PROFILE 只接受 master 或 guest，收到：${explicit}` };
    }
    return { profile: explicit, hostApp };
  }
  return { profile: hostApp === "orca" ? "guest" : "master", hostApp };
}

/**
 * guest profile不加载的扩展：内置扩展按目录名，npm 扩展按包名。
 * 编排两件套与宿主的 worker、信箱重叠；billion-context 会 cancel pi 原生压缩，
 * 宿主（Orca 的 Compact）走的正是原生压缩。
 */
const GUEST_EXCLUDED_EXTENSIONS: ReadonlySet<string> = new Set(["hpl-orchestra", "hpl-work-with", "billion-context-pi"]);

export function isGuestExcludedExtension(extensionName: string): boolean {
  return GUEST_EXCLUDED_EXTENSIONS.has(extensionName);
}

/**
 * 外部启动器（Orca 等）把 PI_CODING_AGENT_DIR 指到它的账户目录再启动「pi」。
 * 在 hapi 会话里再起 hapi 时继承到的是 hapi 自己的 agent 目录，那不算外部宿主。
 */
export function launchedByExternalHost(env: HostEnv = process.env): boolean {
  const dir = env.PI_CODING_AGENT_DIR?.trim();
  if (!dir) return false;
  return resolve(dir) !== resolve(hapilonHome(), "agent");
}
