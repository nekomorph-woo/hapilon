# HAPILON.md

hapilon 仓库的项目级约定。hapilon 是以 Pi Coding Agent 为内核的终端 Coding Agent（`hapilon`/`hapi` 双命令，薄包装 spawn pi）。

## 代码维护哲学（写代码前先读这段）

- 代码是与人类同事共同维护的：可读性、可维护性、业务理解能力优先于一切。禁止为了「快」或「容易推理」把业务代码写乱；禁止炫技：业务代码里不用过度防御、不用人类同事难读懂的写法。
- 唯一例外：工具函数、helper 类函数可以为极致性能采用适合的写法（仍要自文档化命名）。
- 像「家庭整理大师」一样安置代码：代码、包、文档并井有条，各有其位；同一层内风格一致，同一概念只有一个家。新代码先进对的地方，再谈写好。

## 语言

- 沟通、代码注释、文档统一简体中文；专业术语保持原始语种（不翻译）。
- 代码、标识符遵循英文惯例；commit message 统一简体中文（标题与正文，含 type/scope 后的描述）。
- skill 中文化改造：正文简体中文且标题用中文名（如 `# 提交快照`）；frontmatter 的 name 保持英文（它是调用 id）。

## 构建与验证

- `npm run build`（tsc → `dist/`）。**dist 入库**：src 改动必须同步 dist——随功能提交，或紧跟 `chore(build): sync dist ...`。
- `npm run test:unit` 全量单测；改 extensions/prompt 后先跑相关文件再跑全量。
- TypeScript 走 Effect 风格：typed errors（Data.TaggedError）、Effect.gen，见 effect-typescript 技能。

## Effect TS（写代码前先读这段）

- 新代码默认 Effect：`Effect.gen` + typed errors（`Data.TaggedError`），错误进类型签名（`Effect<Success, Error>`）；不裸 throw、不用 try/catch 吞错。
- Promise 边界用 `Effect.tryPromise({ try, catch })` 包装，catch 把 unknown 归一为带 message 的 typed error。
- catch 之后禁止静默降级：要么进错误通道，要么 `console.warn` + 明确命名的降级值——不许当无事发生。
- 例外（允许普通 async/await 或裸 throw）：纯同步小工具函数、已定型不再改动的 async 遗留代码、及其测试。
- 动手前先读 effect-typescript 技能；拿不准某处该不该用 Effect 时，用。

## 扩展通知（notify）

- 运行时提示统一走 `src/extensions/notify.ts` 的 `notify()`。它是 pi `ctx.ui.notify` 的出口，不是替代：有 UI 时送 TUI 状态行，未就绪（启动早期、print 模式）回落 console.warn，不丢消息。不要再直接 console.warn 发运行时提示。
- 手头有 ctx（钩子、命令处理器）直接 `ctx.ui.notify(...)`；无 ctx 的模块（config、工具函数、workflow 全局钩子）用 `notify(...)`——两条路同一通道。
- sink 全进程共享、注册一次即可（现挂在 hpl-subagent-models 的 before_agent_start），新扩展不用管。保留 console 的例外：team-cli/wait-pane 的命令 stdout、ensure-configs 的启动校验——那些是命令输出，不是通知。
- 连续通知不互相覆盖靠 ensure-pi-patch 的 showStatus 补丁（marker `hapiStatusStack`）：状态行追加不替换，pi 内置提示（Switched to… 等）一并生效。

## 提交纪律

- 一切修改提交必须走 snap 技能；Conventional commits：type/scope 英文，描述与正文简体中文（snap 语言判定的第一优先级：项目明确要求）；业务高度（用户视角，一行一个想法，禁止罗列文件/版本号）；正文 ≤3 行只讲 why——即 snap skill 的标准。修复坑的提交另需在正文末加 `Pit:` trailer（格式见「坑的记录与确认」）。
- 关联 issue 的提交在正文带 `Refs: #N` 引用（统一用 Refs，不用 fixes 等 auto-close 关键词；issue 由发版流程在方案评论后统一人工关闭）。发版前的 issue 评论通道靠它检测。
- 仓库常有并行会话写入：commit 前 `git status` 逐条过目，显式路径 staging，禁 `git add -A`。
- 不主动 push；用户明确要求才 push / 走 PR。

## 版本规范

- 初始版本 0.1.0。
- 第 1 位（major）：必须用户指定才能升级。
- 第 2 位（minor）：必须用户指定才能升级；模型可依已存量修改数量建议升级，但只有建议权，没有执行权。
- 第 3 位（patch）：每发生一次 snap 技能提交自动 +1，随该提交一并写入 package.json。未发版的中间号只存在于提交历史，不算跳号。

## 发版

