require('dotenv').config();
const crypto = require('crypto');
const express = require('express');
const fetch = require('node-fetch');
const cors = require('cors');
const { withRetry } = require('./retry');
const { runLlmCall, runRagQuery } = require('./llmSteps');
const { getSettings } = require('./gemini');

const app = express();
app.use(cors());
app.use(express.json());

const HASURA_ENDPOINT = process.env.HASURA_GRAPHQL_ENDPOINT;
const ADMIN_SECRET = process.env.HASURA_ADMIN_SECRET;
const PORT = process.env.PORT || 4000;

if (!HASURA_ENDPOINT || !ADMIN_SECRET) {
  console.warn('WARNING: HASURA_GRAPHQL_ENDPOINT and/or HASURA_ADMIN_SECRET is not set — Hasura calls will fail.');
}

async function hasuraRequest(query, variables) {
  const res = await fetch(HASURA_ENDPOINT, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-hasura-admin-secret': ADMIN_SECRET,
    },
    body: JSON.stringify({ query, variables }),
  });
  const json = await res.json();
  if (json.errors) {
    console.error('Hasura error:', JSON.stringify(json.errors, null, 2));
    throw new Error(json.errors[0].message);
  }
  return json.data;
}

app.get('/health', (req, res) => {
  const llm = getSettings();
  res.json({ status: 'ok', llm: { provider: llm.provider, model: llm.model, configured: llm.provider === 'mock' || Boolean(llm.apiKey) } });
});

function assertPublicHttpUrl(rawUrl) {
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('http_request: config.url is missing or not a valid URL');
  }
  if (!['http:', 'https:'].includes(parsed.protocol)) {
    throw new Error('http_request: only http/https URLs are allowed');
  }
  const host = parsed.hostname.toLowerCase();
  const blocked =
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.internal') ||
    host === '::1' || host === '[::1]' ||
    /^127\./.test(host) ||
    /^10\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
    /^169\.254\./.test(host) ||
    host === '0.0.0.0';
  if (blocked) {
    throw new Error('http_request: internal or loopback addresses are not allowed');
  }
}

async function runHttpRequest(config) {
  assertPublicHttpUrl(config.url);
  return withRetry(async () => {
    const hasBody = config.body !== undefined && config.body !== null;
    const res = await fetch(config.url, {
      method: config.method || 'GET',
      headers: {
        ...(hasBody ? { 'Content-Type': 'application/json' } : {}),
        ...(config.headers || {}),
      },
      body: hasBody ? (typeof config.body === 'string' ? config.body : JSON.stringify(config.body)) : undefined,
      timeout: 10000,
    });
    if (!res.ok) {
      throw new Error(`HTTP request failed: ${res.status}`);
    }
    const data = await res.json().catch(() => ({}));
    return { status: res.status, data };
  }, 1);
}

async function runDbWrite(config, previousOutput) {
  return { saved: true, data: previousOutput };
}

async function runNotify(config, previousOutput) {
  console.log('NOTIFY:', config.message || 'Workflow notification', previousOutput);
  return { notified: true };
}

function runConditionalBranch(config, previousOutput) {
  const field = config.field || 'text';
  const value = String(field).split('.').reduce((o, k) => (o === null || o === undefined ? undefined : o[k]), previousOutput);
  const asText = value !== null && typeof value === 'object' ? JSON.stringify(value) : value;
  const matches =
    Boolean(config.condition) &&
    asText !== undefined && asText !== null &&
    String(asText).includes(config.condition);
  return { branch: matches ? (config.if_true || 'true_branch') : (config.if_false || 'false_branch') };
}


const GET_WORKFLOW_STEPS = `
  query GetWorkflowSteps($workflow_id: uuid!) {
    workflows_by_pk(id: $workflow_id) {
      org_id
      workflow_steps(order_by: { step_order: asc }) {
        id
        step_order
        step_type
        config
      }
    }
  }
`;

async function failRun(runId) {
  await hasuraRequest(`
    mutation FailRun($id: uuid!, $completed_at: timestamptz!) {
      update_workflow_runs_by_pk(pk_columns: { id: $id }, _set: { status: "failed", completed_at: $completed_at }) { id }
    }
  `, { id: runId, completed_at: new Date().toISOString() });
}

function stepMetrics(latencyMs, usage, model) {
  return {
    latency_ms: Math.round(latencyMs),
    prompt_tokens: usage ? usage.prompt_tokens : null,
    completion_tokens: usage ? usage.completion_tokens : null,
    total_tokens: usage ? usage.total_tokens : null,
    model: model || null,
  };
}

