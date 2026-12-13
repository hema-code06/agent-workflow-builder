# 🤖 AI Agent Workflow Builder

**🌐 Live application:** [agent-workflow-builder-six.vercel.app](https://agent-workflow-builder-six.vercel.app/)

**A mini n8n-style platform for chaining AI agent steps into workflows — multi-tenant, role-aware, with a real Gemini LLM, structured JSON output, tool calling, prompt-injection guardrails, RAG over uploaded text, per-step token and latency logging, live run tracking and human approval gates.**

* **As an organization member:** build workflows out of seven step types, upload text for the RAG step, run workflows manually or through a webhook, and watch every step update live with its latency and token usage.
* **As an owner / editor / viewer:** every action is checked against two separate permission layers — org + role scoping in the database, and step-level gating in a custom backend Action handler.

## ✨ Features

### 🔧 Workflows

- Create workflows inside an organization and add steps in order; each step has a type and a JSON `config`.
- Seven step types, all implemented:

| Step type | What it does |
| --- | --- |
| `llm_call` | Calls **Google Gemini** (free tier) with a prompt and the previous step's output. Supports structured JSON output and tool calling, with a timeout, retries, guardrails and token/latency logging — see [LLM calls](#-llm-calls-gemini) |
| `rag_query` | Answers a question **from text uploaded by the organization** (keyword retrieval + Gemini), with cited sources — see [RAG](#-rag-over-uploaded-text) |
| `http_request` | Calls any external `http`/`https` API (method, headers, body); 10-second timeout, internal/loopback addresses blocked |
| `db_write` | Passes along the previous step's result as the data to save (demo: returns what would be persisted) |
| `notify` | Slack/email-style alert, stubbed as a server log |
| `conditional_branch` | Checks whether a field of the previous output (dotted paths such as `json.intent` work) contains a value and records the `if_true` / `if_false` branch |
| `approval_gate` | Pauses the run until an owner or editor approves it, then resumes with the next step |

- Each step receives the previous step's output as its input; `http_request` retries once on failure, `llm_call` / `rag_query` use the retry policy below, and the attempt count is stored on the step run.
- A workflow can contain several approval gates; each pauses and resumes independently without re-running completed steps.
- Organization quota is checked before every run and increased when a run completes.

### 🧠 LLM calls (Gemini)

`llm_call` talks to the Gemini API (`gemini-2.5-flash` by default). The API key lives **only in the server's environment variables**.

```json
{
  "prompt": "Classify this support message.",
  "response_schema": { "type": "object", "properties": { "intent": { "type": "string", "enum": ["refund", "other"] } }, "required": ["intent"] },
  "tools": ["calculator"],
  "timeout_ms": 20000,
  "retries": 2
}
```

| Config key | Meaning |
| --- | --- |
| `prompt` | The task (trusted instructions written by the workflow author) |
| `system` | Optional extra system instructions |
| `include_previous` | `false` to stop the previous step's output being passed in (default `true`) |
| `response_schema` | JSON schema for **structured output**; the reply is validated and returned as `output.json` |
| `tools` | Allow-list of tools the model may call: `calculator`, `get_current_time` |
| `model`, `temperature`, `max_output_tokens` | Gemini model name, temperature (0–2), output limit (up to 4096) |
| `timeout_ms`, `retries` | Per-request timeout (1–60 s, default 20 s) and retries (0–3, default 2) |
| `guardrails` | `block` (default) or `warn` |

- **Structured JSON output:** with `response_schema`, Gemini is called in JSON mode, the result is checked against the schema, and invalid JSON is retried. The raw text stays in `output.text`, the parsed object in `output.json`, so later steps (for example `conditional_branch` on `json.intent`) can use it.
- **Tool calling:** the model can call only the tools listed in `tools`, for at most 3 rounds. Calls and results are recorded in `output.tool_calls`. Gemini cannot combine tools and JSON mode in one request, so when both are set a second plain call converts the tool-assisted answer to the schema.
- **Timeout and retry:** every request has a timeout. Rate limits (429), server errors (5xx), network failures, timeouts and invalid JSON are retried with exponential backoff (1 s, 2 s, up to 8 s). Bad API keys, blocked content and truncated replies are not retried.
- **Clear error messages:** failures are stored on the step run in plain words, for example `Gemini did not respond within 20000 ms.`, `Gemini rate limit or free-tier quota reached…`, `LLM is not configured: set GEMINI_API_KEY in the server environment`, or `Gemini response was cut off (max_output_tokens reached)`. The API key never appears in an error.
- `LLM_PROVIDER=mock` runs the same step with deterministic offline replies (no key needed) for demos and tests.

### 📚 RAG over uploaded text

- Owners and editors upload text in the **Documents** panel (`.txt`, `.md`, `.csv`, `.json` files or pasted text, up to 100,000 characters each); every member can see the list.
- A `rag_query` step splits the organization's documents into ~800-character chunks, ranks them against the question with **BM25 keyword scoring**, and sends the top passages (default 3, `top_k` 1–8) to Gemini with structured JSON output.
- Config: `question` (or the previous step's text), `top_k`, optional `document_ids` to limit the search; the `llm_call` options `model`, `timeout_ms`, `retries`, `temperature`, `max_output_tokens` and `guardrails` also apply.
- Output: `answer`, `found`, `citations`, and `sources` (document, chunk, score, whether cited). The model must answer only from the passages and set `found` to `false` otherwise; if nothing matches, no LLM call is made.
- A clear error is returned if the organization has no documents yet.

### 🛡️ Prompt-injection guardrails

- **Isolation:** the previous step's output and retrieved passages are treated as untrusted data: control characters are stripped, look-alike delimiter tags are neutralised, the text is capped at 8,000 characters and wrapped in `<untrusted_input>` tags, and a hardened system prompt tells the model never to follow instructions inside them.
- **Detection:** untrusted input is scanned for common injection phrasing (ignore/override instructions, role changes, system-prompt or secret exfiltration, fake delimiters). In `block` mode the step fails with a clear message; in `warn` mode it continues and the flags are recorded in `output.guardrail`. In `rag_query`, flagged passages are dropped instead.
- **Output checks:** a response that contains the per-call canary token, the system rules or the API key is discarded and the step fails, in either mode.
- **Least privilege:** the model can only call the tools a step lists, tool arguments are validated, and `calculator` uses a safe parser rather than `eval`. Model names and numeric settings are validated and bounded.
- These are heuristic defences that reduce risk; they are not a guarantee against every attack.

### 📊 Token and latency logging

Every step run stores `latency_ms`; LLM and RAG steps also store `prompt_tokens`, `completion_tokens`, `total_tokens` and the `model` (summed across retries and tool rounds, and kept for failed steps too). The values appear in the live run status next to each step, and the server writes one `STEP_METRICS {...}` JSON log line per step.

### ▶️ Triggers

- **Manual** — the Run button in the frontend, calling the `triggerWorkflowRun` Action.
- **Webhook** — a public `POST /webhook-trigger/:workflow_id` endpoint that starts a run with no user session, using the org's owner as the acting identity. The workflow must have a `webhook` row in `workflow_triggers`; if that row's `config` contains a `secret`, callers must send it in the `x-webhook-secret` header.

### 📡 Live updates

A GraphQL subscription on `step_runs` (filtered by `workflow_run_id`) streams step-by-step status to the frontend in real time — `running`, `succeeded`, `failed` and `paused` — with no polling or refresh.

### 🛂 Roles

| Role | Can do |
| --- | --- |
| `owner` | Everything: create workflows, add any step type, add webhook triggers, upload/delete documents, run, approve |
| `editor` | Create workflows, add steps except `db_write` / `notify`, add non-webhook triggers, upload/delete documents, run, approve |
| `viewer` | Read-only access to their organization's data, including documents |

A user can belong to several organizations with a different role in each, and only sees the organizations they belong to.

### 🧪 Test accounts

| Email | Password | Org | Role |
| --- | --- | --- | --- |
| ownerA@test.com | Test1234! | Org A | owner |
| viewerB@test.com | Test1234! | Org B | viewer |

## 🛠️ Tech stack

### Frontend

| Technology | Purpose |
| --- | --- |
| React 19 (Vite) | User interface |
| Apollo Client | Queries, mutations and live subscriptions |
| graphql-ws | WebSocket transport for subscriptions |
| @nhost/react and @nhost/nhost-js | Login and session |

### Backend

| Technology | Purpose |
| --- | --- |
| nhost (Postgres + Hasura + Auth) | Database, GraphQL API and authentication |
| Hasura GraphQL Engine | Schema, relationships, row permissions and Actions |
| Node.js and Express | Action handler that executes workflow steps |
| Google Gemini API (REST) | `llm_call` and `rag_query` (free tier, `gemini-2.5-flash` by default) |
| node-fetch | Calls to Hasura, Gemini and `http_request` targets |
| BM25 retrieval (built in) | Keyword ranking of document chunks for RAG |
| dotenv and cors | Environment variables, cross-origin access |
| node:test | Automated backend tests (`npm test`) |

### Hosting and tooling

| Service | Purpose |
| --- | --- |
| Vercel | Frontend |
| Render | Action handler backend (`https://agent-workflow-builder.onrender.com`); holds `GEMINI_API_KEY` |
| nhost | Managed Postgres, Hasura and Auth |
| ngrok (optional) | Expose a local backend to Hasura during development |

## 🧭 Architecture

```text
organizations → org_members → workflows → workflow_steps
                                       └→ workflow_triggers
workflows → workflow_runs → step_runs
organizations → documents   (text searched by rag_query)
```

```text
React client (Vercel) ── queries / mutations / subscription ──> Hasura (nhost) ──> Postgres
        │                                                          │
        │ triggerWorkflowRun / approveStep (Actions)               │
        └──────────────────────────────────────────> Express backend (Render)
                                                      │  admin-secret GraphQL calls
Webhook caller ── POST /webhook-trigger/:id ──────────┘
                                                      │  HTTPS, key in request header
                                                      └──> Google Gemini API
```

### 🔐 Two permission layers

1. **Org + role scoping** (Hasura row-level permissions): every table's permission rule traverses relationships back to `org_members` to confirm the caller belongs to that row's organization — role alone is never sufficient. A single `user` Hasura role is used, and the member's role is checked per row, because one person can hold different roles in different orgs.
2. **Step-level gating**: partly in Hasura (`INSERT` permissions block editors from adding `db_write`/`notify` steps or `webhook` triggers — owner only), and partly in the Action handler (approving a paused `approval_gate` re-checks the approver's `org_members.role` in `backend/index.js`, since it's a mid-execution decision, not a simple row permission).

### ⚙️ Core engine (`backend/index.js`) — two Hasura Actions

- **`triggerWorkflowRun(workflow_id)`** — verifies the caller is owner/editor in the workflow's org, checks quota, creates a `workflow_run`, then executes steps in order (one retry for `http_request`, the Gemini retry policy for `llm_call`/`rag_query`), pausing on `approval_gate`.
- **`approveStep(step_run_id)`** — independently checks the approver's role, atomically marks the paused step succeeded (a second approval is rejected), and resumes execution from the next step with the gate's input carried forward.

The backend is split into small modules: `gemini.js` (API client: timeout, retry, error mapping, schema validation), `llmSteps.js` (`llm_call` and `rag_query`), `guardrails.js`, `tools.js`, `rag.js` and `retry.js`.

The run id is returned immediately; steps execute in the background. If something unexpected fails mid-run, the run is marked `failed` instead of staying stuck on `running`.

### 🗄️ Database tables

| Table | Purpose |
| --- | --- |
| `organizations` | Name plus `quota_limit` / `quota_used` |
| `org_members` | (user, org, role) join table |
| `workflows` | Workflows belonging to an org |
| `workflow_steps` | Ordered steps (`step_order`, `step_type`, JSONB `config`) |
| `workflow_triggers` | Trigger definitions (`manual`, `webhook`) |
| `workflow_runs` | One row per execution, with status and timestamps |
| `step_runs` | Per-step status, input, output, error, `attempt_count`, `latency_ms`, token counts, `model`, `approved_by` / `approved_at` |
| `documents` | Text uploaded per organization (name, content, `char_count`) for `rag_query` |
| `org_usage_stats` (view) | Total and completed runs per organization |

See `WRITEUP.md` for the full schema and permission reasoning.

## 🔧 Local setup

Requirements: Node.js 18 or newer, a free [nhost](https://nhost.io) project, a free [Gemini API key](https://aistudio.google.com/apikey) (or `LLM_PROVIDER=mock` for offline use), and optionally [ngrok](https://ngrok.com) to expose a local backend to Hasura Actions.

### 1. Clone and install

```bash
git clone https://github.com/hema-code06/agent-workflow-builder.git
cd agent-workflow-builder

cd backend && npm install
cd ../frontend && npm install
```

### 2. Environment files

`backend/.env`:

```env
HASURA_GRAPHQL_ENDPOINT=https://<your-subdomain>.hasura.<your-region>.nhost.run/v1/graphql
HASURA_ADMIN_SECRET=<your nhost admin secret>
GEMINI_API_KEY=<your gemini api key>
GEMINI_MODEL=gemini-2.5-flash        # optional
# LLM_PROVIDER=mock                  # optional: offline mode, no key needed
PORT=4000
```

`GEMINI_API_KEY` is read only by the backend (the older name `LLM_API_KEY` also works) and must never go into the frontend or the repo. `backend/.env.example` lists the variables.

`frontend/.env` (optional — without it the demo project is used):

```env
VITE_NHOST_SUBDOMAIN=your-subdomain
VITE_NHOST_REGION=ap-south-1
```

### 3. Apply the Hasura schema and permissions

The schema, relationships and permissions are exported under `hasura/`. `hasura/config.yaml` is gitignored on purpose; copy the template and set your endpoint:

```bash
cd hasura
cp config.yaml.example config.yaml        # then edit `endpoint`
hasura migrate apply --database-name default --admin-secret <your-secret>
hasura metadata apply --admin-secret <your-secret>
hasura metadata inconsistency status      # should report "metadata is consistent"
```

- `endpoint` in `config.yaml` is the project's base URL, for example `https://<subdomain>.hasura.<region>.nhost.run` — without `/v1/graphql`.
- On Windows, if `npm install -g hasura-cli` fails, download the standalone `hasura.exe` from the Hasura releases page, put it in the `hasura` folder and run `.\hasura.exe` instead (do not commit it — `hasura/hasura.exe` is listed in `.gitignore`). Set the secret for the session with `set HASURA_GRAPHQL_ADMIN_SECRET=<your-secret>` (no quotes) rather than typing it into commands.
- If your nhost project already has the core tables from an earlier version, check `hasura migrate status --database-name default`. When the first migration is not yet marked as applied, run `hasura migrate apply --version 1787508111105 --skip-execution --database-name default` once, then apply the rest.

The migrations create only the `public` tables (auth and storage are managed by nhost): the first creates the core schema, the second adds the per-step metrics columns and the `documents` table. Re-run `hasura migrate apply` and `hasura metadata apply` after pulling changes, **before deploying the new backend**.

### 4. Point Hasura Actions at your backend

- **Local development:** run `ngrok http 4000`, then set the forwarding URL as the Webhook Handler of both Actions in the Hasura Console: `triggerWorkflowRun` → `/trigger-workflow-run`, `approveStep` → `/approve-step`.
- **Production (as deployed here):** the Actions in `hasura/metadata/actions.yaml` point at the Render URL — no tunnel needed.
- Running the backend locally (`npm start`) only serves requests that reach it directly (such as `GET /health` or the webhook); the Run and Approve buttons go through Hasura to whichever URL the Actions point at.

### 5. Run

```bash
# Terminal 1: backend
cd backend
npm start

# Terminal 2: frontend
cd frontend
npm run dev
```

Run the backend tests (after `npm install`; no API key or network needed):

```bash
cd backend
npm test
```

Open http://localhost:5173. Create users in nhost Auth and add `org_members` rows to give them an organization and role.

## 🚀 Deployment

### Backend on Render

- Root directory: `backend`
- Build command: `npm install`
- Start command: `npm start`
- Environment variables: `HASURA_GRAPHQL_ENDPOINT`, `HASURA_ADMIN_SECRET`, `GEMINI_API_KEY` (optionally `GEMINI_MODEL`)
- Deploy order: apply the Hasura migration and metadata first, then deploy the backend (it writes the new `step_runs` columns).
- `GET /health` shows whether the LLM is configured (never the key).
- Point both Hasura Actions at the Render URL.

The free Render tier sleeps after about 15 minutes of inactivity and takes 30–50 seconds to wake, so the first click of a cold demo may be slow. This does not affect correctness.

### Frontend on Vercel

- Root directory: `frontend`, framework preset Vite (`npm run build`, output `dist`).
- Optionally set `VITE_NHOST_SUBDOMAIN` and `VITE_NHOST_REGION`.

### Webhook trigger example

An owner enables the webhook once (optionally with a secret), then anyone with the URL can start a run:

```graphql
mutation {
  insert_workflow_triggers_one(object: {
    workflow_id: "<workflow-uuid>",
    trigger_type: "webhook",
    config: { secret: "my-secret" }
  }) { id }
}
```

```bash
curl -X POST https://agent-workflow-builder.onrender.com/webhook-trigger/<workflow-uuid> \
  -H "x-webhook-secret: my-secret"
```

## 🛡️ Security

- The Action handler holds the project's **admin secret** as a server-side environment variable (`HASURA_ADMIN_SECRET` in `backend/.env` / Render's dashboard) — it is never sent to the frontend and never appears in client-side code.
- `GEMINI_API_KEY` exists only as a server environment variable: it is sent to Gemini in a request header (not the URL), never logged, redacted from error messages, never returned by the API, and a model response that contains it is discarded.
- `hasura/config.yaml` (the local Hasura CLI config, which can carry an admin secret) is gitignored; `hasura/config.yaml.example` is the safe, secret-free template committed to the repo.
- All schema-level authorization runs through Hasura row permissions scoped to the caller's `org_members` row; the Action handler adds an independent second check rather than trusting the database layer alone (see **Two permission layers** above).
- Role checks in permissions match a single `org_members` row (same user and same role), so a viewer cannot borrow another member's role.
- Cross-org isolation was verified: a viewer in Org B given Org A's real workflow id gets `null` from Hasura and a `403` from `triggerWorkflowRun`.
- `http_request` accepts only `http`/`https` URLs and blocks loopback and private addresses.
- Webhook runs require a registered `webhook` trigger and, if configured, a matching secret (compared in constant time).
- Approvals are conditional on the step still being paused, so a run cannot be resumed twice.
- Prompt-injection guardrails isolate and scan untrusted input and check model output (see [Prompt-injection guardrails](#-prompt-injection-guardrails)).
- Documents are scoped to the organization: members can read them, only owners and editors can add or delete them, and `created_by` must be the caller.

## ⏳ Known limitations

- `db_write` and `notify` are stubs; no real table insert or Slack/email delivery is connected.
- `conditional_branch` records which branch matched but does not skip steps; execution continues in order.
- The frontend has no screen for managing triggers; webhook triggers are added through the GraphQL API.
- Quota is checked before a run and increased when it completes, so simultaneous runs can slightly exceed the limit.
- The webhook URL is public: without a `secret` in the trigger config, anyone who knows the workflow id can start a run.
- The private-address check on `http_request` is name/IP based and does not defend against DNS rebinding.
- Gemini free-tier rate limits and daily quotas apply; when they are exhausted the step fails with a clear message after its retries.
- RAG uses keyword (BM25) retrieval, not embeddings, so it matches words rather than meaning; only text files are supported (no PDF), and a `rag_query` searches up to the 50 newest documents (first 200,000 characters of each).
- Only two tools are available (`calculator`, `get_current_time`), and tool calling cannot be combined with JSON mode in one Gemini request (handled with a second call).
- Prompt-injection detection is heuristic; use `warn` mode only for content you trust.

## 📈 Future improvements

- [ ] Embedding-based retrieval for RAG and PDF upload
- [ ] More tools for tool calling and streaming LLM output
- [ ] Real Slack / email delivery for `notify` and a target-table insert for `db_write`
- [ ] True branching for `conditional_branch`
- [ ] Frontend screens for triggers, run history and step editing/reordering
- [ ] Atomic quota reservation
- [ ] Frontend and end-to-end tests (backend unit tests are included)

---

*Built with ❤️ React · Vite · Node.js · Express · Hasura GraphQL · PostgreSQL · nhost · Google Gemini*
