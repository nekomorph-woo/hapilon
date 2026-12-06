import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Effect } from "effect";
import { resolveNpmExtensionPaths, resolveExtensionEntry, resolveNpmExtensionsBeforeHplEffect, resolveNpmExtensionPathsEffect } from "../../extensions/npm-extensions.js";
import { isGuestExcludedExtension } from "../../shared/profile.js";
describe("resolveNpmExtensionPaths()", () => {
    it("解析出全部 npm 扩展的绝对入口路径", () => {
        const paths = resolveNpmExtensionPaths();
        // 2 个 tintinweb 包 + 集成四包 + goal 自治循环（pi-goal-x）+ billion-context-pi
        // + @nklisch/pi-background-tasks + 用户实测对（computer-use/browser-use）；ponytail 在 BEFORE_HPL 先行组
        assert.equal(paths.length, 11);
        for (const p of paths) {
            assert.ok(existsSync(p), `入口文件应存在: ${p}`);
        }
    });
    it("顺序与声明一致：pi-tasks 在前、pi-subagents 在后", () => {
        const [tasks, subagents] = resolveNpmExtensionPaths();
        assert.ok(tasks.includes("@tintinweb/pi-tasks"), `第一个应是 pi-tasks: ${tasks}`);
        assert.ok(subagents.includes("@tintinweb/pi-subagents"), `第二个应是 pi-subagents: ${subagents}`);
    });
    it("四包入口与各自 pi.extensions 声明一致", () => {
        const [, , fff, askUser, btw, webAccess, goalX] = resolveNpmExtensionPaths();
        assert.ok(fff.endsWith("@ff-labs/pi-fff/src/index.ts"), `fff: ${fff}`);
        assert.ok(askUser.endsWith("@zhushanwen/pi-ask-user/index.ts"), `ask-user: ${askUser}`);
        assert.ok(btw.endsWith("@narumitw/pi-btw/dist/index.ts"), `btw: ${btw}`);
        assert.ok(webAccess.endsWith("pi-web-access/index.ts"), `web-access: ${webAccess}`);
        assert.ok(goalX.endsWith("pi-goal-x/extensions/goal.ts"), `goal-x: ${goalX}`);
    });
    it("exclude 按包名剔除：guest profile 下 billion-context 与 ask-user 不在，其余顺序不变", async () => {
        const all = resolveNpmExtensionPaths();
        const guest = await Effect.runPromise(resolveNpmExtensionPathsEffect(isGuestExcludedExtension));
        const excluded = (p) => p.includes("billion-context-pi") || p.includes("pi-ask-user");
        assert.equal(guest.length, all.length - 2);
        assert.ok(!guest.some(excluded));
        assert.deepEqual(guest, all.filter((p) => !excluded(p)));
    });
    it("MCP 走 pi 内置（builtin:mcp），npm 扩展里没有 adapter", () => {
        const paths = resolveNpmExtensionPaths();
        assert.ok(!paths.some((p) => p.includes("mcp")), `不应再有 MCP 扩展条目: ${paths.filter((p) => p.includes("mcp"))}`);
    });
    it("ponytail 不在 NPM_EXTENSIONS 主体里（已移入 BEFORE_HPL 先行组）", () => {
        const paths = resolveNpmExtensionPaths();
        assert.ok(!paths.some((p) => p.includes("ponytail")), `主体组不应再含 ponytail: ${paths.filter((p) => p.includes("ponytail"))}`);
    });
    it("先行组 ponytail + pstack（sections 贡献需先于 hpl-system-prompt 落地）", () => {
        const paths = Effect.runSync(resolveNpmExtensionsBeforeHplEffect);
        assert.equal(paths.length, 2, `先行组应 ponytail、pstack 两项: ${paths}`);
        assert.ok(paths[0].endsWith("ponytail/pi-extension/index.js"), `ponytail 入口在前: ${paths[0]}`);
        assert.ok(paths[1].endsWith("@zenspc/pi-pstack/extensions/pstack/index.ts"), `pstack 入口与包内 pi.extensions 声明一致: ${paths[1]}`);
    });
    it("hapilon package.json 未设 piConfig（adapter getAgentDir 依赖此前提）", () => {
        // pi-mcp-adapter 的 agent-dir.ts：若 PI_PACKAGE_DIR manifest 设了 piConfig.name，
        // 它会改找 `${NAME}_CODING_AGENT_DIR`。hapilon 靠 PI_CODING_AGENT_DIR 精确寻址，
        // 一旦未来设置 piConfig.name 而未同步导出新 env var，配置寻址会静默偏移。
        // 此测试把该前提钉死——改名时此处先红，逼实现者同步处理。
        const pkg = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../../../package.json"), "utf8"));
        assert.equal(pkg.piConfig, undefined, "package.json 出现 piConfig 时必须同步处理 pi-mcp-adapter 的 getAgentDir 寻址");
    });
});
describe("resolveExtensionEntry()（fail fast 分支）", () => {
    const okResolve = (id) => "/fake/node_modules/" + id.replace("/", "+");
    it("入口文件存在时返回拼接路径（用真实包验证 join 语义）", () => {
        // 从真实安装位置反推 package.json 路径，验证 dirname+join 拼接语义
        const realEntry = resolveNpmExtensionPaths()[0];
        const pkgDir = dirname(dirname(realEntry)); // <pkg>/dist/index.js → <pkg>
        const path = resolveExtensionEntry("@tintinweb/pi-tasks", "dist/index.js", () => join(pkgDir, "package.json"));
        assert.equal(path, realEntry);
        assert.ok(existsSync(path));
    });
    it("入口文件缺失时抛错且消息含包名与入口", () => {
        assert.throws(() => resolveExtensionEntry("@tintinweb/pi-tasks", "dist/index.js", okResolve), (err) => err.message.includes("@tintinweb/pi-tasks") &&
            err.message.includes("dist/index.js") &&
            err.message.includes("npm install"));
    });
    it("exports 锁死 package.json 时降级为包主入口寻址", () => {
        // pi-mcp-adapter 的 exports 不含 ./package.json——主路径抛
        // ERR_PACKAGE_PATH_NOT_EXPORTED，应降级到 resolve(包名) 向上找包根再拼接。
        // 用真实临时目录布局验证（tmp/pkgroot/index.ts + package.json，
        // 主入口位于包根——向上查找第一步即命中含 package.json 的目录）。
        const tmp = mkdtempSync(join(tmpdir(), "hapilon-entry-fallback-"));
        try {
            const pkgRoot = join(tmp, "pkgroot");
            mkdirSync(pkgRoot);
            writeFileSync(join(pkgRoot, "package.json"), '{"name":"pi-mcp-adapter"}');
            const mainEntry = join(pkgRoot, "index.ts");
            writeFileSync(mainEntry, "export {};");
            const resolve = (id) => {
                if (id === "pi-mcp-adapter/package.json") {
                    const err = new Error(`Package subpath './package.json' is not defined by "exports"`);
                    err.code = "ERR_PACKAGE_PATH_NOT_EXPORTED";
                    throw err;
                }
                return mainEntry;
            };
            const path = resolveExtensionEntry("pi-mcp-adapter", "index.ts", resolve);
            assert.equal(path, mainEntry, "降级后从包根拼出同一入口");
        }
        finally {
            rmSync(tmp, { recursive: true, force: true });
        }
    });
    it("主入口在深层子目录时（ponytail 布局）降级向上找到包根", () => {
        // ponytail exports 主入口是 .opencode/plugins/ponytail.mjs——
        // 降级后 dirname 在深层，必须向上找含 package.json 的包根再拼接。
        const tmp = mkdtempSync(join(tmpdir(), "hapilon-entry-deep-"));
        try {
            const pkgRoot = join(tmp, "pkgroot");
            const deep = join(pkgRoot, ".opencode", "plugins");
            mkdirSync(deep, { recursive: true });
            writeFileSync(join(pkgRoot, "package.json"), '{"name":"@dietrichgebert/ponytail"}');
            const mainEntry = join(deep, "ponytail.mjs");
            writeFileSync(mainEntry, "export {};");
            // 目标入口必须真实存在（resolveExtensionEntry 校验 existsSync）
            const extDir = join(pkgRoot, "pi-extension");
            mkdirSync(extDir);
            writeFileSync(join(extDir, "index.js"), "export {};");
            const resolve = (id) => {
                if (id.endsWith("/package.json")) {
                    const err = new Error(`Package subpath './package.json' is not defined by "exports"`);
                    err.code = "ERR_PACKAGE_PATH_NOT_EXPORTED";
                    throw err;
                }
                return mainEntry;
            };
            const path = resolveExtensionEntry("@dietrichgebert/ponytail", "pi-extension/index.js", resolve);
            assert.equal(path, join(pkgRoot, "pi-extension", "index.js"), "从包根拼接 pi-extension/index.js");
        }
        finally {
            rmSync(tmp, { recursive: true, force: true });
        }
    });
    it("非 exports 锁定的 resolve 错误（包不存在）不降级、向上传播", () => {
        assert.throws(() => resolveExtensionEntry("pi-mcp-adapter", "index.ts", () => {
            const err = new Error("Cannot find module 'pi-mcp-adapter/package.json'");
            err.code = "MODULE_NOT_FOUND";
            throw err;
        }), /Cannot find module/);
    });
    it("resolve 抛错（包不存在）时错误向上传播", () => {
        assert.throws(() => resolveExtensionEntry("@ghost/pkg", "dist/index.js", () => {
            throw new Error("Cannot find module '@ghost/pkg/package.json'");
        }), /Cannot find module/);
    });
});
