import { existsSync, readdirSync, readFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { homedir } from "node:os";
import { Data, Effect } from "effect";
import { getVersion } from "./help.js";
import { hasFlag, readHapilonConfigEffect, writeHapilonConfigEffect, stripHapilonFlags, takeTeamRoleFlags } from "../config/config-io.js";
import { hapilonHomeEffect } from "../config/hapilon-home.js";
import { ensureQuietStartupEffect } from "../providers/providers.js";
import { resolvePiCliEffect } from "../providers/pi-cli-path.js";
import { ensureSafetyExtensionsEffect, isSafetyExtensionPath, removeSafetyExtensionsEffect, safetyExtensionPaths } from "../safety/safety-settings.js";
import { discoverExtensionsEffect, extensionNames } from "../extensions/loader.js";
import { isGuestExcludedExtension, launchedByExternalHost, resolveProfile } from "../shared/profile.js";
import { ensureExtensionConfigsEffect } from "../extensions/ensure-configs.js";
import { ensurePiPatch, warnIfPiPatchStale } from "../patch/ensure-pi-patch.js";
import { resolveNpmExtensionPathsEffect, resolveNpmExtensionsBeforeHplEffect } from "../extensions/npm-extensions.js";
import { rewriteTierModelArg, pickTierModel } from "./tier-model-arg.js";
import { readResolvedTiersEffect } from "../extensions/hpl-model-tiers/resolved.js";
export class StartupError extends Data.TaggedError("StartupError") {
}
/**
 * taste-skill inspect.mjs 的 Chrome 兜底：优先 settings.json 里 pi-browser-use 的
 * playwright chromium 路径；缺失返回 undefined（不注入，由 inspect 自带的系统
 * Chrome/Edge 候选表接管）。
 */
function resolvePlaywrightChrome(agentDir) {
    try {
        const settings = JSON.parse(readFileSync(join(agentDir, "settings.json"), "utf8"));
        const candidate = settings["pi-browser-use"]?.executablePath;
        return candidate !== undefined && existsSync(candidate) ? candidate : undefined;
    }
    catch {
        return undefined;
    }
}
const toStartupError = (error) => new StartupError({ message: error instanceof Error ? error.message : String(error) });
/**
 * 探测 herdr 官方 pi 集成扩展（herdr integration install pi 安装到原生 pi
 * agentDir/extensions/，路径与文件名是其安装协议约定）。hapilon 重定向了
 * PI_CODING_AGENT_DIR，原生全局扩展目录不再被 pi 扫描，需显式 -e 加载。
 * 文件不存在（未装 herdr / 未装集成）→ undefined，静默跳过。
 */
export function discoverHerdrPiExtension(userPiAgentDir) {
    const agentDir = userPiAgentDir || join(homedir(), ".pi", "agent");
    const extensionPath = join(agentDir, "extensions", "herdr-agent-state.ts");
    return existsSync(extensionPath) ? extensionPath : undefined;
}
/**
 * 外部启动器装进它自己 pi 目录的托管扩展（Orca 的 orca-*.ts：状态上报、标题等）。
 * hapi 重定向了 PI_CODING_AGENT_DIR，pi 不会扫那个目录，这里按路径直接加载，
 * 每次启动都是对方的最新版。只认 orca- 前缀：同一目录里用户给原版 pi 装的扩展不算。
 */
export function discoverHostManagedExtensions(hostAgentDir) {
    if (!hostAgentDir)
        return [];
    const dir = join(hostAgentDir, "extensions");
    if (!existsSync(dir))
        return [];
    return readdirSync(dir)
        .filter((name) => name.startsWith("orca-") && name.endsWith(".ts"))
        .sort()
        .map((name) => join(dir, name));
}
export const prepareStartupEffect = (args) => Effect.gen(function* () {
    const home = yield* hapilonHomeEffect.pipe(Effect.mapError(toStartupError));
    const agentDirPath = join(home, "agent");
    const isNonInteractive = hasFlag(args, "-p") || hasFlag(args, "--print") || hasFlag(args, "--mode");
    const noSafety = hasFlag(args, "--no-safety");
    const noEcon = hasFlag(args, "--no-econ");
    const piCli = yield* resolvePiCliEffect.pipe(Effect.mapError(toStartupError));
    yield* ensureQuietStartupEffect(agentDirPath).pipe(Effect.mapError(toStartupError));
    const config = yield* readHapilonConfigEffect;
    const { role: teamRole, promptFile: teamRolePromptFile, tasks: teamTasks, dangling, rest: withoutTeamFlags } = takeTeamRoleFlags(args);
    if (dangling) {
        return yield* Effect.fail(new StartupError({ message: `${dangling} 缺少取值` }));
    }
    if (teamRolePromptFile && !teamRole) {
        return yield* Effect.fail(new StartupError({ message: "--team-role-prompt-file 需要与 --team-role 一起使用" }));
    }
    if (teamTasks && !teamRole) {
        return yield* Effect.fail(new StartupError({ message: "--team-tasks 需要与 --team-role 一起使用" }));
    }
    // 任务列表只能是绝对路径：相对路径会被 pi-tasks 当成 agent 目录 tasks/ 下的列表名，
    // 静默写错地方比启动失败难查得多。
    if (teamTasks && !isAbsolute(teamTasks)) {
        return yield* Effect.fail(new StartupError({ message: `--team-tasks 必须是绝对路径：${teamTasks}` }));
    }
    // prompt 文件缺失时宁可启动失败：静默降级会把角色面板变成无提示的普通面板
    const teamRolePrompt = teamRolePromptFile
        ? yield* Effect.try({
            try: () => readFileSync(teamRolePromptFile, "utf8"),
            catch: () => new StartupError({ message: `team role prompt 文件不可读：${teamRolePromptFile}` }),
        })
        : undefined;
    const piArgs = stripHapilonFlags(withoutTeamFlags);
    // --model tier:<档位>[<序号>] 在 spawn 前解析成具体模型：pi 对不可解析指代只报
    // diagnostic 后静默用默认模型，透传等于静默用错模型
    const tierRewrite = rewriteTierModelArg(piArgs, (tier, index) => pickTierModel(Effect.runSync(readResolvedTiersEffect), tier, index));
    if (tierRewrite.error) {
        return yield* Effect.fail(new StartupError({ message: tierRewrite.error }));
    }
    if (tierRewrite.resolved) {
        console.warn(`[hapi] --model ${tierRewrite.resolved.original} → ${tierRewrite.resolved.spec}（档位解析）`);
    }
    piArgs.length = 0;
    piArgs.push(...tierRewrite.args);
    piArgs.push("--no-context-files", "--no-skills");
    if (!config.safetyNoticeShown && !isNonInteractive) {
        console.log("\n🛡️  hapilon 安全扩展已激活：");
        console.log("   • 危险命令拦截 — sudo rm、mkfs、fork bomb 等将被阻止");
        console.log("   • 文件路径保护 — .env / SSH key 等敏感文件受保护");
        console.log("   • 使用 --no-safety 可临时关闭所有安全检查\n");
        yield* writeHapilonConfigEffect({ ...config, safetyNoticeShown: true }).pipe(Effect.catchTag("ConfigWriteError", () => Effect.sync(() => {
            console.warn("无法写入安全提示状态到配置文件（权限不足？），将在下次启动时重新提示。");
        })));
    }
    if (noSafety) {
        yield* removeSafetyExtensionsEffect(agentDirPath).pipe(Effect.mapError(toStartupError));
    }
    else {
        yield* ensureSafetyExtensionsEffect(agentDirPath).pipe(Effect.mapError(toStartupError));
    }
    yield* ensureExtensionConfigsEffect(agentDirPath).pipe(Effect.mapError(toStartupError));
    // pi 单独升级时 postinstall 不会重跑，补丁靠这里兜底（约 3ms，已补丁即只读判标记）
    yield* Effect.sync(() => warnIfPiPatchStale(ensurePiPatch()));
    const profile = resolveProfile();
    if ("error" in profile) {
        return yield* Effect.fail(new StartupError({ message: profile.error }));
    }
    // guest profile不加载与宿主重叠的扩展（清单见 shared/profile）：Orca 这类宿主自带 worker、信箱与压缩
    const allExtensions = (yield* discoverExtensionsEffect()).filter((extension) => !isSafetyExtensionPath(extension)).filter((extension) => profile.profile === "master" || !isGuestExcludedExtension(extensionNames([extension])[0]));
    const npmExtensions = yield* resolveNpmExtensionPathsEffect((pkg) => profile.profile === "guest" && isGuestExcludedExtension(pkg)).pipe(Effect.mapError(toStartupError));
    // ponytail 等先于 hpl 组加载：其 sections 贡献才能被 hpl-system-prompt 内联
    const npmExtensionsBeforeHpl = yield* resolveNpmExtensionsBeforeHplEffect.pipe(Effect.mapError(toStartupError));
    // herdr 集成探测须读用户的原生 PI_CODING_AGENT_DIR，而非下方 piEnv 覆盖后的 hapilon agentDir。
    // 默认不再加载：herdr 的 pi 集成会把 pane 上报为「pi」并让 herdr 按 pi
    // 的恢复命令处理（hapilon 的壳全丢）；改由 hpl-herdr 扩展以 hapi 身份上报。
    // 需要旧行为时设 HAPILON_HERDR_PI_INTEGRATION=1。
    const herdrExtension = process.env.HAPILON_HERDR_PI_INTEGRATION === "1"
        ? discoverHerdrPiExtension(process.env["PI_CODING_AGENT_DIR"])
        : undefined;
    // 宿主的托管扩展与 profile 无关：在 Orca 里强制 master 也要向 Orca 上报状态。
    // 目录里没有 orca-*.ts 就什么也不加，非 Orca 环境零影响
    const hostManagedExtensions = launchedByExternalHost()
        ? discoverHostManagedExtensions(process.env["PI_CODING_AGENT_DIR"])
        : [];
    const extensionFlags = [...npmExtensionsBeforeHpl, ...allExtensions, ...npmExtensions, ...hostManagedExtensions, ...herdrExtension ? [herdrExtension] : []]
        .flatMap((extension) => ["-e", extension]);
    if (noEcon) {
        const econ = yield* Effect.tryPromise({
            try: () => import("../extensions/hpl-econ/index.js"),
            catch: toStartupError,
        });
        econ.setSessionDisabled(true);
    }
    const displayedExtensions = noSafety
        ? allExtensions
        : [...allExtensions, ...safetyExtensionPaths()];
    // hapilon 自身入口绝对路径：供 hpl-orchestra 等扩展在 worker/reviewer
    // 面板重新拉起完整 hapilon（扩展跑在 pi 子进程里，argv[1] 是 pi 的 cli.js，
    // 重新拉起时必须用 hapilon 自己的入口）。本模块编译后在 dist/cli/ 下，上一级即 dist/cli.js。
    const hapilonCliPath = fileURLToPath(new URL("../cli.js", import.meta.url));
    // answer-me-with-html 的数据目录：项目级 .hapilon/amwh（页面/drafts 落项目内，gitignore 已覆盖）
    const amHome = join(process.cwd(), ".hapilon", "amwh");
    const piEnv = {
        ...process.env,
        PI_CODING_AGENT_DIR: agentDirPath,
        PI_SKIP_VERSION_CHECK: "1",
        HAPILON_EXTENSIONS: JSON.stringify(extensionNames(displayedExtensions)),
        HAPILON_PROFILE: profile.profile,
        HAPILON_HOST: profile.hostApp,
        HAPILON_VERSION: getVersion(),
        HAPILON_CLI_PATH: hapilonCliPath,
        // 未设 AM_HOME 时才注入，用户显式指定优先
        ...(process.env.AM_HOME === undefined ? { AM_HOME: amHome } : {}),
        // pi-goal-x 的 goal 存储：重定向到项目 .hapilon/goals（运行时状态，不落 .pi/）。
        // goalx 要求绝对路径；用户显式设置过的 PI_GOAL_ROOT 优先。
        ...(process.env.PI_GOAL_ROOT === undefined
            ? { PI_GOAL_ROOT: join(process.cwd(), ".hapilon", "goals") }
            : {}),
        // 关掉 pi 原生 OSC 7501 上报（app 硬编码 pi，herdr-app 会把 pane 认成 pi）；
        // 通道让给 hpl-herdr 扩展（app=hapilon）。显式设置过的用户优先。
        ...(process.env.PI_PROGRAM_STATUS === undefined ? { PI_PROGRAM_STATUS: "0" } : {}),
        // codemode 并行 worker 数：pi 默认 2，team/workflow 扇出时排队甚至 60s 超时失败；
        // QuickJS worker 轻，10 核机器抬到 4。用户显式设置优先
        ...(process.env.PI_CODEMODE_MAX_WORKERS === undefined
            ? { PI_CODEMODE_MAX_WORKERS: "4" }
            : {}),
        // taste-skill inspect.mjs 的 CDP 兜底：找不到系统 Chrome 时指向 playwright chromium
        ...(() => {
            const chrome = process.env.CHROME_PATH !== undefined ? undefined : resolvePlaywrightChrome(agentDirPath);
            return chrome !== undefined ? { CHROME_PATH: chrome } : {};
        })(),
        // role 只注入 pi 子进程自身的 env（随进程生灭），不在 pane shell 留残留
        ...(teamRole ? { HAPI_ORCH_ROLE: teamRole } : {}),
        // 角色 pane 的任务列表：每个 role 一份自己的（不共享），owner 与非 team pane 不注入。
        // pi-tasks 在扩展工厂里捕获 PI_TASKS，所以只能在这里给。
        ...(teamRole && teamTasks ? { PI_TASKS: teamTasks } : {}),
        ...(teamRolePrompt !== undefined
            ? { HAPI_ORCH_ROLE_PROMPT: teamRolePrompt, HAPI_ORCH_TRANSIENT_ROLE: "1" }
            : {}),
        // 隐藏 ponytail footer 指示器；ponytail ruleset 仍保持激活。
        PONYTAIL_HIDE_STATUS: "1",
    };
    return {
        piCli,
        piArgs,
        extensionFlags,
        piEnv,
        useSandbox: hasFlag(args, "--sandbox"),
        isNonInteractive,
        agentDirPath,
    };
});