function logStepMetrics(entry) {
  console.log('STEP_METRICS', JSON.stringify(entry));
}

async function runSteps({ orgId, runId, steps, previousOutput }) {
  for (const step of steps) {
    const stepRunResult = await hasuraRequest(`
      mutation CreateStepRun($workflow_run_id: uuid!, $workflow_step_id: uuid!, $input: jsonb!) {
        insert_step_runs_one(object: {
          workflow_run_id: $workflow_run_id,
          workflow_step_id: $workflow_step_id,
          status: "running",
          input: $input,
          attempt_count: 1
        }) { id }
      }
    `, {
      workflow_run_id: runId,
      workflow_step_id: step.id,
      input: previousOutput || {},
    });
    const stepRunId = stepRunResult.insert_step_runs_one.id;

    const startedAt = Date.now();
    try {
      let result;

      if (step.step_type === 'llm_call') {
        result = await runLlmCall(step.config, previousOutput);
      } else if (step.step_type === 'rag_query') {
        result = await runRagQuery(step.config, previousOutput, { orgId, hasuraRequest });
      } else if (step.step_type === 'http_request') {
        const r = await runHttpRequest(step.config);
        result = { output: r.value, attempts: r.attempts };
      } else if (step.step_type === 'db_write') {
        result = { output: await runDbWrite(step.config, previousOutput) };
      } else if (step.step_type === 'notify') {
        result = { output: await runNotify(step.config, previousOutput) };
      } else if (step.step_type === 'conditional_branch') {
        result = { output: runConditionalBranch(step.config, previousOutput) };
      } else if (step.step_type === 'approval_gate') {

        await hasuraRequest(`
          mutation PauseStepRun($id: uuid!) {
            update_step_runs_by_pk(pk_columns: { id: $id }, _set: { status: "paused" }) { id }
          }
        `, { id: stepRunId });

        await hasuraRequest(`
          mutation PauseRun($id: uuid!) {
            update_workflow_runs_by_pk(pk_columns: { id: $id }, _set: { status: "paused" }) { id }
          }
        `, { id: runId });

        console.log('Run paused at approval_gate step:', step.id);
        return;
      } else {
        throw new Error(`Unknown step type: ${step.step_type}`);
      }

      const metrics = stepMetrics(Date.now() - startedAt, result.usage, result.model);
      await hasuraRequest(`
        mutation SucceedStepRun(
          $id: uuid!, $output: jsonb!, $attempts: Int!,
          $latency_ms: Int, $prompt_tokens: Int, $completion_tokens: Int, $total_tokens: Int, $model: String
        ) {
          update_step_runs_by_pk(pk_columns: { id: $id }, _set: {
            status: "succeeded", output: $output, attempt_count: $attempts,
            latency_ms: $latency_ms, prompt_tokens: $prompt_tokens,
            completion_tokens: $completion_tokens, total_tokens: $total_tokens, model: $model
          }) { id }
        }
      `, { id: stepRunId, output: result.output, attempts: result.attempts || 1, ...metrics });
      logStepMetrics({ runId, stepId: step.id, stepType: step.step_type, status: 'succeeded', ...metrics });

      previousOutput = result.output;

    } catch (stepErr) {
      console.error('Step failed:', step.id, stepErr.message);
      const metrics = stepMetrics(Date.now() - startedAt, stepErr.usage, null);
      await hasuraRequest(`
        mutation FailStepRun(
          $id: uuid!, $error: String!, $attempts: Int!,
          $latency_ms: Int, $prompt_tokens: Int, $completion_tokens: Int, $total_tokens: Int
        ) {
          update_step_runs_by_pk(pk_columns: { id: $id }, _set: {
            status: "failed", error: $error, attempt_count: $attempts,
            latency_ms: $latency_ms, prompt_tokens: $prompt_tokens,
            completion_tokens: $completion_tokens, total_tokens: $total_tokens
          }) { id }
        }
      `, {
        id: stepRunId,
        error: String(stepErr.message).slice(0, 1000),
        attempts: stepErr.attempts || 1,
        latency_ms: metrics.latency_ms,
        prompt_tokens: metrics.prompt_tokens,
        completion_tokens: metrics.completion_tokens,
        total_tokens: metrics.total_tokens,
      });
      logStepMetrics({ runId, stepId: step.id, stepType: step.step_type, status: 'failed', ...metrics, error: stepErr.message });
      await failRun(runId);
      return;
    }
  }

  await hasuraRequest(`
    mutation CompleteRun($id: uuid!, $completed_at: timestamptz!) {
      update_workflow_runs_by_pk(pk_columns: { id: $id }, _set: { status: "completed", completed_at: $completed_at }) { id }
    }
  `, { id: runId, completed_at: new Date().toISOString() });

  await hasuraRequest(`
    mutation IncrementQuota($org_id: uuid!) {
      update_organizations_by_pk(pk_columns: { id: $org_id }, _inc: { quota_used: 1 }) { id }
    }
  `, { org_id: orgId });
}

