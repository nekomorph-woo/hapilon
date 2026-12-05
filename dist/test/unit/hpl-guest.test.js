import { describe, it } from "node:test";
import assert from "node:assert/strict";
import hplGuest from "../../extensions/hpl-guest/index.js";
function makeMockPi() {
    const commands = new Map();
    const piHandlers = new Map();
    const eventHandlers = new Map();
    return {
        pi: {
            registerCommand: (name, def) => commands.set(name, def),
            on: (event, handler) => piHandlers.set(event, handler),
            events: { on: (event, handler) => eventHandlers.set(event, handler) },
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
function withEnv(env, run) {
    const saved = Object.fromEntries(Object.keys(env).map((key) => [key, process.env[key]]));
    for (const [key, value] of Object.entries(env)) {
        if (value === undefined)
            delete process.env[key];
        else
            process.env[key] = value;
    }
    try {
        run();
    }
    finally {
        for (const [key, value] of Object.entries(saved)) {
            if (value === undefined)
                delete process.env[key];
            else
                process.env[key] = value;
        }
    }
}
const REGISTRY = Symbol.for("@agegr/pi-web/session-liveness/v1");
/** 仿 Orca orca-background-work.ts 的登记处：只留 hapi 用得到的面 */
function withLivenessRegistry(run) {
    const g = globalThis;
    const saved = g[REGISTRY];
    const providers = [];
    g[REGISTRY] = {
        version: 1,
        register(provider) {
            if (typeof provider.sessionId !== "string" || (provider.sessionFile !== undefined && !provider.sessionFile)) {
                throw new Error("invalid provider");
            }
            providers.push(provider);
            return () => providers.splice(providers.indexOf(provider), 1);
        },
        hasActiveProvider(session) {
            return providers.some((p) => p.sessionId === session.sessionId && p.isActive() !== false);
        },
    };
    try {
        run(providers);
    }
    finally {
        if (saved === undefined)
            delete g[REGISTRY];
        else
            g[REGISTRY] = saved;
    }
}
describe("hpl-guest /compact", () => {
    it("guest 下注册 /compact，handler 把参数转给 pi 原生压缩", () => {
        withEnv({ HAPILON_PROFILE: "guest", ORCA_STRUCTURED_SESSION: undefined }, () => {
            const mock = makeMockPi();
            hplGuest(mock.pi);
            const command = mock.commands.get("compact");
            assert.ok(command, "/compact 已注册");
            const calls = [];
            void command.handler("  只留结论  ", { compact: (options) => {
                    calls.push(options);
                } });
            assert.deepEqual(calls, [{ customInstructions: "只留结论" }]);
            void command.handler("", { compact: (options) => {
                    calls.push(options);
                } });
            assert.deepEqual(calls[1], { customInstructions: undefined });
        });
    });
    it("master 下不注册 /compact（billion-context 在场，/compact 仍由补丁藏着）", () => {
        withEnv({ HAPILON_PROFILE: "master", ORCA_STRUCTURED_SESSION: undefined }, () => {
            const mock = makeMockPi();
            hplGuest(mock.pi);
            assert.equal(mock.commands.size, 0);
        });
    });
});
describe("hpl-guest 后台工作上报", () => {
    it("首个后台任务起跑时向宿主登记，跑完即不忙；与 profile 无关", () => {
        withEnv({ HAPILON_PROFILE: "master", ORCA_STRUCTURED_SESSION: undefined }, () => {
            withLivenessRegistry((providers) => {
                const mock = makeMockPi();
                hplGuest(mock.pi);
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
            const g = globalThis;
            const saved = g[REGISTRY];
            delete g[REGISTRY];
            try {
                const mock = makeMockPi();
                hplGuest(mock.pi);
                mock.piHandlers.get("session_start")?.({}, makeCtx());
                assert.doesNotThrow(() => mock.eventHandlers.get("bg-jobs:started")?.({ id: 1 }));
            }
            finally {
                if (saved !== undefined)
                    g[REGISTRY] = saved;
            }
        });
    });
});
