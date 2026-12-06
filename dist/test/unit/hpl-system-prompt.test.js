/**
 * hpl-system-prompt 单元测试 — XML 组装逻辑
 *
 * 覆盖 shared/format.ts (xmlEscape) + xml.ts (wrapSystemPrompt)
 * + sections.ts (文本常量) + assemble.ts (各 section builder)
 * + index.ts (before_agent_start handler 注册与降级路径)
 */
import { describe, it, before, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir, homedir } from "node:os";
import { join } from "node:path";
import { xmlEscape } from "../../shared/format.js";
import { wrapSystemPrompt } from "../../extensions/hpl-system-prompt/xml.js";
import { ROLE_TEXT, CUSTOM_TOOLS_NOTE, buildPiDocText, buildRunModeText, BUILTIN_GUIDELINES, COMMIT_DISCIPLINE_TEXT, ROLE_COMMIT_BOUNDARY_TEXT, WORKFLOW_TEXT, SKILL_ROUTING_TEXT, COLLABORATION_MODES_TEXT, } from "../../extensions/hpl-system-prompt/sections.js";
import { buildCollaborationModesSection, buildRoleSection, buildCodeStyleSection, buildCommitDisciplineSection, buildRoleCommitBoundarySection, buildWorkflowSection, buildToolsSection, buildCustomToolsNote, buildGuidelinesSection, buildPiDocSection, buildHapilonInstructions, buildHapilonRules, buildContextSection, buildSkillsSection, buildAppendSection, buildExternalDirsSection, buildEnvironmentSection, buildDomainGlossarySection, buildVisionDelegationSection, assembleSystemPrompt, collectHapilonContext, } from "../../extensions/hpl-system-prompt/assemble.js";
import hplSystemPrompt from "../../extensions/hpl-system-prompt/index.js";
import { setAddedDirs, resetAddedDirs } from "../../extensions/hpl-add-dir/bridge.js";
import { fillOrchestratorSection } from "../../extensions/hpl-orchestra/roles.js";
// ── shared/format.ts: xmlEscape ────────────────────────────────────────
describe("xmlEscape", () => {
    it("正常路径: 纯文本不转义", () => {
        assert.equal(xmlEscape("hello world"), "hello world");
    });
    it("正常路径: & 转义为 &amp;", () => {
        assert.equal(xmlEscape("A & B"), "A &amp; B");
    });
    it("边界条件: < > \" 全部转义", () => {
        assert.equal(xmlEscape('<tag attr="val">'), "&lt;tag attr=&quot;val&quot;&gt;");
    });
    it("边界条件: 空字符串", () => {
        assert.equal(xmlEscape(""), "");
    });
    it("异常路径: 多重特殊字符", () => {
        assert.equal(xmlEscape("a && b << c"), "a &amp;&amp; b &lt;&lt; c");
    });
});
// ── xml.ts: wrapSystemPrompt ──────────────────────────────────────────
describe("wrapSystemPrompt", () => {
    it("正常路径: 包裹多个 section 为完整 XML", () => {
        const result = wrapSystemPrompt([
            "<role>test-role</role>",
            "<available_tools>\n- read: Read\n</available_tools>",
            "<environment>\ncwd: /test\n</environment>",
        ]);
        assert.ok(result.startsWith("<system_prompt>"), "以 system_prompt 标签开始");
        assert.ok(result.endsWith("</system_prompt>\n"), "以 system_prompt 标签结束");
        assert.ok(result.includes("<role>test-role</role>"), "包含 role section");
        assert.ok(result.includes("<available_tools>"), "包含 tools section");
        assert.ok(result.includes("<environment>"), "包含 environment section");
    });
    it("边界条件: 空 section 数组", () => {
        const result = wrapSystemPrompt([]);
        assert.equal(result, "<system_prompt>\n</system_prompt>\n");
    });
    it("边界条件: 单个 section", () => {
        const result = wrapSystemPrompt(["<role>only</role>"]);
        assert.equal(result, "<system_prompt>\n<role>only</role>\n</system_prompt>\n");
    });
    it("边界条件: 空字符串 section 被过滤，不产生多余空行", () => {
        const result = wrapSystemPrompt(["", "<role>x</role>", ""]);
        assert.equal(result, "<system_prompt>\n<role>x</role>\n</system_prompt>\n");
    });
    it("异常路径: section 内容含已转义字符不破坏结构", () => {
        const result = wrapSystemPrompt(["<role>safe &amp; content</role>"]);
        assert.equal((result.match(/<system_prompt>/g) ?? []).length, 1);
        assert.equal((result.match(/<\/system_prompt>/g) ?? []).length, 1);
    });
});
// ── sections.ts ────────────────────────────────────────────────────────
describe("sections", () => {
    it("ROLE_TEXT 包含 hapilon 品牌标识", () => {
        assert.ok(ROLE_TEXT.includes("Hapilon"), "包含 Hapilon");
        assert.ok(ROLE_TEXT.includes('"hapi"'), '包含 "hapi" 别名');
        for (const name of ["哈皮龙", "哈皮", "happy龙"])
            assert.ok(ROLE_TEXT.includes(name), `包含中文叫法 ${name}`);
        assert.ok(ROLE_TEXT.length > 50, "非空且有意义");
    });
    it("CUSTOM_TOOLS_NOTE 非空", () => {
        assert.ok(CUSTOM_TOOLS_NOTE.length > 20);
    });
    it("buildPiDocText 包含 hapilon 路径体系与 Pi 文档绝对路径", () => {
        const text = buildPiDocText();
        assert.ok(text.includes(".hapilon/HAPILON.md"), "项目级上下文写入 .hapilon");
        assert.ok(text.includes("never root HAPILON.md (not loaded)"), "明确根 HAPILON.md 不会加载");
        assert.ok(text.includes("extensions"), "提及 extensions 路径");
        // 动态路径：getReadmePath/getDocsPath 返回绝对路径
        assert.ok(text.includes("Main documentation: /"), "包含 README 绝对路径");
        assert.ok(text.includes("Additional docs: /"), "包含 docs 绝对路径");
        // home 路径跟随 HAPILON_HOME 实际值（dev 模式 ~/.hapilon-dev 不能写成 ~/.hapilon）
        const originalHome = process.env.HAPILON_HOME;
        try {
            process.env.HAPILON_HOME = "/tmp/hapilon-dev-fixture";
            const dev = buildPiDocText();
            assert.ok(dev.includes("/tmp/hapilon-dev-fixture/agents/skills/<name>/SKILL.md"), "skills 路径跟随实际 home");
            assert.ok(!dev.includes("~/.hapilon/agent/"), "不再写死 ~/.hapilon/agent/");
        }
        finally {
            if (originalHome === undefined)
                delete process.env.HAPILON_HOME;
            else
                process.env.HAPILON_HOME = originalHome;
        }
    });
    it("BUILTIN_GUIDELINES 包含 3 条内建准则", () => {
        assert.ok(BUILTIN_GUIDELINES.beConcise.length > 0);
        assert.ok(BUILTIN_GUIDELINES.showFilePaths.length > 0);
        assert.ok(BUILTIN_GUIDELINES.bashOnlyFileOps.length > 0);
    });
    it("SKILL_ROUTING_TEXT 覆盖四处撞车区的归属", () => {
        // snap 对 poteto/ponytail 提交约定
        assert.ok(SKILL_ROUTING_TEXT.includes("snap always owns git commits"));
        // 理解类按产出分工
        for (const skill of ["recon", "understand-this-codebase", "how/why", "research"]) {
            assert.ok(SKILL_ROUTING_TEXT.includes(skill), `提及 ${skill}`);
        }
        // 原型分家：UI 归 hapi，逻辑草图归 pstack
        assert.ok(SKILL_ROUTING_TEXT.includes("hapi prototype for UI variants"));
        assert.ok(SKILL_ROUTING_TEXT.includes("pstack Prototype playbook"));
        // poteto 主导时流程归它，交付物仍归 hapi
        assert.ok(SKILL_ROUTING_TEXT.includes("its flow owns execution"));
        assert.ok(SKILL_ROUTING_TEXT.includes("answer-me-with-html"));
        assert.ok(SKILL_ROUTING_TEXT.includes("domain-modeling"));
        // 技能编写：skill-craft 管设计，authoring-a-skill playbook 管校验
        assert.ok(SKILL_ROUTING_TEXT.includes("skill-craft"));
        assert.ok(SKILL_ROUTING_TEXT.includes("authoring-a-skill"));
        // 图表分家：对话内 ASCII 图归 ascii-uml，网页可视化归 answer-me-with-html
        assert.ok(SKILL_ROUTING_TEXT.includes("ascii-uml"));
    });
});
// ── assemble.ts: individual builders ──────────────────────────────────
describe("buildDomainGlossarySection", () => {
    it("未建时输出提示注释（拍板即建的规则在场）", () => {
        const section = buildDomainGlossarySection(null);
        assert.ok(section.includes("<domain_glossary>"));
        assert.ok(section.includes("domain-modeling"), "提示应指向维护技能");
    });
    it("存在时输出路径引用（内容不内联——前缀缓存稳定）", () => {
        const section = buildDomainGlossarySection("exists");
        assert.ok(section.includes(".hapilon/CONTEXT.md"), "路径应在场");
        assert.ok(section.includes("read 该文件"), "读取指导应在场");
        assert.ok(!section.includes("坑"), "术语原文不应内联");
    });
    it("空串视同未建", () => {
        assert.ok(buildDomainGlossarySection("").includes("未建"));
    });
});
describe("buildWorkflowSection", () => {
    it("正常路径: 包裹 <workflow> 标签且含五步工作流核心", () => {
        const result = buildWorkflowSection();
        assert.ok(result.startsWith("<workflow>\n"), "以 workflow 开标签开头");
        assert.ok(result.endsWith("\n</workflow>"), "以闭标签结尾");
        assert.ok(result.includes("Explore before editing"), "第一步: 探索先行");
        assert.ok(result.includes("Debug from cause to symptom"), "第二步: 根因调试");
        assert.ok(result.includes("Verify risks before asking"), "第三步: 风险先核实再问（#71）");
        assert.ok(result.includes("Verify before calling it done"), "第四步: 交付验证");
        assert.ok(result.includes("Lead with the conclusion"), "第五步: 结论先行");
    });
    it("开工确认前置段：非 team 拼在段首，team 版完全不出现", () => {
        const plain = buildWorkflowSection();
        assert.equal(plain.includes("Confirm before building"), false, "默认（team）不含确认段");
        const preconfirmed = buildWorkflowSection(true);
        assert.ok(preconfirmed.includes("Confirm before building"), "非 team 段首含确认段");
        assert.ok(preconfirmed.indexOf("Confirm before building") < preconfirmed.indexOf("Work in this order"), "确认段在工作流列表之前");
        assert.ok(preconfirmed.includes("1. Explore before editing"), "五步正文不变");
    });
    it("正文含反例约束与验证要求（非空泛口号）", () => {
        assert.ok(WORKFLOW_TEXT.includes("never build on an unexplained red"), "失败必查");
        assert.ok(WORKFLOW_TEXT.includes("Never suppress the symptom"), "禁止修症不修因");
        assert.ok(WORKFLOW_TEXT.includes("what you genuinely cannot verify"), "核实不到才问（#71）");
        assert.ok(WORKFLOW_TEXT.includes("while tests are red"), "红测试不报完成");
        assert.ok(WORKFLOW_TEXT.includes("say what you tried and what blocked it"), "没验证要写清被什么挡住，没有阻塞就不算不能验证");
        assert.ok(WORKFLOW_TEXT.length > 800 && WORKFLOW_TEXT.length < 2200, "体量在预算内（~2KB）");
    });
});
describe("buildCodeStyleSection", () => {
    it("正常路径: 包裹 <code_style> 标签且含三类注释白名单", () => {
        const result = buildCodeStyleSection();
        assert.ok(result.startsWith("<code_style>\n"), "以 code_style 开标签开头");
        assert.ok(result.endsWith("\n</code_style>"), "以闭标签结尾");
        // 三类白名单：功能简述 / 编写决策 / 重大 bug 修复
        assert.ok(result.includes("what the code does"), "白名单一类: 功能简述");
        assert.ok(result.includes("why"), "白名单二类: 编写决策（why）");
        assert.ok(result.includes("bug fix"), "白名单三类: 重大 bug 修复");
    });
    it("注释不得引用外部文档锚点（章节号/ADR/设计文档名），要写就把 why 写进去", () => {
        const result = buildCodeStyleSection();
        assert.ok(result.includes("external document"), "禁止文档锚点规则存在");
        assert.ok(result.includes("ADR"), "点名 ADR 这类锚点");
        assert.ok(result.includes("write the reason itself"), "替代方案是内联写 why");
    });
    it("正常路径: fail fast 正面表述与外部输入校验边界", () => {
        const result = buildCodeStyleSection();
        assert.ok(result.includes("Fail fast"), "正面表述 Fail fast");
        assert.ok(result.includes("external APIs") || result.includes("external input"), "保留外部输入校验边界");
        assert.ok(result.includes("swallow"), "禁止吞错误的表述存在");
    });
    it("正常路径: 静态文本无转义需求（常量拼接，无用户输入）", () => {
        // buildCodeStyleSection 是零参数纯常量函数——若未来引入参数必须转义
        const a = buildCodeStyleSection();
        const b = buildCodeStyleSection();
        assert.equal(a, b, "两次调用结果一致（纯常量）");
    });
});
describe("buildCommitDisciplineSection", () => {
    it("正常路径: 包裹 <commit_discipline> 标签且指向 snap 流程", () => {
        const result = buildCommitDisciplineSection();
        assert.ok(result.startsWith("<commit_discipline>\n"), "以 commit_discipline 开标签开头");
        assert.ok(result.endsWith("\n</commit_discipline>"), "以闭标签结尾");
        assert.ok(result.includes("/skill:snap"), "指向 snap 流程");
        assert.ok(result.includes("business altitude"), "标题走业务高度");
        assert.ok(result.includes("reader's language"), "正文用读者语言");
    });
    it("正常路径: 常量正文无 < > & ，无转义需求", () => {
        // 零参数纯常量函数；正文不得含 XML 特殊字符（含则必须改走 xmlEscape）
        assert.equal(buildCommitDisciplineSection(), buildCommitDisciplineSection());
        assert.doesNotMatch(COMMIT_DISCIPLINE_TEXT, /[<>&]/, "常量正文不含 XML 特殊字符");
    });
});
describe("buildRoleCommitBoundarySection", () => {
    it("正常路径: 包裹 <role_commit_boundary> 标签且写死无提交权", () => {
        const result = buildRoleCommitBoundarySection();
        assert.ok(result.startsWith("<role_commit_boundary>\n"), "以 role_commit_boundary 开标签开头");
        assert.ok(result.endsWith("\n</role_commit_boundary>"), "以闭标签结尾");
        assert.ok(result.includes("never run `git commit`"), "明写禁止 commit");
        assert.ok(result.includes("refuse that step"), "错的任务书要拒绝该步");
    });
    it("提交权归 team owner 或人类，与 owner 段的受限提交权一致", () => {
        const text = ROLE_COMMIT_BOUNDARY_TEXT;
        assert.ok(text.includes("Only the team owner or the human commits"), "点名提交权归属");
        assert.ok(text.includes("the approved plan or the user asked for a commit"), "owner 提交以计划/用户许可为前提");
        assert.ok(text.includes("never push"), "永不允许 push");
        // 回归：旧文案「orchestrator or the human commits」与 owner 段的无提交权冲突
        assert.equal(text.includes("orchestrator or the human commits"), false, "不再写自相矛盾的旧文案");
    });
    it("正常路径: 常量正文无 < > & ，无转义需求", () => {
        assert.equal(buildRoleCommitBoundarySection(), buildRoleCommitBoundarySection());
        assert.doesNotMatch(ROLE_COMMIT_BOUNDARY_TEXT, /[<>&]/, "常量正文不含 XML 特殊字符");
    });
});
describe("buildCollaborationModesSection", () => {
    it("三种分活方式都在表里，各带入口；常量正文不需要转义", () => {
        const result = buildCollaborationModesSection();
        assert.ok(result.startsWith("<collaboration_modes>") && result.endsWith("</collaboration_modes>"));
        for (const word of ["子 Agent", "Team 模式", "会话互联", "Agent、TaskExecute、SubagentWorkflow", "/team:open", "team_ctl", "@会话[名字]", "@new 名字", "ww_handback", "wait-pane"]) {
            assert.ok(COLLABORATION_MODES_TEXT.includes(word), `提及 ${word}`);
        }
        assert.doesNotMatch(COLLABORATION_MODES_TEXT, /[<>&]/, "常量正文不含 XML 特殊字符");
    });
});
describe("buildRoleSection", () => {
    it("正常路径: 包裹 ROLE_TEXT 于 <role> 标签", () => {
        const result = buildRoleSection();
        assert.ok(result.startsWith("<role>"), "以 <role> 开始");
        assert.ok(result.endsWith("</role>"), "以 </role> 结束");
        assert.ok(result.includes("Hapilon"), "包含 Hapilon 标识");
        assert.ok(result.includes('"hapi"'), '包含 "hapi" 别名');
    });
});
describe("buildToolsSection", () => {
    const snippets = {
        read: "Read file contents",
        bash: "Execute bash commands",
    };
    it("正常路径: 动态生成工具列表", () => {
        const result = buildToolsSection(snippets, ["read", "bash"]);
        assert.ok(result.startsWith("<available_tools>"));
        assert.ok(result.includes("- read: Read file contents"));
        assert.ok(result.includes("- bash: Execute bash commands"));
        assert.ok(result.endsWith("</available_tools>"));
    });
    it("边界条件: 空 toolSnippets 输出 (none) 占位", () => {
        const result = buildToolsSection({}, []);
        assert.ok(result.includes("<available_tools>"));
        assert.ok(result.includes("(none)"), "空列表应显示 (none) 占位符");
        assert.ok(result.includes("</available_tools>"));
    });
    it("边界条件: 过滤 selectedTools 之外的 snippet", () => {
        const result = buildToolsSection(snippets, ["read"]); // 仅 read
        assert.ok(result.includes("read"));
        assert.ok(!result.includes("bash"), "bash 不在 selectedTools 中，应被过滤");
    });
    it("browser_* 描述去重: 共享前缀只保留在首个条目", () => {
        const hint = "Use browser_list_pages first, then pass its numeric pageId.";
        const browserSnippets = {
            browser_click: `${hint} Clicks on the provided element`,
            browser_fill: `${hint} Fills standard HTML form fields`,
            read: "Read file contents",
        };
        const result = buildToolsSection(browserSnippets, [
            "browser_click",
            "browser_fill",
            "read",
        ]);
        const matches = result.split(hint).length - 1;
        assert.strictEqual(matches, 1, "共享前缀应只出现一次（挂在首个 browser_* 条目）");
        assert.ok(result.includes(`- browser_click: ${hint} Clicks`), "首个 browser_* 条目保留组级 hint");
        assert.ok(result.includes("- browser_fill: Fills standard HTML form fields"), "后续 browser_* 条目只留核心描述");
    });
});
describe("buildCustomToolsNote", () => {
    it("正常路径: 包裹 CUSTOM_TOOLS_NOTE", () => {
        const result = buildCustomToolsNote();
        assert.ok(result.startsWith("<custom_tools_note>"));
        assert.ok(result.endsWith("</custom_tools_note>"));
    });
});
describe("buildGuidelinesSection", () => {
    it("正常路径: 组合工具级和内建 guidelines", () => {
        const result = buildGuidelinesSection(["Use read to examine files instead of cat or sed."], ["read", "bash", "edit", "write"]);
        assert.ok(result.startsWith("<guidelines>"));
        assert.ok(result.endsWith("</guidelines>"));
        assert.ok(result.includes("Use read to examine files"));
        assert.ok(result.includes("Be concise in your responses"));
        assert.ok(result.includes("Show file paths clearly"));
    });
    it("条件注入: fetch_content 在场时才给检索通道指引", () => {
        const withFetch = buildGuidelinesSection([], ["read", "bash", "web_search", "fetch_content", "get_search_content"]);
        assert.ok(withFetch.includes("Do not use fetch_content"), "fetch_content 在场时应注入");
        const withoutFetch = buildGuidelinesSection([], ["read", "bash", "web_search", "get_search_content"]);
        assert.ok(!withoutFetch.includes("Do not use fetch_content"), "fetch_content 缺席时不应注入");
    });
    it("正常路径: 重复与空白 guideline 被去重和过滤", () => {
        const result = buildGuidelinesSection(["Be concise in your responses", "  Be concise in your responses  ", ""], ["read"]);
        assert.equal((result.match(/Be concise in your responses/g) ?? []).length, 1, "重复条目仅出现一次");
    });
    it("正常路径: bash 启用但 grep/find/ls 未启用时追加 bashOnlyFileOps", () => {
        const result = buildGuidelinesSection([], ["bash"]);
        assert.ok(result.includes("Use bash for file operations"));
    });
    it("边界条件: grep/find/ls 全启用时不追加 bashOnlyFileOps", () => {
        const result = buildGuidelinesSection([], ["bash", "grep", "find", "ls"]);
        assert.ok(!result.includes("Use bash for file operations"));
    });
    it("边界条件: 仅 grep 与 bash 启用时不追加 bashOnlyFileOps", () => {
        const result = buildGuidelinesSection([], ["bash", "grep"]);
        assert.ok(!result.includes("Use bash for file operations"), "部分启用同样不追加");
    });
    it("对齐 0.85.1: bash+PowerShell 双启用时用组合措辞", () => {
        const result = buildGuidelinesSection([], ["bash", "powershell"]);
        assert.ok(result.includes("Use bash or PowerShell for file operations like listing, searching, and finding files"));
    });
    it("对齐 0.85.1: 仅 PowerShell 启用（Windows 场景）用 PowerShell 措辞", () => {
        const result = buildGuidelinesSection([], ["powershell"]);
        assert.ok(result.includes("Use PowerShell for file operations like listing, searching, and finding files"));
        assert.ok(!result.includes("Use bash"));
    });
    it("对齐 0.85.1: 仅 PowerShell 且有 grep 时不追加文件操作指引", () => {
        const result = buildGuidelinesSection([], ["powershell", "grep"]);
        assert.ok(!result.includes("Use PowerShell for file operations"));
    });
    it("边界条件: 空 promptGuidelines 仅输出内建准则", () => {
        const result = buildGuidelinesSection([], ["read"]);
        assert.ok(result.includes("Be concise in your responses"));
        assert.ok(result.includes("Show file paths clearly"));
    });
});
describe("buildPiDocSection", () => {
    it("正常路径: 包裹 buildPiDocText 内容", () => {
        const result = buildPiDocSection();
        assert.ok(result.startsWith("<pi_documentation>"));
        assert.ok(result.endsWith("</pi_documentation>"));
        assert.ok(result.includes(".hapilon"), "包含 hapilon 路径");
    });
});
describe("buildHapilonInstructions", () => {
    it("正常路径: 正文 XML 转义，防止 < 破坏 XML 结构", () => {
        const result = buildHapilonInstructions([
            { path: "/x.md", content: "Use Array<string> & generics" },
        ]);
        assert.ok(result.includes("Use Array&lt;string&gt; &amp; generics"), "正文 < > & 转义");
        assert.ok(!result.includes("Use Array<string>"), "原样尖括号不出现");
    });
    it("异常路径: 正文含 </hapilon_instructions> 字面量时结构不被破坏", () => {
        const result = buildHapilonInstructions([
            { path: "/x.md", content: "before </hapilon_instructions> after" },
        ]);
        assert.ok(result.includes("&lt;/hapilon_instructions&gt;"), "闭合标签被转义");
        assert.equal((result.match(/<\/hapilon_instructions>/g) ?? []).length, 1, "仅结尾一个闭合标签");
    });
    it("边界条件: 空数组返回空字符串", () => {
        assert.equal(buildHapilonInstructions([]), "");
    });
});
describe("buildHapilonRules", () => {
    it("正常路径: name 属性与正文均转义", () => {
        const result = buildHapilonRules([
            { name: 'test"rule', content: "if a < b & c > d" },
        ]);
        assert.ok(result.includes('name="test&quot;rule"'), "name 属性中双引号被转义");
        assert.ok(result.includes("if a &lt; b &amp; c &gt; d"), "正文 < > & 转义");
    });
    it("边界条件: 空文件规则仍渲染内置基线", () => {
        const result = buildHapilonRules([]);
        assert.ok(result.includes('name="action-bias"'));
        assert.ok(result.includes('name="report-shape"'));
    });
    it("边界条件: 文件规则与内置同名时不双注入", () => {
        const result = buildHapilonRules([{ name: "action-bias", content: "旧拷贝" }]);
        assert.equal(result.split('name="action-bias"').length - 1, 1);
        assert.ok(!result.includes("旧拷贝"), "同名文件规则被跳过");
    });
    it("guest profile：action-bias 换成宿主协议版，report-shape 不变", () => {
        const result = buildHapilonRules([], "guest");
        assert.ok(result.includes("回合的边界由宿主定"), "guest 版正文在场");
        assert.ok(!result.includes("长任务坚持到目标完全达成"), "master 版「坚持到底」不进场");
        assert.ok(result.includes('name="report-shape"'));
    });
    it("Orca 里的 guest：说破处境、ego-browser 规则换成 Orca 浏览器；master 不动用户的规则", () => {
        const ego = { name: "ego-browser", content: "默认用 ego-browser" };
        const guest = buildHapilonRules([ego], "guest", "orca");
        assert.ok(guest.includes('name="orca-browser"'));
        assert.ok(guest.includes("orca tab create --url"), "orca-cli skill 在 Pi 会话里不加载，规则得直接给命令");
        assert.ok(guest.includes("不要用 browser_* 工具"), "browser_* 开的是 Orca 里看不见的另一个 Chromium");
        assert.ok(guest.includes("申报「没验证」不能替代验证"), "guest 的行动偏置也要堵申报替代验证");
        assert.ok(guest.includes('name="orca-host-context"'), "模型要知道自己在 Orca 里、是 guest profile");
        assert.ok(!guest.includes("默认用 ego-browser"), "终端场景的 ego 规则不进场");
        const forcedMaster = buildHapilonRules([ego], "master", "orca");
        assert.ok(forcedMaster.includes("默认用 ego-browser"), "显式 master 是逃生口");
        assert.ok(forcedMaster.includes("申报「没验证」不能替代验证"), "master 的行动偏置同样堵");
        assert.ok(!forcedMaster.includes('name="orca-browser"'));
        assert.ok(!forcedMaster.includes('name="orca-host-context"'), "master 不是 guest，不注入这段");
        const guestTerminal = buildHapilonRules([ego], "guest", "terminal");
        assert.ok(guestTerminal.includes("默认用 ego-browser"), "非 Orca 宿主不换浏览器");
    });
});
describe("buildEnvironmentSection", () => {
    it("正常路径: 包含 cwd", () => {
        const result = buildEnvironmentSection("/home/user/project");
        assert.ok(result.startsWith("<environment>"));
        assert.ok(result.includes("Current working directory: /home/user/project"));
        assert.ok(result.endsWith("</environment>"));
    });
    it("边界条件: Windows 反斜杠路径归一化为正斜杠", () => {
        const result = buildEnvironmentSection("C:\\Users\\test");
        assert.ok(result.includes("C:/Users/test"), "反斜杠应归一化");
    });
    it("提供 agentDirPath 时注入 MCP 环境段（配置路径 + schema 摘要）", () => {
        const result = buildEnvironmentSection("/home/user/project", "/home/user/.hapilon/agent");
        assert.ok(result.includes("MCP servers"), "含 MCP 段");
        assert.ok(result.includes("/home/user/.hapilon/agent/mcp.json"), "写明 mcp.json 绝对路径（agent 才不会猜 ~/.pi）");
        assert.ok(result.includes('"mcpServers"'), "含 schema 摘要");
        assert.ok(result.includes("never guess other locations"), "含禁止猜路径指引");
    });
    it("不提供 agentDirPath 时不含 MCP 段（向后兼容）", () => {
        const result = buildEnvironmentSection("/home/user/project");
        assert.ok(!result.includes("MCP servers"));
    });
    it("MCP 段 token 成本上界（<190 token ≈ 760 chars）", () => {
        const result = buildEnvironmentSection("/home/user/project", "/home/user/.hapilon/agent");
        const mcpPart = result.slice(result.indexOf("MCP servers"));
        assert.ok(mcpPart.length < 760, `MCP 段 ${mcpPart.length} chars 超 760（约 190 token）上界`);
    });
    it("传入 runModeText 时紧跟 cwd 行，且排在 MCP 段之前", () => {
        const runMode = 'Run mode: installed release\nStart hapilon with: node "$HAPILON_CLI_PATH" <args>';
        const result = buildEnvironmentSection("/p", "/home/user/.hapilon/agent", runMode);
        assert.ok(result.includes("Current working directory: /p\nRun mode: installed release"));
        assert.ok(result.indexOf("Run mode:") < result.indexOf("MCP servers"));
    });
    it("缺省 runModeText 时不含模式行（向后兼容）", () => {
        assert.equal(buildEnvironmentSection("/p").includes("Run mode:"), false);
        assert.equal(buildEnvironmentSection("/p", "/home/user/.hapilon/agent").includes("Run mode:"), false);
    });
});
describe("buildRunModeText", () => {
    const originalCliPath = process.env.HAPILON_CLI_PATH;
    const originalHome = process.env.HAPILON_HOME;
    const root = mkdtempSync(join(tmpdir(), "hpl-run-mode-"));
    const devRoot = join(root, "checkout");
    const releaseRoot = join(root, "installed");
    before(() => {
        mkdirSync(join(devRoot, "src"), { recursive: true });
        mkdirSync(join(releaseRoot, "dist"), { recursive: true });
    });
    after(() => {
        rmSync(root, { recursive: true, force: true });
    });
    afterEach(() => {
        if (originalCliPath === undefined)
            delete process.env.HAPILON_CLI_PATH;
        else
            process.env.HAPILON_CLI_PATH = originalCliPath;
        if (originalHome === undefined)
            delete process.env.HAPILON_HOME;
        else
            process.env.HAPILON_HOME = originalHome;
    });
    it("HAPILON_CLI_PATH 缺失时不猜，返回空串", () => {
        delete process.env.HAPILON_CLI_PATH;
        assert.equal(buildRunModeText(), "");
    });
    it("源码检出：dev 模式 + 通用启动命令，不提 alias", () => {
        process.env.HAPILON_CLI_PATH = join(devRoot, "dist", "cli.js");
        process.env.HAPILON_HOME = join(homedir(), ".hapilon-dev");
        const text = buildRunModeText();
        assert.ok(text.includes("Run mode: dev source checkout"), text);
        assert.ok(text.includes("data dir ~/.hapilon-dev"), text);
        assert.ok(text.includes('Start hapilon with: node "$HAPILON_CLI_PATH" <args>'), text);
        assert.equal(text.includes("equivalent to"), false, "dev 不写等效 alias");
        assert.equal(text.split("\n").length, 2, "两行");
    });
    it("安装包：release 模式 + 标明等价 hapi", () => {
        process.env.HAPILON_CLI_PATH = join(releaseRoot, "dist", "cli.js");
        process.env.HAPILON_HOME = join(homedir(), ".hapilon");
        const text = buildRunModeText();
        assert.ok(text.includes("Run mode: installed release"), text);
        assert.ok(text.includes("data dir ~/.hapilon"), text);
        assert.ok(text.includes("(equivalent to `hapi`)"), text);
    });
    it("自定义数据目录原样显示，不做 ~ 缩写（不在 home 下时）", () => {
        process.env.HAPILON_CLI_PATH = join(releaseRoot, "dist", "cli.js");
        process.env.HAPILON_HOME = "/tmp/hapilon-elsewhere";
        assert.ok(buildRunModeText().includes("data dir /tmp/hapilon-elsewhere"));
    });
});
describe("buildContextSection", () => {
    it("正常路径: 多文件拼接，path 属性与正文均转义", () => {
        const result = buildContextSection([
            { path: '/a"b.md', content: "hello <x>" },
            { path: "/c.md", content: "world" },
        ]);
        assert.equal((result.match(/<project_instructions/g) ?? []).length, 2, "两个文件条目");
        assert.ok(result.includes('path="/a&quot;b.md"'), "path 中双引号被转义");
        assert.ok(result.includes("hello &lt;x&gt;"), "正文 < > 转义");
    });
    it("边界条件: 空数组输出注释占位 section", () => {
        const result = buildContextSection([]);
        assert.ok(result.includes("<project_context>"), "仍输出 section");
        assert.ok(result.includes("<!-- 当前为空"), "空时显示注释");
        assert.ok(result.includes("</project_context>"));
        assert.equal(buildContextSection(undefined), result, "undefined 与空数组一致");
    });
});
describe("buildSkillsSection", () => {
    it("正常路径: 输出 name/description/location 三字段 + read 指引", () => {
        const result = buildSkillsSection([
            { name: "deploy", description: "Deploy <fast> & safe", filePath: "/skills/deploy/SKILL.md" },
        ]);
        assert.ok(result.includes("<available_skills>"));
        assert.ok(result.includes("Use the read tool to load a skill's file"), "含加载指引");
        assert.ok(result.includes("<name>deploy</name>"));
        assert.ok(result.includes("<description>Deploy &lt;fast&gt; &amp; safe</description>"), "description 转义");
        assert.ok(result.includes("<location>/skills/deploy/SKILL.md</location>"), "含 SKILL.md 路径");
    });
    it("正常路径: disableModelInvocation 的 skill 被过滤", () => {
        const result = buildSkillsSection([
            { name: "a", description: "d", filePath: "/a/SKILL.md", disableModelInvocation: true },
            { name: "b", description: "d", filePath: "/b/SKILL.md" },
        ]);
        assert.ok(!result.includes("<name>a</name>"), "禁用的 skill 不出现");
        assert.ok(result.includes("<name>b</name>"));
    });
    it("边界条件: 空数组/全部禁用输出注释占位 section", () => {
        const placeholder = "<available_skills>\n<!-- 当前为空；hapilon 使用 --no-skills -->\n</available_skills>";
        assert.equal(buildSkillsSection([]), placeholder, "空数组输出占位");
        assert.equal(buildSkillsSection(undefined), placeholder, "undefined 输出占位");
        assert.equal(buildSkillsSection([{ name: "a", description: "d", filePath: "/a", disableModelInvocation: true }]), placeholder, "全部禁用输出占位");
    });
    it("对齐 0.85.1: 未传工具集时默认 read 指引（向后兼容缺省语义）", () => {
        const result = buildSkillsSection([
            { name: "a", description: "d", filePath: "/a/SKILL.md" },
        ]);
        assert.ok(result.includes("Use the read tool to load a skill's file"));
    });
    it("对齐 0.85.1: 仅 bash 无 read 时指引改为 Use bash", () => {
        const result = buildSkillsSection([{ name: "a", description: "d", filePath: "/a/SKILL.md" }], ["bash", "edit", "write"]);
        assert.ok(result.includes("Use bash to load a skill's file"));
        assert.ok(!result.includes("read tool"), "不再提 read tool");
    });
    it("对齐 0.85.1: read 与 bash 都不在工具集时静默不注入 skills", () => {
        const result = buildSkillsSection([{ name: "a", description: "d", filePath: "/a/SKILL.md" }], ["edit", "write"]);
        assert.ok(!result.includes("<name>a</name>"), "skill 不出现");
        assert.ok(result.includes("当前为空"), "输出占位");
    });
});
describe("buildAppendSection", () => {
    it("正常路径: appendSystemPrompt 包裹于 additional_instructions", () => {
        const result = buildAppendSection("Extra instructions here");
        assert.ok(result.includes("<additional_instructions>"));
        assert.ok(result.includes("Extra instructions here"));
    });
    it("边界条件: 空/undefined 返回空字符串", () => {
        assert.equal(buildAppendSection(undefined), "");
        assert.equal(buildAppendSection(""), "");
        assert.equal(buildAppendSection("   "), "");
    });
});
// ── assemble.ts: buildExternalDirsSection（hpl-add-dir bridge 接线）──
describe("buildExternalDirsSection", () => {
    afterEach(() => resetAddedDirs());
    it("bridge 无目录 → 空字符串", () => {
        assert.equal(buildExternalDirsSection(), "");
    });
    it("有目录 → external_directories 包裹 label/路径/转义后的 HAPILON.md 内容", () => {
        const dir = mkdtempSync(join(tmpdir(), "hpl-ext-dirs-test-"));
        writeFileSync(join(dir, "HAPILON.md"), "外部约定 <tag> & \"quote\"");
        setAddedDirs([{ absolutePath: dir, label: "ext-proj", addedAt: 0 }]);
        const result = buildExternalDirsSection();
        assert.ok(result.startsWith("<external_directories>"));
        assert.ok(result.endsWith("</external_directories>"));
        assert.ok(result.includes("### 📁 ext-proj"));
        assert.ok(result.includes(xmlEscape("外部约定 <tag> & \"quote\"")), "内容经 XML 转义");
        rmSync(dir, { recursive: true, force: true });
    });
    it("assembleSystemPrompt 纳入该 section 并记录 meta", () => {
        const dir = mkdtempSync(join(tmpdir(), "hpl-ext-dirs-test-"));
        writeFileSync(join(dir, "HAPILON.md"), "外部目录约定");
        setAddedDirs([{ absolutePath: dir, label: "ext-proj", addedAt: 0 }]);
        const opts = {
            toolSnippets: { read: "Read" },
            selectedTools: ["read"],
            cwd: "/test/project",
            hapilonMd: [],
            hapilonRules: [],
        };
        const result = assembleSystemPrompt(opts);
        assert.ok(result.includes("<external_directories>"));
        rmSync(dir, { recursive: true, force: true });
    });
});
// ── assemble.ts: assembleSystemPrompt ─────────────────────────────────
describe("assembleSystemPrompt", () => {
    const defaultOpts = {
        toolSnippets: {
            read: "Read file contents",
            bash: "Execute bash commands (ls, grep, find, etc.)",
            edit: "Make precise file edits",
            write: "Create or overwrite files",
        },
        selectedTools: ["read", "bash", "edit", "write"],
        promptGuidelines: [
            "Use read to examine files instead of cat or sed.",
            "Use edit for precise changes (edits[].oldText must match exactly)",
            "Use write only for new files or complete rewrites.",
        ],
        cwd: "/test/project",
        hapilonMd: [{ path: "/home/.hapilon/HAPILON.md", content: "# Test" }],
        hapilonRules: [],
    };
    it("正常路径: 完整组装含所有必选 section", () => {
        const result = assembleSystemPrompt(defaultOpts);
        assert.ok(result.includes("<system_prompt>"));
        assert.ok(result.includes("<role>"), "含 role");
        assert.ok(result.includes("<available_tools>"), "含 tools");
        assert.ok(result.includes("<custom_tools_note>"), "含 custom_tools_note");
        assert.ok(result.includes("<guidelines>"), "含 guidelines");
        assert.ok(result.includes("<code_style>"), "含 code_style");
        assert.ok(result.includes("<commit_discipline>"), "含 commit_discipline");
        assert.ok(result.includes("/skill:snap"), "commit_discipline 正文端到端进入 final prompt");
        assert.ok(!result.includes("<dispatch_discipline>"), "非 team 会话无 dispatch_discipline");
        assert.ok(!result.includes("READY / GO"), "非 team 会话无派发放行闸门");
        assert.ok(!result.includes("<role_commit_boundary>"), "非 team 会话无角色提交边界");
        assert.ok(result.includes("<pi_documentation>"), "含 pi_doc");
        assert.ok(result.includes("<hapilon_instructions>"), "含 hapilon_instructions");
        assert.ok(result.includes("# Test"), "含 HAPILON.md 内容");
        assert.ok(result.includes("<environment>"), "含 environment");
        assert.ok(result.includes("Current working directory: /test/project"));
        assert.ok(result.endsWith("</system_prompt>\n"));
    });
    it("runModeText 经 options 进入 environment section；缺省不注入", () => {
        assert.equal(assembleSystemPrompt(defaultOpts).includes("Run mode:"), false);
        const result = assembleSystemPrompt({
            ...defaultOpts,
            runModeText: "Run mode: installed release",
        });
        assert.ok(result.includes("</system_prompt>"));
        assert.ok(result.includes("Current working directory: /test/project\nRun mode: installed release"), "模式行紧跟 cwd 行");
    });
    it("guest profile不推介 team 与会话互联，master profile照旧", () => {
        assert.ok(assembleSystemPrompt(defaultOpts).includes("<collaboration_modes>"));
        const guest = assembleSystemPrompt({ ...defaultOpts, profile: "guest", hostApp: "orca" });
        assert.ok(!guest.includes("<collaboration_modes>"), "guest 不加载 team/ww，也不推介");
        assert.ok(guest.includes("回合的边界由宿主定"), "guest 版 action-bias 随 rules 段进场");
        assert.ok(assembleSystemPrompt({ ...defaultOpts, profile: "master", hostApp: "orca" }).includes("<collaboration_modes>"));
    });
    it("正常路径: 全量 section（含 contextFiles/skills/append）与顺序断言", () => {
        const result = assembleSystemPrompt({
            ...defaultOpts,
            hapilonRules: [{ name: "r1", content: "rule body" }],
            contextFiles: [{ path: "/ctx.md", content: "context content" }],
            skills: [{ name: "s1", description: "skill one", filePath: "/s1/SKILL.md" }],
            appendSystemPrompt: "appended text",
        });
        // 全部 section 标签（role_commit_boundary 只属 team 会话，standalone 不在列）
        const tags = [
            "<role>",
            "<available_tools>",
            "<custom_tools_note>",
            "<guidelines>",
            "<code_style>",
            "<commit_discipline>",
            "<workflow>",
            "<pi_documentation>",
            "<hapilon_instructions>",
            "<hapilon_rules>",
            "<project_context>",
            "<available_skills>",
            "<additional_instructions>",
            "<environment>",
        ];
        for (const tag of tags) {
            assert.ok(result.includes(tag), `应包含 ${tag}`);
        }
        // 顺序断言：role 最前，environment 最后；code_style 紧随 guidelines
        assert.ok(result.indexOf("<role>") < result.indexOf("<available_tools>"), "role 在 tools 之前");
        assert.ok(result.indexOf("<code_style>") > result.indexOf("<guidelines>") &&
            result.indexOf("<code_style>") < result.indexOf("<pi_documentation>"), "code_style 位于 guidelines 与 pi_documentation 之间");
        assert.ok(result.indexOf("<commit_discipline>") > result.indexOf("<code_style>") &&
            result.indexOf("<commit_discipline>") < result.indexOf("<pi_documentation>"), "commit_discipline 位于 code_style 与 pi_documentation 之间");
        assert.ok(result.indexOf("<workflow>") > result.indexOf("<commit_discipline>") &&
            result.indexOf("<workflow>") < result.indexOf("<pi_documentation>"), "workflow 位于 commit_discipline 与 pi_documentation 之间");
        assert.ok(result.indexOf("<environment>") > result.indexOf("<additional_instructions>"), "environment 收尾");
    });
    it("正常路径: HAPILON.md 正文 XML 转义", () => {
        const result = assembleSystemPrompt({
            ...defaultOpts,
            hapilonMd: [{ path: "/x.md", content: "use <tag> & Array<string>" }],
        });
        assert.ok(result.includes("use &lt;tag&gt; &amp; Array&lt;string&gt;"), "正文 < > & 转义");
        assert.ok(!result.includes("use <tag>"), "原样尖括号不出现");
    });
    it("边界条件: 空 contextFiles/skills 时仍输出注释占位 section", () => {
        const result = assembleSystemPrompt(defaultOpts);
        assert.ok(result.includes("<project_context>"), "project_context 占位输出");
        assert.ok(result.includes("<available_skills>"), "available_skills 占位输出");
        assert.ok(result.includes("<!-- 当前为空"), "空时显示注释");
    });
    it("边界条件: selectedTools=undefined 回退默认工具集且两个 builder 语义一致", () => {
        const result = assembleSystemPrompt({ ...defaultOpts, selectedTools: undefined });
        // tools section 按默认工具集输出
        assert.ok(result.includes("- read: Read file contents"), "tools 含 read");
        assert.ok(result.includes("- bash: Execute bash commands"), "tools 含 bash");
        // guidelines 按同一默认工具集判断（bash 启用 + 无 grep/find/ls → bashOnlyFileOps 出现）
        assert.ok(result.includes("Use bash for file operations"), "guidelines 与 tools 语义一致");
    });
    it("边界条件: 空 hapilonMd 时不输出 hapilon_instructions section", () => {
        const result = assembleSystemPrompt({ ...defaultOpts, hapilonMd: [] });
        assert.ok(!result.includes("<hapilon_instructions>"));
    });
    it("边界条件: 空 hapilonRules 时仍输出内置 rules 段", () => {
        const result = assembleSystemPrompt({ ...defaultOpts, hapilonRules: [] });
        assert.ok(result.includes("<hapilon_rules>"));
        assert.ok(result.includes('name="action-bias"'), "内置基线恒在场");
    });
    it("assemble 传入 agentDirPath 时 environment 含 MCP 段", () => {
        const result = assembleSystemPrompt({
            ...defaultOpts,
            agentDirPath: "/home/u/.hapilon/agent",
        });
        assert.ok(result.includes("/home/u/.hapilon/agent/mcp.json"), "MCP 配置路径进 final prompt");
    });
    it("异常路径: rules name 含 XML 特殊字符被转义", () => {
        const result = assembleSystemPrompt({
            ...defaultOpts,
            hapilonRules: [{ name: 'test"rule', content: "body" }],
        });
        assert.ok(result.includes("test&quot;rule"), "双引号应被转义");
    });
});
// ── 写入目标授权边界与提交权的会话作用域 ────────────────────────────────
/**
 * 授权单位是「一个写入目标直到验收通过」，不是每次 pane turn；提交权只归 owner
 * （且仅当计划含 commit）或人类。owner 段（roles.ts）是唯一事实源，以下断言走真实
 * assembleSystemPrompt 接线，证明 owner 拿到受限提交权，普通会话与 worker/reviewer
 * 角色都拿不到 owner 的派发闸门与提交权。
 */
