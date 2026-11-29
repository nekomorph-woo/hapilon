/**
 * hpl-work-with 的存在感与分组：每个 hapi 会话在 <HAPILON_HOME>/work-with/peers/<地址>.json
 * 登记一条记录，退出时删；组是显式命令建出来的，落在 work-with/groups/<组名>.json。
 * 状态（idle / working / blocked）不落文件，实时取自宿主。全部是同步小函数，
 * 文件系统根目录由调用方传入，测试不碰真实的 HAPILON_HOME。
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { basename, join } from "node:path";
import { Effect } from "effect";
import { hapilonHome } from "../../config/hapilon-home.js";
import { notify } from "../notify.js";
import { coreStatus } from "../hpl-orchestra/core.js";
import { agentGet, defaultSpawn } from "../hpl-orchestra/herdr.js";
export function defaultDirs() {
    const root = join(hapilonHome(), "work-with");
    return { peers: join(root, "peers"), groups: join(root, "groups") };
}
export const safeAddress = (value) => value.replace(/[^A-Za-z0-9_.-]/g, "_");
const readJson = (path) => {
    if (!existsSync(path))
        return undefined;
    return JSON.parse(readFileSync(path, "utf8"));
};
const writeJson = (path, value) => {
    mkdirSync(join(path, ".."), { recursive: true });
    writeFileSync(path, `${JSON.stringify(value, undefined, 2)}\n`);
};
const pidAlive = (pid) => {
    try {
        process.kill(pid, 0);
        return true;
    }
    catch {
        return false;
    }
};
/** 宿主实时状态：core 问 hc，tui 问 herdr；宿主查不到按 gone */
export const hostStatus = (peer) => {
    const status = peer.host === "core"
        ? Effect.runSync(coreStatus(peer.address, defaultSpawn))
        : Effect.runSync(agentGet(peer.address, defaultSpawn));
    return status === "unknown" ? "gone" : status;
};
export function registerPeer(dirs, peer) {
    writeJson(join(dirs.peers, `${safeAddress(peer.address)}.json`), peer);
}
export function unregisterPeer(dirs, address) {
    rmSync(join(dirs.peers, `${safeAddress(address)}.json`), { force: true });
}
function readPeerFile(path) {
    try {
        return readJson(path);
    }
    catch (error) {
        notify(`[hpl-work-with] 会话记录损坏已清除 ${basename(path)}：${error instanceof Error ? error.message : String(error)}`, "warning");
        rmSync(path, { force: true });
        return undefined;
    }
}
/** 其他会话：进程已死的记录顺手清掉；自己的记录不列 */
export function listPeers(dirs, options) {
    const aliveOf = options.aliveOf ?? pidAlive;
    const statusOf = options.statusOf ?? hostStatus;
    if (!existsSync(dirs.peers))
        return [];
    const peers = [];
    for (const file of readdirSync(dirs.peers).filter((f) => f.endsWith(".json")).sort()) {
        const record = readPeerFile(join(dirs.peers, file));
        if (!record)
            continue;
        if (record.address === options.self)
            continue;
        if (!aliveOf(record.pid)) {
            rmSync(join(dirs.peers, file), { force: true });
            continue;
        }
        peers.push({ ...record, status: statusOf(record), group: groupOf(dirs, record.address)?.name });
    }
    return peers;
}
export function renamePeer(dirs, address, name) {
    const record = readPeerFile(join(dirs.peers, `${safeAddress(address)}.json`));
    if (!record)
        return undefined;
    const updated = { ...record, name };
    registerPeer(dirs, updated);
    return updated;
}
/** 组文件名：ASCII 名原样；中文名逐字变下划线会撞车（后端组、前端组都是 ___），改用名字摘要 */
const groupFile = (name) => (/^[A-Za-z0-9_.-]+$/.test(name) ? name : `g-${createHash("sha1").update(name).digest("hex").slice(0, 10)}`);
const groupPath = (dirs, name) => join(dirs.groups, `${groupFile(name)}.json`);
export function listGroups(dirs) {
    if (!existsSync(dirs.groups))
        return [];
    return readdirSync(dirs.groups).filter((f) => f.endsWith(".json")).sort()
        .map((file) => readJson(join(dirs.groups, file)))
        .filter((g) => g !== undefined);
}
export function groupOf(dirs, address) {
    return listGroups(dirs).find((g) => g.members.includes(address));
}
export function createGroup(dirs, name, owner) {
    if (existsSync(groupPath(dirs, name)))
        throw new Error(`组「${name}」已存在`);
    const group = { name, owner, members: [owner], createdAt: new Date().toISOString() };
    writeJson(groupPath(dirs, name), group);
    return group;
}
/** 一个会话最多在一个组里：加入新组就是离开旧组 */
export function joinGroup(dirs, name, address) {
    const path = groupPath(dirs, name);
    const group = readJson(path);
    if (!group)
        throw new Error(`组「${name}」不存在`);
    leaveGroups(dirs, address);
    const joined = group.members.includes(address) ? group : { ...group, members: [...group.members, address] };
    writeJson(path, joined);
    return joined;
}
export function leaveGroups(dirs, address) {
    for (const group of listGroups(dirs)) {
        if (!group.members.includes(address))
            continue;
        const rest = group.members.filter((m) => m !== address);
        if (rest.length === 0)
            rmSync(groupPath(dirs, group.name), { force: true });
        else
            writeJson(groupPath(dirs, group.name), { ...group, members: rest });
    }
}
const sentPath = (dirs, to) => join(dirs.peers, "..", "sent", `${safeAddress(to)}.json`);
export function recordSentHandoff(dirs, to, info) {
    writeJson(sentPath(dirs, to), info);
}
export function readSentHandoff(dirs, to) {
    return readJson(sentPath(dirs, to));
}
/** 提交前提示：同仓库的其他会话及状态；我交给过它的附上契约里的文件清单 */
export function repoHint(dirs, options) {
    const peers = listPeers(dirs, options).filter((p) => p.cwd === options.cwd);
    if (peers.length === 0)
        return undefined;
    return `同仓库的其他会话：${peers.map((p) => {
        const sent = readSentHandoff(dirs, p.address);
        const files = sent && sent.filesChanged.length > 0 ? `，你交给它的文件：${sent.filesChanged.join("、")}（交接 ${sent.handoffId}）` : "";
        return `${p.name || p.address}（${p.address}，${p.status}）${files}`;
    }).join("；")}`;
}
const clip = (text, width) => (text.length > width ? `${text.slice(0, width - 1)}…` : text);
/** /ww peers 的表格：地址 名字 模型 状态 组 标记 最近一条用户消息 */
export function formatPeersTable(peers, cwd, groups) {
    if (peers.length === 0 && groups.length === 0)
        return ["没有其他 hapi 会话，也没有组。"];
    const lines = peers.map((p) => {
        const sameRepo = p.cwd === cwd;
        const flags = [sameRepo ? "同仓库" : clip(basename(p.cwd), 14), sameRepo && p.status === "working" ? "在改" : ""]
            .filter(Boolean).join(" ");
        return [
            p.address.padEnd(6),
            clip(p.name || p.address, 10).padEnd(10),
            clip(p.model || "-", 22).padEnd(22),
            p.status.padEnd(8),
            (p.group ? `[${p.group}]` : "").padEnd(12),
            flags.padEnd(20),
            p.lastUserMessage ? clip(p.lastUserMessage.replace(/\s+/g, " "), 40) : "",
        ].join(" ").trimEnd();
    });
    const groupLines = groups.map((g) => `组 ${g.name}：${g.members.join("、")}`);
    return [...lines, ...groupLines];
}
