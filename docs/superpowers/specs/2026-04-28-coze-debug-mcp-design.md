# coze-debug-mcp 设计说明

日期：2026-04-28

## 1. 项目目标

实现一个本地 MCP Server 项目 `coze-debug-mcp`，用于通过用户本机已登录的 Coze 页面执行工作流调试，抓取本地可见证据并归一化为标准 `trace_json`，再基于一条或多条 trace 生成 ChatGPT Skill 草稿。

该项目是**本地开发者工具**，不是云端抓取服务，不依赖用户输入 Coze 账号密码，不导出或打印任何登录凭证。

## 2. 已确认约束

- 当前仓库根目录直接作为项目根目录，不再额外套 `coze-debug-mcp/` 子目录。
- 项目根目录会额外创建一个项目级 `CLAUDE.md`，写入本项目的开发约束与目标说明。
- 登录态方案采用项目自己的持久化 Chromium 目录：`~/.coze-debug-mcp/chrome-profile`。
- 文档、报表模板、错误信息以中文为主。
- 验收目标为工程完整性与真实页面链路平衡：既保证 `pnpm build` / `pnpm test` 可用，也保证真实 Coze 页面链路可跑通一次调试。
- 测试策略同时包含单元测试、样例 evidence 测试和真实 Coze 浏览器测试。
- `pnpm test` 包含真实 Coze 测试；若本机未登录 Coze，则该测试直接失败。
- `pnpm test` 被定义为本地开发机专用验收命令，不保证无头 CI 稳定通过。
- MCP Server 采用长生命周期单例浏览器上下文，启动后尽量复用同一个 persistent context。

## 3. 总体架构

项目采用“证据驱动、降级优先”的架构：

1. **MCP 接口层**
   - `src/index.ts`
   - `src/mcp/server.ts`
   - `src/mcp/tools.ts`
   - `src/mcp/schemas.ts`

   职责：启动 stdio MCP Server、注册 tools、做入参校验、返回 JSON 字符串。

2. **浏览器会话层**
   - `src/browser/launch.ts`
   - `src/browser/session.ts`
   - `src/browser/selectors.ts`

   职责：启动和复用 `chromium.launchPersistentContext`，管理 `~/.coze-debug-mcp/chrome-profile`，提供启发式页面选择器。

3. **Coze 运行与抓取层**
   - `src/coze/runner.ts`
   - `src/coze/extractor.ts`
   - `src/coze/dom-capture.ts`
   - `src/coze/network-capture.ts`

   职责：打开 workflow 页面、尝试填写调试参数、触发运行、抓取截图、DOM 摘要、visible text、network 证据和节点详情面板。

4. **trace 处理层**
   - `src/trace/schema.ts`
   - `src/trace/normalizer.ts`
   - `src/trace/sanitizer.ts`
   - `src/trace/store.ts`
   - `src/trace/analyzer.ts`

   职责：定义标准 schema、执行脱敏、合并 raw evidence 生成 trace、保存和读取 trace、生成调试分析报告。

5. **skill 生成层**
   - `src/skill/builder.ts`
   - `src/skill/templates.ts`
   - `src/skill/packager.ts`

   职责：根据一条或多条 trace 生成 Skill 目录和 `skill.zip`。

6. **基础设施层**
   - `src/utils/paths.ts`
   - `src/utils/ids.ts`
   - `src/utils/json.ts`

   职责：跨平台路径处理、稳定 ID 生成、pretty JSON 落盘。

## 4. 项目目录结构

项目根目录采用如下结构：

```text
coze-debug-mcp/
├── package.json
├── tsconfig.json
├── README.md
├── .gitignore
├── src/
│   ├── index.ts
│   ├── mcp/
│   │   ├── server.ts
│   │   ├── tools.ts
│   │   └── schemas.ts
│   ├── browser/
│   │   ├── launch.ts
│   │   ├── session.ts
│   │   └── selectors.ts
│   ├── coze/
│   │   ├── runner.ts
│   │   ├── extractor.ts
│   │   ├── dom-capture.ts
│   │   └── network-capture.ts
│   ├── trace/
│   │   ├── schema.ts
│   │   ├── normalizer.ts
│   │   ├── sanitizer.ts
│   │   ├── store.ts
│   │   └── analyzer.ts
│   ├── skill/
│   │   ├── builder.ts
│   │   ├── templates.ts
│   │   └── packager.ts
│   └── utils/
│       ├── paths.ts
│       ├── ids.ts
│       └── json.ts
├── tests/
│   ├── sanitizer.test.ts
│   ├── normalizer.test.ts
│   ├── analyzer.test.ts
│   └── skill-builder.test.ts
└── examples/
    ├── claude-desktop-config.json
    ├── sample-trace.json
    └── sample-skill-output/
```

