# coze-debug-mcp

## 项目简介

`coze-debug-mcp` 是一个本地 MCP Server，用来通过用户本机已经登录的浏览器会话辅助调试 Coze 工作流。

它提供三类能力：

- 打开 Coze 页面并复用本地持久化浏览器 profile。
- 运行工作流调试、采集脱敏后的本地 trace 证据并生成标准化 `trace.json`。
- 基于 trace 输出调试分析结果，并生成可继续加工的 Skill 草稿。

这个项目默认把浏览器 profile、原始运行证据、trace 文件和 Skill 输出保存在本机目录 `~/.coze-debug-mcp/` 下，不把它当作公开云端抓取服务。

## 安全边界

- 只自动化用户本机已经登录、且用户本身有权限访问的 Coze 页面。
- 不要求用户输入 Coze 账号密码。
- 不导出、上传、打印 Cookie、Authorization、access_token、refresh_token、CSRF token 或其他登录凭证。
- 不绕过验证码、2FA、风控、速率限制或平台保护。
- Coze 页面里的私有网络请求只作为辅助证据，不当作稳定 API 契约。
- 返回给 AI 的 trace 默认脱敏；原始 DOM、截图、network 证据默认只保存在本地。
- 当页面结构变化、字段缺失或抓取证据不足时，产物会保留 `missing_fields` 并可能呈现不完整 trace，而不是编造节点日志。

## 安装

前置要求：

- Node.js 20+
- pnpm

安装依赖：

```bash
pnpm install
```

如果本机尚未准备好 Playwright 对应的 Chromium，可额外执行：

```bash
pnpm exec playwright install chromium
```

## 构建

```bash
pnpm build
```

构建完成后，MCP Server 入口文件为：

- `dist/index.js`

## 测试说明

- `pnpm test` 会运行仓库默认测试集，其中包含真实的 `tests/live-coze.test.ts` 本地 smoke test。
- 这个 live test 会打开有头浏览器，并复用 `~/.coze-debug-mcp/chrome-profile` 下的持久化浏览器 profile。
- 运行该测试前，本机的这个持久化 profile 必须已经存在可用的 Coze 登录态；如果没有现成登录态，`pnpm test` 预期会失败。
- 因此，这个仓库将默认的 `pnpm test` 视为面向本地开发机的验收命令，而不是一个对 CI 友好的纯静态测试套件。
- 如果你只想显式运行这个真实 smoke test，也可以使用 `pnpm test:live`。

## 在 Claude Desktop / Claude Code 中配置 MCP 的示例

先完成构建，再把 MCP server 配置加入你的客户端配置中。示例文件见：

- `examples/claude-desktop-config.json`

示例内容如下：

```json
{
  "mcpServers": {
    "coze-debug-mcp": {
      "command": "node",
      "args": [
        "/ABSOLUTE/PATH/TO/coze-debug-mcp/dist/index.js"
      ]
    }
  }
}
```

说明：

- 将 `/ABSOLUTE/PATH/TO/coze-debug-mcp/dist/index.js` 替换成你的实际绝对路径。
- Claude Desktop 与 Claude Code 都可以复用同一条 stdio MCP server 定义。
- 如果你修改了源码，需重新执行 `pnpm build`，然后重启 MCP 客户端或重新加载配置。

## 首次使用流程

1. 在项目目录执行 `pnpm install`。
2. 执行 `pnpm build` 生成 `dist/index.js`。
3. 把 `examples/claude-desktop-config.json` 中的 server 条目加入你的 MCP 配置。
4. 在 Claude Desktop 或 Claude Code 中连接该 MCP Server。
5. 先调用 `open_coze` 打开 `https://www.coze.cn/`。
6. 如果返回 `logged_in_guess: false`，请直接在打开的持久化浏览器中手动登录一次。
7. 登录成功后，调用 `run_coze_workflow_debug`，传入目标工作流 URL 和调试参数。
8. 使用 `extract_coze_trace` 把本地采集结果转成标准化 trace。
9. 使用 `analyze_coze_trace` 生成根因分析报告；如果需要复用经验，再调用 `build_coze_debug_skill`。

持久化浏览器 profile 默认保存在：

- `~/.coze-debug-mcp/chrome-profile`

本地运行产物默认保存在：

- `~/.coze-debug-mcp/raw/<run_id>/`
- `~/.coze-debug-mcp/traces/<trace_id>.json`
- `~/.coze-debug-mcp/skills/<skill_name>/`

## 工具列表

