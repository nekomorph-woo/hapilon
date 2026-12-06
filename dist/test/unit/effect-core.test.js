import { describe, it, before, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as childProcess from "node:child_process";
import { Effect } from "effect";
import { ensureHapilonDirsEffect, hapilonHome, hapilonHomeEffect } from "../../config/hapilon-home.js";
import { readHapilonConfigEffect, writeHapilonConfigEffect } from "../../config/config-io.js";
import { resolvePiCliEffect } from "../../providers/pi-cli-path.js";
import { ensureQuietStartupEffect, } from "../../providers/providers.js";
import { ensureExtensionConfigsEffect } from "../../extensions/ensure-configs.js";
import { removeSafetyExtensionsEffect } from "../../safety/safety-settings.js";
import { bwrapInstalledEffect } from "../../safety/sandbox.js";
import { readProjectConfigEffect, writeProjectLocalConfigEffect } from "../../config/project-config.js";
import { prepareStartupEffect, discoverHerdrPiExtension, discoverHostManagedExtensions } from "../../cli/startup.js";
import { launchedByExternalHost } from "../../shared/profile.js";
import { collectUpwardEffect, discoverSkillPathsEffect, listFilesEffect, readHapilonMdEffect, readRulesEffect, } from "../../shared/files.js";
import { ECON_DEFAULTS, writeEconSettingsEffect } from "../../extensions/hpl-econ/settings.js";
import { storeFullOutputEffect } from "../../extensions/hpl-econ/compress.js";
import { config as popConfig } from "../../extensions/hpl-panel-viewer/shared.js";
import { loadPopConfigEffect, savePopConfigEffect } from "../../extensions/hpl-panel-viewer/config.js";
import { searchExternalFilesEffect } from "../../extensions/hpl-add-dir/tools.js";
import { resolveTargetEffect } from "../../extensions/hpl-protected-paths/classifier.js";
import { readDirEntriesEffect } from "../../extensions/hpl-add-dir/suggestions.js";
describe("Effect 核心 API", () => {
    let tmpBase;
    const originalEnv = process.env.HAPILON_HOME;
    before(() => {
        tmpBase = mkdtempSync(join(tmpdir(), "hapilon-effect-core-"));
        process.env.HAPILON_HOME = tmpBase;
    });
    after(() => {
        if (originalEnv !== undefined) {
            process.env.HAPILON_HOME = originalEnv;
        }
        else {
            delete process.env.HAPILON_HOME;
        }
        rmSync(tmpBase, { recursive: true, force: true });
    });
    afterEach(() => {
        // 每个测试结束都恢复临时 home，避免断言失败或新增测试泄漏全局环境。
        process.env.HAPILON_HOME = tmpBase;
    });
    it("hapilonHomeEffect 与同步版返回一致", () => {
        assert.equal(Effect.runSync(hapilonHomeEffect), hapilonHome());
    });
    it("相对路径通过 Effect.runSyncExit 失败并保留错误信息", () => {
        process.env.HAPILON_HOME = "relative/path";
        const exit = Effect.runSyncExit(hapilonHomeEffect);
        assert.equal(exit._tag, "Failure");
        assert.match(String(exit), /必须是绝对路径/);
        process.env.HAPILON_HOME = tmpBase;
    });
    it("坏 JSON 的 readHapilonConfigEffect 返回空配置且不失败", () => {
        process.env.HAPILON_HOME = tmpBase;
        writeFileSync(join(tmpBase, "config.json"), "not valid json\n");
        const exit = Effect.runSyncExit(readHapilonConfigEffect);
        assert.equal(exit._tag, "Success");
        assert.deepEqual(Effect.runSync(readHapilonConfigEffect), {});
    });
    it("writeHapilonConfigEffect 失败走 Fail 通道且可被 catchTag 捕获", () => {
        const blocked = join(tmpBase, "blocked");
        writeFileSync(blocked, "file");
        process.env.HAPILON_HOME = blocked;
        const exit = Effect.runSyncExit(writeHapilonConfigEffect({}));
        assert.equal(exit._tag, "Failure");
        if (exit._tag === "Failure")
            assert.equal(exit.cause._tag, "Fail");
        const caught = Effect.runSync(writeHapilonConfigEffect({}).pipe(Effect.catchTag("ConfigWriteError", () => Effect.succeed("caught"))));
        assert.equal(caught, "caught");
        process.env.HAPILON_HOME = tmpBase;
    });
    it("ensureHapilonDirsEffect 失败走 Fail 通道且可被 catchTag 捕获", () => {
        const blocked = join(tmpBase, "blocked-dir");
        writeFileSync(blocked, "file");
        process.env.HAPILON_HOME = blocked;
        const exit = Effect.runSyncExit(ensureHapilonDirsEffect);
        assert.equal(exit._tag, "Failure");
        if (exit._tag === "Failure")
            assert.equal(exit.cause._tag, "Fail");
        const caught = Effect.runSync(ensureHapilonDirsEffect.pipe(Effect.catchTag("HapilonHomeError", () => Effect.succeed("caught"))));
        assert.equal(caught, "caught");
        process.env.HAPILON_HOME = tmpBase;
    });
    it("providers 的写入 Effects 失败走 AuthWriteError Fail 通道", () => {
        const blocked = join(tmpBase, "blocked-provider");
        writeFileSync(blocked, "file");
        const effects = [ensureQuietStartupEffect(blocked)];
        for (const effect of effects) {
            const exit = Effect.runSyncExit(effect);
            assert.equal(exit._tag, "Failure");
            if (exit._tag === "Failure")
                assert.equal(exit.cause._tag, "Fail");
            assert.equal(Effect.runSync(effect.pipe(Effect.catchTag("AuthWriteError", () => Effect.succeed("caught")))), "caught");
        }
    });
    it("ensureExtensionConfigsEffect 失败走 ConfigWriteError Fail 通道", () => {
        const blocked = join(tmpBase, "blocked-config");
        writeFileSync(blocked, "file");
        const exit = Effect.runSyncExit(ensureExtensionConfigsEffect(blocked));
        assert.equal(exit._tag, "Failure");
        if (exit._tag === "Failure")
            assert.equal(exit.cause._tag, "Fail");
        assert.equal(Effect.runSync(ensureExtensionConfigsEffect(blocked).pipe(Effect.catchTag("ConfigWriteError", () => Effect.succeed("caught")))), "caught");
    });
    it("resolvePiCliEffect 成功返回存在的路径", () => {
        const path = Effect.runSync(resolvePiCliEffect);
        assert.ok(existsSync(path), `路径应存在: ${path}`);
    });
    it("sandbox 探测异常按 never 语义降级为 false", () => {
        const result = Effect.runSync(bwrapInstalledEffect(() => {
            throw new Error("spawn failed");
        }));
        assert.equal(result, false);
    });
    it("removeSafetyExtensionsEffect 写入失败走 Fail 通道", () => {
        const blocked = join(tmpBase, "blocked-safety");
        writeFileSync(blocked, "file");
        const exit = Effect.runSyncExit(removeSafetyExtensionsEffect(blocked));
        assert.equal(exit._tag, "Failure");
        if (exit._tag === "Failure")
            assert.equal(exit.cause._tag, "Fail");
        assert.equal(Effect.runSync(removeSafetyExtensionsEffect(blocked).pipe(Effect.catchTag("SafetySettingsError", () => Effect.succeed("caught")))), "caught");
    });
    it("readProjectConfigEffect 完成三级合并，写入失败降级为 Success", () => {
        const project = join(tmpBase, "project");
        const projectHapilon = join(project, ".hapilon");
        mkdirSync(projectHapilon, { recursive: true });
        writeFileSync(join(tmpBase, "config.json"), JSON.stringify({ safetyNoticeShown: true }));
        writeFileSync(join(projectHapilon, "config.json"), JSON.stringify({ safetyNoticeShown: false }));
        writeFileSync(join(projectHapilon, "config.local.json"), JSON.stringify({ allow: { bash: ["ls"] } }));
        process.env.HAPILON_HOME = tmpBase;
        assert.deepEqual(Effect.runSync(readProjectConfigEffect(project)), {
            safetyNoticeShown: false,
            allow: { bash: ["ls"] },
        });
        const warnings = [];
        const originalWarn = console.warn;
        console.warn = (...args) => warnings.push(args.map(String).join(" "));
        try {
            const blocked = join(tmpBase, "project-file");
            writeFileSync(blocked, "file");
            const exit = Effect.runSyncExit(writeProjectLocalConfigEffect({ safetyNoticeShown: true }, blocked));
            assert.equal(exit._tag, "Success");
            assert.ok(warnings.some((warning) => warning.includes("写入项目级配置失败:")));
        }
        finally {
            console.warn = originalWarn;
        }
    });
    it("Effect.async 中断后迟到的 resume 不产生 unhandled rejection", async () => {
        const unhandled = [];
        const onUnhandled = (reason) => unhandled.push(reason);
        process.on("unhandledRejection", onUnhandled);
        try {
            const delayed = Effect.async((resume) => {
                setTimeout(() => resume(Effect.succeed(undefined)), 25);
            });
            const result = await Effect.runPromise(delayed.pipe(Effect.timeout("1 millis"), Effect.catchAll(() => Effect.succeed("interrupted"))));
            assert.equal(result, "interrupted");
            await new Promise((resolve) => setTimeout(resolve, 40));
            assert.deepEqual(unhandled, []);
        }
        finally {
            process.off("unhandledRejection", onUnhandled);
        }
    });
    it("discoverHerdrPiExtension — 存在/缺失/自定义 agentDir 三分支", () => {
        const fakeAgentDir = join(tmpBase, "fake-pi-agent");
        mkdirSync(join(fakeAgentDir, "extensions"), { recursive: true });
        const herdrExt = join(fakeAgentDir, "extensions", "herdr-agent-state.ts");
        writeFileSync(herdrExt, "// fake herdr extension\n");
        assert.equal(discoverHerdrPiExtension(fakeAgentDir), herdrExt);
        assert.equal(discoverHerdrPiExtension(join(tmpBase, "no-such-agent")), undefined);
    });
    it("discoverHostManagedExtensions — 只认宿主目录里的 orca-*.ts，没有就空", () => {
        const hostAgentDir = join(tmpBase, "host-pi-agent");
        mkdirSync(join(hostAgentDir, "extensions"), { recursive: true });
        writeFileSync(join(hostAgentDir, "extensions", "orca-agent-status.ts"), "// managed\n");
        writeFileSync(join(hostAgentDir, "extensions", "orca-titlebar-spinner.ts"), "// managed\n");
        writeFileSync(join(hostAgentDir, "extensions", "user-own.ts"), "// user\n");
        assert.deepEqual(discoverHostManagedExtensions(hostAgentDir), [
            join(hostAgentDir, "extensions", "orca-agent-status.ts"),
            join(hostAgentDir, "extensions", "orca-titlebar-spinner.ts"),
        ]);
        assert.deepEqual(discoverHostManagedExtensions(undefined), []);
        assert.deepEqual(discoverHostManagedExtensions(join(tmpBase, "no-such-agent")), []);
    });
    it("launchedByExternalHost — 宿主账户目录算外部，hapi 自己的 agent 目录不算", () => {
        assert.equal(launchedByExternalHost({ PI_CODING_AGENT_DIR: join(tmpBase, "host-pi-agent") }), true);
        assert.equal(launchedByExternalHost({ PI_CODING_AGENT_DIR: join(tmpBase, "agent") }), false);
        assert.equal(launchedByExternalHost({ PI_CODING_AGENT_DIR: "  " }), false);
        assert.equal(launchedByExternalHost({}), false);
    });
    it("prepareStartupEffect 组装完整 PiLaunchPlan", async () => {
        const plan = await Effect.runPromise(prepareStartupEffect(["--print", "--no-safety", "--sandbox"]));
        assert.ok(existsSync(plan.piCli));
        assert.equal(plan.isNonInteractive, true);
        assert.equal(plan.useSandbox, true);
        assert.ok(plan.piArgs.includes("--no-context-files"));
        assert.ok(plan.piArgs.includes("--no-skills"));
        assert.ok(!plan.piArgs.includes("--provider"), "启动不应再注入旧 defaultProvider");
        assert.ok(!plan.piArgs.includes("--model"), "启动不应再注入旧 defaultModel");
        assert.ok(!plan.piArgs.includes("--no-safety"));
        assert.ok(plan.extensionFlags.includes("-e"));
        assert.equal(plan.piEnv.PI_CODING_AGENT_DIR, join(tmpBase, "agent"));
        assert.equal(plan.piEnv.PONYTAIL_HIDE_STATUS, "1");
        const nativeSettings = JSON.parse(readFileSync(join(tmpBase, "agent", "settings.json"), "utf8"));
        assert.equal(nativeSettings.quietStartup, true);
    });
    it("prepareStartupEffect：角色 pane 的任务列表落成 PI_TASKS，owner 与非 role 不注入", async () => {
        // 测试进程自己可能在角色 pane 里跑（环境里带 HAPI_ORCH_ROLE）：先清干净
        const savedRole = process.env.HAPI_ORCH_ROLE;
        const savedTasks = process.env.PI_TASKS;
        delete process.env.HAPI_ORCH_ROLE;
        delete process.env.PI_TASKS;
        try {
            const tasksPath = join(tmpBase, "teams", "w1_p8.tasks.json");
            const rolePlan = await Effect.runPromise(prepareStartupEffect([
                "--print", "--team-role", "worker", "--team-tasks", tasksPath,
            ]));
            assert.equal(rolePlan.piEnv.HAPI_ORCH_ROLE, "worker");
            assert.equal(rolePlan.piEnv.PI_TASKS, tasksPath);
            assert.ok(!rolePlan.piArgs.includes("--team-tasks"), "--team-tasks 不得透传给 pi");
            const ownerPlan = await Effect.runPromise(prepareStartupEffect(["--print"]));
            assert.equal(ownerPlan.piEnv.HAPI_ORCH_ROLE, undefined);
            assert.equal(ownerPlan.piEnv.PI_TASKS, undefined, "owner / 非 team pane 一律不注入任务列表");
        }
        finally {
            if (savedRole === undefined)
                delete process.env.HAPI_ORCH_ROLE;
            else
                process.env.HAPI_ORCH_ROLE = savedRole;
            if (savedTasks === undefined)
                delete process.env.PI_TASKS;
            else
                process.env.PI_TASKS = savedTasks;
        }
    });
    it("--team-tasks 必须是绝对路径，且与 --team-role 同用", async () => {
        await assert.rejects(() => Effect.runPromise(prepareStartupEffect(["--team-role", "worker", "--team-tasks", "rel.json"])), (error) => /绝对路径/.test(error.message));
        await assert.rejects(() => Effect.runPromise(prepareStartupEffect(["--team-tasks", "/tmp/x.tasks.json"])), (error) => /--team-role/.test(error.message));
    });
    it("prepareStartupEffect：Orca 里落成 guest profile，编排两件套不进 -e 列表，显式 master 可强制全开", async () => {
        const keys = ["ORCA_STRUCTURED_SESSION", "ORCA_TERMINAL_HANDLE", "ORCA_WORKTREE_ID", "HAPILON_PROFILE", "HERDR_ENV"];
        const saved = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
        const restore = () => {
            for (const key of keys) {
                if (saved[key] === undefined)
                    delete process.env[key];
                else
                    process.env[key] = saved[key];
            }
        };
        const loadedNames = (flags) => flags.filter((flag, index) => flags[index - 1] === "-e").map((path) => path.split("/").slice(-2).join("/"));
        try {
            for (const key of keys)
                delete process.env[key];
            const masterPlan = await Effect.runPromise(prepareStartupEffect(["--print"]));
            assert.equal(masterPlan.piEnv.HAPILON_PROFILE, "master");
            assert.equal(masterPlan.piEnv.HAPILON_HOST, "terminal");
            const masterLoaded = loadedNames(masterPlan.extensionFlags);
            assert.ok(masterLoaded.some((name) => name.startsWith("hpl-orchestra/")), "master profile应有 hpl-orchestra");
            assert.ok(masterLoaded.some((name) => name.startsWith("hpl-work-with/")), "master profile应有 hpl-work-with");
            assert.ok(masterPlan.extensionFlags.some((flag) => flag.includes("billion-context-pi/")), "master profile应有 billion-context");
            process.env.ORCA_STRUCTURED_SESSION = "1";
            const guestPlan = await Effect.runPromise(prepareStartupEffect(["--print"]));
            assert.equal(guestPlan.piEnv.HAPILON_PROFILE, "guest");
            assert.equal(guestPlan.piEnv.HAPILON_HOST, "orca");
            const guestLoaded = loadedNames(guestPlan.extensionFlags);
            assert.ok(!guestLoaded.some((name) => name.startsWith("hpl-orchestra/")), "guest profile不加载 hpl-orchestra");
            assert.ok(!guestLoaded.some((name) => name.startsWith("hpl-work-with/")), "guest profile不加载 hpl-work-with");
            assert.ok(!guestPlan.extensionFlags.some((flag) => flag.includes("billion-context-pi/")), "guest profile不加载 billion-context");
            for (const name of ["hpl-tasks-reconcile", "hpl-recap", "hpl-find-session"]) {
                assert.ok(!guestLoaded.some((loaded) => loaded.startsWith(`${name}/`)), `guest profile不加载 ${name}`);
            }
            assert.ok(!guestPlan.extensionFlags.some((flag) => flag.includes("pi-ask-user/")), "guest profile不加载 ask-user");
            assert.ok(guestLoaded.some((name) => name.startsWith("hpl-guest/")), "guest profile由 hpl-guest 把 /compact 还回来");
            const shown = JSON.parse(guestPlan.piEnv.HAPILON_EXTENSIONS ?? "[]");
            assert.ok(!shown.includes("hpl-orchestra") && !shown.includes("hpl-work-with"), "启动头部展示的列表也不该有");
            assert.ok(shown.includes("hpl-safety-gate"), "安全门两种 profile 都在场");
            process.env.HAPILON_PROFILE = "master";
            const forcedPlan = await Effect.runPromise(prepareStartupEffect(["--print"]));
            assert.equal(forcedPlan.piEnv.HAPILON_PROFILE, "master", "显式 master 是逃生口");
            process.env.HAPILON_PROFILE = "slave";
            await assert.rejects(() => Effect.runPromise(prepareStartupEffect(["--print"])), (error) => /master 或 guest/.test(error.message));
        }
        finally {
            restore();
        }
    });
    it("readHapilonMdEffect 读取失败走 ReadHapilonMdError Fail 通道", () => {
        const missing = join(tmpBase, "missing-HAPILON.md");
        const exit = Effect.runSyncExit(readHapilonMdEffect([missing]));
        assert.equal(exit._tag, "Failure");
        if (exit._tag === "Failure")
            assert.equal(exit.cause._tag, "Fail");
        assert.equal(Effect.runSync(readHapilonMdEffect([missing]).pipe(Effect.catchTag("ReadHapilonMdError", () => Effect.succeed("caught")))), "caught");
    });
    it("规则和目录扫描 Effects 保持 warn 降级并以 Success 返回", () => {
        const rulesDir = join(tmpBase, "effect-rules");
        const skillsDir = join(tmpBase, "effect-skills");
        mkdirSync(rulesDir, { recursive: true });
        mkdirSync(join(skillsDir, "demo"), { recursive: true });
        writeFileSync(join(rulesDir, "always.md"), "---\nalwaysApply: true\n---\n正文\n", { flag: "w" });
        writeFileSync(join(rulesDir, "skip.md"), "---\nalwaysApply: false\n---\n跳过\n");
        writeFileSync(join(skillsDir, "demo", "SKILL.md"), "# demo\n");
        const rules = Effect.runSync(readRulesEffect([rulesDir]));
        assert.deepEqual(rules, [{ name: "always", content: "正文\n" }]);
        assert.equal(Effect.runSync(listFilesEffect(join(tmpBase, "not-there"), "*.md")).length, 0);
        assert.deepEqual(Effect.runSync(discoverSkillPathsEffect([skillsDir])), [
            join(skillsDir, "demo", "SKILL.md"),
        ]);
        assert.deepEqual(Effect.runSync(collectUpwardEffect(tmpBase, tmpBase, "rules")), []);
    });
    it("hpl-econ 与 panel 配置写入失败走 Fail 通道", () => {
        const blocked = join(tmpBase, "blocked-extension-config");
        writeFileSync(blocked, "file");
        const econExit = Effect.runSyncExit(writeEconSettingsEffect(blocked, ECON_DEFAULTS));
        assert.equal(econExit._tag, "Failure");
        if (econExit._tag === "Failure")
            assert.equal(econExit.cause._tag, "Fail");
        assert.equal(Effect.runSync(writeEconSettingsEffect(blocked, ECON_DEFAULTS).pipe(Effect.catchTag("EconConfigError", () => Effect.succeed("caught")))), "caught");
        process.env.HAPILON_HOME = blocked;
        const popExit = Effect.runSyncExit(savePopConfigEffect());
        assert.equal(popExit._tag, "Failure");
        if (popExit._tag === "Failure")
            assert.equal(popExit.cause._tag, "Fail");
        assert.equal(Effect.runSync(savePopConfigEffect().pipe(Effect.catchTag("PopConfigError", () => Effect.succeed("caught")))), "caught");
        process.env.HAPILON_HOME = tmpBase;
        Effect.runSync(loadPopConfigEffect);
        assert.ok(Array.isArray(popConfig.keys));
    });
    it("hpl-add-dir searchExternalFilesEffect 使用 Effect.async 返回文件", async () => {
        const dir = join(tmpBase, "search-root");
        mkdirSync(dir, { recursive: true });
        writeFileSync(join(dir, "needle.txt"), "found");
        const files = await Effect.runPromise(searchExternalFilesEffect(dir, [dir, "-name", "needle.txt", "-type", "f"]));
        assert.deepEqual(files, [join(dir, "needle.txt")]);
    });
    it("hpl-add-dir 搜索超时 kill 子进程并返回空结果", async () => {
        const started = Date.now();
        const files = await Effect.runPromise(searchExternalFilesEffect(tmpBase, [], undefined, (_command, _args, options) => childProcess.spawn(process.execPath, ["-e", "setTimeout(() => {}, 1000)"], { ...options, stdio: ["ignore", "pipe", "pipe"] }), 10));
        assert.deepEqual(files, []);
        assert.ok(Date.now() - started < 500, "超时后不应继续等待子进程");
    });
    it("hpl-protected-paths resolveTargetEffect 对不存在路径降级为绝对路径", () => {
        const target = join(tmpBase, "not-created", "secret.txt");
        assert.equal(Effect.runSync(resolveTargetEffect(target, tmpBase)), target);
    });
    it("hpl-econ storeFullOutputEffect 失败走 EconStoreError Fail 通道", () => {
        const blocked = join(tmpBase, "blocked-econ-store");
        writeFileSync(blocked, "file");
        const exit = Effect.runSyncExit(storeFullOutputEffect(blocked, "ref", "output"));
        assert.equal(exit._tag, "Failure");
        if (exit._tag === "Failure")
            assert.equal(exit.cause._tag, "Fail");
        assert.equal(Effect.runSync(storeFullOutputEffect(blocked, "ref", "output").pipe(Effect.catchTag("EconStoreError", () => Effect.succeed("caught")))), "caught");
    });
    it("hpl-add-dir readDirEntriesEffect 读取失败按 never 降级为空数组", () => {
        assert.deepEqual(Effect.runSync(readDirEntriesEffect(join(tmpBase, "no-such-dir"))), []);
    });
});
