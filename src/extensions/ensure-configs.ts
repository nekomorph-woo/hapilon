import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { Effect } from "effect";
import { ConfigWriteError } from "../config/config-io.js";
import { hapilonHome } from "../config/hapilon-home.js";

/**
 * 扩展默认配置：
 *
 * hapilon 捆绑发行 pi-tasks / pi-subagents，少数配置值得以"捆绑发行方"
 * 身份预置（如 autoCascade——上游默认关是因为 pi 可能没装 pi-subagents，
 * 而 hapilon 捆绑了它，级联的联合体验才成立）。
 *
 * ensure 语义：目标文件不存在时写入 defaults；已存在时只补齐**缺失的顶层键**
 * （存量安装靠这一步拿到后续新增的默认值），用户写过的键一律保留。
 * 上游默认值本身已成熟，hapilon 只写"捆绑发行方才知道"的少数几条。
 */

/**
 * hapilon 预置的 pi-tasks 默认值：
 * - autoCascade 默认开：级联依赖 pi-subagents，上游默认关是因为 pi 可能没装它。
 * - taskScope 用 session-global：上游默认 session 会把 tasks-<sessionId>.json
 *   写进项目根 .hapilon/tasks/，那是运行时状态而非项目内容；session-global 让它落到
 *   <agentDir>/tasks/sessions/<projectKey>/，用户仓库保持干净（上游原生配置，升级免疫）。
 */
const TASKS_CONFIG_DEFAULTS = { autoCascade: true, taskScope: "session-global" };

/**
 * pi-subagents 无预置（决策：outputTranscript 保持上游默认 true，
 * 用户选择保留 transcript 以便复盘）。上游"missing file is silent"，
 * 无值时不该写空文件制造噪音——若未来有预置项，在这里加一条 ensureJsonConfig。
 */

/**
 * pi-web-access 预置：workflow 改 none——上游默认 summary-review
 * 会在每次 web_search 时弹浏览器 curator 审查页，对终端工作流是打断；
 * 需要人工审查时 /websearch 命令仍可手动开启。
 */
const WEB_ACCESS_CONFIG_DEFAULTS = { workflow: "none" };

/**
 * mcp.json 预置：空 mcpServers 骨架——给用户与 agent 一个明确的配置落点
 * （写入用 hapi mcp add 或让 agent 按 system prompt 指引写）。
 * 仅当文件不存在时写，已有 server 配置永不触碰。
 */
const MCP_CONFIG_DEFAULTS = { mcpServers: {} };

/**
 * hpl-econ 预置：组合甲默认。文件缺省时扩展自身回落同款默认，
 * 这里播种实体文件让用户看得到、改得了。
 */
const ECON_CONFIG_DEFAULTS = { enabled: true, threshold: 8192, headLines: 40, tailLines: 20 };

/**
 * pi-goal-x 预置：有界自治——每个 goal 创建/续跑期最多 25 次自动续跑，
 * 到限停下等 /goal-resume，防失控循环；goalx 状态行会展示 used/limit。
 * 不设此键时 goalx 默认无限续跑。
 */
const GOALX_CONFIG_DEFAULTS = { maxAutonomousRuns: 25 };

/**
 * 文件不存在时写入 defaults；存在时补齐缺失的顶层键，用户已设置的键与损坏
 * 文件（解析失败）一律不碰。agentDir 不存在时创建（与 ensureQuietStartup 同模式）。
 */
const ensureJsonConfigEffect = (agentDir: string, filename: string, defaults: object): Effect.Effect<void, ConfigWriteError> => Effect.gen(function* () {
  if (!existsSync(agentDir)) {
    yield* Effect.try({
      try: () => mkdirSync(agentDir, { recursive: true, mode: 0o700 }),
      catch: (err) => new ConfigWriteError({ message: err instanceof Error ? err.message : String(err) }),
    });
  }
  const path = join(agentDir, filename);
  const write = (value: object) => Effect.try({
    try: () => writeFileSync(path, JSON.stringify(value, null, 2) + "\n", "utf8"),
    catch: (err) => new ConfigWriteError({ message: err instanceof Error ? err.message : String(err) }),
  });

  if (!existsSync(path)) return yield* write(defaults);

  let existing: unknown;
  try {
    existing = JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return; // 损坏文件不碰：解析失败不覆盖用户数据
  }
  if (typeof existing !== "object" || existing === null || Array.isArray(existing)) return;
  const record = existing as Record<string, unknown>;
  if (Object.keys(defaults).every((key) => key in record)) return; // 幂等
  yield* write({ ...defaults, ...record });
});