- 发版仅在用户明确命令时执行，走 hapilon-release 技能（时序：issue 评论 → push main → release.sh；版本号须等于 package.json 当前版本，snap 已自动迭代）。禁止手搓发版——跳过 notes 生成、tarball 冒烟、全新安装任一道门就是手搓。
- `scripts/` 在岗清单：`release.sh`（发版全流程编排）、`issue-comments.mjs`（发版前 issue 评论检测）、`release-notes.mjs`（notes 生成器，支持 `--self-test`）、`postinstall.js`（Windows 沙箱预检，tarball/全局安装也跑）、`ensure-pi-patch.mjs`（自补丁器）、`sandbox-verify.sh`、`setup-dev-alias.sh`。

## 目录要点

- `src/extensions/hpl-*` — 内置扩展：hpl-system-prompt（系统提示全量组装，含提交纪律小节）、hpl-safety-gate、hpl-model-tiers、hpl-subagent-models（subagent 派发模型列表，Agent/TaskExecute 拦截改写）、hpl-orchestra（team/pane 编排）、hpl-work-with（会话之间互相可见、显式成组 `/ww group`、`@会话[…]` / `@new` 交接与 `ww_handback` 回传，信箱按会话地址编址并与 team mode 共用）、hpl-herdr（herdr 内的 hapi 身份与状态上报）等。
- `src/shared/host.ts` + `src/shared/profile.ts` — 宿主判别与加载 profile：环境里出现任何 `ORCA_` 前缀变量即判为 Orca（启动前的版本探测只带 `ORCA_APP_VERSION` 这类通用变量），默认 guest（不加载 hpl-orchestra、hpl-work-with 与 billion-context-pi：编排交给 Orca，压缩走 pi 原生，`/compact` 由 hpl-guest 还回命令表；也不加载 hpl-tasks-reconcile、hpl-recap、hpl-find-session 与 @zhushanwen/pi-ask-user：这四个靠终端界面，宿主的 rpc 通道只有 select 卡片——任务提醒会把用户的问题顶掉、recap 没处显示、找回会话是浮层、ask_user 的表单渲染不出来，提问走文本），`HAPILON_PROFILE` 可强制 master/guest。hpl-guest 还负责后台工作上报：Orca 闲置 30 分钟回收 agent 进程，回收前问进程全局的 liveness 登记处，background-tasks 插件不登记，hpl-guest 按 bg-jobs 事件报忙，长任务才不会被连锅端；登记处不在（非 Orca）就不做事。Orca 把 `PI_CODING_AGENT_DIR` 指到自己的账户目录启动 hapi，启动链据此按内核 pi 应答 `--version` 并按路径加载该目录里的 `orca-*.ts`；会话仍写进 hapi 自己的目录，`hapi setup-orca` 一条命令落地：生成 `~/.local/bin/hapi` 启动入口（与 setup-herdr 同一份）、把 `~/.pi/agent/sessions` 软链到 hapi 的 sessions、按 Orca 的方式自检版本探测。
- `resources/skills/` — 内置技能库（随版本分发）。
- `src/patch/ensure-pi-patch.ts` — 对 node_modules 的幂等补丁表，共 100 条规则 / 39 个补丁（marker 去重计数，另有 22 条纯文本替换规则不带 marker），覆盖：中段 slash 补全触发门与 `/` 键触发（pi）、状态行追加不覆盖（pi）、隐藏内置 /compact 及数组空洞过滤（pi）、每条用户消息上方一行发送时间、每个工具块顶部的开始时刻与耗时、思考块上方的开始时刻、assistant 正文上方写完的时刻（pi 已传 timestamp 未渲染，hpl-message-time 钩子渲染，settings.messageTime=false 关闭）、输入框草稿栈（pi-tui editor：原生只有一个草稿位，改成栈，↑ 压栈、回底弹栈、行末 ↓ 在草稿与当前文本之间切换）、tab 标题只显示 session 名去掉 π 前缀与目录后缀（pi，hpl-herdr 自动命名配套）、后台任务插件的 Windows shell 修复 / 耗时展示 / 完成通知进 footer / 面板圆角盒改版与翻页滚动 / 任务起止 bg-jobs 事件（hpl-herdr 撑 working 用）、pi-subagents 的 workflow 派发模型钩子、配置目录迁移 .pi → .hapilon（改 pi 内核的项目目录常量，pi-tasks / pi-subagents 的项目级路径与文案跟着走；billion-context 的 acp.log / acp.json / 安装态标记、pi-tasks 共享清单、pi-browser-use 默认 profile 跟着 agent 目录走；pi-goal-x 的 goal 池默认根目录、逻辑路径前缀（`.pi/goals` → `.hapilon/goals`，归档通知、/goal 状态、get_goal 里显示的路径才与磁盘一致；旧前缀读入时自动换成新前缀，旧 goal 文件不用迁移）、项目级设置与文案跟着走）、ponytail 图标去 emoji；pi-computer-use 0.1.46 起会话过期的续期指引、权限未授权提示、工具按需暴露都由上游提供，hapi 只在 settings.json 预置 toolProfile "lazy" 与空闲超时，不再打补丁；上游变更导致锚点失配时只有启动警告（失配项全部列出，但补丁全有或全无：任一条失配，全新安装一条补丁都不打），需对照新源码更新锚点表。后台任务插件锁版 0.1.8 不升级（package.json 精确钉版，补丁锚定其源码），只有安全洞或与 pi 新版不兼容这类破坏性极强的情况才考虑升级。
- 补丁方法：每条规则是 `{file, find, replace, occurrences, marker}` 的精确文本替换——锚点按 `find` 字符串在目标文件里定位，实际出现次数不符 `occurrences` 即判锚点失配（视为上游升级）；应用成功后行内留 marker 注释，重跑时见 marker 即跳过，保证幂等。字符串里的纯文本替换（工具描述、警告文案）放不下注释，省略 marker，重跑时见替换产物即跳过。pi 的 dist 有源文件 + bundle chunks 两个形态，同一补丁各拆一条规则都打（bundle 用内容签名定位而非 hash 文件名）。打在 pi 之外的三方包（background-tasks、pi-subagents、ponytail）用 `base: "hapilon"` 指定从 hapilon 自身依赖树解析。注释里注明「上游若自行修复，删掉这条」的规则，升级时优先检查上游是否已收敛。
- MCP 走 pi 内置（builtin:mcp）：`~/.hapilon*/agent/mcp.json` 由内核直接读取（项目级覆盖在 `.hapilon/mcp.json`），渐进式暴露（tool_search 按需加载）。web-access MCP 条目由 ensure-configs 开箱预置（subagent 搜索通道，与主会话同一份 web-search.json；删除条目会被补回，要禁用就改名或改指向自己的 server）。
- 上下文压缩走 billion-context-pi（npm-extensions 挂载）：它 cancel 了 pi 原生 compaction，补丁 hapiCompactHide 把 /compact 从命令表移除（billion-context 在场时 /compact 是静默无反应的死命令，不该露出；guest profile 不加载 billion-context，压缩回到 pi 原生，Orca 的 Compact 可用，`/compact` 由 hpl-guest 注册回来）。压缩入口是模型自动折叠（compress 工具），手动压缩直接对模型说；查看水位用 /acp-status。内置 delegate 已由 ~/.pi/acp.json 种子关闭；⚠ 永不 `bili plugin install pi`（native 形态与 standalone 双开 = 双压）。
- pi-subagents 项目配置在 `.hapilon/subagents.json`（补丁 hapiSubagentsDir 从 .pi 迁移；其余项目级路径与文案由 hapiProjectDir 一并迁移）。
- `.hapilon/` — 本地运行时目录（gitignored）：artifacts、handoff 等 skill 产物；也是 pi 的项目级配置目录（内核常量被补丁从 `.pi` 改成 `.hapilon`）：settings.json、mcp.json、extensions/、skills/、prompts/、SYSTEM.md 从这里读。
- 文档落盘：调研笔记 → `.hapilon/research/`（research skill 默认）；用户明示留存的交付物 → `docs/artifacts/`；临时产物 → `.hapilon/<skill>/` 或 OS temp；领域词汇表 → `.hapilon/CONTEXT.md`（入库共享；系统提示每轮内联，domain-modeling 技能管维护动作）。

