# Coze Trace Extraction Enhancement Design

## Context

The current MCP can open a Coze workflow, trigger a local debug run, and generate a trace file. In the live run for workflow `7633828267021221930`, it found 21 canvas nodes but most node logs had `status: "unknown"` and `cost_ms: null`. The trace schema already supports node status, input summary, output summary, error, and duration. The gap is evidence collection and normalization: the current implementation mainly reads canvas node text and only recognizes network rows that already have a flat `{ node_title, status, input, output, error, cost_ms }` shape.

## Goal

Improve `run_coze_workflow_debug` and `extract_coze_trace` so the generated trace captures real per-node execution details when Coze exposes them locally in the browser session.

The target fields are:

- node title and stable DOM/node id when available
- node status
- input summary
- output summary
- error message/code
- node runtime in milliseconds
- evidence references for every populated field source

If the page or network evidence does not expose these fields, the trace must keep `missing_fields` rather than invent values.

## Non-goals

- Do not request or handle Coze account passwords.
- Do not export, upload, print, or return Cookie, Authorization, token, CSRF, or login credentials.
- Do not bypass CAPTCHA, 2FA, risk controls, rate limits, or platform protection.
- Do not treat Coze private network endpoints as stable public APIs.
- Do not change the public trace schema unless a later requirement demands it.

## Recommended Approach

Use dual-channel evidence collection and merge the evidence conservatively.

1. DOM detail channel: after a run, enumerate workflow canvas nodes, click each node, wait for the detail panel to refresh, and save parsed node detail records to `node-detail-panels.json`.
2. Network evidence channel: keep capturing sanitized network responses, then recursively inspect response bodies for node-like execution records regardless of exact endpoint URL.
3. Normalization: merge network, detail-panel, and canvas evidence into the existing trace schema. Prefer network records for structured execution fields and use DOM details to fill gaps.

## Architecture

### Runner

`run_coze_workflow_debug` remains the lifecycle coordinator:

1. Open the workflow page using the local persistent browser profile.
2. Start network capture.
3. Fill optional debug parameters.
4. Capture a before-run screenshot.
5. Click the run/debug button and optional start-debug button.
6. Wait for execution evidence.
7. Capture visible text, DOM summary, canvas nodes, and detail panels.
8. Stop network capture.
9. Write run metadata and warnings.

The existing `node-panels.json` remains as the canvas-level fallback. The new `node-detail-panels.json` stores richer per-node detail evidence.

### DOM Detail Collector

The collector should:

- discover canvas nodes via `[data-node-id]` first, then existing fallback selectors if needed;
- preserve canvas order using screen position;
- click each node;
- wait briefly for the details area to update;
- collect a bounded amount of visible panel text and relevant DOM attributes;
- parse common Chinese and English labels for input, output, status, error, and duration;
- record warnings per node instead of failing the whole run.

Each detail record should include:

```json
{
  "node_id": "...",
  "node_title": "...",
  "status": "...",
  "input_summary": "...",
  "output_summary": "...",
  "error_message": "...",
  "cost_ms": 1234,
  "panel_text": "...",
  "evidence_ref": "node-detail-panels.json#0"
}
```

The collector should sanitize text before writing it. Raw screenshots and raw DOM remain local artifacts only.

### Network Trace Extractor

Network capture already sanitizes headers and response bodies. The new extractor should operate only on sanitized `network.jsonl` rows.

It should recursively walk parsed response objects and recognize node-like records by shape, not by fixed endpoint URL. Candidate signals include:

- node identity: `node_id`, `nodeId`, `node_key`, `id`, `span_id`
- node name: `node_title`, `nodeName`, `name`, `title`
- status: `status`, `execute_status`, `run_status`, `state`
- input/output: `input`, `inputs`, `input_data`, `output`, `outputs`, `output_data`, `result`
- error: `error`, `err`, `error_info`, `message`, `code`
- duration: `cost_ms`, `duration_ms`, `elapsed_ms`, `time_cost`, `latency`, `cost`
- nested containers: `nodes`, `node_logs`, `logs`, `spans`, `traces`, `execute_result`, `data`

A candidate is accepted when it has at least a node identity or title plus one execution signal such as status, output, error, or duration.

The extractor records evidence refs using the JSONL row and object path, for example `network.jsonl#12.response_body_excerpt_sanitized.data.nodes[3]`.

### Normalizer

`normalizeRawRun` should merge evidence in priority order:

1. network structured node records;
2. detail panel records;
3. canvas node records;
4. visible text fallback.

Merge keys:

1. exact node id/span id when present;
2. normalized node title;
3. order as a last resort.

Field precedence:

- network structured values win over DOM-derived summaries;
- DOM detail values fill null/unknown fields;
- canvas values fill only node title/order and basic labels;
- evidence refs are always appended and deduplicated.

Missing fields should become more precise:

- `node_logs.structured` when no structured network or detail evidence exists;
- `node_logs.cost_ms` when no node has duration;
- `node_logs.status` when all statuses are unknown;
- `node_logs.output_summary` when no outputs are found;
- `call_tree.parent_span_id` when parent-child structure is inferred rather than explicit.

### Security and Privacy

- Continue sanitizing sensitive keys and bearer tokens.
- Continue storing URL hint as origin + path and URL hash instead of full URL with query.
- Do not return raw evidence unless `include_raw_evidence` is explicitly true.
- Do not add logging that prints credentials or full raw network payloads to stdout.
- Keep private network parsing as local evidence processing, not a stable API wrapper.

### Error Handling

- A failed node click records a warning and continues.
- A stale or unchanged detail panel records a warning and keeps canvas evidence.
- Unrecognized network rows are ignored.
- Invalid JSONL rows are skipped with a warning if practical; they should not crash trace extraction.
- Conflicting fields keep the higher-priority source and retain both evidence refs.

## Testing Plan

### Unit Tests

- Network extractor recognizes nested node execution shapes and duration aliases.
- Network extractor rejects unrelated objects without node execution signals.
- Detail panel parser extracts Chinese and English input/output/error/status/duration labels.
- Duration parsing handles milliseconds and seconds.
- Normalizer merges network, detail panel, and canvas evidence with the correct precedence.
- Normalizer emits precise `missing_fields` when evidence is absent.
- Sanitizer continues redacting sensitive fields in newly handled structures.

### Integration-style Tests

- Fake Playwright page test verifies the detail collector clicks each discovered node and writes one detail record per node.
- Existing capture and normalizer tests remain passing.

### Live Verification

Run the MCP against the provided workflow URL after implementation:

```text
https://www.coze.cn/work_flow?space_id=7497063762571837481&workflow_id=7633828267021221930&bot_id=7633828271830368292
```

Verify the generated trace file parses and report:

- trace path
- node count
- failed node count
- count of known statuses
- count of non-null durations
- count of non-null output summaries
- remaining `missing_fields`

## Acceptance Criteria

- The MCP still builds successfully.
- Existing tests pass.
- New tests cover network extraction, detail panel parsing, and merge precedence.
- Running the live workflow produces a valid trace file.
- Compared with the previous live result, trace extraction attempts both DOM detail panels and network shape extraction.
- If Coze exposes per-node status, output, or duration in local evidence, those fields appear in `node_logs`.
- If Coze does not expose them, the trace explicitly reports the missing fields.
