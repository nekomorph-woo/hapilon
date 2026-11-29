import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { parseAt, requestedModelSpec, terminalNames, takePendingName, writePendingName } from "../../extensions/hpl-work-with/address.js";
describe("@ 语法", () => {
    it("@new：名字、可选模型、任务；冒号中英文都认", () => {
        assert.deepEqual(parseAt("@new 后端：把 CRUD 补上，带测试"), { kind: "new", target: "后端", task: "把 CRUD 补上，带测试" });
        assert.deepEqual(parseAt("@new 前端 tier:sonnet：只回复 ok"), { kind: "new", target: "前端", model: "tier:sonnet", task: "只回复 ok" });
        assert.deepEqual(parseAt("@new review zai/glm-5.3-flash:只回复 ok"), { kind: "new", target: "review", model: "zai/glm-5.3-flash", task: "只回复 ok" });
        assert.deepEqual(parseAt("@new 后端 把 CRUD 补上"), { kind: "new", target: "后端", task: "把 CRUD 补上" });
        // 实测踩过：任务第一句自带冒号，不能被当成名字或分隔符
        assert.deepEqual(parseAt("@new 后端：只回复一句话：新会话已启动。"), { kind: "new", target: "后端", task: "只回复一句话：新会话已启动。" });
        assert.deepEqual(parseAt("@new 前端 tier:sonnet 只回复 ok"), { kind: "new", target: "前端", model: "tier:sonnet", task: "只回复 ok" });
    });
    it("@会话：括号里是名字或地址，冒号后是任务", () => {
        assert.deepEqual(parseAt("@会话[后端]：只回复一句话"), { kind: "peer", target: "后端", task: "只回复一句话" });
        assert.deepEqual(parseAt("@会话[t7b] tier:sonnet：只回复 ok"), { kind: "peer", target: "t7b", model: "tier:sonnet", task: "只回复 ok" });
        assert.deepEqual(parseAt("@会话[后端] 把 CRUD 补上"), { kind: "peer", target: "后端", task: "把 CRUD 补上" });
    });
    it("不是 @ 语法、缺任务、括号没闭合都返回 undefined", () => {
        assert.equal(parseAt("把 CRUD 补上"), undefined);
        assert.equal(parseAt("@new 后端："), undefined);
        assert.equal(parseAt("@new 后端"), undefined);
        assert.equal(parseAt("@会话[后端：只回复"), undefined);
        assert.equal(parseAt("@会话[]：只回复"), undefined);
    });
});
describe("@new 的终端名", () => {
    it("终端名只收 ASCII：中文名退成时间戳，ASCII 名原样", () => {
        assert.deepEqual(terminalNames("backend", 1000), ["backend", "backend-2", "backend-3"]);
        const stamp = (1000).toString(36).slice(-6);
        assert.deepEqual(terminalNames("t7", 1000), [`ww-${stamp}`, `ww-${stamp}-2`, `ww-${stamp}-3`]);
        assert.equal(terminalNames("后端", 1000)[0].startsWith("ww-"), true);
    });
});
describe("@new 的名字交接", () => {
    let root;
    beforeEach(() => {
        root = mkdtempSync(join(tmpdir(), "hpl-work-with-names-"));
    });
    afterEach(() => rmSync(root, { recursive: true, force: true }));
    it("写进去，取走即删；地址里的特殊字符不进文件名", () => {
        const dirs = { peers: join(root, "peers"), groups: join(root, "groups") };
        assert.equal(takePendingName(dirs, "w1:p2"), undefined);
        writePendingName(dirs, "w1:p2", " 后端 ");
        assert.equal(takePendingName(dirs, "w1:p2"), "后端");
        assert.equal(takePendingName(dirs, "w1:p2"), undefined);
    });
});
describe("交接点名的模型", () => {
    it("tier 指代（含序号）交给档位解析器，其余原样返回", () => {
        const seen = [];
        const resolve = (spec) => { seen.push(spec); return spec === "tier:sonnet[1]" ? "deepseek/deepseek-chat" : undefined; };
        assert.equal(requestedModelSpec("tier:sonnet[1]", resolve), "deepseek/deepseek-chat");
        assert.equal(requestedModelSpec("tier:opus", resolve), "tier:opus");
        assert.equal(requestedModelSpec("zai/glm-5.3-flash:high", resolve), "zai/glm-5.3-flash:high");
        assert.deepEqual(seen, ["tier:sonnet[1]", "tier:opus"]);
    });
});
