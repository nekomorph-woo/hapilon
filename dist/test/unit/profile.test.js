import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { detectHostApp } from "../../shared/host.js";
import { isGuestExcludedExtension, resolveProfile } from "../../shared/profile.js";
describe("detectHostApp", () => {
    it("没有宿主痕迹就是终端", () => {
        assert.equal(detectHostApp({}), "terminal");
    });
    it("herdr 面板靠 HERDR_ENV=1 认出", () => {
        assert.equal(detectHostApp({ HERDR_ENV: "1", HERDR_PANE_ID: "0.1" }), "herdr");
    });
    it("Orca 结构化聊天、终端面板、版本探测都认成 orca", () => {
        assert.equal(detectHostApp({ ORCA_STRUCTURED_SESSION: "1" }), "orca");
        assert.equal(detectHostApp({ ORCA_TERMINAL_HANDLE: "t12" }), "orca");
        assert.equal(detectHostApp({ ORCA_WORKTREE_ID: "w3" }), "orca");
        // 启动前的版本探测只带 Orca 进程的通用变量
        assert.equal(detectHostApp({ ORCA_APP_VERSION: "1.4.290", ORCA_USER_DATA_PATH: "/x" }), "orca");
    });
    it("Orca 与 herdr 痕迹同时在时以最外层容器 Orca 为准", () => {
        assert.equal(detectHostApp({ ORCA_TERMINAL_HANDLE: "t12", HERDR_ENV: "1" }), "orca");
    });
});
describe("resolveProfile", () => {
    it("默认 master；宿主是 orca 就是 guest", () => {
        assert.deepEqual(resolveProfile({}), { profile: "master", hostApp: "terminal" });
        assert.deepEqual(resolveProfile({ HERDR_ENV: "1" }), { profile: "master", hostApp: "herdr" });
        assert.deepEqual(resolveProfile({ ORCA_STRUCTURED_SESSION: "1" }), { profile: "guest", hostApp: "orca" });
    });
    it("HAPILON_PROFILE 显式指定优先，可双向覆盖", () => {
        assert.deepEqual(resolveProfile({ HAPILON_PROFILE: "master", ORCA_TERMINAL_HANDLE: "t1" }), {
            profile: "master",
            hostApp: "orca",
        });
        assert.deepEqual(resolveProfile({ HAPILON_PROFILE: "guest" }), { profile: "guest", hostApp: "terminal" });
    });
    it("HAPILON_PROFILE 取值非法时报错而不是猜", () => {
        const result = resolveProfile({ HAPILON_PROFILE: "slave" });
        assert.ok("error" in result);
        assert.match(result.error, /master 或 guest/);
    });
});
describe("isGuestExcludedExtension", () => {
    it("排除编排两件套、billion-context 和依赖终端界面的四个，其余都留", () => {
        assert.equal(isGuestExcludedExtension("hpl-orchestra"), true);
        assert.equal(isGuestExcludedExtension("hpl-work-with"), true);
        assert.equal(isGuestExcludedExtension("billion-context-pi"), true);
        assert.equal(isGuestExcludedExtension("hpl-tasks-reconcile"), true);
        assert.equal(isGuestExcludedExtension("hpl-recap"), true);
        assert.equal(isGuestExcludedExtension("hpl-find-session"), true);
        assert.equal(isGuestExcludedExtension("@zhushanwen/pi-ask-user"), true);
        assert.equal(isGuestExcludedExtension("hpl-herdr"), false);
        assert.equal(isGuestExcludedExtension("hpl-safety-gate"), false);
        assert.equal(isGuestExcludedExtension("@nklisch/pi-background-tasks"), false);
    });
});
