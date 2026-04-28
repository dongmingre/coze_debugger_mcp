import { z } from "zod";

export const nodeTypeSchema = z.enum([
  "start",
  "end",
  "llm",
  "plugin",
  "knowledge",
  "condition",
  "code",
  "workflow",
  "unknown"
]);

export const nodeStatusSchema = z.enum(["success", "failed", "skipped", "running", "unknown"]);
export const runStatusSchema = z.enum(["completed", "failed", "incomplete"]);

export const traceSchema = z.object({
  schema_version: z.literal("1.0"),
  trace_id: z.string(),
  source: z.literal("local_browser"),
  workflow: z.object({
    name: z.string().nullable(),
    url: z.string().url(),
    workflow_id: z.string().nullable(),
    space_id: z.string().nullable()
  }),
  run: z.object({
    run_id: z.string(),
    status: runStatusSchema,
    started_at: z.string(),
    ended_at: z.string().nullable(),
    duration_ms: z.number().nullable()
  }),
  input: z.object({
    summary: z.string().nullable(),
    redacted: z.literal(true)
  }),
  call_tree: z.array(
    z.object({
      span_id: z.string(),
      parent_span_id: z.string().nullable(),
      node_title: z.string(),
      node_type: nodeTypeSchema,
      order: z.number().int().nonnegative()
    })
  ),
  node_logs: z.array(
    z.object({
      span_id: z.string(),
      node_title: z.string(),
      node_type: z.string(),
      status: nodeStatusSchema,
      input_summary: z.string().nullable(),
      output_summary: z.string().nullable(),
      error: z
        .object({
          message: z.string(),
          code: z.string().nullable()
        })
        .nullable(),
      cost_ms: z.number().nullable(),
      evidence_refs: z.array(z.string())
    })
  ),
  final_output_summary: z.string().nullable(),
  diagnostics: z.object({
    failed_node_ids: z.array(z.string()),
    slow_node_ids: z.array(z.string()),
    missing_inputs: z.array(z.string()),
    suspected_root_cause: z.string().nullable()
  }),
  missing_fields: z.array(z.string())
});

export type TraceDocument = z.infer<typeof traceSchema>;
