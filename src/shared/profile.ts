/**
 * profile.ts — 加载档位。
 *
 * - master：herdr / 终端里的主控 hapi，全量加载。
 * - guest：外部编排器里的客人，关掉与宿主重叠的编排能力（team、会话互联）。
 *
 * 宿主是 orca 即 guest；HAPILON_PROFILE 显式指定优先——既给其它编排器留口子，
 * 也是在 Orca 里强制全开的逃生口。
 */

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

/** guest 档不加载的内置扩展：编排由宿主提供，留着会和宿主抢活。 */
const GUEST_EXCLUDED_EXTENSIONS: ReadonlySet<string> = new Set(["hpl-orchestra", "hpl-work-with"]);

export function isGuestExcludedExtension(extensionName: string): boolean {
  return GUEST_EXCLUDED_EXTENSIONS.has(extensionName);
}