## 5. 本地落盘约定

统一使用 `~/.coze-debug-mcp/`：

- `chrome-profile/`：持久化 Chromium 登录态
- `raw/{run_id}/`：一次调试的原始证据
- `traces/{trace_id}.json`：标准 trace
- `skills/{skill_name}/`：Skill 目录
- `skills/{skill_name}.zip`：Skill 压缩包

`raw/{run_id}/` 计划包含：

- `run-meta.json`
- `dom-summary.json`
- `visible_text.txt`
- `node-panels.json`
- `network.jsonl`
- `screenshots/`
- `screenshots/manifest.json`
- `warnings.json`

## 6. MCP Tools 设计

### 6.1 `open_coze`

作用：打开 Coze 首页或指定 URL，检查浏览器是否可用和是否可能已登录。

实现策略：
- 复用或创建 persistent context
- 打开 `https://www.coze.cn/` 或指定 URL
- 通过是否出现登录按钮、头像、工作台入口等元素做登录态猜测
- 只返回 `ok/current_url/logged_in_guess/message`
- 不读取、不输出 Cookie

### 6.2 `run_coze_workflow_debug`

作用：打开 workflow 调试页、尝试填参、执行一次调试并抓取原始证据。

实现策略：
- 先创建 `run_id` 与 `raw/{run_id}/`
- 打开 `workflow_url`
- 等待 `networkidle` 或主要容器出现
- 初始化 network capture
- 若提供 `parameters`，尝试以 pretty JSON 填入 textarea、contenteditable、Monaco 或通用 JSON 输入区域
- 通过“试运行 / 运行 / Run / Debug”等启发式按钮文本触发运行
- 执行期间抓取 screenshot、DOM 摘要、visible text、节点面板
- 结束后汇总摘要并写入 `run-meta.json`
- 若无法稳定识别页面结构，则返回 `incomplete`

### 6.3 `extract_coze_trace`

作用：从 `raw/{run_id}` 读取证据，归一化为标准 trace。

实现策略：
- 读取 `dom.json`、`visible_text.txt`、`network.jsonl`、截图清单、节点面板信息
- 使用 `normalizer.ts` 按证据优先级合并信息
- 不确定字段进入 `missing_fields`
- 结果保存到 `~/.coze-debug-mcp/traces/{trace_id}.json`

### 6.4 `analyze_coze_trace`

作用：分析 trace，输出中文调试报告。

实现策略：
- 读取 trace
- 按 `focus` 执行规则分析
- 输出 markdown 报告、根因候选、失败节点、置信度和建议
- 证据不足时明确说明

### 6.5 `list_coze_traces`

作用：列出最近 trace 摘要。

实现策略：
- 扫描 `traces/` 目录
- 按时间倒序读取最近若干条记录
- 支持按 `workflow_name` 过滤

### 6.6 `get_coze_trace`

作用：读取并返回单条 trace。

### 6.7 `build_coze_debug_skill`

作用：从一条或多条 trace 生成 ChatGPT Skill 草稿并打包成 zip。

实现策略：
- 聚合 trace 中观察到的节点类型、失败模式、页面文本映射、network 字段映射
- 生成 `SKILL.md`、`agents/openai.yaml`、`references/*`、`scripts/*`
- 将 Skill 目录压缩为 `skill.zip`

## 7. trace 规范设计

`src/trace/schema.ts` 将用 TypeScript strict + Zod 定义标准 `trace_json`。

关键规则：
- `schema_version` 固定为 `1.0`
- `source` 固定为 `local_browser`
- `input.redacted` 固定为 `true`
- `span_id` 优先使用 `node_id`，否则使用 `slug(node_title)+order`
- 若 `parent_span_id` 无法确认，则按顺序线性连接，并在 `missing_fields` 加入 `call_tree.parent_span_id`

## 8. 脱敏设计

`src/trace/sanitizer.ts` 提供：
- `sanitizeText`
- `sanitizeObject`
- `sanitizeHeaders`

处理范围：
- 凭证字段：`authorization`、`cookie`、`set-cookie`、`x-csrf-token`、`access_token`、`refresh_token`、`api_key`、`secret`、`password`、`session`
- 文本模式：Bearer token、手机号、邮箱、身份证号
- 超长文本默认截断至 4000 字符
- 替换值统一为 `[REDACTED]`

采用两层防护：
1. raw evidence 落盘前先脱敏
2. trace 归一化时再次脱敏

## 9. 证据提取与归一化策略

### 9.1 network capture