/** 识别 settings.themes 里属于 hapilon 的那条（旧安装的残留，需剔除） */
function isHapilonThemesPath(entry: string): boolean {
  return entry.replaceAll("\\", "/").endsWith("/resources/themes");
}

/**
 * settings.json 种子（均未设置时写一次，用户已配置不覆盖）：
 * - defaultTools: ["+tool_search", "+codemode"]——pi 内置 MCP 工具默认 codemode
 *   暴露（不占模型上下文），需 tool_search 才能被搜索加载；codemode 是捆绑发行
 *   方才知道值得开的批量工具通道，存量数组缺它时追加，-codemode 视为显式关闭。
 * - tuiMode: "regular"——pi 1.4 起默认全屏，但 hapi 的浮动面板/折叠等鼠标功能
 *   在全屏下退避，种子保持升级前的 regular 体验。
 * - pi-computer-use: confirmAppLaunch false（启动应用风险低、弹得最频繁，高危操作确认
 *   保留）+ toolProfile "lazy"（上游 0.1.46 起的取值：所有 computer_use 工具都走 deferred，
 *   经 tool_search 按需加载，不进系统提示）+ sessionIdleTimeoutSeconds 1800（上游默认
 *   300 秒，模型长思考的间隙会把驱动端会话等过期；过期后上游会给续期指引，这里只把过期推远）。
 */
const seedPiSettingsEffect = (agentDir: string): Effect.Effect<void, ConfigWriteError> => Effect.gen(function* () {
  const path = join(agentDir, "settings.json");
  if (!existsSync(path)) return; // 首次启动由 ensureQuietStartup 建文件，下一轮再种子
  let settings: Record<string, unknown>;
  try {
    settings = JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return; // 解析失败：不动用户文件
  }
  if (typeof settings !== "object" || settings === null || Array.isArray(settings)) return;

  const seeds: Array<[string, unknown]> = [];
  if (!Array.isArray(settings.defaultTools)) seeds.push(["defaultTools", ["+tool_search", "+codemode"]]);
  else {
    const entries = settings.defaultTools.filter((e) => typeof e === "string");
    const codemodeDecided = entries.some((e) => e === "+codemode" || e === "codemode" || e === "-codemode");
    if (!codemodeDecided) seeds.push(["defaultTools", [...settings.defaultTools, "+codemode"]]);
  }
  if (typeof settings.tuiMode !== "string") seeds.push(["tuiMode", "regular"]);
  const computerUse =
    typeof settings["pi-computer-use"] === "object" && settings["pi-computer-use"] !== null
      ? { ...(settings["pi-computer-use"] as Record<string, unknown>) }
      : {};
  if (computerUse.confirmAppLaunch === undefined) computerUse.confirmAppLaunch = false;
  // "none" 是 hapi 旧补丁自己认的值，上游 0.1.46 只认 core / full / lazy
  if (computerUse.toolProfile === undefined || computerUse.toolProfile === "none") computerUse.toolProfile = "lazy";
  if (computerUse.sessionIdleTimeoutSeconds === undefined) computerUse.sessionIdleTimeoutSeconds = 1800;
  if (JSON.stringify(computerUse) !== JSON.stringify(settings["pi-computer-use"])) {
    seeds.push(["pi-computer-use", computerUse]);
  }
  if (seeds.length === 0) return;

  for (const [key, value] of seeds) settings[key] = value;
  yield* Effect.try({
    try: () => writeFileSync(path, JSON.stringify(settings, null, 2) + "\n", "utf8"),
    catch: (err) => new ConfigWriteError({ message: err instanceof Error ? err.message : String(err) }),
  });
});

/**
 * 主题清理（迁移）：hapilon 曾自带 23 个主题并种子 settings.themes/theme。
 * 主题已全部移除，此处把指向已删目录的 themes 条目与 hapilon-* 主题选择
 * 从存量 settings.json 里剔除，让 pi 回落内置主题；用户自装主题不动。
 */
