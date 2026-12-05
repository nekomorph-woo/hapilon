import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Data, Effect } from "effect";

export class PiCliNotFoundError extends Data.TaggedError("PiCliNotFoundError")<{
  message: string;
}> {}

function findPiPackageDir(): string | undefined {
  const entryUrl = import.meta.resolve(
    "@earendil-works/pi-coding-agent",
  );
  let dir = dirname(fileURLToPath(entryUrl));

  while (true) {
    const pkgPath = join(dir, "package.json");
    if (existsSync(pkgPath)) {
      const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
      if (pkg.name === "@earendil-works/pi-coding-agent") {
        return dir;
      }
    }
    const parent = dirname(dir);
    if (parent === dir) {
      return undefined;
    }
    dir = parent;
  }
}

function findPiCli(): string | undefined {
  const dir = findPiPackageDir();
  if (dir === undefined) return undefined;
  const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as { bin?: Record<string, string> | string };
  const bin = typeof pkg.bin === "string" ? pkg.bin : pkg.bin?.pi;
  return bin === undefined ? undefined : resolve(dir, bin);
}

export const resolvePiCliEffect: Effect.Effect<string, PiCliNotFoundError> = Effect.gen(function* () {
  const path = yield* Effect.sync(findPiCli);
  if (path === undefined) {
    return yield* Effect.fail(new PiCliNotFoundError({ message: "Cannot locate pi-coding-agent CLI" }));
  }
  return path;
});

export function resolvePiCli(): string {
  const result = Effect.runSync(Effect.either(resolvePiCliEffect));
  if (result._tag === "Left") {
    throw new Error(result.left.message);
  }
  return result.right;
}

/** 内核 pi 自己的版本（与 `pi --version` 同源：pi-coding-agent 的 package.json）。 */
export function readPiVersion(): string {
  const dir = findPiPackageDir();
  if (dir === undefined) {
    throw new Error("Cannot locate pi-coding-agent package.json");
  }
  const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as { version?: string };
  if (typeof pkg.version !== "string" || pkg.version.length === 0) {
    throw new Error("pi-coding-agent package.json has no version");
  }
  return pkg.version;
}
