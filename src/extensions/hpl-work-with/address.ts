/**
 * @ 语法与新会话拉起：`@new <名字> [模型]：<任务>` 开一个新面板再交接；
 * `@会话[名字或地址] [模型]：<任务>` 交给已有会话。拉起复用 hpl-orchestra 的
 * core（hc run）与 tui（herdr pane split + run）两条通道，新会话的名字先落在
 * work-with/names/<地址>，它启动时自己取走并设成 session 名。
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Effect } from "effect";
import { coreRunBg } from "../hpl-orchestra/core.js";
import {
  buildPaneRunArgv,
  buildPaneRunCommand,
  defaultSpawn,
  paneRun,
  paneSplit,
  paneSplitEnvArgs,
  type SpawnFn,
} from "../hpl-orchestra/herdr.js";
import { parseTierReference } from "../hpl-model-tiers/resolved.js";
import { safeAddress, type PeerHost, type WorkWithDirs } from "./peers.js";

export interface AtCommand {
  kind: "new" | "peer";
  /** @new 的名字，或 @会话[…] 里的名字/地址 */
  target: string;
  /** 用户点名的模型：tier:<档位>[<序号>] 或 provider/id */
  model?: string;
  task: string;
}

/** 名字：第一个词，不含空白和冒号 */
const looksLikeModel = (token: string, strictOnly: boolean): boolean =>
  token.includes("/") || token.startsWith("tier:") || (!strictOnly && /^[\w.+-]+(:\w+)?$/.test(token));

/**
 * 名字后面要么直接跟冒号，要么跟一个模型再跟冒号。分隔冒号 = 后面不是 ASCII 字母数字的那个
 * （tier:sonnet、provider/id:high 自己的冒号后面是字母）。冒号前那个词不像模型时，整段都是任务。
 */
export function parseAt(text: string): AtCommand | undefined {
  const trimmed = text.trim();
  let kind: "new" | "peer";
  let rest: string;
  if (trimmed.startsWith("@new ")) {
    kind = "new";
    rest = trimmed.slice(5);
  } else if (trimmed.startsWith("@会话[")) {
    const end = trimmed.indexOf("]");
    if (end < 0) return undefined;
    kind = "peer";
    rest = `${trimmed.slice(4, end).trim()} ${trimmed.slice(end + 1).trim()}`;
  } else {
    return undefined;
  }
  const match = rest.match(/^([^\s：:]+)(?:[\s：:]+([\s\S]*))?$/);
  const target = match?.[1];
  const remainder = (match?.[2] ?? "").trim();
  if (!target || !remainder) return undefined;
  let separator = -1;
  for (let index = 0; index < remainder.length; index++) {
    if ((remainder[index] === "：" || remainder[index] === ":") && !/[A-Za-z0-9]/.test(remainder[index + 1] ?? "")) {
      separator = index;
      break;
    }
  }
  let model: string | undefined;
  let task: string;
  if (separator >= 0) {
    const head = remainder.slice(0, separator).trim();
    if (head && looksLikeModel(head, false)) {
      model = head;
      task = remainder.slice(separator + 1).trim();
    } else task = remainder;
  } else {
    const first = remainder.split(/\s+/)[0]!;
    if (looksLikeModel(first, true)) {
      model = first;
      task = remainder.slice(first.length).trim();
    } else task = remainder;
  }
  if (!task) return undefined;
  return model ? { kind, target, model, task } : { kind, target, task };
}

export function namesDir(dirs: WorkWithDirs): string {
  return join(dirs.peers, "..", "names");
}

export function writePendingName(dirs: WorkWithDirs, address: string, name: string): void {
  mkdirSync(namesDir(dirs), { recursive: true });
  writeFileSync(join(namesDir(dirs), safeAddress(address)), name);
}

/** 取走即删：只在新会话第一次登记时用一次 */
export function takePendingName(dirs: WorkWithDirs, address: string): string | undefined {
  const path = join(namesDir(dirs), safeAddress(address));
  if (!existsSync(path)) return undefined;
  const name = readFileSync(path, "utf8").trim();
  rmSync(path, { force: true });
  return name || undefined;
}

export type LaunchResult = { address: string } | { error: string };

/** 交接里点名的模型 → provider/id[:thinking]；tier 指代（含序号）交给档位解析器，越界回落档位[0] */
export function requestedModelSpec(requested: string, resolveTier: (spec: string) => string | undefined): string {
  return parseTierReference(requested) ? resolveTier(requested) ?? requested : requested;
}

/** hc 的终端名只收 ASCII（a-z 0-9 - _ .）；中文名字走 session 名，终端名退成时间戳 */
export function terminalNames(name: string, now: number = Date.now()): string[] {
  const base = /^[a-z0-9][a-z0-9-_.]{0,31}$/i.test(name) && !/^t\d+$/.test(name) ? name : `ww-${now.toString(36).slice(-6)}`;
  return [base, `${base}-2`, `${base}-3`];
}

export function launchPeer(
  dirs: WorkWithDirs,
  options: { host: PeerHost; cwd: string; name: string; model?: string },
  spawn: SpawnFn = defaultSpawn,
): LaunchResult {
  const { host, cwd, name, model } = options;
  const address = host === "core"
    ? Effect.runSync(coreRunBg({ cwd, argv: buildPaneRunArgv("", model), names: terminalNames(name) }, spawn))?.paneId
    : (() => {
        const pane = Effect.runSync(paneSplit(cwd, spawn, paneSplitEnvArgs()));
        if (!pane) return undefined;
        return Effect.runSync(paneRun(pane, buildPaneRunCommand("", model), spawn)) ? pane : undefined;
      })();
  if (!address) return { error: host === "core" ? "hc run 没开出新终端" : "herdr pane split/run 没开出新面板" };
  writePendingName(dirs, address, name);
  return { address };
}

/** 新会话登记出现即返回 true；超时 false（交接照发，信箱会给它留着） */
export async function waitForPeer(dirs: WorkWithDirs, address: string, timeoutMs = 30_000): Promise<boolean> {
  const path = join(dirs.peers, `${safeAddress(address)}.json`);
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (existsSync(path)) return true;
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  return false;
}
