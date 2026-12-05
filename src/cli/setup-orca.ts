import { spawnSync } from "node:child_process";
import { lstatSync, mkdirSync, readlinkSync, symlinkSync, unlinkSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { platform } from "node:process";
import { Data, Effect } from "effect";
import { readPiVersion } from "../providers/pi-cli-path.js";
import { ensureLauncherEffect } from "./setup-herdr.js";

export class OrcaSetupError extends Data.TaggedError("OrcaSetupError")<{
  message: string;
}> {}

// ─── 纯函数（单测覆盖） ────────────────────────────────────────────────

export type SessionsLinkDecision =
  | { action: "create" }
  | { action: "replace"; current: string }
  | { action: "refuse" };

/** Orca 的会话历史只扫它自己 pi 目录下的 sessions。
 *  已有软链说明是本命令留下的（换 HAPILON_HOME 重跑就换目标）；真实目录是原版 pi 在写，不碰。 */
export function decideSessionsLink(linkPath: string): SessionsLinkDecision {
  let stat;
  try {
    stat = lstatSync(linkPath);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return { action: "create" };
    throw err;
  }
  if (stat.isSymbolicLink()) return { action: "replace", current: readlinkSync(linkPath) };
  return { action: "refuse" };
}

// ─── 主流程 ───────────────────────────────────────────────────────────

export function setupOrca(): Promise<void> {
  const program = Effect.gen(function* () {
    if (platform !== "darwin") {
      console.log("Orca 目前只有 macOS 版，setup-orca 无事可做。");
      return;
    }

    const { shimPath, home } = yield* ensureLauncherEffect();
    const hapiSessions = join(home, "agent", "sessions");
    const linkPath = join(homedir(), ".pi", "agent", "sessions");
    const decision = decideSessionsLink(linkPath);
    if (decision.action === "refuse") {
      return yield* new OrcaSetupError({
        message: `${linkPath} 是真实目录（原版 pi 的会话），不自动覆盖。要让 Orca 搜到 hapi 的历史，先把它挪走再重跑。`,
      });
    }
    yield* Effect.try({
      try: () => {
        mkdirSync(hapiSessions, { recursive: true });
        mkdirSync(join(homedir(), ".pi", "agent"), { recursive: true });
        if (decision.action === "replace") unlinkSync(linkPath);
        symlinkSync(hapiSessions, linkPath);
      },
      catch: (err) =>
        new OrcaSetupError({ message: `链接 ${linkPath} 失败: ${err instanceof Error ? err.message : String(err)}` }),
    });

    // 自检走 Orca 的探测形态：Orca 起的进程只带 ORCA_ 前缀变量，入口必须答内核 pi 的版本
    const expected = readPiVersion();
    const probe = spawnSync(shimPath, ["--version"], {
      encoding: "utf8",
      env: { ...process.env, ORCA_APP_VERSION: "setup-orca-self-check" },
    });
    const got = probe.stdout.trim();
    if (probe.status !== 0 || got !== expected) {
      return yield* new OrcaSetupError({
        message: `版本自检失败：Orca 式探测得到 "${got}"（退出码 ${probe.status}），应为内核 pi ${expected}`,
      });
    }

    console.log("Orca 集成就绪：");
    console.log(`  入口    ${shimPath}（HAPILON_HOME=${home}）`);
    const previous = decision.action === "replace" ? decision.current : hapiSessions;
    console.log(`  会话    ${linkPath} -> ${hapiSessions}${previous !== hapiSessions ? `（原指向 ${previous}）` : ""}`);
    console.log(`  自检    Orca 式版本探测得到 pi ${got}`);
    console.log("在 Orca 里：设置 → 代理 → Pi → 命令，填上面的入口路径。此后原版 pi 的会话也与 hapi 写在同一目录。");
  });

  return Effect.runPromise(program).catch((err: unknown) => {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`setup-orca 失败: ${msg}`);
    process.exitCode = 1;
  });
}
