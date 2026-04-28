import { z } from "zod";

export const openCozeInputSchema = z.object({
  url: z.string().url().optional().default("https://www.coze.cn/"),
  headed: z.boolean().optional().default(true)
});

export const runCozeWorkflowDebugInputSchema = z.object({
  workflow_url: z.string().url(),
  parameters: z.record(z.string(), z.unknown()).optional(),
  headed: z.boolean().optional().default(true),
  capture_network: z.boolean().optional().default(true),
  capture_screenshots: z.boolean().optional().default(true),
  max_wait_ms: z.number().int().positive().optional().default(120000)
});

export const extractCozeTraceInputSchema = z.object({
  run_id: z.string(),
  include_raw_evidence: z.boolean().optional().default(false)
});

export const analyzeCozeTraceInputSchema = z.object({
  trace_id: z.string(),
  focus: z.enum(["all", "root_cause", "performance", "prompt", "plugin", "routing"]).optional().default("all")
});

export const listCozeTracesInputSchema = z.object({
  limit: z.number().int().positive().optional().default(20),
  workflow_name: z.string().optional()
});

export const getCozeTraceInputSchema = z.object({
  trace_id: z.string()
});

export const buildCozeDebugSkillInputSchema = z.object({
  trace_ids: z.array(z.string()).min(1),
  skill_name: z.string().optional().default("coze-workflow-debugger"),
  include_dom_mapping: z.boolean().optional().default(true),
  include_diagnosis_playbook: z.boolean().optional().default(true)
});
