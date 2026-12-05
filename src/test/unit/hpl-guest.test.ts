import { describe, it } from "node:test";
import assert from "node:assert/strict";
import hplGuest from "../../extensions/hpl-guest/index.js";

/** 最小 ExtensionAPI mock：记录命令注册、事件订阅 */
interface CompactCall {
  customInstructions?: string;
}
type PiHandler = (event: unknown, ctx: unknown) => void;
type EventHandler = (event: unknown) => void;

function makeMockPi() {
  const commands = new Map<string, { handler: (args: string, ctx: { compact: (o: CompactCall) => void }) => Promise<void> }>();
  const piHandlers = new Map<string, PiHandler>();
  const eventHandlers = new Map<string, EventHandler>();
  return {
    pi: {
      registerCommand: (name: string, def: { handler: (args: string, ctx: { compact: (o: CompactCall) => void }) => Promise<void> }) =>
        commands.set(name, def),
      on: (event: string, handler: PiHandler) => piHandlers.set(event, handler),
      events: { on: (event: string, handler: EventHandler) => eventHandlers.set(event, handler) },
    },
    commands,
    piHandlers,
    eventHandlers,
  };
}

function makeCtx() {
  return {
    sessionManager: { getSessionId: () => "s1", getSessionFile: () => "/tmp/s1.jsonl" },
  };
}

function withEnv(env: Record<string, string | undefined>, run: () => void): void {
  const saved = Object.fromEntries(Object.keys(env).map((key) => [key, process.env[key]]));
  for (const [key, value] of Object.entries(env)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  try {
    run();
  } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

const REGISTRY = Symbol.for("@agegr/pi-web/session-liveness/v1");

/** 仿 Orca orca-background-work.ts 的登记处：只留 hapi 用得到的面 */
function withLivenessRegistry(run: (providers: Array<{ name: string; sessionId: string; sessionFile?: string; isActive(): boolean }>) => void): void {
  const g = globalThis as Record<symbol, unknown>;
  const saved = g[REGISTRY];
  const providers: Array<{ name: string; sessionId: string; sessionFile?: string; isActive(): boolean }> = [];
  g[REGISTRY] = {
    version: 1,
    register(provider: { name: string; sessionId: string; sessionFile?: string; isActive(): boolean }) {
      if (typeof provider.sessionId !== "string" || (provider.sessionFile !== undefined && !provider.sessionFile)) {
        throw new Error("invalid provider");
      }
      providers.push(provider);
      return () => providers.splice(providers.indexOf(provider), 1);
    },
    hasActiveProvider(session: { sessionId: string; sessionFile?: string }) {
      return providers.some((p) => p.sessionId === session.sessionId && p.isActive() !== false);
    },
  };
  try {
    run(providers);
  } finally {
    if (saved === undefined) delete g[REGISTRY];
    else g[REGISTRY] = saved;
  }
}

describe("hpl-guest /compact", () => {
  it("guest 下注册 /compact，handler 把参数转给 pi 原生压缩", () => {
    withEnv({ HAPILON_PROFILE: "guest", ORCA_STRUCTURED_SESSION: undefined }, () => {
      const mock = makeMockPi();
      hplGuest(mock.pi as never);
      const command = mock.commands.get("compact");
      assert.ok(command, "/compact 已注册");
      const calls: CompactCall[] = [];
      void command.handler("  只留结论  ", { compact: (options) => {
        calls.push(options);
      } });
      assert.deepEqual(calls, [{ customInstructions: "只留结论" }] as CompactCall[]);
      void command.handler("", { compact: (options) => {
        calls.push(options);
      } });
      assert.deepEqual(calls[1], { customInstructions: undefined });
    });
  });

  it("master 下不注册 /compact（billion-context 在场，/compact 仍由补丁藏着）", () => {
    withEnv({ HAPILON_PROFILE: "master", ORCA_STRUCTURED_SESSION: undefined }, () => {
      const mock = makeMockPi();
      hplGuest(mock.pi as never);
      assert.equal(mock.commands.size, 0);
    });
  });
});

describe("hpl-guest 后台工作上报", () => {
  it("首个后台任务起跑时向宿主登记，跑完即不忙；与 profile 无关", () => {
    withEnv({ HAPILON_PROFILE: "master", ORCA_STRUCTURED_SESSION: undefined }, () => {
      withLivenessRegistry((providers) => {
        const mock = makeMockPi();
        hplGuest(mock.pi as never);
        mock.piHandlers.get("session_start")?.({}, makeCtx());
        assert.equal(providers.length, 0, "没任务时不登记");
        mock.eventHandlers.get("bg-jobs:started")?.({ id: 1 });
        mock.eventHandlers.get("bg-jobs:started")?.({ id: 2 });
        assert.equal(providers.length, 1, "只登记一次");
        assert.equal(providers[0].sessionId, "s1");
        assert.equal(providers[0].sessionFile, "/tmp/s1.jsonl");
        assert.equal(providers[0].isActive(), true);
        mock.eventHandlers.get("bg-jobs:ended")?.({ id: 1 });
        assert.equal(providers[0].isActive(), true, "还有一个在跑");
        mock.eventHandlers.get("bg-jobs:ended")?.({ id: 2 });
        assert.equal(providers[0].isActive(), false);
      });
    });
  });

  it("宿主没有登记处（非 Orca）时静默跳过，不抛错", () => {
    withEnv({ HAPILON_PROFILE: "guest" }, () => {
      const g = globalThis as Record<symbol, unknown>;
      const saved = g[REGISTRY];
      delete g[REGISTRY];
      try {
        const mock = makeMockPi();
        hplGuest(mock.pi as never);
        mock.piHandlers.get("session_start")?.({}, makeCtx());
        assert.doesNotThrow(() => mock.eventHandlers.get("bg-jobs:started")?.({ id: 1 }));
      } finally {
        if (saved !== undefined) g[REGISTRY] = saved;
      }
    });
  });
});