function runInBackground(label, runId, promise) {
  promise.catch(async (err) => {
    console.error(`${label} error:`, err);
    try {
      await failRun(runId);
    } catch (e) {
      console.error('Could not mark run as failed:', e.message);
    }
  });
}

async function executeWorkflowSteps(workflowId, runId) {
  const data = await hasuraRequest(GET_WORKFLOW_STEPS, { workflow_id: workflowId });
  const wf = data.workflows_by_pk;
  await runSteps({ orgId: wf.org_id, runId, steps: wf.workflow_steps, previousOutput: null });
}

async function resumeWorkflowSteps(workflowId, runId, approvedStepRunId) {
  const data = await hasuraRequest(GET_WORKFLOW_STEPS, { workflow_id: workflowId });
  const wf = data.workflows_by_pk;

  const approvedData = await hasuraRequest(`
    query GetApprovedStep($id: uuid!) {
      step_runs_by_pk(id: $id) {
        workflow_step_id
        input
      }
    }
  `, { id: approvedStepRunId });
  const approved = approvedData.step_runs_by_pk;

  const approvedIndex = wf.workflow_steps.findIndex(s => s.id === approved.workflow_step_id);
  if (approvedIndex === -1) {
    throw new Error('Approved step no longer exists in this workflow');
  }
  const remainingSteps = wf.workflow_steps.slice(approvedIndex + 1);

  await runSteps({
    orgId: wf.org_id,
    runId,
    steps: remainingSteps,
    previousOutput: approved.input || {},
  });
}


app.post('/trigger-workflow-run', async (req, res) => {
  try {
    const { input, session_variables } = req.body;
    const { workflow_id } = input;
    const callerUserId = session_variables && session_variables['x-hasura-user-id'];
    if (!callerUserId) {
      return res.status(401).json({ message: 'Not authenticated' });
    }

    console.log('Trigger requested for workflow:', workflow_id, 'by user:', callerUserId);

    const checkQuery = `
      query CheckAccess($workflow_id: uuid!, $user_id: uuid!) {
        workflows_by_pk(id: $workflow_id) {
          id
          org_id
          organization {
            quota_limit
            quota_used
            org_members(where: { user_id: { _eq: $user_id } }) {
              role
            }
          }
        }
      }
    `;
    const checkResult = await hasuraRequest(checkQuery, { workflow_id, user_id: callerUserId });
    const workflow = checkResult.workflows_by_pk;

    if (!workflow) {
      return res.status(400).json({ message: 'Workflow not found' });
    }
    const memberRow = workflow.organization.org_members[0];
    if (!memberRow || !['owner', 'editor'].includes(memberRow.role)) {
      return res.status(403).json({ message: 'Not authorized to trigger this workflow' });
    }
    if (workflow.organization.quota_used >= workflow.organization.quota_limit) {
      return res.status(403).json({ message: 'Organization quota exhausted' });
    }

    const createRunMutation = `
      mutation CreateRun($workflow_id: uuid!, $triggered_by: uuid) {
        insert_workflow_runs_one(object: { workflow_id: $workflow_id, triggered_by: $triggered_by, status: "running" }) {
          id
        }
      }
    `;
    const runResult = await hasuraRequest(createRunMutation, { workflow_id, triggered_by: callerUserId });
    const runId = runResult.insert_workflow_runs_one.id;

    res.json({ run_id: runId, status: 'running' });

    runInBackground('Background execution', runId, executeWorkflowSteps(workflow_id, runId));

  } catch (err) {
    console.error('trigger-workflow-run error:', err);
    if (!res.headersSent) res.status(500).json({ message: err.message });
  }
});


