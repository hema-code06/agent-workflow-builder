# Write-up: AI Agent Workflow Builder

This write-up explains the main decisions behind the project: how the data is modelled, how access is controlled, how runs execute, and how the LLM, guardrails and RAG parts fit in. The README covers setup and usage.

## Schema reasoning

The schema follows one chain: `organizations → org_members → workflows → workflow_steps / workflow_triggers`, and `workflows → workflow_runs → step_runs`. A separate `documents` table hangs off `organizations`.

- **`organizations`** holds `quota_limit` and `quota_used`, because quota belongs to the organization as a whole, not to a single workflow.
- **`org_members`** is a join table (`user_id`, `org_id`, `role`) rather than a role column on the user. One person can be an owner in one organization and a viewer in another, so the role has to belong to the (user, organization) pair. This is what makes the multi-tenancy real.
- **`workflow_steps`** has a `step_order` integer (`order` is a reserved SQL word), a `step_type` text and a `config` JSONB column. Each step type needs a different shape of settings (a prompt, a URL and method, a condition, a question), so JSONB is simpler than a table per type.
- **`workflow_runs` and `step_runs`** are separate, with one run having many step runs. A single execution keeps its full history, including retries, errors, timing and the paused state, and the live subscription reads from it directly.
- **`step_runs`** also stores `latency_ms`, `prompt_tokens`, `completion_tokens`, `total_tokens` and `model`, so cost and speed are recorded next to the step they belong to. `approved_by` and `approved_at` sit on the same row for approval gates, which keeps the audit trail in one place instead of a separate approvals table.
- **`documents`** stores the text for the RAG step, with a size check in the database. `char_count` is a generated column.
- **`workflow_triggers`** has a generated `has_secret` column. The webhook secret lives in `config`, but the API never exposes `config`, only the flag (see the triggers section below).

## How the two permission layers are enforced differently

**Layer 1, organization and role scoping,** is done entirely with Hasura row permissions under a single custom role, `user`. I did not create separate `owner`, `editor` and `viewer` Hasura roles, because the role is not a property of the logged-in user, it depends on the row being accessed. Every table's `select`, `insert`, `update` and `delete` rule follows relationships back to `org_members` and checks `user_id = X-Hasura-User-Id`, plus `role` where it matters. For example, inserting a workflow requires an `org_members` row for that organization with the role `owner` or `editor`, and `created_by` must be the caller. The user and role conditions are written inside one `org_members` match, so they have to be true for the same row. Postgres refuses the row itself, so there is nothing to bypass from the client, including by guessing ids.

**Layer 2, step-level gating,** is split by when the decision is made:

- A static rule such as "only an owner can add, change or delete a `db_write` or `notify` step, or manage a webhook trigger" is still a row-level check at write time. The `insert`, `update` and `delete` rules use an `_or`: an owner branch, and an editor branch that adds `step_type NOT IN (db_write, notify)`. The update rule also has a post-update check, so an editor cannot turn a normal step into a restricted one.
- A decision made in the middle of a run cannot be a database permission. Approving a paused `approval_gate` is not a plain read or write, it resumes execution. It is enforced in the `approveStep` Action handler, which looks up the step's organization through its relationships and checks that the caller is an owner or editor before changing anything. If not, it returns a 403 and nothing is touched.

## Approval-gate pause and resume

The step loop in `backend/index.js` walks the workflow's steps in `step_order` and creates a `step_runs` row for each, updating its status as it goes. When it reaches an `approval_gate`, it sets that step run and the parent run to `paused` and returns. No later steps have rows yet.

`approveStep` handles the resume. After the role check, it updates the step run from `paused` to `succeeded` in a conditional update (the `where` includes `status = paused`), so two quick clicks cannot both succeed; the second one gets a 409. It then sets the run back to `running` and calls the same step loop, starting after the approved step and passing along the gate's input as the previous output. A workflow can have several gates in a row, each pausing and resuming on its own, and finished steps are never run again.

Every status change is written as it happens, so the subscription filtered by `workflow_run_id` shows each stage live, including the paused state, with no polling.

## Cross-org isolation

A user can only read rows of organizations where they have an `org_members` row, and `org_members` itself only returns the caller's own rows. For someone who is not a member of an organization, a direct `workflows_by_pk` query with that organization's real workflow id returns `null`, and `triggerWorkflowRun` returns a 403. The `null` comes from Hasura (layer 1), and the 403 comes from the handler's own check (layer 2). Because of that second check, a mistake in a future Hasura permission would not by itself open up another organization's workflows to be run.

You can check it with the demo data: `ownerA@test.com` only ever sees Org A, and a user with no membership in an organization gets nothing back for it.

## LLM integration

