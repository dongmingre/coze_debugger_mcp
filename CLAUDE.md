# CLAUDE.md

你是一个资深 TypeScript / Node.js / Playwright / MCP 工程师。

请在当前目录从零实现一个本地 MCP Server 项目，项目名为 `coze-debug-mcp`。

核心约束：
- 这是本地开发者工具，不是公开云端抓取服务。
- 不要求用户输入 Coze 账号密码。
- 不导出、上传、打印 Cookie、Authorization、access_token、refresh_token、CSRF token 或任何登录凭证。
- 不绕过验证码、2FA、风控、速率限制或平台保护。
- 只自动化用户本机已登录、用户有权限访问的页面。
- 网络请求抓取只能作为辅助证据，不把 Coze 私有接口当成稳定 API。
- 页面结构变化或字段缺失时返回 incomplete_trace，不编造节点日志。
- 原始 DOM、截图、network 证据默认只保存在本地。
- 返回给 AI 的 trace 默认脱敏。