- 监听 request / response
- 只保存 `origin + pathname` 作为 `url_hint`
- query 中的 token 或其它敏感片段不保留
- body 最多保留前 200KB
- JSON 解析失败时保存文本摘要
- 所有 headers 和 body 先脱敏再写入 `network.jsonl`

### 9.2 DOM capture

不保存完整 HTML，只保存结构化摘要：
- 页面标题
- `url_hint`
- 按钮文本列表
- textarea 数量
- editable 区域数量
- 可能的节点名
- 可见错误文本

并保存：
- `visible_text.txt`
- `dom-summary.json`
- 截图清单

### 9.3 节点面板提取

- 尝试识别节点列表
- 逐个点击可能的节点
- 读取详情面板中的“输入 / 输出 / 错误 / 耗时 / 状态”
- 支持中英文关键词
- 若识别不稳定，记录 warning，不中断整个 run

### 9.4 normalizer 优先级

1. network 结构化字段
2. DOM 节点面板字段
3. visible text / DOM summary 的退化信息

若证据冲突：
- 优先 network
- 其次节点面板
- 最后 visible text

若证据不足：
- 写入 `missing_fields`
- 必要时把 run 状态标为 `incomplete`

## 10. 分析器设计

`src/trace/analyzer.ts` 输出中文 markdown 报告，模板为：

- 结论
- 调用树
- 关键证据
- 根因分析
- 修复建议
- 性能观察
- 缺失信息

规则：
- 第一个 `failed` 节点优先作为根因候选
- plugin/api 节点重点检查缺字段、参数类型、错误文本、耗时
- llm 节点重点检查 prompt/input 是否为空、输出是否不符合结构
- condition/router 节点重点检查条件字段存在性与类型
- knowledge 节点重点检查 query 和召回结果
- 性能分析重点找最大 `cost_ms` 节点和慢节点列表
- 所有结论都必须尽可能附 evidence 引用
- 无法确认时明确写“证据不足”或“未能从本次 trace 中确认”

## 11. Skill Builder 设计

生成目录：

```text
{skill_name}/
├── SKILL.md
├── agents/
│   └── openai.yaml
├── references/
│   ├── trace_schema.md
│   ├── diagnosis_playbook.md
│   ├── coze_dom_mapping.md
│   ├── network_event_mapping.md
│   └── output_report_template.md
└── scripts/
    ├── normalize_trace.py
    ├── redact_trace.py
    └── detect_failures.py
```

要求：
- `SKILL.md` 包含使用流程、安全规则、输出格式
- `coze_dom_mapping.md` 中所有映射均标记为 heuristic
- `network_event_mapping.md` 明确标记为 `browser-observed, not official contract`
- `packager.ts` 负责生成 zip

## 12. 测试设计

### 12.1 单元测试

- `sanitizer.test.ts`：验证 token/cookie/authorization/手机号/邮箱 等脱敏
- `normalizer.test.ts`：验证样例 raw evidence 能生成 trace
- `analyzer.test.ts`：验证 failed node 识别与报告生成
- `skill-builder.test.ts`：验证生成 `SKILL.md`、references 和 zip

### 12.2 真实 Coze 浏览器测试

`pnpm test` 中包含真实 Coze 测试，用于验证：
- persistent context 可启动
- 本机已有登录态时能打开 Coze 页面
- 基础抓取链路可以运行
- 如果未登录，则测试直接失败并提示先登录

该测试被定义为本地开发机验收，不保证 CI 稳定通过。

## 13. 交付顺序

按以下 Phase 执行：

1. 创建项目骨架、package.json、tsconfig、基础 MCP server
2. 实现 trace schema、sanitizer、store、ids、paths
3. 实现 browser launch、network capture、dom capture
4. 实现 `run_coze_workflow_debug`、`extract_coze_trace`
5. 实现 normalizer、analyzer
6. 实现 skill builder 和 packager
7. 补 README、examples、tests
8. 运行 `pnpm install`、`pnpm build`、`pnpm test` 并修复错误
9. 输出最终交付说明

## 14. 非目标与边界

以下内容明确不做：
- 不绕过验证码、2FA、风控或平台限制
- 不抓取无权限页面
- 不把私有网络接口当官方 API
- 不保证 Coze 页面改版后选择器仍然有效
- 不输出或打印任何登录凭证

## 15. 实现时的关键工程约束

- TypeScript strict mode
- 尽量不使用 `any`；若必须使用，需局部受限并注明原因
- 路径处理跨平台
- 所有 JSON 落盘使用 pretty print
- tool 错误返回结构化 message，不直接崩溃
- MCP tool 返回内容使用 JSON 字符串，便于客户端消费
- 重要运行日志写 `stderr`
- 日志中禁止写入敏感信息
