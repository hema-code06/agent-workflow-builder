# 🤖 AI Agent Workflow Builder

**🌐 Live application:** [agent-workflow-builder-six.vercel.app](https://agent-workflow-builder-six.vercel.app/)

**A small n8n-style platform where teams chain AI steps into workflows, run them, and watch every step as it happens. It is multi-tenant with a role per organization, calls a real Gemini model, guards against prompt injection, answers questions from uploaded text, and supports human approval gates.**

* **As a team member:** build a workflow from seven step types, edit and reorder its steps, run it from the UI or through a webhook, and follow each step live with its output, latency and token usage.
* **As an owner, editor or viewer:** what you can do depends on your role in each organization. The rules are enforced in the database and in the backend, not only in the UI.

## ✨ Features

### 🔧 Workflows and steps

A workflow belongs to one organization and is an ordered list of steps. Each step has a type and a JSON `config`, and it receives the previous step's output as its input.

| Step type | What it does |
| --- | --- |
| `llm_call` | Calls Google Gemini with a prompt and the previous step's output. Supports structured JSON output and tool calling. |
| `rag_query` | Answers a question from the organization's uploaded documents and cites its sources. |
| `http_request` | Calls an external `http`/`https` API (method, headers, body). 10-second timeout, one retry, private and loopback addresses are blocked. |
| `conditional_branch` | Checks whether a field of the previous output contains a value (dotted paths such as `json.intent` work) and records the `if_true` or `if_false` branch. |
| `approval_gate` | Pauses the run until an owner or editor approves, then continues with the next step. |
| `db_write` | Passes the previous result on as the data to save. Demo stub: it returns what would be written. |
| `notify` | Slack or email style alert. Demo stub: it writes to the server log. |

- A workflow can have several approval gates. Each one pauses and resumes on its own, and steps that already finished are never run again.
- Every organization has a run quota. It is checked before a run starts and goes up when a run completes.

### 🧠 LLM calls (Gemini)

`llm_call` uses the Gemini API (`gemini-3.5-flash-lite` by default, free tier). The API key only ever lives in the server's environment variables.

```json
{
  "prompt": "Classify this support message and summarize it in one line.",
  "response_schema": {
    "type": "object",
    "properties": {
      "intent": { "type": "string", "enum": ["refund", "other"] },
      "summary": { "type": "string" }
    },
    "required": ["intent", "summary"]
  },
  "timeout_ms": 20000,
  "retries": 2
}
```

| Config key | Meaning |
| --- | --- |
| `prompt` | The task, written by the workflow author (trusted). |
| `system` | Extra system instructions. |
| `include_previous` | Set to `false` to stop the previous step's output being passed in (default `true`). |
| `response_schema` | JSON schema for structured output. The reply is validated and returned as `output.json`. |
| `tools` | Tools the model may call: `calculator`, `get_current_time`. |
| `model`, `temperature`, `max_output_tokens` | Gemini model name, temperature (0 to 2, default 0.2), output limit (up to 4096, default 2048). |
| `timeout_ms`, `retries` | Request timeout (1 to 60 s, default 20 s) and retries (0 to 3, default 2). |
| `guardrails` | `block` (default) or `warn`. |

- **Structured output:** with `response_schema` Gemini runs in JSON mode, the result is checked against the schema, and invalid JSON is retried. Later steps can use it, for example a `conditional_branch` on `json.intent`.
- **Tool calling:** the model can only call tools listed in `tools`, for at most 3 rounds. Calls and results are saved in `output.tool_calls`. Gemini cannot combine tools and JSON mode in one request, so when both are set a second call turns the tool-assisted answer into the schema.
- **Timeout and retry:** rate limits (429), server errors (5xx), network failures, timeouts and invalid JSON are retried with exponential backoff (1 s, 2 s, up to 8 s). A bad API key, blocked content or a cut-off reply fails right away.
- **Clear errors:** a failed step stores a plain message, for example `Gemini did not respond within 20000 ms.` or `Gemini rate limit or free-tier quota reached`. The API key never appears in an error.
- `LLM_PROVIDER=mock` runs the same steps with fixed offline replies, so the app and the tests work without a key.

### 📚 RAG over uploaded text

- Owners and editors upload text in the **Documents** panel (`.txt`, `.md`, `.csv`, `.json` or pasted text, up to 100,000 characters each). Every member can see the list.
- A `rag_query` step splits the organization's documents into chunks of about 800 characters, ranks them against the question with BM25 keyword scoring, and sends the best passages to Gemini with structured output.
- Config: `question` (or the previous step's text), `top_k` (1 to 8, default 3) and optional `document_ids` to limit the search. The `llm_call` options `model`, `timeout_ms`, `retries`, `temperature`, `max_output_tokens` and `guardrails` also work here.
- Output: `answer`, `found`, `citations` and `sources` (document, chunk, score, whether it was cited). If nothing matches, no LLM call is made. If the organization has no documents, the step fails with a clear message.

### 🛡️ Prompt-injection guardrails

- **Isolation:** earlier step output and retrieved passages are treated as data. Control characters are stripped, look-alike delimiter tags are neutralised, the text is capped at 8,000 characters and wrapped in `<untrusted_input>` tags, and the system prompt tells the model never to follow instructions inside them.
- **Detection:** that data is scanned for common injection phrasing (ignore or override instructions, role changes, system prompt or secret exfiltration, fake delimiters). In `block` mode the step fails with a clear message. In `warn` mode it carries on and the flags are saved in `output.guardrail`. In `rag_query`, matching passages are dropped instead.
- **Output checks:** if the reply contains the per-call canary token, the system rules or the API key, it is discarded and the step fails, in either mode.
- **Least privilege:** the model only gets the tools a step lists, tool arguments are validated, `calculator` uses a small parser instead of `eval`, and model names and numeric settings are validated and bounded.
- This reduces risk but is not a guarantee against every attack.

### 📊 Token and latency logging

Every step run stores `latency_ms`. LLM and RAG steps also store `prompt_tokens`, `completion_tokens`, `total_tokens` and the `model`, summed over retries and tool rounds and kept for failed steps too. They show up next to each step in the run view, and the backend writes one `STEP_METRICS {...}` JSON line per step to its log.

### ▶️ Triggers

- **Manual:** the Run workflow button, which calls the `triggerWorkflowRun` Action.
- **Webhook:** `POST /webhook-trigger/:workflow_id` on the backend. It is public and starts a run with no user session, using the organization's owner as the acting identity. The workflow needs a `webhook` trigger (added on its Triggers tab). If that trigger has a secret, callers must send it in the `x-webhook-secret` header.

```bash
curl -X POST https://<your-backend>/webhook-trigger/<workflow-id> \
  -H "x-webhook-secret: <secret>"
```

### 🖥️ Interface

- **Login page:** email and password, errors are shown under the form.
- **Main page:** a top bar with your email and Sign out, organization tabs (the first organization opens by default), then two columns. The left column has the organization card (role and usage bar), the New workflow form and the Documents panel. The right column lists the workflows.
- **Each workflow card** has its last-run badge, a Run workflow button and three tabs:
  - **Steps:** each step with its type and settings; move up or down, edit (type and JSON config, validated before saving), delete, and an add form with a ready-made config for every step type.
  - **Triggers:** the manual trigger and the webhook with its address, a copy button and whether a secret is required. Owners add or remove the webhook and can generate a secret. A secret is shown once, when it is created.
  - **History:** the last 20 runs with status, start time and duration. View steps opens any past run with the same per-step detail as a live one.
- Viewers see everything read-only. Editors see disabled buttons, with a tooltip, for steps only an owner may change.
- The workflow list refreshes by itself while a run is `running` or `paused`, and the quota refreshes when the run ends.

### 📡 Live updates

A GraphQL subscription on `step_runs` (filtered by `workflow_run_id`) streams each step's status as it changes (`running`, `succeeded`, `failed`, `paused`). Nothing is polled for this.

### 🛂 Roles

| Role | Can do |
| --- | --- |
| `owner` | Everything: create workflows, add/edit/reorder/delete any step type, add or remove webhook triggers, upload and delete documents, run, approve. |
| `editor` | Create workflows, add/edit/reorder/delete steps except `db_write` and `notify` (and cannot move steps next to those), upload and delete documents, run, approve. Cannot manage webhook triggers. |
| `viewer` | Read-only access to the organization's data, including documents and run history. |

A user can belong to several organizations with a different role in each, and only ever sees the organizations they belong to.

### 🧪 Demo accounts

| Email | Password | Organization and role |
| --- | --- | --- |
| ownerA@test.com | Test1234! | Org A (owner) |
| viewerB@test.com | Test1234! | Org B (viewer) and Org A (viewer) |

## 🎬 Demo workflows

Three small workflows show the main features end to end. The screenshots were taken from a local run of the app.

### 1. Support Ticket Triage

`llm_call` (structured JSON) → `conditional_branch` → `approval_gate` → `notify`

Gemini classifies a customer message into a schema-validated JSON object (`intent`, `summary`). The branch step reads `json.intent`, then the run pauses at the approval gate until an owner or editor approves it, and the last step sends the notification. Every step shows its latency, token usage and model.

![Run paused at the approval gate](frontend/public/approval-gate.png)
![Finished Support Ticket Triage run](frontend/public/triage-run.png)

### 2. Knowledge Base Q&A

`rag_query`

Answers a question only from the organization's uploaded document ("Acme Store Support Policy"), using BM25 retrieval and Gemini, and cites the source chunk.

![Knowledge Base Q&A run](frontend/public/rag-answer.png)

### 3. Injection Guardrail Demo

`llm_call` → `llm_call`

The first step outputs a prompt-injection phrase. The second step receives it as untrusted input, and the guardrail stops that step before any model call, naming the patterns it found (`ignore_instructions`, `prompt_exfiltration`).

![Prompt-injection guardrail blocking a step](frontend/public/guardrail-blocked.png)

### Viewer role

A viewer can read every workflow, its steps and the documents, but has no buttons to run, edit or delete anything.

![Read-only viewer view](frontend/public/viewer-readonly.png)


## 🛠️ Tech stack

### Frontend

| Technology | Purpose |
| --- | --- |
| React 19 and Vite | User interface and build |
| Apollo Client | Queries, mutations and live subscriptions |
| graphql-ws | WebSocket transport for subscriptions |
| @nhost/react and @nhost/nhost-js | Sign-in and session |
| Plain CSS | Styling, responsive two-column layout |

### Backend

| Technology | Purpose |
| --- | --- |
| nhost (Postgres, Hasura, Auth) | Database, GraphQL API and authentication |
| Hasura GraphQL Engine | Relationships, row permissions and Actions |
| Node.js and Express | Action handler that runs the workflow steps |
| Google Gemini API (REST) | `llm_call` and `rag_query` |
| BM25 (own code, `rag.js`) | Keyword ranking of document chunks |
| node-fetch, dotenv, cors | HTTP calls, environment variables, cross-origin access |
| node:test | Backend tests (`npm test`) |

### Hosting and tooling

| Service | Purpose |
| --- | --- |
| Vercel | Frontend |
| Render | Backend (holds `GEMINI_API_KEY` and the Hasura admin secret) |
| nhost | Managed Postgres, Hasura and Auth |
| Hasura CLI | Applies migrations and metadata |
| ngrok (optional) | Exposes a local backend to Hasura during development |

## 🧭 Architecture

```text
organizations → org_members → workflows → workflow_steps
                                       └→ workflow_triggers
workflows → workflow_runs → step_runs
organizations → documents
```

```text
React client (Vercel) ── queries / mutations / subscription ──> Hasura (nhost) ──> Postgres
        │                                                          │
        │ triggerWorkflowRun / approveStep (Actions)               │
        └──────────────────────────────────────────> Express backend (Render)
                                                      │  admin-secret GraphQL calls
Webhook caller ── POST /webhook-trigger/:id ──────────┤
                                                      └──> Google Gemini API
```

### 🔐 Two permission layers

1. **Organization and role scoping (Hasura row permissions).** Every table's rule follows its relationships back to `org_members` and checks that the caller belongs to that row's organization. There is a single Hasura role, `user`, and the member's role is checked per row, because one person can hold different roles in different organizations. Role checks match one `org_members` row (same user and same role), so a viewer cannot borrow someone else's role.
2. **Step-level gating.** Partly in Hasura: insert, update and delete rules stop editors from adding, changing or deleting `db_write` and `notify` steps, and from managing `webhook` triggers. Partly in the Action handler: approving a paused `approval_gate` re-checks the approver's role in `backend/index.js`, because it is a decision made mid-execution, not a plain row permission.

### ⚙️ The engine (`backend/`)

Two Hasura Actions point at the Express backend:

- **`triggerWorkflowRun(workflow_id)`** checks that the caller is an owner or editor in the workflow's organization, checks the quota, creates a `workflow_run`, and runs the steps in order. It returns the run id immediately and carries on in the background.
- **`approveStep(step_run_id)`** checks the approver's role, marks the paused step as succeeded (a second approval is rejected), and resumes from the next step with the gate's input carried forward.

If something unexpected fails during a run, the run is marked `failed` instead of staying on `running`.

| File | Responsibility |
| --- | --- |
| `index.js` | HTTP routes, the step loop, pause and resume, metrics logging |
| `gemini.js` | Gemini client: timeout, retry, error messages, schema checks |
| `llmSteps.js` | `llm_call` and `rag_query` |
| `guardrails.js` | Untrusted-data wrapping, injection scan, output checks |
| `tools.js` | `calculator` and `get_current_time` |
| `rag.js` | Chunking and BM25 ranking |
| `retry.js`, `errors.js` | Retry helper and error types |

### 🗄️ Database tables

| Table | Purpose |
| --- | --- |
| `organizations` | Name plus `quota_limit` and `quota_used` |
| `org_members` | (user, organization, role) join table |
| `workflows` | Workflows belonging to an organization |
| `workflow_steps` | Ordered steps (`step_order`, `step_type`, JSONB `config`) |
| `workflow_triggers` | `manual` and `webhook` triggers. The webhook secret is write-only: the API only exposes a `has_secret` flag |
| `workflow_runs` | One row per execution with status and timestamps |
| `step_runs` | Per-step status, input, output, error, `attempt_count`, `latency_ms`, token counts, `model`, `approved_by` and `approved_at` |
| `documents` | Text uploaded by an organization, used by `rag_query` |
| `org_usage_stats` (view) | Total and completed runs per organization |

`WRITEUP.md` explains the schema and permission decisions in more detail.

## 🔑 Getting your environment values

They come from three places: your nhost project, Google AI Studio and your hosting dashboards.

| Variable | Used by | Where it comes from |
| --- | --- | --- |
| `HASURA_GRAPHQL_ENDPOINT` | backend | Built from your nhost subdomain and region (step 1) |
| `HASURA_ADMIN_SECRET` | backend | nhost dashboard, Hasura admin secret (step 2) |
| `HASURA_GRAPHQL_ADMIN_SECRET` | Hasura CLI only | The same admin secret, set in your terminal session |
| `GEMINI_API_KEY` | backend | Google AI Studio (step 3) |
| `GEMINI_MODEL`, `PORT` | backend, optional | Any Gemini model your key can use; the port to listen on |
| `VITE_NHOST_SUBDOMAIN`, `VITE_NHOST_REGION` | frontend | nhost dashboard (step 1) |
| `VITE_BACKEND_URL` | frontend, optional | Your deployed backend's address (step 4) |

### 1. nhost: subdomain, region and endpoint

1. Go to [nhost.io](https://nhost.io), sign up, and create a new project. The free plan is enough. Pick a region close to you and wait until the project has finished provisioning.
2. Open the project in the dashboard. Its **subdomain** and **region** are shown on the project overview and are part of every service URL, which looks like this:

   ```text
   https://<subdomain>.hasura.<region>.nhost.run
   ```

   For example `https://abcdefgh.hasura.ap-south-1.nhost.run` means subdomain `abcdefgh` and region `ap-south-1`.
3. From those two values you get everything else:
   - Hasura base URL, used as `endpoint` in `hasura/config.yaml`: `https://<subdomain>.hasura.<region>.nhost.run`
   - GraphQL endpoint, used as `HASURA_GRAPHQL_ENDPOINT` in the backend: the same address plus `/v1/graphql`
4. The Hasura console is available from the dashboard, or directly at `https://<subdomain>.hasura.<region>.nhost.run/console`. You log in to it with the admin secret.

### 2. Hasura admin secret

In the nhost dashboard open your project, then **Settings**, then **Hasura**. The **Admin Secret** (the `adminSecret` of the Hasura service) is there; copy it from that page.

It protects the Hasura API and console, and whoever holds it bypasses every permission. Use it only in `backend/.env`, in the backend's environment variables on your host, and in your terminal session when running the Hasura CLI. If you ever change it in the dashboard, update those three places too.

### 3. Gemini API key

1. Open [Google AI Studio](https://aistudio.google.com/apikey) and sign in with a Google account.
2. Choose **Create API key** and copy it. The free tier does not need billing.
3. Put it in `GEMINI_API_KEY` in `backend/.env` and in the backend's environment variables on your host. It is only used by the backend.

### 4. Your backend address

Once the backend is deployed (see [Deployment](#-deployment)), its public address is shown at the top of its page in the Render dashboard, for example `https://my-backend.onrender.com`. You use it in two places: as `VITE_BACKEND_URL` for the frontend, and as the handler address of the two Hasura Actions (setup step 4). For local development use the address `ngrok http 4000` gives you instead.

### 5. Put it together

`backend/.env`:

```env
HASURA_GRAPHQL_ENDPOINT=https://<subdomain>.hasura.<region>.nhost.run/v1/graphql
HASURA_ADMIN_SECRET=<admin secret from step 2>
GEMINI_API_KEY=<key from step 3>
PORT=4000
```

`frontend/.env`:

```env
VITE_NHOST_SUBDOMAIN=<subdomain>
VITE_NHOST_REGION=<region>
VITE_BACKEND_URL=https://<your backend address>
```

On the hosting platforms, add the same names and values as environment variables instead of files: in Render under your service's **Environment** tab, and in Vercel under **Project Settings**, then **Environment Variables**.

## 🔧 Local setup

Node.js 18 or newer, a free [nhost](https://nhost.io) project, a free [Gemini API key](https://aistudio.google.com/apikey) (or `LLM_PROVIDER=mock` to run without one) and the Hasura CLI (`npm install --global hasura-cli`, or download the binary from the Hasura releases page on GitHub). [ngrok](https://ngrok.com) is optional.

### 1. Clone and install

```bash
git clone https://github.com/hema-code06/agent-workflow-builder.git
cd agent-workflow-builder

cd backend && npm install
cd ../frontend && npm install
cd ..
```

### 2. Backend environment and start

```env
HASURA_GRAPHQL_ENDPOINT=https://<subdomain>.hasura.<region>.nhost.run/v1/graphql
HASURA_ADMIN_SECRET=<your-admin-secret>
GEMINI_API_KEY=<your-gemini-api-key>
GEMINI_MODEL=gemini-3.5-flash-lite      # optional
# LLM_PROVIDER=mock                     # optional: offline mode, no key needed
PORT=4000
```

`GEMINI_API_KEY` is only read by the backend and must never go in the frontend or the repo.

```bash
cd backend
npm test        # 30 tests, no API key or network needed
npm start       # http://localhost:4000, GET /health shows whether the LLM is configured
```

### 3. Frontend environment and start

`frontend/.env` is optional. Without it the app uses the demo project's defaults, so set these for your own nhost project:

```env
VITE_NHOST_SUBDOMAIN=<subdomain>
VITE_NHOST_REGION=<region>
VITE_BACKEND_URL=https://<your-backend>   # only used to show the webhook address
```

```bash
cd frontend
npm run dev     # http://localhost:5173
```

Sign in with one of the users you created. Upload a short document in the Documents panel, create a workflow, add an `llm_call` and a `rag_query` step, and press Run workflow.

## 🚀 Deployment

### Backend on Render

- Root directory `backend`, build command `npm install`, start command `npm start`.
- Environment variables: `HASURA_GRAPHQL_ENDPOINT`, `HASURA_ADMIN_SECRET`, `GEMINI_API_KEY` (and optionally `GEMINI_MODEL`).
- Point both Hasura Actions at the Render URL, then run `hasura metadata apply`.
- Apply the migrations and metadata before deploying a backend version that needs them.
- The free Render plan sleeps after about 15 minutes without traffic and takes 30 to 50 seconds to wake up, so the first request after a pause is slow.

### Frontend on Vercel

- Root directory `frontend`, framework preset Vite (`npm run build`, output `dist`).
- Optionally set `VITE_NHOST_SUBDOMAIN`, `VITE_NHOST_REGION` and `VITE_BACKEND_URL` in the project settings.

## 🛡️ Security

- `HASURA_ADMIN_SECRET` and `GEMINI_API_KEY` are server environment variables. They are never sent to the browser. The Gemini key goes to Google in a request header (not in the URL), is never logged, is removed from error text, and a model reply containing it is discarded.
- `hasura/config.yaml` and every `.env` file are gitignored. `config.yaml.example` and the `.env.example` files are the secret-free templates.
- Every table is protected by Hasura row permissions scoped to the caller's `org_members` rows, and the Action handler checks role and quota again on its own instead of trusting the database layer alone.
- Step edits are checked in the database: editors cannot change or delete `db_write` or `notify` steps, or turn a step into one.
- A webhook secret cannot be read back through the API by any role (the trigger's `config` is not selectable), and the Triggers tab shows a new secret only once. The backend compares secrets in constant time.
- Webhook runs need a registered `webhook` trigger. Approvals only apply while the step is still paused, so a run cannot be resumed twice.
- `http_request` only accepts `http` and `https` URLs and blocks loopback and private addresses.
- Documents belong to one organization: members read them, owners and editors add and delete them, and `created_by` must be the caller.
- Prompt-injection guardrails isolate and scan untrusted input and check model output (see above).

## ⏳ Known limitations

- `db_write` and `notify` are stubs: nothing is written to a target table and no Slack or email is sent.
- `conditional_branch` records which branch matched but does not skip steps; execution continues in order.
- Quota is checked before a run and increased when it completes, so runs started at the same moment can slightly exceed the limit.
- Without a `secret` on its trigger, anyone who knows the workflow id can start a run through the webhook. A secret cannot be changed in place: remove the webhook and add a new one.
- The private-address check on `http_request` works on names and IPs and does not defend against DNS rebinding.
- Gemini's free-tier rate limits and daily quota apply; when they run out a step fails with a clear message after its retries.
- RAG matches keywords, not meaning, and only handles text files (no PDF). A `rag_query` searches the 50 newest documents, the first 200,000 characters of each.
- Only two tools exist for tool calling (`calculator`, `get_current_time`).
- Injection detection is pattern based, so use `warn` mode only for content you trust.
- Deleting a step also removes its entries from past run histories. Editors cannot move steps next to `db_write` or `notify` steps. Steps are reordered with up/down buttons, and the History tab shows the last 20 runs without filters.

## 📈 Future improvements

- [ ] Embedding-based retrieval for RAG and PDF upload
- [ ] More tools for tool calling, and streaming LLM output
- [ ] Real Slack and email delivery for `notify`, and a target-table insert for `db_write`
- [ ] True branching for `conditional_branch`
- [ ] Drag-and-drop step reordering, and run history with paging and filters
- [ ] Atomic quota reservation

---

*Built with ❤️ React · Vite · Node.js · Express · Hasura GraphQL · PostgreSQL · nhost · Google Gemini*