## 坑的记录与确认

- 不随手编辑「已知坑」：踩坑时在**修复它的 snap 提交**正文末加 trailer `Pit: <一句话症状> [fact|habit]`；人类回溯后确认的坑才写进「已知坑」。
- 事实坑（不查必错、错了难定位，如环境目录、锚点失配）**一次即标**；习惯坑（写法纪律，如裸 throw、吞错降级）**第二次遇到才标**。
- 回溯（人类主导，低频）：`git log --grep='^Pit: '`——既可分析内容，也可按次数/时间衰减统计；确认的坑更新进「已知坑」，过期的删。
- 「已知坑」上限约 10 条，每条一句话症状 + 根因 + 避法（或可删判据）；超出时先删已失效的。

## 已知坑

- Effect 风格是高频失守点：连写过 Effect 的人也会在赶活时退回裸 throw/async——review 与自检时优先看这条。（习惯坑）
- dev 模式 `devhapi` 的 HAPILON_HOME 是 `~/.hapilon-dev`（配置、sessions、模型档位都在那边，别查错家目录）。（事实坑）
- model-tiers 双层配置：全局 `~/.hapilon*/model-tiers.json` + 项目 `.hapilon/model-tiers.json`，项目按档覆盖全局。（事实坑）
- teams 配置（`~/.hapilon-dev/teams/`）的 role.model 支持 `tier:<name>[<index>]` 指代与具体 id，过期 id 自动回落档位[0]。（事实坑）
