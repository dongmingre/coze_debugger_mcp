import { createMcpServer } from "./mcp/server.js";

async function main(): Promise<void> {
  const server = await createMcpServer();
  console.error("coze-debug-mcp server initialized");
  await server.start();
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`coze-debug-mcp fatal: ${message}`);
  process.exitCode = 1;
});
