import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { CallToolRequestSchema, ListToolsRequestSchema, type CallToolRequest } from "@modelcontextprotocol/sdk/types.js";
import {
  analyzeCozeTraceInputSchema,
  buildCozeDebugSkillInputSchema,
  extractCozeTraceInputSchema,
  getCozeTraceInputSchema,
  listCozeTracesInputSchema,
  openCozeInputSchema,
  runCozeWorkflowDebugInputSchema
} from "./schemas.js";
import {
  analyzeCozeTraceTool,
  buildCozeDebugSkillTool,
  extractCozeTraceTool,
  getCozeTraceTool,
  listCozeTracesTool,
  openCozeTool,
  runCozeWorkflowDebugTool
} from "./tools.js";

export interface McpServerHandle {
  start(): Promise<void>;
}

export async function createMcpServer(): Promise<McpServerHandle> {
  const server = new Server({ name: "coze-debug-mcp", version: "0.1.0" }, { capabilities: { tools: {} } });

  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: [
      { name: "open_coze", inputSchema: toJsonSchema({}) },
      { name: "run_coze_workflow_debug", inputSchema: toJsonSchema({ workflow_url: { type: "string" } }, ["workflow_url"]) },
      { name: "extract_coze_trace", inputSchema: toJsonSchema({ run_id: { type: "string" } }, ["run_id"]) },
      { name: "analyze_coze_trace", inputSchema: toJsonSchema({ trace_id: { type: "string" } }, ["trace_id"]) },
      { name: "list_coze_traces", inputSchema: toJsonSchema({}) },
      { name: "get_coze_trace", inputSchema: toJsonSchema({ trace_id: { type: "string" } }, ["trace_id"]) },
      { name: "build_coze_debug_skill", inputSchema: toJsonSchema({ trace_ids: { type: "array" } }, ["trace_ids"]) }
    ]
  }));

  server.setRequestHandler(CallToolRequestSchema, async (request: CallToolRequest) => {
    const { name, arguments: rawArgs } = request.params;
    const toolHandlers = {
      open_coze: async () => openCozeTool(openCozeInputSchema.parse(rawArgs)),
      run_coze_workflow_debug: async () => runCozeWorkflowDebugTool(runCozeWorkflowDebugInputSchema.parse(rawArgs)),
      extract_coze_trace: async () => extractCozeTraceTool(extractCozeTraceInputSchema.parse(rawArgs)),
      analyze_coze_trace: async () => analyzeCozeTraceTool(analyzeCozeTraceInputSchema.parse(rawArgs)),
      list_coze_traces: async () => listCozeTracesTool(listCozeTracesInputSchema.parse(rawArgs)),
      get_coze_trace: async () => getCozeTraceTool(getCozeTraceInputSchema.parse(rawArgs)),
      build_coze_debug_skill: async () => buildCozeDebugSkillTool(buildCozeDebugSkillInputSchema.parse(rawArgs))
    };

    if (!(name in toolHandlers)) {
      throw new Error(`Unknown tool: ${name}`);
    }

    const result = await toolHandlers[name as keyof typeof toolHandlers]();

    return {
      content: [{ type: "text", text: JSON.stringify(result, null, 2) }]
    };
  });

  return {
    async start(): Promise<void> {
      const transport = new StdioServerTransport();
      await server.connect(transport);
    }
  };
}

function toJsonSchema(properties: Record<string, unknown>, required: string[] = []) {
  return {
    type: "object" as const,
    properties,
    ...(required.length > 0 ? { required } : {})
  };
}