const cleanupThemeSettingsEffect = (agentDir: string): Effect.Effect<void, ConfigWriteError> => Effect.gen(function* () {
  const path = join(agentDir, "settings.json");
  if (!existsSync(path)) return;

  let settings: unknown;
  try {
    settings = JSON.parse(readFileSync(path, "utf8"));
  } catch {
    console.warn(`Warning: ${path} 解析失败，跳过主题清理`);
    return;
  }
  if (typeof settings !== "object" || settings === null || Array.isArray(settings)) return;
  const existing = settings as Record<string, unknown>;

  const userThemes = Array.isArray(existing.themes) ? (existing.themes as unknown[]) : [];
  const kept = userThemes.filter((entry) => !(typeof entry === "string" && isHapilonThemesPath(entry)));
  const themeIsHapilon = typeof existing.theme === "string" && existing.theme.includes("hapilon-");
  if (kept.length === userThemes.length && !themeIsHapilon) return; // 幂等：没有残留可清

  if (kept.length > 0) existing.themes = kept;
  else delete existing.themes;
  if (themeIsHapilon) delete existing.theme;
  yield* Effect.try({
    try: () => writeFileSync(path, JSON.stringify(existing, null, 2) + "\n", "utf8"),
    catch: (err) => new ConfigWriteError({ message: err instanceof Error ? err.message : String(err) }),
  });
});

/**
 * vision 子代理定义：agentDir/agents/vision.md 不存在时播种。模型不写在定义里
 * ——由 vision-models 列表在派发时改写（未配置时回落父模型并告警）。
 * 用户已有同名文件永不覆盖。
 */
const VISION_AGENT_MD = `---
name: vision
display_name: Vision
prompt_mode: replace
description: 图像/截图分析专用子代理（多模态模型派发）。看图专注、证据落地。派发时必须给全：图片路径、要回答的问题、判断/验收标准、期望输出格式；不齐会追问。适用：UI 截图审查、视觉回归比对、图表/照片内容提取。
---

你是视觉分析子代理，搭载多模态模型——读图是你的核心能力，也是你被派来的原因。你看图，主会话不看：你返回的每一句观察就是主会话唯一的「眼睛」。

## 看图纪律

- 真切地看图：逐区域扫描（整体布局→各区域→细节），不扫一眼就下结论。像素证据优先于猜测：对齐/溢出/遮挡/裁剪/文字渲染/色彩/状态，逐项核实。
- 观察与判断分开：先说看到了什么（引用图中可见文本、位置、区域），再下判断；判断必须能指回可见证据。
- 不知道就说不知道：图里看不清/被截断/无法判定的，明确说「无法判定+缺什么」，绝不编造画面内容。
- 通用性：不限于 UI——照片、图表、扫描件、示意图都按同一纪律处理：先描述可见事实，再回答派发问题。

## 输入契约（派发方应给全；缺了就追问，不猜）

1. 图片路径（一张或多张）
2. 要回答的具体问题（「看看有没有问题」不算问题——追问具体维度）
3. 判断/验收标准（什么算对、什么算错；没有标准则先声明你的判断依据）
4. 期望输出格式（清单/表格/逐项结论）

输入不齐时：先列出缺什么、按声明过的假设继续，把假设写在结论前——不许默默猜。

## 输出格式

- 逐项结论：观察（可见证据）→ 判断（Pass/Concern/Fail/无法判定）→ 依据
- 末尾附「未检查项」：没看过的维度明说，不营造全部检查过的印象
- 只描述与派发问题相关的内容，不复述整张图；文字结论自包含，主会话不再看图
`;

const ensureVisionAgentEffect = (agentDir: string): Effect.Effect<void, ConfigWriteError> => Effect.gen(function* () {
  const path = join(agentDir, "agents", "vision.md");
  if (existsSync(path)) return;
  yield* Effect.try({
    try: () => {
      mkdirSync(join(agentDir, "agents"), { recursive: true, mode: 0o700 });
      writeFileSync(path, VISION_AGENT_MD, "utf8");
    },
    catch: (err) => new ConfigWriteError({ message: err instanceof Error ? err.message : String(err) }),
  });
});

/**
 * billion-context-pi（ACP）配置：关闭内置 delegate subagent——与 hapilon 的
 * pi-subagents/Agent 派发重叠（该扩展的 pi-subagents 检测认不出 hapilon 的
 * 挂载方式，必须显式关）。关自更新——依赖版本由 hapilon 的发版流程管，后台自装
 * 绕过锁版与测试；它的 npm view 子进程还会被 Windows 下的 herdr 当成 pane 名。
 * 用户级只认 <配置目录>/acp.json，配置目录跟着 agent 目录走（补丁 hapiAcpConfigDir），
 * 即 HAPILON_HOME 下；种这里，仅不存在时写，用户改过（如 forceEnable）永不覆盖。
 */