- **Provider and key.** `llm_call` and `rag_query` call the Gemini REST API from the Express backend only. The key is a server environment variable, sent in the `x-goog-api-key` header so it cannot end up in a URL or access log, and it is removed from error text. If a model reply contains the key, the reply is discarded. The browser never talks to Gemini.
- **Structured output and tool calling.** Gemini cannot use JSON mode and function calling in one request. A step with both runs the tool loop first, then makes a second plain call that turns the answer into the schema. The parsed JSON is checked against the schema on the server and retried when it does not fit, so later steps can rely on `output.json`. Tools are an allow-list per step (`calculator`, `get_current_time`), with at most three rounds.
- **Timeout, retry and errors.** One policy in `gemini.js` wraps every call: a request timeout, exponential backoff for transient failures only (429, 5xx, network, timeout, invalid JSON), and mapped, readable messages saved in `step_runs.error`. Problems that will not fix themselves (bad key, blocked content, a reply cut off by the output limit) fail immediately.
- **Offline mode.** `LLM_PROVIDER=mock` returns fixed replies in the same shape, which keeps demos and tests independent of the network and of API quotas.

## Prompt-injection guardrails

I treat this as layers, because pattern matching alone can be bypassed:

1. **Separation.** Anything that did not come from the workflow author (earlier step output, retrieved passages) is untrusted data. It is cleaned, capped, wrapped in `<untrusted_input>` tags, and the system prompt says never to follow instructions inside those tags.
2. **Detection.** A set of patterns flags common attacks. In `block` mode the step fails before the model is called, in `warn` mode it continues and records the flags. For RAG, flagged passages are dropped, so one poisoned document does not stop the whole answer.
3. **Output checks.** Each call gets a random canary token in its system prompt. A reply that contains the canary, the system rules or the API key is discarded.
4. **Least privilege.** The model only gets the tools a step lists, with validated arguments, and `calculator` uses a small parser instead of `eval`.

None of this is a guarantee. Separation and least privilege carry most of the weight, and the patterns are a cheap extra filter.

## Token and latency logging

The step loop measures each step's wall-clock time and stores it in `step_runs`. LLM and RAG steps add token counts summed across retries and tool rounds. Tokens are also saved for failed steps, because failed attempts still use quota. The run view shows them next to each step, and one `STEP_METRICS` JSON line per step goes to the backend log.

## RAG design

Documents are scoped to an organization with the same single-row `org_members` pattern as everything else: members read, owners and editors insert and delete, and `created_by` must be the caller. Retrieval is BM25 over paragraph-aware chunks of about 800 characters, computed when the step runs. That needs no extra API or vector store and is deterministic and easy to test. The cost is that it matches words, not meaning, so embedding-based retrieval is the first item on the improvement list. Gemini is asked for structured output (`answer`, `found`, `citations`) and has to answer only from the numbered passages. If nothing matches, the step answers "not found" without calling the model.

## Step editing, triggers and run history

- **Permissions live in the database.** `workflow_steps` has update and delete rules built on the same owner and editor branches as the insert rule. The UI hides or disables buttons to match, but Hasura is what enforces them. When a rule filters a row out, Hasura returns `null` instead of an error, so the UI treats `null` as "not allowed".
- **Reordering** swaps the `step_order` values of two neighbouring steps in one request. New steps get `max(step_order) + 1`, so gaps left by deleted steps never produce duplicate positions. Deleting a step also removes its past step runs (the existing foreign key cascades), and the confirmation dialog says so.
- **The webhook secret is write-only.** The `user` role cannot select `workflow_triggers.config`. It can read `id`, `trigger_type`, `created_at` and `has_secret`, so the UI can show that a secret exists without ever reading it. The backend reads the secret with the admin role to check requests. To change a secret, remove the webhook and add a new one.
- **Run history** reuses the live `step_runs` subscription, which also works for finished runs, so a past run opens with the same per-step detail as a live one.

## Deployment architecture

The three parts are deployed separately, the way they would run in production:

- **Database and GraphQL API:** nhost's managed cloud gives Postgres, Hasura and Auth in one place.
- **Backend:** the Express handler runs on Render. Hasura's two Actions (`triggerWorkflowRun`, `approveStep`) use its URL as their webhook handler, so the system works end to end without a local machine. Locally, an ngrok tunnel can stand in for it.
- **Frontend:** the React app runs on Vercel and talks to Hasura directly: GraphQL over HTTP for queries and mutations, and a WebSocket for the subscription.

On Render's free plan the service sleeps after about 15 minutes without traffic and needs 30 to 50 seconds to wake up. That only affects the first request after a pause.

## Testing

`npm test` in `backend/` runs 30 tests against a faked Gemini API. They cover retries and backoff, timeouts, error messages, key redaction, structured output and schema validation, the tool loop and its allow-list, the guardrails (detection, wrapping, output checks), the calculator, and chunking and ranking for RAG. The frontend is checked with ESLint and a production build.