app.post('/approve-step', async (req, res) => {
  try {
    const { input, session_variables } = req.body;
    const { step_run_id } = input;
    const callerUserId = session_variables && session_variables['x-hasura-user-id'];
    if (!callerUserId) {
      return res.status(401).json({ message: 'Not authenticated' });
    }

    const getStepQuery = `
      query GetStepRun($id: uuid!, $user_id: uuid!) {
        step_runs_by_pk(id: $id) {
          id
          status
          workflow_run {
            id
            workflow_id
            workflow {
              org_id
              organization {
                org_members(where: { user_id: { _eq: $user_id } }) {
                  role
                }
              }
            }
          }
        }
      }
    `;
    const result = await hasuraRequest(getStepQuery, { id: step_run_id, user_id: callerUserId });
    const stepRun = result.step_runs_by_pk;

    if (!stepRun) {
      return res.status(400).json({ message: 'Step run not found' });
    }

    const memberRow = stepRun.workflow_run.workflow.organization.org_members[0];
    if (!memberRow || !['owner', 'editor'].includes(memberRow.role)) {
      return res.status(403).json({ message: 'Not authorized to approve this step' });
    }
    if (stepRun.status !== 'paused') {
      return res.status(400).json({ message: 'This step is not awaiting approval' });
    }

    const approveResult = await hasuraRequest(`
      mutation ApproveStepRun($id: uuid!, $approved_by: uuid!, $approved_at: timestamptz!) {
        update_step_runs(
          where: { id: { _eq: $id }, status: { _eq: "paused" } },
          _set: { status: "succeeded", approved_by: $approved_by, approved_at: $approved_at }
        ) { affected_rows }
      }
    `, { id: step_run_id, approved_by: callerUserId, approved_at: new Date().toISOString() });

    if (approveResult.update_step_runs.affected_rows === 0) {
      return res.status(409).json({ message: 'This step was already approved' });
    }

    const runId = stepRun.workflow_run.id;
    await hasuraRequest(`
      mutation ResumeRun($id: uuid!) {
        update_workflow_runs_by_pk(pk_columns: { id: $id }, _set: { status: "running" }) { id }
      }
    `, { id: runId });

    res.json({ success: true, message: 'Step approved, resuming run' });

    runInBackground('Background resume', runId, resumeWorkflowSteps(stepRun.workflow_run.workflow_id, runId, step_run_id));

  } catch (err) {
    console.error('approve-step error:', err);
    if (!res.headersSent) res.status(500).json({ message: err.message });
  }
});


function secretsMatch(provided, expected) {
  const a = Buffer.from(String(provided || ''));
  const b = Buffer.from(String(expected));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
app.post('/webhook-trigger/:workflow_id', async (req, res) => {
  try {
    const { workflow_id } = req.params;

    const wfQuery = `
      query WebhookCheck($workflow_id: uuid!) {
        workflows_by_pk(id: $workflow_id) {
          id
          workflow_triggers(where: { trigger_type: { _eq: "webhook" } }, limit: 1) {
            config
          }
          organization {
            quota_limit
            quota_used
            org_members(where: { role: { _eq: "owner" } }, limit: 1) {
              user_id
            }
          }
        }
      }
    `;
    let data;
    try {
      data = await hasuraRequest(wfQuery, { workflow_id });
    } catch (e) {
      if (/uuid/i.test(e.message)) return res.status(404).json({ message: 'Workflow not found' });
      throw e;
    }
    const wf = data.workflows_by_pk;
    if (!wf) return res.status(404).json({ message: 'Workflow not found' });

    const trigger = wf.workflow_triggers[0];
    if (!trigger) {
      return res.status(403).json({ message: 'Webhook trigger is not enabled for this workflow' });
    }
    const requiredSecret = trigger.config && trigger.config.secret;
    if (requiredSecret && !secretsMatch(req.get('x-webhook-secret'), requiredSecret)) {
      return res.status(401).json({ message: 'Invalid webhook secret' });
    }

    if (wf.organization.quota_used >= wf.organization.quota_limit) {
      return res.status(403).json({ message: 'Quota exhausted' });
    }

    const ownerId = wf.organization.org_members[0]?.user_id;

    const createRunMutation = `
      mutation CreateWebhookRun($workflow_id: uuid!, $triggered_by: uuid) {
        insert_workflow_runs_one(object: { workflow_id: $workflow_id, triggered_by: $triggered_by, status: "running" }) { id }
      }
    `;
    const runResult = await hasuraRequest(createRunMutation, { workflow_id, triggered_by: ownerId });
    const runId = runResult.insert_workflow_runs_one.id;

    res.json({ run_id: runId, status: 'running', trigger: 'webhook' });
    runInBackground('Background execution', runId, executeWorkflowSteps(workflow_id, runId));

  } catch (err) {
    console.error('webhook-trigger error:', err);
    if (!res.headersSent) res.status(500).json({ message: err.message });
  }
});

app.listen(PORT, () => {
  console.log(`Action handler running on port ${PORT}`);
});

module.exports = { hasuraRequest };
