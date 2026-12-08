# 🤖 AI Agent Workflow Builder

**🌐 Live application:** [agent-workflow-builder-six.vercel.app](https://agent-workflow-builder-six.vercel.app/)

**A mini n8n-style platform for chaining AI agent steps into workflows — multi-tenant, role-aware, with live run tracking and human approval gates.**

* **As an organization member:** build workflows out of six step types, run them manually or through a webhook, and watch every step update live.
* **As an owner / editor / viewer:** every action is checked against two separate permission layers — org + role scoping in the database, and step-level gating in a custom backend Action handler.

## ✨ Features

### 🔧 Workflows

- Create workflows inside an organization and add steps in order; each step has a type and a JSON `config`.
- Six step types, all implemented:

| Step type | What it does |
| --- | --- |
| `llm_call` | Takes a prompt (or the previous step's text) and returns a response. **Stubbed** with a simulated delay and canned reply — no real LLM provider is connected |
| `http_request` | Calls any external `http`/`https` API (method, headers, body); 10-second timeout, internal/loopback addresses blocked |
| `db_write` | Passes along the previous step's result as the data to save (demo: returns what would be persisted) |
| `notify` | Slack/email-style alert, stubbed as a server log |
| `conditional_branch` | Checks whether a field of the previous output contains a value and records the `if_true` / `if_false` branch |
| `approval_gate` | Pauses the run until an owner or editor approves it, then resumes with the next step |

- Each step receives the previous step's output as its input; `llm_call` and `http_request` retry once on failure, and the attempt count is stored on the step run.
- A workflow can contain several approval gates; each pauses and resumes independently without re-running completed steps.
- Organization quota is checked before every run and increased when a run completes.

### ▶️ Triggers

- **Manual** — the Run button in the frontend, calling the `triggerWorkflowRun` Action.
- **Webhook** — a public `POST /webhook-trigger/:workflow_id` endpoint that starts a run with no user session, using the org's owner as the acting identity. The workflow must have a `webhook` row in `workflow_triggers`; if that row's `config` contains a `secret`, callers must send it in the `x-webhook-secret` header.

### 📡 Live updates

A GraphQL subscription on `step_runs` (filtered by `workflow_run_id`) streams step-by-step status to the frontend in real time — `running`, `succeeded`, `failed` and `paused` — with no polling or refresh.

### 🛂 Roles

| Role | Can do |
| --- | --- |
| `owner` | Everything: create workflows, add any step type, add webhook triggers, run, approve |
| `editor` | Create workflows, add steps except `db_write` / `notify`, add non-webhook triggers, run, approve |
| `viewer` | Read-only access to their organization's data |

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
| node-fetch | Calls to Hasura and to `http_request` targets |
| dotenv and cors | Environment variables, cross-origin access |

### Hosting and tooling

| Service | Purpose |
| --- | --- |
| Vercel | Frontend |
| Render | Action handler backend (`https://agent-workflow-builder.onrender.com`) |
| nhost | Managed Postgres, Hasura and Auth |
| ngrok (optional) | Expose a local backend to Hasura during development |

## 🧭 Architecture

```text
organizations → org_members → workflows → workflow_steps
                                       └→ workflow_triggers
workflows → workflow_runs → step_runs
```

```text
React client (Vercel) ── queries / mutations / subscription ──> Hasura (nhost) ──> Postgres
        │                                                          │
        │ triggerWorkflowRun / approveStep (Actions)               │
        └──────────────────────────────────────────> Express backend (Render)
                                                      │  admin-secret GraphQL calls
Webhook caller ── POST /webhook-trigger/:id ──────────┘
```

### 🔐 Two permission layers

1. **Org + role scoping** (Hasura row-level permissions): every table's permission rule traverses relationships back to `org_members` to confirm the caller belongs to that row's organization — role alone is never sufficient. A single `user` Hasura role is used, and the member's role is checked per row, because one person can hold different roles in different orgs.
2. **Step-level gating**: partly in Hasura (`INSERT` permissions block editors from adding `db_write`/`notify` steps or `webhook` triggers — owner only), and partly in the Action handler (approving a paused `approval_gate` re-checks the approver's `org_members.role` in `backend/index.js`, since it's a mid-execution decision, not a simple row permission).

### ⚙️ Core engine (`backend/index.js`) — two Hasura Actions

- **`triggerWorkflowRun(workflow_id)`** — verifies the caller is owner/editor in the workflow's org, checks quota, creates a `workflow_run`, then executes steps in order with one retry on `llm_call`/`http_request` failure, pausing on `approval_gate`.
- **`approveStep(step_run_id)`** — independently checks the approver's role, atomically marks the paused step succeeded (a second approval is rejected), and resumes execution from the next step with the gate's input carried forward.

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
| `step_runs` | Per-step status, input, output, error, `attempt_count`, `approved_by` / `approved_at` |
| `org_usage_stats` (view) | Total and completed runs per organization |

See `WRITEUP.md` for the full schema and permission reasoning.

## 🔧 Local setup

Requirements: Node.js 18 or newer, a free [nhost](https://nhost.io) project, and optionally [ngrok](https://ngrok.com) to expose a local backend to Hasura Actions.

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
LLM_API_KEY=<optional — not used yet, reserved for a real LLM provider>
PORT=4000
```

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
```

The migration creates only the `public` tables; auth and storage are managed by nhost. Re-run `hasura metadata apply` after pulling permission changes.

### 4. Point Hasura Actions at your backend

- **Local development:** run `ngrok http 4000`, then set the forwarding URL as the Webhook Handler of both Actions in the Hasura Console: `triggerWorkflowRun` → `/trigger-workflow-run`, `approveStep` → `/approve-step`.
- **Production (as deployed here):** the Actions in `hasura/metadata/actions.yaml` point at the Render URL — no tunnel needed.

### 5. Run

```bash
# Terminal 1: backend
cd backend
npm start

# Terminal 2: frontend
cd frontend
npm run dev
```

Open http://localhost:5173. Create users in nhost Auth and add `org_members` rows to give them an organization and role.

## 🚀 Deployment

### Backend on Render

- Root directory: `backend`
- Build command: `npm install`
- Start command: `npm start`
- Environment variables: `HASURA_GRAPHQL_ENDPOINT`, `HASURA_ADMIN_SECRET` (and optionally `LLM_API_KEY`)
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
- `hasura/config.yaml` (the local Hasura CLI config, which can carry an admin secret) is gitignored; `hasura/config.yaml.example` is the safe, secret-free template committed to the repo.
- All schema-level authorization runs through Hasura row permissions scoped to the caller's `org_members` row; the Action handler adds an independent second check rather than trusting the database layer alone (see **Two permission layers** above).
- Role checks in permissions match a single `org_members` row (same user and same role), so a viewer cannot borrow another member's role.
- Cross-org isolation was verified: a viewer in Org B given Org A's real workflow id gets `null` from Hasura and a `403` from `triggerWorkflowRun`.
- `http_request` accepts only `http`/`https` URLs and blocks loopback and private addresses.
- Webhook runs require a registered `webhook` trigger and, if configured, a matching secret (compared in constant time).
- Approvals are conditional on the step still being paused, so a run cannot be resumed twice.

## ⏳ Known limitations

- `llm_call`, `db_write` and `notify` are stubs; no real LLM, table insert or Slack/email delivery is connected.
- `conditional_branch` records which branch matched but does not skip steps; execution continues in order.
- The frontend has no screen for managing triggers; webhook triggers are added through the GraphQL API.
- Quota is checked before a run and increased when it completes, so simultaneous runs can slightly exceed the limit.
- The webhook URL is public: without a `secret` in the trigger config, anyone who knows the workflow id can start a run.
- The private-address check on `http_request` is name/IP based and does not defend against DNS rebinding.

## 📈 Future improvements

- [ ] Real LLM provider behind `llm_call` (uses `LLM_API_KEY`)
- [ ] Real Slack / email delivery for `notify` and a target-table insert for `db_write`
- [ ] True branching for `conditional_branch`
- [ ] Frontend screens for triggers, run history and step editing/reordering
- [ ] Atomic quota reservation
- [ ] Automated unit and integration tests

---

*Built with ❤️ React · Vite · Node.js · Express · Hasura GraphQL · PostgreSQL · nhost*
