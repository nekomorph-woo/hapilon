import assert from "node:assert/strict";
import { test } from "node:test";
import { realNulPath, sweepStrayNul, type NulFs } from "../../extensions/hpl-nul-cleanup/index.js";

function fakeFs(existing: string[], failWith?: Error): NulFs & { unlinked: string[] } {
  const unlinked: string[] = [];
  return {
    unlinked,
    exists: (path) => existing.includes(path),
    unlink: (path) => {
      if (failWith) throw failWith;
      unlinked.push(path);
    },
  };
}

test("realNulPath：走 \\\\?\\ 前缀并按 Windows 规则解析", () => {
  assert.equal(realNulPath("C:\\proj"), "\\\\?\\C:\\proj\\nul");
  assert.equal(realNulPath("C:\\proj\\sub\\.."), "\\\\?\\C:\\proj\\nul");
});

test("sweepStrayNul：没有文件就不动", () => {
  const fs = fakeFs([]);
  assert.equal(sweepStrayNul("C:\\proj", fs), "absent");
  assert.deepEqual(fs.unlinked, []);
});

test("sweepStrayNul：有就删，删的是带前缀的真实路径", () => {
  const fs = fakeFs(["\\\\?\\C:\\proj\\nul"]);
  assert.equal(sweepStrayNul("C:\\proj", fs), "removed");
  assert.deepEqual(fs.unlinked, ["\\\\?\\C:\\proj\\nul"]);
});

test("sweepStrayNul：删不掉时把原因带出来，不吞", () => {
  const fs = fakeFs(["\\\\?\\C:\\proj\\nul"], new Error("EPERM: operation not permitted"));
  assert.deepEqual(sweepStrayNul("C:\\proj", fs), { failed: "EPERM: operation not permitted" });
});
