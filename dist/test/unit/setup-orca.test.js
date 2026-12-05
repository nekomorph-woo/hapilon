import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { decideSessionsLink } from "../../cli/setup-orca.js";
describe("setup-orca 纯函数", () => {
    it("sessions 路径不存在就新建；已是软链就换目标；真实目录不碰", () => {
        const dir = mkdtempSync(join(tmpdir(), "setup-orca-"));
        try {
            const link = join(dir, "sessions");
            assert.deepEqual(decideSessionsLink(link), { action: "create" });
            symlinkSync(join(dir, "old-home"), link);
            assert.deepEqual(decideSessionsLink(link), { action: "replace", current: join(dir, "old-home") });
            const real = join(dir, "real");
            mkdirSync(real);
            writeFileSync(join(real, "s.jsonl"), "{}");
            assert.deepEqual(decideSessionsLink(real), { action: "refuse" });
        }
        finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });
});
