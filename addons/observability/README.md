# piclaw-addon-observability

OpenTelemetry observability for piclaw — trace errors and agent turns across multiple instances to **Azure Application Insights** (with Live Metrics Stream) and **local Graphite**.

Requires Piclaw `>=2.0.0`.

![Azure App Insights Live Metrics example](./azure-app-insights-live-metrics.jpg)

The native runtime supplies the public SDK telemetry context exported by this add-on. The SDK owns task/submission spans and metrics; this add-on adapts them to OpenTelemetry. Legacy structured-log hosts retain the existing log-sink bridge. Core does not import Azure Monitor or OpenTelemetry internals.

The add-on keeps **one telemetry/exporter runtime per Piclaw process** and multiplexes all chat/session activity through shared tracer state keyed by `chatJid`, `turnId`, and `sessionLeafId`. A single session shutting down does not tear down telemetry for other active sessions.

## Setup

### 1. Install

Open **Settings → Add-Ons** and install **observability** from the catalog. On a native Core release with source-pinned add-ons, use the version approved by that Core release. Version0.1.25 requires its coordinated Core source-profile update; do not hot-upgrade a running Core pinned to0.1.24.

### 2. Configure via Settings → Observability

The pane loads/saves non-secret settings through the direct backend add-on config API (`/agent/addons/api/observability/config`). The connection string can be pasted directly into the settings pane — it is saved to the keychain automatically as `azure/appinsights-connection-string`. Changes are applied live to the process-wide telemetry runtime.

![Observability settings pane on the microVM test instance](./assets/settings-pane-microvm.png)

