import { describe, it } from "node:test";
import assert from "node:assert/strict";
import hplGuest from "../../extensions/hpl-guest/index.js";
function makeMockPi() {
    const commands = new Map();
    return {
        pi: {
            registerCommand: (name, def) => commands.set(name, def),
            on: (_event, _handler) => { },
        },
        commands,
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
describe("hpl-guest", () => {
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
    it("master 下什么都不注册（billion-context 在场，/compact 仍由补丁藏着）", () => {
        withEnv({ HAPILON_PROFILE: "master", ORCA_STRUCTURED_SESSION: undefined }, () => {
            const mock = makeMockPi();
            hplGuest(mock.pi);
            assert.equal(mock.commands.size, 0);
        });
    });
});
