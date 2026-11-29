import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { Effect } from "effect";
import { drainMail, inboxDir, isMailMessage, postMail, registerInboxHandler, resetInboxForTest, unregisterInboxHandler } from "../../extensions/hpl-work-with/inbox.js";
import { deliverWhenIdle, parseContract, renderHandback, renderHandoff, resolveTarget } from "../../extensions/hpl-work-with/handoff.js";
const peer = (over) => ({
    address: "t1", host: "core", pid: 1, name: "后端", cwd: "/repo", model: "m", startedAt: "x", status: "idle", ...over,
});
beforeEach(() => {
    const home = mkdtempSync(join(tmpdir(), "hpl-work-with-handoff-"));
    process.env.HAPILON_HOME = home;
    resetInboxForTest();
});
afterEach(() => {
    resetInboxForTest();
    rmSync(join(process.env.HAPILON_HOME, "work-with"), { recursive: true, force: true });
});
describe("三条契约", () => {
    it("三项都在才通过；filesChanged 可为空、unfinished 可为空串", () => {
        assert.deepEqual(parseContract({ filesChanged: [" src/a.ts ", ""], howToVerify: " npm t ", unfinished: "" }), { ok: true, contract: { filesChanged: ["src/a.ts"], howToVerify: "npm t", unfinished: "" } });
    });
    it("缺哪项就点名哪项", () => {
        const result = parseContract({ filesChanged: "src/a.ts", howToVerify: "  " });
        assert.equal(result.ok, false);
        if (!result.ok) {
            assert.match(result.error, /filesChanged/);
            assert.match(result.error, /howToVerify/);
            assert.match(result.error, /unfinished/);
        }
    });
});
describe("目标寻址", () => {
    const peers = [peer({ address: "t1", name: "后端" }), peer({ address: "t2", name: "前端" }), peer({ address: "t3", name: "前端" })];
    it("地址精确、名字唯一都能解析", () => {
        const byAddr = resolveTarget(peers, "t2");
        const byName = resolveTarget(peers, "后端");
        assert.ok(byAddr.ok && byName.ok);
        if (byAddr.ok && byName.ok) {
            assert.equal(byAddr.peer.address, "t2");
            assert.equal(byName.peer.address, "t1");
        }
    });
    it("重名列候选，找不到列全部", () => {
        const dup = resolveTarget(peers, "前端");
        assert.equal(dup.ok, false);
        if (!dup.ok)
            assert.match(dup.error, /t2、t3/);
        const none = resolveTarget(peers, "测试");
        assert.equal(none.ok, false);
        if (!none.ok)
            assert.match(none.error, /后端（t1）/);
    });
});
describe("渲染", () => {
    const base = { id: "h1", from: "t1", to: "t2", kind: "handoff", text: "补 CRUD", senderName: "主会话", senderSessionPath: "/s/x.jsonl", contract: { filesChanged: ["src/a.ts"], howToVerify: "npm t", unfinished: "" } };
    it("handoff 带三条契约、会话路径和回传指令", () => {
        const text = renderHandoff(base);
        assert.match(text, /^<handoff from="t1" name="主会话" id="h1">/);
        assert.match(text, /任务：补 CRUD/);
        assert.match(text, /改了哪些文件：src\/a\.ts/);
        assert.match(text, /没做完什么：无/);
        assert.match(text, /会话记录：\/s\/x\.jsonl/);
        assert.match(text, /ww_handback 回传给 t1（handoffId h1）/);
    });
    it("handback 带验证与提交", () => {
        const text = renderHandback({ ...base, kind: "handback", text: "做完了", handoffId: "h1", reportPath: "a4b0fcd", contract: { filesChanged: [], howToVerify: "npm t 通过", unfinished: "分页" } });
        assert.match(text, /^<handback from="t1" name="主会话" for="h1">/);
        assert.match(text, /改了哪些文件：无/);
        assert.match(text, /没做完什么：分页/);
        assert.match(text, /提交：a4b0fcd/);
    });
});
describe("信箱分发", () => {
    it("注册的处理方按 kind 接信，没注册的 kind 留在文件里", () => {
        const sent = [];
        registerInboxHandler(["handoff"], (msg) => deliverWhenIdle(() => true, (t) => sent.push(t), `收到 ${msg.id}`));
        const a = { id: "a", from: "x", to: "me", kind: "handoff", text: "1" };
        const b = { id: "b", from: "x", to: "me", kind: "done", text: "2" };
        const c = { id: "c", from: "x", to: "me", kind: "ack", text: "3" };
        Effect.runSync(postMail(a));
        Effect.runSync(postMail(b));
        Effect.runSync(postMail(c));
        Effect.runSync(drainMail("me", (msg) => (msg.kind === "handoff" ? Effect.succeed(true) : Effect.succeed(false))));
        const rest = readFileSync(join(inboxDir(), "me.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
        assert.deepEqual(rest.map((m) => m.id), ["b", "c"]);
        unregisterInboxHandler(["handoff"]);
        assert.equal(isMailMessage({ ...a, contract: { filesChanged: "x" } }), false);
    });
    it("忙时不投递，信留着", () => {
        const sent = [];
        const send = (t) => {
            sent.push(t);
        };
        const after = () => {
            sent.push("after");
        };
        assert.equal(Effect.runSync(deliverWhenIdle(() => false, send, "x", after)), false);
        assert.deepEqual(sent, []);
        assert.equal(Effect.runSync(deliverWhenIdle(() => true, send, "x", after)), true);
        assert.deepEqual(sent, ["x", "after"]);
    });
});
