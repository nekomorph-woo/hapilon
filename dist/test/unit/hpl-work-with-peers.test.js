import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, it } from "node:test";
import { createGroup, formatPeersTable, groupOf, joinGroup, leaveGroups, listGroups, listPeers, recordSentHandoff, registerPeer, repoHint, unregisterPeer, } from "../../extensions/hpl-work-with/peers.js";
const roots = [];
const makeDirs = () => {
    const root = mkdtempSync(join(tmpdir(), "hpl-work-with-"));
    roots.push(root);
    return { peers: join(root, "peers"), groups: join(root, "groups") };
};
afterEach(() => {
    for (const root of roots.splice(0))
        rmSync(root, { recursive: true, force: true });
});
const peer = (over) => ({
    address: "t1",
    host: "core",
    pid: 100,
    name: "后端",
    cwd: "/repo",
    model: "zai/glm-5.3-flash",
    startedAt: "2026-11-29T00:00:00.000Z",
    ...over,
});
const idle = () => "idle";
const alive = () => true;
describe("hpl-work-with 存在感", () => {
    it("登记后其他会话能列出，退出后消失", () => {
        const dirs = makeDirs();
        registerPeer(dirs, peer({ address: "t1" }));
        registerPeer(dirs, peer({ address: "t2", name: "前端" }));
        assert.deepEqual(listPeers(dirs, { self: "t1", cwd: "/repo", statusOf: idle, aliveOf: alive }).map((p) => p.address), ["t2"]);
        unregisterPeer(dirs, "t2");
        assert.deepEqual(listPeers(dirs, { self: "t1", cwd: "/repo", statusOf: idle, aliveOf: alive }), []);
    });
    it("进程已死的记录被清掉", () => {
        const dirs = makeDirs();
        registerPeer(dirs, peer({ address: "t1" }));
        registerPeer(dirs, peer({ address: "t9", pid: 999 }));
        const peers = listPeers(dirs, { self: "me", cwd: "/repo", statusOf: idle, aliveOf: (pid) => pid !== 999 });
        assert.deepEqual(peers.map((p) => p.address), ["t1"]);
        assert.equal(groupOf(dirs, "t9"), undefined);
    });
    it("表格标出同仓库、在改和所在组", () => {
        const groups = [{ name: "后端组", owner: "t1", members: ["t1", "t2"], createdAt: "2026-11-29T00:00:00.000Z" }];
        const lines = formatPeersTable([
            { ...peer({ address: "t2", lastUserMessage: "把 /api/schedule 的 CRUD 补上，带测试" }), status: "working", group: "后端组" },
            { ...peer({ address: "t3", name: "文档", cwd: "/docs", model: "" }), status: "idle" },
        ], "/repo", groups);
        assert.equal(lines.length, 3);
        assert.ok(lines[0].includes("t2") && lines[0].includes("后端") && lines[0].includes("[后端组]") && lines[0].includes("同仓库 在改"));
        assert.ok(lines[1].includes("docs") && !lines[1].includes("同仓库"));
        assert.equal(lines[2], "组 后端组：t1、t2");
        assert.deepEqual(formatPeersTable([], "/repo", []), ["没有其他 hapi 会话，也没有组。"]);
    });
});
describe("提交前提示", () => {
    it("列出同仓库的其他会话和状态，交给过它的附文件清单；没有同仓库会话就不提示", () => {
        const dirs = makeDirs();
        registerPeer(dirs, peer({ address: "t2", name: "后端" }));
        registerPeer(dirs, peer({ address: "t3", name: "文档", cwd: "/docs" }));
        recordSentHandoff(dirs, "t2", { handoffId: "h1", filesChanged: ["src/a.ts", "src/b.ts"], at: "x" });
        const hint = repoHint(dirs, { self: "t1", cwd: "/repo", statusOf: (p) => (p.address === "t2" ? "working" : "idle"), aliveOf: alive });
        assert.ok(hint);
        assert.match(hint, /后端（t2，working），你交给它的文件：src\/a\.ts、src\/b\.ts（交接 h1）/);
        assert.equal(hint.includes("文档"), false);
        assert.equal(repoHint(dirs, { self: "t1", cwd: "/elsewhere", statusOf: idle, aliveOf: alive }), undefined);
    });
});
describe("hpl-work-with 分组", () => {
    it("中文组名同字数不撞车：后端组、前端组各是一个组", () => {
        const dirs = makeDirs();
        createGroup(dirs, "后端组", "t1");
        createGroup(dirs, "前端组", "t2");
        assert.deepEqual(listGroups(dirs).map((g) => g.name).sort(), ["前端组", "后端组"]);
    });
    it("建组、入组、退出；空组自动删除", () => {
        const dirs = makeDirs();
        createGroup(dirs, "后端组", "t1");
        joinGroup(dirs, "后端组", "t2");
        assert.deepEqual(groupOf(dirs, "t2")?.members, ["t1", "t2"]);
        leaveGroups(dirs, "t2");
        assert.deepEqual(groupOf(dirs, "t2"), undefined);
        leaveGroups(dirs, "t1");
        assert.deepEqual(listGroups(dirs), []);
    });
    it("重复建组和不存在的组都报错", () => {
        const dirs = makeDirs();
        createGroup(dirs, "后端组", "t1");
        assert.throws(() => createGroup(dirs, "后端组", "t2"), /已存在/);
        assert.throws(() => joinGroup(dirs, "没有的组", "t2"), /不存在/);
    });
    it("一个会话最多在一个组里：加入新组就是离开旧组", () => {
        const dirs = makeDirs();
        createGroup(dirs, "a", "t1");
        createGroup(dirs, "b", "t2");
        joinGroup(dirs, "b", "t1");
        assert.deepEqual(groupOf(dirs, "t1")?.name, "b");
        assert.equal(groupOf(dirs, "a"), undefined);
    });
});
