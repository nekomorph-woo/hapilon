| 叫法 | 一句话定义 | 首现 |
|------|-----------|------|
| 坑 | 不查必错、错了难定位的事实型陷阱；修复提交带 Pit trailer | 2026-10-24 |
| 信箱 | 每个会话地址一条 JSONL 队列（`<HAPILON_HOME>/work-with/inbox/`）：发送方 append、接收方 drain，接收方忙时排队；team mode 与会话交接共用 | 2026-11-21 |
| 忌口 | writing_style 里须避免的 AI 味词表，两次或叠加才算违例 | 2026-10-24 |
| 档位 | `tier:<名>[<序号>]` 按档选模型；定义在 model-tiers.json，项目按档覆盖全局 | 2026-11-08 |
| 双层配置 | 同名配置全局 `~/.hapilon*/` 与项目 `.hapilon/` 各一份，项目整体覆盖全局 | 2026-11-08 |
| 补丁 | 对 pi 与三方包源码的幂等字符串替换（ensure-pi-patch），行内 marker 判已打，纯文本规则以替换产物判 | 2026-11-08 |
| 项目配置目录 | pi 项目级配置（settings.json、mcp.json、extensions/、skills/、prompts/、SYSTEM.md）所在的目录，hapilon 里是 `.hapilon/`——补丁把内核常量从 `.pi` 改了过来，第三方包写死的 `.pi` 路径一并迁；用户级配置跟着 agent 目录（`~/.hapilon*/agent`）走 | 2026-12-06 |
| 锚点失配 | 上游升级后补丁锚点字符串找不到，启动告警并优雅降级 | 2026-11-08 |
| HAPILON.md | 项目约定文件：全局与向上链常驻注入，子目录 `.hapilon/HAPILON.md` 按需注入 | 2026-11-08 |
| 词汇表 | `.hapilon/CONTEXT.md`，人与 AI 共同维护的项目统一叫法表 | 2026-11-08 |
| 安全门 | bash 调用先过 hpl-safety-gate 分类 block / confirm / allow | 2026-11-08 |
| 上下文折叠 | ACP 压缩：旧对话收敛为摘要，`/acp` 看面板与水位 | 2026-11-08 |
| bash 输出压缩 | 长输出自动收敛，`/econ` 随时开关 | 2026-11-08 |
| pane | herdr 里的终端分格，团队编排与派发的单元 | 2026-11-08 |
| tab | herdr 界面里 pane 的任务名标签，rename_tab 工具改的就是它 | 2026-11-22 |
| herdr | 多 agent 终端管理器，hapi 以自己的身份向其上报状态 | 2026-11-08 |
| 提交快照 | snap：每次 commit 前的规范信息流程，patch 版本号随之自增 | 2026-11-08 |
| 内置技能 | 随版本分发的 `resources/skills/` 技能，区别于用户全局技能 | 2026-11-08 |
| 卷宗 | 任务的留档文件，在 HAPILON_HOME 下按任务存放设计与交接产物 | 2026-11-08 |
| 发版 | release.sh 一条命令全流程：notes→门禁→tag→tarball→冒烟→Release；发版不产生 commit | 2026-11-08 |
| 冒烟 | 全新安装验证链路（版本号 + 补丁钩子），v0.4.0 事故产物 | 2026-11-08 |
| 叫法 | 项目里对某样东西的统一称呼，词汇表一行一条 | 2026-11-08 |
| devhapi | 开发版别名，数据目录隔离在 `~/.hapilon-dev` | 2026-11-08 |
| dist 入库 | 构建产物随源码提交，tarball 安装路径依赖它同步 | 2026-11-08 |
| herdr-core | herdr 的守护进程层，pane 真正宿主；区别于未运行的 TUI 版 herdr | 2026-11-08 |
| hc | herdr-core 自带 CLI（run/read/send/wait/get/kill），agent 化验证的自动化通道 | 2026-11-08 |
| 验证终端 | verify-hapilon 经 hc run 开的 verify- 前缀 devhapi 终端，验收跑真实环境 | 2026-11-08 |
| 快速设置 | `/fast-hapilon-setup` 打开的菜单，按所选项预览并确认修改本机配置 | 2026-11-21 |
| 会话交接 | 把一件事从一个 hapi 会话交给另一个会话（`@会话[…]`、`@new`、`ww_handoff`），带三条契约：改了哪些文件 / 怎么验证 / 没做完什么 | 2026-11-29 |
| 回传 | 收方做完后发回发方的结果（`ww_handback`），同样带三条契约 | 2026-11-29 |
| 组 | 用 `/ww group new|join|leave` 显式把会话编成一组；只有 `@new` 开出的会话和被交接过的会话会自动入发起方的组 | 2026-11-29 |
| profile | hapi 按运行场景选的加载集：master（herdr / 终端里的主控，全量）或 guest（Orca 这类编排器里，不加载 team 与会话互联，也不加载靠终端界面的任务对账提醒、recap、找回会话、ask_user）；`HAPILON_PROFILE` 可强制。与模型「档位」不是一回事 | 2026-12-05 |
| 宿主 | 启动 hapi 的最外层容器（terminal / herdr / orca），靠环境变量认出，决定默认 profile | 2026-12-05 |