describe("写入目标授权边界与提交权（真实 assemble）", () => {
    const opts = {
        toolSnippets: { read: "Read file contents" },
        selectedTools: ["read"],
        cwd: "/test/project",
        hapilonMd: [],
        hapilonRules: [],
    };
    const GATE_TITLE = "Write-target authorization boundary";
    const OWNER_CAN_STAGE = "reviewed ranges explicitly by path";
    let prevHerdr;
    let prevRole;
    let prevPane;
    before(() => {
        prevHerdr = process.env.HERDR_ENV;
        prevRole = process.env.HAPI_ORCH_ROLE;
        prevPane = process.env.HERDR_PANE_ID;
    });
    after(() => {
        if (prevHerdr === undefined)
            delete process.env.HERDR_ENV;
        else
            process.env.HERDR_ENV = prevHerdr;
        if (prevRole === undefined)
            delete process.env.HAPI_ORCH_ROLE;
        else
            process.env.HAPI_ORCH_ROLE = prevRole;
        if (prevPane === undefined)
            delete process.env.HERDR_PANE_ID;
        else
            process.env.HERDR_PANE_ID = prevPane;
    });
    /** 按会话形态真实组装：herdr 面板 + 角色 env，与运行时接线同路径。 */
    function assembleAs(session) {
        if (session === "plain") {
            delete process.env.HERDR_ENV;
            delete process.env.HERDR_PANE_ID;
            delete process.env.HC_TERMINAL_ID;
            delete process.env.HC_TERMINAL_SOCKET;
            delete process.env.HAPI_ORCH_ROLE;
        }
        else {
            process.env.HERDR_ENV = "1";
            process.env.HERDR_PANE_ID = "w1:t";
            delete process.env.HC_TERMINAL_ID;
            delete process.env.HC_TERMINAL_SOCKET;
            if (session === "owner")
                delete process.env.HAPI_ORCH_ROLE;
            else
                process.env.HAPI_ORCH_ROLE = session;
        }
        return assembleSystemPrompt(opts);
    }
    function assembleTeamOwner() {
        process.env.HERDR_ENV = "1";
        delete process.env.HAPI_ORCH_ROLE;
        return assembleSystemPrompt({
            ...opts,
            team: { orchestrator: fillOrchestratorSection([{ key: "worker", paneId: "w1:p8" }]) },
        });
    }
    it("普通会话: 不注入授权边界，也不注入 owner 的提交权", () => {
        const result = assembleAs("plain");
        assert.ok(!result.includes(GATE_TITLE), "无写入目标授权边界");
        assert.ok(!result.includes("开始吗?"), "无显式放行询问");
        assert.ok(!result.includes(OWNER_CAN_STAGE), "无 owner staging 权限");
        assert.ok(!result.includes("待提交"), "无 owner 提交流程");
        assert.ok(!result.includes("<role_commit_boundary>"), "无角色提交边界（曾致误拒已授权 push）");
    });
    it("herdr 单会话: 不注入 orchestrator 段", () => {
        const result = assembleAs("owner");
        assert.ok(!result.includes("开始吗?"), "无显式放行询问");
        assert.ok(!result.includes(GATE_TITLE), "无写入目标授权边界");
        assert.ok(!result.includes("NEVER modify project files"), "无 orchestrator 文件修改禁令");
        assert.ok(!result.includes("<role_commit_boundary>"), "无 team 时不注入角色提交边界");
    });
    it("team owner: 授权以写入目标为单位，新目标与扩范围要问、只读与已批准链不问", () => {
        const result = assembleTeamOwner();
        assert.ok(result.includes(GATE_TITLE), "含写入目标授权边界标题");
        assert.ok(result.includes("A new write target"), "新写入目标先出 2-3 行计划");
        assert.ok(result.includes('Re-ask "开始吗?" for a new write target'), "新目标与扩范围要重新问");
        assert.ok(result.includes("a widened scope"), "范围扩张要重新问");
        assert.ok(result.includes("new subsystem"), "新增子系统要重新问");
        assert.ok(result.includes("re-design after a reviewer reject"), "reject 后重新设计要重新问");
        assert.ok(result.includes("No fresh ask inside a target already approved"), "已批准目标内不重复问");
        assert.ok(result.includes("read-only review, research"), "只读 review 与研究不需批准");
        assert.ok(result.includes("an in-scope fix round after"), "原范围修复链不需批准");
        assert.ok(result.includes("fix-then-approve and its re-review"), "原范围复审不需批准");
        assert.ok(result.includes("re-running the same verification"), "同验证重跑不需批准");
        assert.ok(result.includes("tests, builds and reports"), "测试/build/报告不需批准");
        // 复审路由与原范围修复链同属已批准目标
        assert.ok(result.includes("approved target, no new ask"), "fix-then-approve 不再算新任务");
        assert.ok(result.includes("re-ask the user before any dispatch"), "reject 才回用户重新授权");
    });
    it("team owner: 计划含 commit 时可 staging + snap 本地提交，但不得直接编辑或 push", () => {
        const result = assembleTeamOwner();
        assert.ok(result.includes("<role_commit_boundary>"), "team 会话注入角色提交边界");
        assert.ok(result.includes("Commit boundary — you stage and commit, you never write:"));
        assert.ok(result.includes(OWNER_CAN_STAGE), "可按已审范围显式 staging");
        assert.ok(result.includes("local commit through the snap skill"), "本地提交走 snap");
        assert.ok(result.includes("the approved plan or the user asked for a commit"), "仅计划含 commit 时才提交");
        assert.ok(result.includes("report it as 待提交"), "计划无 commit 只汇报待提交");
        assert.ok(result.includes("Never push"), "永不 push");
        assert.ok(result.includes("no edit/write tools"), "owner 仍不得直接编辑项目文件");
        assert.ok(result.includes("no shell redirection/heredocs/scripts into project files"), "不得用脚本写项目文件");
        // 回归：初版绝对禁令「no git commits」正是与全局文案冲突的根因
        assert.equal(result.includes("no git commits"), false, "绝对禁提交已退役");
    });
    it("team role(worker): 无提交权，读不到 owner 的授权边界与提交权", () => {
        const result = assembleAs("worker");
        assert.ok(result.includes('team mode="worker"'), "注入 worker 角色段");
        assert.ok(result.includes("Never run git commit"), "worker 自身写明无提交权");
        assert.ok(result.includes("Only the team owner or the human commits"), "全局提交边界一致");
        assert.ok(!result.includes(GATE_TITLE), "不继承 owner 授权边界");
        assert.ok(!result.includes("开始吗?"), "无 owner 放行询问");
        assert.ok(!result.includes(OWNER_CAN_STAGE), "无 owner staging 权限");
    });
    it("team role(reviewer): 只读复审无提交权，同样不继承 owner 授权边界", () => {
        const result = assembleAs("reviewer");
        assert.ok(result.includes('team mode="reviewer"'), "注入 reviewer 角色段");
        assert.ok(result.includes("READ-ONLY review"), "reviewer 只读");
        assert.ok(result.includes("Never run git commit"), "reviewer 无提交权");
        assert.ok(!result.includes(GATE_TITLE), "不继承 owner 授权边界");
        assert.ok(!result.includes(OWNER_CAN_STAGE), "无 owner staging 权限");
    });
});
// ── assemble.ts: collectHapilonContext（真实文件系统接线） ────────────
describe("buildVisionDelegationSection", () => {
    it("模型 input 含 image：一句直接 read 读图的引导，不提派发", () => {
        const result = buildVisionDelegationSection({ input: ["text", "image"] });
        assert.ok(result.startsWith("<vision_delegation>"));
        assert.ok(result.includes("reads images itself"));
        assert.equal(result.includes("vision sub-agent (multimodal"), false);
    });
    it("模型不能读图或缺省：保留 vision 子代理派发纪律", () => {
        for (const model of [undefined, { input: ["text"] }]) {
            const result = buildVisionDelegationSection(model);
            assert.ok(result.includes("Prefer dispatching image/screenshot analysis to the vision sub-agent"), `model=${JSON.stringify(model)}`);
        }
    });
    it("assembleSystemPrompt 按 opts.model 分叉", () => {
        const base = { toolSnippets: {}, cwd: "/test", hapilonMd: [], hapilonRules: [] };
        assert.ok(assembleSystemPrompt({ ...base, model: { input: ["text", "image"] } }).includes("reads images itself"));
        assert.ok(assembleSystemPrompt(base).includes("Prefer dispatching image/screenshot analysis"));
    });
});
describe("collectHapilonContext", () => {
    let tmpHome;
    let projectDir;
    before(() => {
        // 模拟 home 目录树：<home>/project/sub 为工作目录
        tmpHome = mkdtempSync(join(tmpdir(), "hapilon-ctx-"));
        projectDir = join(tmpHome, "project");
        mkdirSync(join(tmpHome, ".hapilon", "agents", "rules"), { recursive: true });
        mkdirSync(join(projectDir, ".hapilon", "agents", "rules"), { recursive: true });
        writeFileSync(join(tmpHome, ".hapilon", "HAPILON.md"), "# global md");
        writeFileSync(join(projectDir, ".hapilon", "HAPILON.md"), "# project md");
        writeFileSync(join(tmpHome, ".hapilon", "agents", "rules", "g.md"), "global rule");
        writeFileSync(join(projectDir, ".hapilon", "agents", "rules", "p.md"), "project rule");
    });
    after(() => {
        rmSync(tmpHome, { recursive: true, force: true });
    });
    it("正常路径: 收集 HAPILON.md 与 rules，全局在前项目在后", () => {
        const { hapilonMd, hapilonRules } = collectHapilonContext(projectDir, tmpHome, join(tmpHome, ".hapilon"));
        assert.equal(hapilonMd.length, 2, "两层 HAPILON.md");
        assert.ok(hapilonMd[0].content.includes("global md"), "全局在前");
        assert.ok(hapilonMd[1].content.includes("project md"), "项目在后");
        const names = hapilonRules.map((r) => r.name).sort();
        assert.deepEqual(names, ["g", "p"], "两层 rules 均被收集");
    });
    it("边界条件: 无任何 .hapilon 时返回空", () => {
        const emptyDir = mkdtempSync(join(tmpdir(), "hapilon-empty-"));
        try {
            // globalBase 也指向空目录：缺省会读真机 ~/.hapilon-dev 的全局层，rules 非空则断言必红
            const { hapilonMd, hapilonRules } = collectHapilonContext(emptyDir, emptyDir, emptyDir);
            assert.equal(hapilonMd.length, 0);
            assert.equal(hapilonRules.length, 0);
        }
        finally {
            rmSync(emptyDir, { recursive: true, force: true });
        }
    });
    it("正常路径: 项目在 home 之外时全局层仍被收集（挂载卷场景）", () => {
        // 项目目录与 home 目录处于两棵独立目录树
        const outsideProject = mkdtempSync(join(tmpdir(), "hapilon-outside-"));
        try {
            const { hapilonMd } = collectHapilonContext(outsideProject, tmpHome, join(tmpHome, ".hapilon"));
            assert.equal(hapilonMd.length, 1, "全局 HAPILON.md 通过补查被收集");
            assert.ok(hapilonMd[0].content.includes("global md"));
        }
        finally {
            rmSync(outsideProject, { recursive: true, force: true });
        }
    });
});
// ── index.ts: handler 注册与降级路径 ──────────────────────────────────
describe("hplSystemPrompt handler", () => {
    /** 最小 ExtensionAPI stub：捕获 on() 注册的 handler */
    function createStubPi() {
        const handlers = {};
        const pi = {
            on(name, fn) {
                handlers[name] = fn;
            },
        };
        return { handlers, pi };
    }
    it("正常路径: 注册 before_agent_start handler 且返回 XML system prompt", () => {
        const { handlers, pi } = createStubPi();
        hplSystemPrompt(pi);
        assert.ok(handlers["before_agent_start"], "handler 已注册");
        const result = handlers["before_agent_start"]({
            systemPromptOptions: {
                toolSnippets: { read: "Read file contents" },
                selectedTools: ["read"],
                promptGuidelines: [],
                cwd: "/test",
            },
        }, { model: undefined });
        assert.ok(result.systemPrompt, "返回 systemPrompt");
        assert.ok(result.systemPrompt.startsWith("<system_prompt>"), "XML 结构");
        assert.ok(result.systemPrompt.includes("Hapilon"), "含品牌标识");
    });
    it("模型能读图（ctx.model.input 含 image）时 vision 段落改为直接读图引导", () => {
        const { handlers, pi } = createStubPi();
        hplSystemPrompt(pi);
        const result = handlers["before_agent_start"]({ systemPromptOptions: { toolSnippets: {}, cwd: "/test" } }, { model: { input: ["text", "image"] } });
        assert.ok(result.systemPrompt.includes("reads images itself"), "直接读图引导");
        assert.equal(result.systemPrompt.includes("Prefer dispatching"), false, "不再要求派发");
    });
    it("HOME 缺失(Windows cmd/PowerShell)不告警,走 os.homedir 解析", () => {
        const originalHome = process.env.HOME;
        const warnings = [];
        const originalWarn = console.warn;
        console.warn = (...args) => { warnings.push(args.join(" ")); };
        try {
            delete process.env.HOME;
            const { handlers, pi } = createStubPi();
            hplSystemPrompt(pi);
            assert.equal(warnings.filter((w) => w.includes("HOME")).length, 0, `不得再报 HOME 未设置：${JSON.stringify(warnings)}`);
            const result = handlers["before_agent_start"]({ systemPromptOptions: { toolSnippets: {}, cwd: "/test" } }, { model: undefined });
            assert.ok(result.systemPrompt, "HOME 缺失仍能组装 system prompt");
        }
        finally {
            console.warn = originalWarn;
            if (originalHome === undefined)
                delete process.env.HOME;
            else
                process.env.HOME = originalHome;
        }
    });
    it("正常路径: customPrompt 存在时让位返回空对象", () => {
        const { handlers, pi } = createStubPi();
        hplSystemPrompt(pi);
        const result = handlers["before_agent_start"]({
            systemPromptOptions: {
                customPrompt: "user custom prompt",
                toolSnippets: {},
                cwd: "/test",
            },
        });
        assert.deepEqual(result, {}, "customPrompt 时不替换");
    });
    it("异常路径: 组装抛错时降级返回空对象且 console.error 被调用", () => {
        const { handlers, pi } = createStubPi();
        hplSystemPrompt(pi);
        const errors = [];
        const originalError = console.error;
        console.error = (...args) => {
            errors.push(args);
        };
        try {
            // systemPromptOptions 为 undefined → opts.customPrompt 访问抛 TypeError
            const result = handlers["before_agent_start"]({});
            assert.deepEqual(result, {}, "降级返回空对象（Pi 使用原始 prompt）");
            assert.equal(errors.length, 1, "console.error 被调用一次");
            assert.ok(String(errors[0][0]).includes("[hpl-system-prompt]"), "错误日志含扩展标识");
        }
        finally {
            console.error = originalError;
        }
    });
});