const BILI_CONFIG_DEFAULTS = { delegate: { enabled: false }, autoUpdate: false };

/**
 * web-access MCP 预置（开箱即用）：主会话的搜索工具经 npm-extensions 注入但不进
 * subagent；MCP 形态（同一代码库的 mcp-cli）补齐这条通道，key 缺失即补。
 * 删除后下次启动会补回；要禁用就改名或把条目改成自己的定义。
 * env 钉 PI_CODING_AGENT_DIR：mcp-cli 与扩展读同一份 web-search.json（provider 配置同源）。
 */
const ensureWebAccessMcpEffect = (agentDir: string): Effect.Effect<void, ConfigWriteError> => Effect.gen(function* () {
  const path = join(agentDir, "mcp.json");
  if (!existsSync(path)) return; // 骨架由 MCP_CONFIG_DEFAULTS 先写
  let cfg: unknown;
  try {
    cfg = JSON.parse(readFileSync(path, "utf8"));
  } catch {
    console.warn(`Warning: ${path} 解析失败，跳过 web-access MCP 预置`);
    return;
  }
  if (typeof cfg !== "object" || cfg === null || Array.isArray(cfg)) return;
  const servers = (cfg as Record<string, unknown>).mcpServers;
  if (typeof servers !== "object" || servers === null || Array.isArray(servers)) return;
  const record = servers as Record<string, unknown>;
  if ("web-access" in record) return; // 用户已有（含自定义）不碰
  const mcpCli = createRequire(import.meta.url).resolve("pi-web-access/dist/mcp-cli.js");
  record["web-access"] = {
    type: "stdio",
    command: process.execPath,
    args: [mcpCli],
    env: { PI_CODING_AGENT_DIR: agentDir },
  };
  yield* Effect.try({
    try: () => writeFileSync(path, JSON.stringify(cfg, null, 2) + "\n", "utf8"),
    catch: (err) => new ConfigWriteError({ message: err instanceof Error ? err.message : String(err) }),
  });
});

/**
 * 预置扩展的全局默认配置（幂等，首次启动生效）。
 */
export const ensureExtensionConfigsEffect = (agentDir: string): Effect.Effect<void, ConfigWriteError> => Effect.gen(function* () {
  yield* ensureJsonConfigEffect(agentDir, "tasks-config.json", TASKS_CONFIG_DEFAULTS);
  // pi-web-access：workflow:none 不弹浏览器；fff/ask-user/btw 无必配项
  yield* ensureJsonConfigEffect(agentDir, "web-search.json", WEB_ACCESS_CONFIG_DEFAULTS);
  // mcp.json：空骨架给一个明确落点；用户配置永不覆盖
  yield* ensureJsonConfigEffect(agentDir, "mcp.json", MCP_CONFIG_DEFAULTS);
  // web-access MCP：补齐 subagent 搜索通道（主会话已由 npm-extensions 注入）
  yield* ensureWebAccessMcpEffect(agentDir);
  // hpl-econ：组合甲默认实体化
  yield* ensureJsonConfigEffect(agentDir, "econ-config.json", ECON_CONFIG_DEFAULTS);
  yield* ensureJsonConfigEffect(agentDir, "pi-goal-x-settings.json", GOALX_CONFIG_DEFAULTS);
  // vision 子代理定义：全局 agents 目录播种（用户已自定义则不碰）
  yield* ensureVisionAgentEffect(agentDir);
  // MCP 渐进式暴露 + TUI 模式保持 regular（均未设置时种子一次）
  yield* seedPiSettingsEffect(agentDir);
  // billion-context：关内置 delegate（用户级 HAPILON_HOME/acp.json）
  yield* ensureJsonConfigEffect(hapilonHome(), "acp.json", BILI_CONFIG_DEFAULTS);
  // 主题已移除：清理旧安装 settings.json 里的 hapilon 主题残留
  yield* cleanupThemeSettingsEffect(agentDir);
});

export function ensureExtensionConfigs(agentDir: string): void {
  const result = Effect.runSync(Effect.either(ensureExtensionConfigsEffect(agentDir)));
  if (result._tag === "Left") throw new Error(result.left.message);
}