| Field | Type | Default | Description |
|---|---|---|---|
| **Enabled** | checkbox | off | Master switch |
| **Instance name** | text | `hostname()` | Identifies this instance in App Insights (`cloud_RoleInstance`). Set to e.g. `smith`, `relay`, `orangepi`. |
| **App Insights enabled** | checkbox | on | Sub-toggle for the Azure backend |
| **Connection string** | password | — | Paste the App Insights connection string directly. Saved to keychain as `azure/appinsights-connection-string`. |
| **Live Metrics Stream** | checkbox | on | Real-time telemetry in the Azure portal ([QuickPulse](https://learn.microsoft.com/en-us/azure/azure-monitor/app/live-stream)) |
| **Standard metrics** | checkbox | on | OTel standard metrics collection (CPU, memory, request rate) |
| **Sampling ratio** | number | 1 | 0–1. 1 = send all traces. 0.5 = sample 50%. |
| **Graphite enabled** | checkbox | off | Sub-toggle for Carbon plaintext push |
| **Host** | text | — | Graphite/Carbon receiver host, e.g. `192.168.1.250` |
| **Port** | number | 2003 | Carbon plaintext port |
| **Metric prefix** | fixed | `piclaw` | Root prefix for all Graphite metric paths |
| **Export usage and compaction telemetry** | checkbox | off | Export local `token_usage` aggregates plus bounded compaction timing/outcome metrics by instance and model. Requires Graphite enabled. |
| **Export interval** | number | 15 min | Durable usage/compaction export cadence (1–60 minutes). |
| **Graphite render URL** | text | — | Optional endpoint used by the bundled `usage-telemetry-chart` SVG helper. |

## Storage model

| What | Where |
|---|---|
| App Insights connection string | **Keychain** — entry `azure/appinsights-connection-string`. Entered directly in the settings pane. |
| All other settings | **Runtime database** — extension KV store (SQLite, global scope, extension ID `observability`) |
| App Insights actor/session identity | **Derived on the backend** from Piclaw log records (`chatJid`, `sessionLeafId`, `turnId`) |

No configuration files are written. Usage/compaction export durably queues observations before Carbon delivery; failed deliveries remain in bounded spools beside the messages database (`usage-telemetry/` and `compaction-telemetry/`). Each spool is limited to7days or10MB. Usage advances by monotonically committed row ID in batches of at most2,000rows; event timestamps remain metadata, so a slow request arriving after a newer request is not silently skipped. Database rows are read-only and are never repaired or replayed by the exporter.

Usage/compaction database collection, spool IO and Carbon delivery run in a package-local worker job. The existing timer admits at most one job; shutdown joins its pending export and worker closure. The worker closes each database before network IO, and errors retain the existing spool/checkpoint semantics. Both collectors reuse the same bounded spool and Carbon primitives; no second timer, execution queue or telemetry ledger is introduced.

### 3. Deploy to other instances

Each piclaw instance needs:
- The addon installed
- The same keychain entry with the App Insights connection string
- `instance_name` set to a unique value in Settings → Observability

---

## Native runtime and dependency contract

Version0.1.25 retains Azure Monitor1.21.0, OpenTelemetry API1.9.1 and Resources2.12.1, with a frozen qualification graph in this repository. Azure Monitor's SDK2.x components require API below1.10; mixing Resources3.x/API1.10 with that SDK violates its peer contract.

The native adapter exports content-free `pi.durable.submit` and `pi.durable.phase` spans, SDK metrics, parent/link correlation and opaque trace-parent propagation. It does not forward prompts, responses, tool arguments, reasoning/signatures or raw exception messages. Exporter failures cannot fail or replay an SDK callback. Native shutdown drains observer work only after SDK execution has closed.

Legacy `model.call`/`tool.call` logs retain their existing bridge. The JSON-only model-transport boundary still does not forward private SDK telemetry callbacks across dependency islands. The host transport receives a separate, qualified host-owned context for its SDK request spans; private task and host request trace roots remain distinct. Native phase duration is not provider TTFT; detailed legacy model-speed fields are exported only when their original records exist. Canonical token/cost telemetry remains in the durable usage exporter, including unknown provenance/currency and supplied zero.

Settings acknowledgements distinguish saved configuration from backend activation. Inactive requested backends produce a persistent warning, and failed startup is not cached as applied. The model prompt reports actual active tracing rather than merely the saved Enabled checkbox. Invalid booleans, ports, sampling ratios and export intervals are rejected before writes.

Compaction counts are coalesced within an export batch so Carbon's path/timestamp resolution cannot overwrite attempts, provider requests or timeout counts. Other measurements remain last-observation gauges for matching dimensions in that batch.

The telemetry Worker is bundled with its collector modules. The add-on imports that bundle as text, so compiled Piclaw includes it in the module cache without needing a separate Worker file. After changing either collector or the Worker entrypoint, rebuild it with the repository's pinned Bun: `bun addons/observability/build-worker.ts`.

## Architecture

<svg viewBox="0 0 680 260" xmlns="http://www.w3.org/2000/svg" style="max-width:680px;width:100%;height:auto;font-family:system-ui,sans-serif;font-size:13px">
  <defs>
    <marker id="ah" markerWidth="8" markerHeight="6" refX="8" refY="3" orient="auto"><path d="M0,0 L8,3 L0,6" fill="#2563eb"/></marker>
  </defs>
  <!-- Instances -->
  <rect x="10" y="10" width="140" height="150" rx="8" fill="#f0f4ff" stroke="#2563eb" stroke-width="1.5"/>
  <text x="80" y="32" text-anchor="middle" font-weight="700" fill="#0f1c2e">Instances</text>
  <text x="80" y="54" text-anchor="middle" fill="#555" font-size="12">smith (LXC)</text>
  <text x="80" y="72" text-anchor="middle" fill="#555" font-size="12">relay (Docker)</text>
  <text x="80" y="90" text-anchor="middle" fill="#555" font-size="12">orangepi (host)</text>
  <text x="80" y="108" text-anchor="middle" fill="#555" font-size="12">sandbox (Docker)</text>
  <text x="80" y="126" text-anchor="middle" fill="#555" font-size="12">microvm (systemd)</text>
  <!-- App Insights -->
  <rect x="280" y="10" width="260" height="150" rx="8" fill="#eff6ff" stroke="#2563eb" stroke-width="1.5"/>
  <text x="410" y="32" text-anchor="middle" font-weight="700" fill="#1e3a5f">Azure Application Insights</text>
  <text x="410" y="56" text-anchor="middle" fill="#555" font-size="11">Failures blade — errors by instance</text>
  <text x="410" y="74" text-anchor="middle" fill="#555" font-size="11">Application Map — topology</text>
  <text x="410" y="92" text-anchor="middle" fill="#555" font-size="11">Transaction Search — per-turn traces</text>
  <text x="410" y="110" text-anchor="middle" fill="#555" font-size="11">Live Metrics — real-time stream</text>
  <!-- Arrow instances → App Insights -->
  <line x1="150" y1="85" x2="275" y2="85" stroke="#2563eb" stroke-width="2" marker-end="url(#ah)"/>
  <text x="212" y="78" text-anchor="middle" fill="#2563eb" font-size="10" font-weight="600">Azure Monitor exporter</text>
  <!-- Graphite -->
  <rect x="280" y="190" width="200" height="50" rx="8" fill="#f0fdf4" stroke="#16a34a" stroke-width="1.5"/>
  <text x="380" y="220" text-anchor="middle" font-weight="600" fill="#166534">Graphite :2003</text>
  <!-- Arrow instances → Graphite -->
  <line x1="120" y1="160" x2="275" y2="215" stroke="#16a34a" stroke-width="1.5" stroke-dasharray="6 3" marker-end="url(#ah)"/>
  <text x="180" y="200" text-anchor="middle" fill="#16a34a" font-size="10" font-weight="600">Carbon plaintext</text>
</svg>

---

## How it works

The addon uses piclaw's **log-sink contract** — a generic API that any addon can use. Server-side spans are derived from runtime records. The add-on does not install browser telemetry, wrap `fetch`, wrap `EventSource`, or load the browser Application Insights SDK.

Server side:

```
runtime                              addon
───────                              ─────
log.info("Prompting session", {
  operation: "run_agent.prompt",     ──►  sink receives record
  chatJid: "web:default",                 creates Span "agent.turn"
  model: "azure-openai/gpt-5-4",         stores in inflightTurns map
})

  ... model runs, tools fire ...

log.info("Tool execution ended", {
  operation: "tool.call.end",        ──►  sink receives record
  chatJid: "web:default",                 creates child Span "tool.call"
  toolName: "bash",                       pushes Graphite metric
  durationMs: 320,
})

log.info("Agent run completed", {
  operation: "run_agent.complete",   ──►  sink receives record
  chatJid: "web:default",                 finds inflight span
  durationMs: 4523,                       ends span → App Insights
})                                        pushes Graphite metrics
```

If the addon isn't installed, no sink is registered and there is zero overhead.

See the [runtime observability docs](https://github.com/rcarmo/piclaw/blob/main/docs/observability.md) for the full log-sink API and operation reference.

---

## Instance identity

| OTel Resource attribute | App Insights field | Value |
|---|---|---|
| `service.name` | `cloud_RoleName` | `piclaw` |
| `service.instance.id` | `cloud_RoleInstance` | config `instance_name` (or hostname) |
| `host.name` | — | always OS `hostname()` |
| `deployment.environment` | custom dimension | auto-detected: `docker` / `lxc` / `host-native` |
| `service.version` | — | piclaw package version |

---

## Application Insights user/session model

The goal is to make the standard Application Insights UX behave as if Piclaw were a normal web application, while still deriving all telemetry from backend runtime events.

| App Insights concept | Piclaw source | OTel/App Insights fields emitted |
|---|---|---|
| User | Chat/agent actor | `enduser.id = chatJid`, `enduser.pseudo.id = chatJid`, `piclaw.chat_jid`, `piclaw.actor.id` |
| Authenticated user | Same stable actor identity | Azure Monitor maps `enduser.id` to `ai.user.authUserId`; `ai.user.authUserId` is also kept as a custom dimension |
| User ID | Same stable actor identity | Azure Monitor maps `enduser.pseudo.id` to `ai.user.id`; `ai.user.id` is also kept as a custom dimension |
| Session | Piclaw runtime session/fork | `session.id`, `ai.session.id`, `piclaw.session.id`; value is `sessionLeafId` when available, otherwise `chatJid` |
| Operation / transaction | One agent turn | `piclaw.turn_id`; child model/tool spans share the same trace/operation |
| Request | User-visible agent turn | `agent.turn` SERVER span, request-style attributes (`http.route=/agent/turn`) |
| Dependency | Work performed by the turn | `model.call` and `tool.call` CLIENT/dependency spans; `provider.error` is an error span |
| Metrics | Spend and performance | token dimensions on `model.call`, duration/count metrics in Graphite, standard Azure Monitor metrics when enabled |

### Why these fields

Azure Monitor's OpenTelemetry exporter maps:

| OTel attribute | App Insights field |
|---|---|
| `enduser.id` | `ai.user.authUserId` |
| `enduser.pseudo.id` | `ai.user.id` |

The exporter does not currently map `session.id` into the App Insights session tag for spans, so the add-on emits both standard (`session.id`) and App Insights-style (`ai.session.id`) attributes as queryable dimensions. This keeps the data available in Transaction Search/KQL and gives us a single place to add a custom exporter/processor later if needed.

### Backend-only interaction principle

Browser telemetry is intentionally absent. The web entry only registers the Settings pane. Front-end actions should be represented by backend log records and then mapped by this add-on into synthetic App Insights requests/events/spans. This keeps telemetry consistent across web, mobile, WhatsApp, scheduled tasks, and other channels.

---

## Data sent

### Log operation → Span / Metric mapping

| Log operation | OTel Span | Graphite metric |
|---|---|---|
| `run_agent.prompt` → `run_agent.complete` | `agent.turn` (**request-style** span; paired by `turnId`, fallback `chatJid`) | `agent.turn.count`, `agent.turn.duration_ms`, `agent.turn.success` |
| `run_agent.prompt` → `run_agent` (error) | `agent.turn` (**request-style** span; ERROR + exception) | `agent.turn.count`, `agent.turn.error` |
| `run_agent.no_terminal_reply` | `agent.turn` (**request-style** span; ERROR) | `agent.turn.error` |
| `model.call.start` → `model.response.end` | `model.call` (**dependency-style** child span of `agent.turn`) with latency, generation, usage and throughput dimensions | legacy `model.call.*` plus provider/model-dimensional `model.<provider>.<model>.*` |
| `run_agent.attempt_failed` | `provider.error` (exception) | `recovery.attempts`, `provider.error.<classifier>` |
| `tool.call.start/end` | `tool.call` (**dependency-style** child span of `agent.turn`) | `tool.<name>.count`, `tool.<name>.duration_ms` |
| `dream.complete` | `dream` | `dream.duration_ms` |
| `compaction.telemetry` | `compaction` | durable `<instance>.compaction.<provider>.<model>.<method>.<execution>.<trigger>.<outcome>.<timeout-stage>.*` metrics |
| `get_or_create.create_main_session` | — | `session.created` |
| `evict_idle.*` | — | `session.evicted` |
| Any warn/error with `operation` | `log.warn` / `log.error` | — |

### Backend-synthesized interaction events planned next

These interactions should be emitted by the backend as structured log records and then mapped here into App Insights request/event-style spans:

| Interaction | Backend source | Suggested App Insights item | Identity/session |
|---|---|---|---|
| User sends a message | `handle_agent_message` accepted payload | `agent.message.sent` | `chatJid`, `sessionLeafId` when known |
| Message queued as follow-up | queue/follow-up backend path | `agent.followup.queued` | `chatJid`, active `turnId` when known |
| Queued follow-up consumed | follow-up materialization path | `agent.followup.consumed` | `chatJid`, next `turnId` |
| Queued follow-up removed | queue remove backend handler | `agent.followup.removed` | `chatJid` |
| Steering message queued | steer backend path | `agent.steer.queued` | `chatJid`, active `turnId` when known |
| Model changed | backend model command path | `agent.model.changed` | `chatJid` |
| UI command handled | backend command handlers | `agent.ui.command` | `chatJid` |

### Span schemas

#### agent.turn (successful)

```json
{
  "name": "agent.turn",
  "kind": "SERVER",
  "status": { "code": "OK" },
  "duration": "4523ms",
  "attributes": {
    "piclaw.chat_jid": "web:default:branch:0f3858079ad7",
    "piclaw.actor.kind": "chat_jid",
    "piclaw.actor.id": "web:default:branch:0f3858079ad7",
    "enduser.id": "web:default:branch:0f3858079ad7",
    "enduser.pseudo.id": "web:default:branch:0f3858079ad7",
    "session.id": "session-leaf-123",
    "ai.session.id": "session-leaf-123",
    "piclaw.instance": "smith",
    "piclaw.model": "azure-openai/gpt-5-4",
    "piclaw.turn.status": "success",
    "piclaw.turn.duration_ms": 4523,
    "piclaw.turn.output_chars": 1280
  }
}
```

#### agent.turn (error)

```json
{
  "name": "agent.turn",
  "status": { "code": "ERROR", "message": "Prompt completed without emitting an assistant reply..." },
  "duration": "8912ms",
  "attributes": {
    "piclaw.chat_jid": "web:default:branch:0f3858079ad7",
    "enduser.id": "web:default:branch:0f3858079ad7",
    "enduser.pseudo.id": "web:default:branch:0f3858079ad7",
    "session.id": "session-leaf-123",
    "piclaw.instance": "smith",
    "piclaw.model": "azure-openai/gpt-5-4",
    "piclaw.turn.status": "error"
  },
  "events": [
    {
      "name": "exception",
      "attributes": {
        "exception.type": "Error",
        "exception.message": "Prompt completed without emitting an assistant reply before finalization..."
      }
    }
  ]
}
```

#### model.call

```json
{
  "name": "model.call",
  "kind": "CLIENT",
  "status": { "code": "OK" },
  "duration": "1280ms",
  "attributes": {
    "piclaw.chat_jid": "web:default",
    "piclaw.turn_id": "turn_abcd1234",
    "piclaw.model": "azure-openai/gpt-5-4",
    "piclaw.model.sequence": 2,
    "piclaw.model.call_duration_ms": 1680,
    "piclaw.model.response_duration_ms": 1280,
    "piclaw.model.response_start_latency_ms": 400,
    "piclaw.model.time_to_first_output_ms": 520,
    "piclaw.model.time_to_first_text_ms": 840,
    "piclaw.model.generation_duration_ms": 720,
    "piclaw.model.text_generation_duration_ms": 400,
    "piclaw.model.output_tokens_per_second": 50,
    "piclaw.model.non_reasoning_output_tokens_per_second": 45,
    "piclaw.model.stop_reason": "toolUse",
    "piclaw.model.duration_ms": 1280
  }
}
```

#### tool.call

```json
{
  "name": "tool.call",
  "status": { "code": "OK" },
  "duration": "320ms",
  "attributes": {
    "piclaw.chat_jid": "web:default",
    "piclaw.instance": "smith",
    "piclaw.tool.name": "bash",
    "piclaw.tool.duration_ms": 320
  }
}
```

#### provider.error

```json
{
  "name": "provider.error",
  "status": { "code": "ERROR", "message": "429 Too Many Requests" },
  "attributes": {
    "piclaw.chat_jid": "web:default",
    "piclaw.instance": "relay",
    "piclaw.error.classifier": "rate_limit"
  },
  "events": [
    { "name": "exception", "attributes": { "exception.message": "429 Too Many Requests" } }
  ]
}
```

### Model speed telemetry

Piclaw emits one `model.call.start` and one `model.response.end` record for each provider call, including calls resumed after tool results. The add-on uses those records for the `model.call` span and exports provider/model-dimensional Graphite metrics.

| Measurement | Definition |
|---|---|
| Call duration | Model-call start through assistant completion; includes context conversion, auth, request dispatch and provider work |
| Response duration | Provider stream start through assistant completion |
| Response-start latency | Model-call start through provider stream start |
| First observed output | Model-call start through the first non-empty thinking/text/tool-call delta, or a tool-call start when no argument delta has arrived |
| First visible text | Model-call start through the first non-empty text delta |
| Generation duration | First-to-last observed output interval |
| Text generation duration | First-to-last non-empty text interval |
| Reported output tokens/s | Provider-reported output tokens divided by response duration; output may include reasoning tokens |
| Non-reasoning output tokens/s | `(output - reasoning)` divided by response duration; emitted only when the provider reports a reasoning-token subset |

These are client-observed measurements. A provider that keeps reasoning encrypted or hidden cannot expose its true first internally generated token, so `first_output_ms` is not a universal server-side TTFT measurement. Zero-duration and missing-usage samples omit rates instead of emitting infinity or fabricated values.

Piclaw versions without `model.call.start` and the detailed `model.response.end` timing fields retain legacy `model.call.duration_ms` telemetry. Detailed latency, generation and provider/model speed metrics appear after the core timing contract is available.

### Compaction telemetry

Piclaw persists one bounded `compaction_telemetry` row per physical compaction generation. Joined callers do not create duplicate rows. The add-on converts live `compaction.telemetry` records to OTel spans and polls the durable table for restart-safe Graphite delivery.

Fields are limited to canonical provider/model, method, execution, trigger, terminal outcome, timeout stage, durations, request/chunk counts, and settlement status. Prompts, summaries, chat identifiers, provider URLs, headers, credentials, and raw error text are never exported.

Duration metrics use milliseconds. For one provider request, deterministic and provider-generation phases are derived from exact request/first-output/last-output timestamps. Multi-request progressive runs leave ambiguous phase durations absent rather than inventing precision.

### Graphite metric paths

```
# Agent turns
piclaw.smith.agent.turn.count 1 1745828400
piclaw.smith.agent.turn.duration_ms 4523 1745828400

# Model speed (provider/model dimensional)
piclaw.smith.model.github-copilot.gpt-5_6-sol.call.count 1 1745828400
piclaw.smith.model.github-copilot.gpt-5_6-sol.duration.call_ms 1680 1745828400
piclaw.smith.model.github-copilot.gpt-5_6-sol.duration.response_ms 1280 1745828400
piclaw.smith.model.github-copilot.gpt-5_6-sol.latency.first_output_ms 520 1745828400
piclaw.smith.model.github-copilot.gpt-5_6-sol.latency.first_text_ms 840 1745828400
piclaw.smith.model.github-copilot.gpt-5_6-sol.throughput.output_tokens_per_second 50 1745828400
piclaw.smith.model.github-copilot.gpt-5_6-sol.throughput.non_reasoning_output_tokens_per_second 45 1745828400
piclaw.smith.agent.turn.success 1 1745828400

# Tool calls
piclaw.smith.tool.bash.count 1 1745828400
piclaw.smith.tool.bash.duration_ms 320 1745828400

# Recovery
piclaw.smith.recovery.attempts 2 1745828400
piclaw.smith.provider.error.rate_limit 1 1745828400

# Session lifecycle
piclaw.smith.session.created 1 1745828400
piclaw.smith.session.evicted 1 1745828400

# Dream
piclaw.smith.dream.duration_ms 45000 1745828400

# Durable usage (provider/model/metric)
piclaw.smith.usage.github-copilot.gpt_5_6_sol.tokens.total 48000 1745828400
# USD API-equivalent known subtotal; may contain partial valuations
piclaw.smith.usage.github-copilot.gpt_5_6_sol.cost.api_equivalent_usd.known_subtotal 0.24 1745828400
piclaw.smith.usage.github-copilot.gpt_5_6_sol.cost.api_equivalent_usd.partial_rows 1 1745828400
# Latest supplied provider-native amount in this batch; currency unknown
piclaw.smith.usage.github-copilot.gpt_5_6_sol.cost.provider_reported.currency_unknown.latest_known_amount 0 1745828400

# Compaction (provider/model/method/execution/trigger/outcome/timeout-stage)
piclaw.smith.compaction.local.fast-summary.selective.single_pass.manual.success.none.attempt.count 1 1745828400
piclaw.smith.compaction.local.fast-summary.selective.single_pass.manual.success.none.input.tokens 48000 1745828400
piclaw.smith.compaction.local.fast-summary.selective.single_pass.manual.success.none.duration.ttft_ms 700 1745828400
piclaw.smith.compaction.local.fast-summary.selective.single_pass.manual.success.none.duration.total_ms 1200 1745828400
```

Queryable as:

```
piclaw.*.agent.turn.error          # errors across all instances
piclaw.smith.tool.*.duration_ms    # all tool durations on smith
piclaw.relay.provider.error.*      # all provider errors on relay
piclaw.*.model.*.*.throughput.output_tokens_per_second  # reported output throughput by provider/model
piclaw.*.model.*.*.latency.first_text_ms                # visible-text latency by provider/model
piclaw.*.usage.*.*.tokens.total    # usage across all instances
piclaw.*.compaction.*.*.*.*.*.*.*.duration.ttft_ms  # TTFT across bounded compaction dimensions
```

Version 0.1.14 changed durable metrics from `piclaw.usage.<instance>...` and `piclaw.compaction.<instance>...` to the instance-first paths above. Existing Graphite history stays under the old paths. The exporters rewrite pending local retry-spool entries before sending them, but they do not dual-write or copy historical Graphite data.

### Cost presence and units

- `cost.api_equivalent_usd.known_subtotal` adds only non-negative, explicit USD microdollar valuations. `complete_rows`, `partial_rows` and `unknown_rows` describe their coverage. A partial subtotal omits unpriced categories; it does not establish a complete bill. Explicit documented-free valuations retain zero. Missing or unavailable valuations emit no subtotal.
- `cost.provider_reported.currency_unknown.latest_known_amount` keeps the latest supplied non-negative provider amount in the exported batch, including zero. `latest_known_at` records its source time; `known_rows` and `unknown_rows` preserve presence. Core exposes no currency for this generic native amount. The valuation's `pricing_currency` does not establish its currency. These amounts must not be added across rows or treated as USD.
- Older rows without provenance, or without the newer cost columns, retain `cost_total` as `cost.legacy_unclassified.currency_unknown.latest_stored_amount`, with a `rows` count. A stored zero remains zero; NULL emits no amount. No currency is inferred. The collector reads `token_usage` without financial-policy tables or database writes.
- `cost.estimated_usd` is retired because it mixed provider amounts and catalogue estimates. Already queued points retain their numeric value and timestamp under `cost.legacy_unclassified.currency_unknown.stored_batch_value`. Existing Graphite history and canonical database rows are unchanged. No duplicate old/new cost points are emitted.

The chart accepts only the six token-count metrics and `cost.api_equivalent_usd.known_subtotal`. It rejects provider-native, legacy and old ambiguous costs before querying Graphite. Missing observations leave gaps; dots mark supplied zero. Fractional USD values retain their scale.

### Azure Application Insights views

| Feature | What it shows |
|---|---|
| **Application Map** | All piclaw instances with health and dependency links |
| **Failures blade** | Errors grouped by `cloud_RoleInstance`: smith 2, relay 5, orangepi 1 |
| **Transaction Search** | Individual turn traces with `model.call` and `tool.call` child spans |
| **Live Metrics Stream** | `agent.turn` maps more naturally to Incoming Requests, while `model.call` and `tool.call` map more naturally to outgoing dependency metrics |
| **Users / Sessions** | Backend-derived actor/session fields: `chatJid` maps to App Insights user fields; `sessionLeafId` maps to queryable session dimensions |

> **Important:** the addon now synthesizes telemetry classes intentionally:
> - `agent.turn` → **request-style** span (for Incoming Requests / request rate / request duration)
> - `model.call` and `tool.call` → **dependency-style** spans (for outgoing dependency metrics)
> - `provider.error`, `log.error`, and failed spans → exceptions / failures
>
> Piclaw also stamps a **synthetic result code** onto spans so `resultCode` is no longer `NaN` in App Insights for custom telemetry: `200=info/success`, `300=warn`, `400=error`.

### Kusto queries

Use these in **Azure Application Insights → Logs**.

The piclaw repo also includes companion artifacts:
- `docs/azure/app-insights-agent-kusto-queries.md`
- `docs/azure/app-insights-agent-observability-workbook-template.json`

#### 1) Everything recent for piclaw instances

```kusto
union withsource=table requests, dependencies, traces, exceptions
| extend piclaw_instance = coalesce(tostring(customDimensions["piclaw.instance"]), cloud_RoleInstance)
| where timestamp > ago(30m)
| where cloud_RoleName == "piclaw" or isnotempty(piclaw_instance)
| extend item_name = coalesce(name, operation_Name, message, outerMessage)
| project timestamp, table, piclaw_instance, item_name, success, resultCode, severityLevel, operation_Id
| order by timestamp desc
```

#### 2) Piclaw custom spans (`agent.turn`, `model.call`, `tool.call`, `provider.error`, `dream`, `log.*`)

```kusto
union withsource=table requests, dependencies, traces, exceptions
| extend piclaw_instance = coalesce(tostring(customDimensions["piclaw.instance"]), cloud_RoleInstance)
| extend span_name = coalesce(name, operation_Name, message, outerMessage)
| where timestamp > ago(6h)
| where span_name in ("agent.turn", "model.call", "tool.call", "provider.error", "dream", "log.error", "log.warn")
| project timestamp,
          table,
          piclaw_instance,
          span_name,
          success,
          duration,
          operation_Id,
          chat_jid = tostring(customDimensions["piclaw.chat_jid"]),
          model = tostring(customDimensions["piclaw.model"]),
          tool_name = tostring(customDimensions["piclaw.tool.name"]),
          turn_status = tostring(customDimensions["piclaw.turn.status"]),
          classifier = tostring(customDimensions["piclaw.error.classifier"])
| order by timestamp desc
```

#### 3) Backend-derived users and sessions by chat JID

```kusto
union withsource=table requests, dependencies, traces, exceptions
| where timestamp > ago(24h)
| extend chat_jid = coalesce(user_AuthenticatedId, tostring(customDimensions["piclaw.chat_jid"]))
| extend session_id = coalesce(session_Id, tostring(customDimensions["ai.session.id"]), tostring(customDimensions["session.id"]), tostring(customDimensions["piclaw.session.id"]))
| where isnotempty(chat_jid)
| summarize items = count(), sessions = dcount(session_id), failures = countif(success == false or severityLevel >= 3) by chat_jid
| order by items desc
```

#### 4) Agent-turn throughput and latency by instance

```kusto
requests
| extend piclaw_instance = coalesce(tostring(customDimensions["piclaw.instance"]), cloud_RoleInstance)
| where timestamp > ago(24h)
| where name == "agent.turn"
| extend duration_ms = todouble(duration / 1ms)
| summarize turns = count(),
            errors = countif(success == false or tostring(customDimensions["piclaw.turn.status"]) == "error"),
            p50_ms = percentile(duration_ms, 50),
            p95_ms = percentile(duration_ms, 95),
            p99_ms = percentile(duration_ms, 99)
  by piclaw_instance
| order by turns desc
```

#### 5) Tool-call latency by tool name

```kusto
dependencies
| extend piclaw_instance = coalesce(tostring(customDimensions["piclaw.instance"]), cloud_RoleInstance)
| where timestamp > ago(24h)
| where name == "tool.call"
| extend duration_ms = todouble(duration / 1ms)
| summarize calls = count(),
            errors = countif(success == false),
            p50_ms = percentile(duration_ms, 50),
            p95_ms = percentile(duration_ms, 95)
  by piclaw_instance, tool_name = tostring(customDimensions["piclaw.tool.name"])
| order by calls desc
```

#### 6) Models by instance

```kusto
requests
| extend piclaw_instance = coalesce(tostring(customDimensions["piclaw.instance"]), cloud_RoleInstance)
| where timestamp > ago(24h)
| where name == "agent.turn"
| extend model = tostring(customDimensions["piclaw.model"])
| where isnotempty(model)
| extend duration_ms = todouble(duration / 1ms)
| summarize turns = count(),
            errors = countif(success == false or tostring(customDimensions["piclaw.turn.status"]) == "error"),
            total_duration_ms = sum(duration_ms),
            p50_ms = percentile(duration_ms, 50),
            p95_ms = percentile(duration_ms, 95)
  by piclaw_instance, model
| order by turns desc
```

#### 7) Providers / provider-error classifiers

```kusto
union withsource=table dependencies, traces, exceptions
| extend piclaw_instance = coalesce(tostring(customDimensions["piclaw.instance"]), cloud_RoleInstance)
| extend span_name = coalesce(name, operation_Name, message, outerMessage)
| extend provider = tostring(customDimensions["piclaw.provider"])
| extend classifier = tostring(customDimensions["piclaw.error.classifier"])
| where timestamp > ago(24h)
| where span_name == "provider.error" or isnotempty(provider) or isnotempty(classifier)
| summarize events = count(),
            failures = countif(success == false or severityLevel >= 3)
  by piclaw_instance, provider, classifier, span_name, table
| order by events desc
```

#### 8) Provider/runtime failures

```kusto
union withsource=table dependencies, traces, exceptions
| extend piclaw_instance = coalesce(tostring(customDimensions["piclaw.instance"]), cloud_RoleInstance)
| extend span_name = coalesce(name, operation_Name, message, outerMessage)
| where timestamp > ago(24h)
| where span_name in ("provider.error", "log.error", "log.warn")
   or success == false
   or severityLevel >= 3
| project timestamp,
          table,
          piclaw_instance,
          span_name,
          severityLevel,
          success,
          operation_Id,
          classifier = tostring(customDimensions["piclaw.error.classifier"]),
          provider = tostring(customDimensions["piclaw.provider"]),
          model = tostring(customDimensions["piclaw.model"]),
          message,
          outerMessage,
          problemId,
          type
| order by timestamp desc
```

#### 9) Token counters on `model.call` dependency spans

```kusto
dependencies
| extend piclaw_instance = coalesce(tostring(customDimensions["piclaw.instance"]), cloud_RoleInstance)
| where timestamp > ago(24h)
| where name == "model.call"
| extend model = tostring(customDimensions["piclaw.model"])
| extend input_tokens = todouble(customDimensions["piclaw.model.input_tokens"])
| extend output_tokens = todouble(customDimensions["piclaw.model.output_tokens"])
| extend cache_read_tokens = todouble(customDimensions["piclaw.model.cache_read_tokens"])
| extend cache_write_tokens = todouble(customDimensions["piclaw.model.cache_write_tokens"])
| extend total_tokens = todouble(customDimensions["piclaw.model.total_tokens"])
| where isnotnull(input_tokens)
   or isnotnull(output_tokens)
   or isnotnull(cache_read_tokens)
   or isnotnull(cache_write_tokens)
   or isnotnull(total_tokens)
| summarize model_calls = count(),
            input_tokens = sum(input_tokens),
            output_tokens = sum(output_tokens),
            cache_read_tokens = sum(cache_read_tokens),
            cache_write_tokens = sum(cache_write_tokens),
            total_tokens = sum(total_tokens)
  by piclaw_instance, model
| order by total_tokens desc
```

#### 10) Model latency and throughput

```kusto
dependencies
| extend piclaw_instance = coalesce(tostring(customDimensions["piclaw.instance"]), cloud_RoleInstance)
| where timestamp > ago(24h)
| where name == "model.call"
| extend model = tostring(customDimensions["piclaw.model"]),
         first_output_ms = todouble(customDimensions["piclaw.model.time_to_first_output_ms"]),
         first_text_ms = todouble(customDimensions["piclaw.model.time_to_first_text_ms"]),
         output_tps = todouble(customDimensions["piclaw.model.output_tokens_per_second"]),
         non_reasoning_tps = todouble(customDimensions["piclaw.model.non_reasoning_output_tokens_per_second"])
| summarize calls = count(),
            p50_first_output_ms = percentile(first_output_ms, 50),
            p95_first_output_ms = percentile(first_output_ms, 95),
            p50_first_text_ms = percentile(first_text_ms, 50),
            p50_output_tps = percentile(output_tps, 50),
            p50_non_reasoning_tps = percentile(non_reasoning_tps, 50)
  by piclaw_instance, model
| order by calls desc
```

#### 11) One-instance drill-down (`smith`)

```kusto
union withsource=table requests, dependencies, traces, exceptions
| extend piclaw_instance = coalesce(tostring(customDimensions["piclaw.instance"]), cloud_RoleInstance)
| where timestamp > ago(2h)
| where piclaw_instance == "smith"
| extend item_name = coalesce(name, operation_Name, message, outerMessage)
| project timestamp, table, item_name, success, duration, severityLevel, operation_Id
| order by timestamp desc
```

#### 12) If Live Metrics only shows requests, confirm the exporter is still sending custom telemetry

```kusto
union withsource=table requests, dependencies, traces
| extend piclaw_instance = coalesce(tostring(customDimensions["piclaw.instance"]), cloud_RoleInstance)
| extend item_name = coalesce(name, operation_Name, message)
| where timestamp > ago(15m)
| where item_name in ("agent.turn", "tool.call", "provider.error", "dream", "log.error", "log.warn")
| summarize count() by table, item_name, piclaw_instance
| order by count_ desc
```

---

## Dependencies

- `@azure/monitor-opentelemetry` ^1.16 — official Azure Monitor OTel distro (includes Live Metrics)
- `@opentelemetry/api` ^1.9 — OTel trace + context API

## Settings field appearance (0.1.17)

Text-like fields use the host's shared `settings-addon-*` controls and associated
labels, matching core Settings in Classic and Visual without changing save
payloads, defaults or secret handling. A package-local layered stylesheet keeps
older supported hosts readable; host rules take precedence when available.
Native checkboxes and action buttons retain their own control roles.

## Native hosts (0.1.18)

`bindObservabilityConfiguration({ assertCurrent, read, write })` binds the host's
single global configuration key. Release the returned binding when its owner
closes. Revoked reads and writes throw; they do not fall back to defaults.

Call `prepareObservabilityRuntime(assertCurrent)` during owned process startup.
Use `buildObservabilitySystemPrompt()` from the native SDK request hook. Both read
the bound configuration, as do the existing Settings handlers. Registration has
no process effects. Legacy hosts initialise through their real `session_start`.
The host retains static skill discovery from the package metadata.

### Explicit provider-cost currency

When Core supplies `provider_cost_currency` with a provider-reported amount, the collector emits separate `cost.provider_reported.<currency>.total` and `known_rows` metrics for three-letter currency codes (for example `usd` and `eur`). Totals are additive only within that exact currency path. A supplied zero remains a known observation. Older rows without this field, unknown units and unclassified amounts retain the existing `currency_unknown.latest_known_amount`/coverage behaviour and are never summed or relabelled as USD. `pricing_currency` continues to describe API-equivalent valuation, not the provider-native amount. No financial tables are consulted and reporting cannot gate work.