| 工具名 | 作用 | 关键输入 | 关键输出 |
|---|---|---|---|
| `open_coze` | 打开 Coze 页面并猜测是否已登录 | `url?`、`headed?` | `current_url`、`logged_in_guess` |
| `run_coze_workflow_debug` | 在本地浏览器中尝试填充参数、点击运行并抓取证据 | `workflow_url`、`parameters?`、`capture_network?`、`capture_screenshots?`、`max_wait_ms?` | `run_id`、`trace_id`、`artifacts_dir`、`summary` |
| `extract_coze_trace` | 将本地原始证据标准化为脱敏 trace | `run_id`、`include_raw_evidence?` | `trace_id`、`trace`、`missing_fields` |
| `analyze_coze_trace` | 基于 trace 生成调试报告 | `trace_id`、`focus?` | `report_markdown`、`root_cause`、`recommendations` |
| `list_coze_traces` | 枚举本地已保存 trace | `limit?`、`workflow_name?` | `traces[]` |
| `get_coze_trace` | 读取指定 trace 文件 | `trace_id` | `trace` |
| `build_coze_debug_skill` | 基于一个或多个 trace 生成 Skill 草稿与 zip | `trace_ids[]`、`skill_name?`、`include_dom_mapping?`、`include_diagnosis_playbook?` | `skill_dir`、`skill_zip`、`generated_files` |

## trace_json 示例

完整示例文件见：

- `examples/sample-trace.json`

示例片段：

```json
{
  "schema_version": "1.0",
  "trace_id": "trace_local_sample",
  "source": "local_browser",
  "workflow": {
    "name": "Sample Workflow",
    "url": "https://www.coze.cn/workflow/sample"
  },
  "run": {
    "run_id": "run_local_sample",
    "status": "failed",
    "duration_ms": 3000
  },
  "diagnostics": {
    "failed_node_ids": ["node-1"],
    "suspected_root_cause": "Plugin A 首次失败"
  }
}
```

这个 trace 结构重点表达：

- 工作流基本信息。
- 运行状态与耗时。
- 节点调用树与节点级日志。
- 失败节点、慢节点、缺失输入等诊断结论。
- `missing_fields` 中保留尚未可靠提取到的字段。

## Skill 生成说明

`build_coze_debug_skill` 会读取一个或多个本地 trace，并在 `~/.coze-debug-mcp/skills/` 下生成 Skill 草稿目录与 zip 包。

默认输出通常包括：

- `SKILL.md`
- `agents/openai.yaml`
- `references/trace_schema.md`
- `references/network_event_mapping.md`
- `references/output_report_template.md`
- `scripts/normalize_trace.py`
- `scripts/redact_trace.py`
- `scripts/detect_failures.py`

当你开启对应选项时，还会附带：

- `references/diagnosis_playbook.md`
- `references/coze_dom_mapping.md`

建议把它当作“可继续加工的本地草稿”，在分发或复用前先人工复核内容、命名和边界说明。

## 常见问题

### 1. `open_coze` 返回 `logged_in_guess: false` 怎么办？

先在打开的持久化浏览器窗口里手动登录 Coze，然后再次调用工具。该项目不会代替你输入账号密码，也不会绕过登录保护。

### 2. 为什么 `run_coze_workflow_debug` 没找到运行按钮或参数输入框？

这通常意味着当前页面结构、文案或选择器和工具内置启发式不匹配。优先检查本地运行目录中的这些产物：

- `dom-summary.json`
- `visible_text.txt`
- `node-panels.json`
- `warnings.json`

### 3. 为什么分析结果提示证据不足或 trace 不完整？

当前实现优先保证保守和真实，不会编造缺失的节点日志。当页面只暴露有限 DOM 文本、network 证据缺失，或 Coze 页面结构发生变化时，trace 会通过 `missing_fields` 暴露缺口。

### 4. 需要把原始证据一并返回给 AI 吗？

默认不需要。`extract_coze_trace` 默认返回脱敏后的 trace，原始证据留在本地。如确有需要，可显式使用 `include_raw_evidence: true`，但仍应按最小暴露原则处理。

### 5. 浏览器无法启动怎么办？

先确认：

- 你的本机环境允许启动有头浏览器。
- Playwright 的 Chromium 已安装。
- 本地持久化 profile 目录 `~/.coze-debug-mcp/chrome-profile` 可读写。

## 不支持事项

- 代用户登录、保存或回传账号密码。
- 导出或上传 Cookie、token、Authorization、CSRF 等凭证。
- 绕过验证码、2FA、风控或其他平台保护。
- 把 Coze 私有接口封装成稳定对外 API。
- 构建面向多租户的云端抓取服务。
- 在证据不足时编造节点状态、输入输出或错误原因。
- 远程替用户操作其无权限访问的工作流页面。
