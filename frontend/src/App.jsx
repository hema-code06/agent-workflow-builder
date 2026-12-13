import { useState, useEffect } from "react";
import {
  useAuthenticationStatus,
  useSignInEmailPassword,
  useUserId,
  useSignOut,
} from "@nhost/react";
import { useQuery, useMutation, useSubscription, gql } from "@apollo/client";
import { useAccessToken } from "@nhost/react";
import { setApolloToken } from "./apollo";

const ADD_STEP = gql`
  mutation AddStep(
    $workflow_id: uuid!
    $step_order: Int!
    $step_type: String!
    $config: jsonb!
  ) {
    insert_workflow_steps_one(
      object: {
        workflow_id: $workflow_id
        step_order: $step_order
        step_type: $step_type
        config: $config
      }
    ) {
      id
      step_type
      step_order
    }
  }
`;

const CREATE_WORKFLOW = gql`
  mutation CreateWorkflow(
    $org_id: uuid!
    $name: String!
    $description: String
    $created_by: uuid!
    $now: timestamptz!
  ) {
    insert_workflows_one(
      object: {
        org_id: $org_id
        name: $name
        description: $description
        created_by: $created_by
        created_at: $now
        updated_at: $now
      }
    ) {
      id
      name
    }
  }
`;

const GET_WORKFLOWS = gql`
  query GetWorkflows($org_id: uuid!) {
    workflows(where: { org_id: { _eq: $org_id } }) {
      id
      name
      workflow_steps(order_by: { step_order: asc }) {
        step_type
        step_order
      }
      workflow_runs(order_by: { started_at: desc }, limit: 1) {
        id
        status
      }
    }
  }
`;

const GET_MY_ORGS = gql`
  query GetMyOrgs {
    org_members {
      org_id
      role
      organization {
        id
        name
        quota_limit
        quota_used
      }
    }
  }
`;

const TRIGGER_RUN = gql`
  mutation TriggerRun($workflow_id: uuid!) {
    triggerWorkflowRun(workflow_id: $workflow_id) {
      run_id
      status
    }
  }
`;

const APPROVE_STEP = gql`
  mutation Approve($step_run_id: uuid!) {
    approveStep(step_run_id: $step_run_id) {
      success
      message
    }
  }
`;

const STEP_RUNS_SUB = gql`
  subscription WatchRun($run_id: uuid!) {
    step_runs(
      where: { workflow_run_id: { _eq: $run_id } }
      order_by: { created_at: asc }
    ) {
      id
      status
      output
      error
      attempt_count
      latency_ms
      prompt_tokens
      completion_tokens
      total_tokens
      model
      workflow_step {
        step_type
        step_order
      }
    }
  }
`;

const GET_DOCUMENTS = gql`
  query GetDocuments($org_id: uuid!) {
    documents(where: { org_id: { _eq: $org_id } }, order_by: { created_at: desc }) {
      id
      name
      char_count
      created_at
    }
  }
`;

const ADD_DOCUMENT = gql`
  mutation AddDocument($org_id: uuid!, $name: String!, $content: String!, $created_by: uuid!) {
    insert_documents_one(
      object: { org_id: $org_id, name: $name, content: $content, created_by: $created_by }
    ) {
      id
    }
  }
`;

const DELETE_DOCUMENT = gql`
  mutation DeleteDocument($id: uuid!) {
    delete_documents_by_pk(id: $id) {
      id
    }
  }
`;

const MAX_DOC_CHARS = 100000;

const STEP_TEMPLATES = {
  llm_call: '{"prompt":"Summarize the input in one sentence."}',
  rag_query: '{"question":"What is the refund policy?","top_k":3}',
  http_request: '{"url":"https://api.github.com/zen","method":"GET"}',
  conditional_branch:
    '{"field":"text","condition":"refund","if_true":"escalate","if_false":"close"}',
  approval_gate: "{}",
  db_write: "{}",
  notify: '{"message":"Workflow finished"}',
};

function LoginScreen() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const { signInEmailPassword, isLoading, isError, error } =
    useSignInEmailPassword();

  return (
    <div
      style={{ maxWidth: 400, margin: "100px auto", fontFamily: "sans-serif" }}
    >
      <h2>Login</h2>
      <input
        placeholder="Email"
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        style={{
          display: "block",
          marginBottom: 10,
          width: "100%",
          padding: 8,
        }}
      />
      <input
        placeholder="Password"
        type="password"
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        style={{
          display: "block",
          marginBottom: 10,
          width: "100%",
          padding: 8,
        }}
      />
      <button
        onClick={() => signInEmailPassword(email, password)}
        disabled={isLoading}
        style={{ padding: 10, width: "100%" }}
      >
        {isLoading ? "Logging in..." : "Login"}
      </button>
      {isError && <p style={{ color: "red" }}>{error?.message}</p>}
    </div>
  );
}

function CreateWorkflowForm({ orgId, userId, onCreated }) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [createWorkflow, { loading, error }] = useMutation(CREATE_WORKFLOW);

  const handleSubmit = async () => {
    if (!name.trim()) return;
    try {
      await createWorkflow({
        variables: {
          org_id: orgId,
          name: name.trim(),
          description,
          created_by: userId,
          now: new Date().toISOString(),
        },
      });
    } catch {
      return;
    }
    setName("");
    setDescription("");
    onCreated();
  };

  return (
    <div style={{ border: "1px dashed #999", padding: 15, marginBottom: 20 }}>
      <h4>Create New Workflow</h4>
      <input
        placeholder="Workflow name"
        value={name}
        onChange={(e) => setName(e.target.value)}
        style={{ display: "block", marginBottom: 8, width: "100%", padding: 6 }}
      />
      <input
        placeholder="Description (optional)"
        value={description}
        onChange={(e) => setDescription(e.target.value)}
        style={{ display: "block", marginBottom: 8, width: "100%", padding: 6 }}
      />
      <button onClick={handleSubmit} disabled={loading || !name.trim()}>
        {loading ? "Creating..." : "Create Workflow"}
      </button>
      {error && <p style={{ color: "red" }}>{error.message}</p>}
    </div>
  );
}

function AddStepForm({ workflowId, currentStepCount, onAdded }) {
  const [stepType, setStepType] = useState("llm_call");
  const [configText, setConfigText] = useState(STEP_TEMPLATES.llm_call);
  const [addStep, { loading, error }] = useMutation(ADD_STEP);

  const handleSubmit = async () => {
    let parsedConfig;
    try {
      parsedConfig = JSON.parse(configText || "{}");
    } catch (e) {
      alert('Config must be valid JSON, e.g. {"prompt": "hello"}');
      return;
    }

    try {
      await addStep({
        variables: {
          workflow_id: workflowId,
          step_order: currentStepCount + 1,
          step_type: stepType,
          config: parsedConfig,
        },
      });
    } catch {
      return;
    }
    setConfigText(STEP_TEMPLATES[stepType] || "{}");
    onAdded();
  };

  return (
    <div
      style={{
        background: "#f0f0f0",
        padding: 10,
        marginTop: 10,
        marginBottom: 10,
      }}
    >
      <strong>Add Step (will be step #{currentStepCount + 1})</strong>
      <div style={{ marginTop: 8 }}>
        <select
          value={stepType}
          onChange={(e) => {
            setStepType(e.target.value);
            setConfigText(STEP_TEMPLATES[e.target.value] || "{}");
          }}
          style={{ marginRight: 8, padding: 4 }}
        >
          <option value="llm_call">llm_call</option>
          <option value="rag_query">rag_query</option>
          <option value="http_request">http_request</option>
          <option value="conditional_branch">conditional_branch</option>
          <option value="approval_gate">approval_gate</option>
          <option value="db_write">db_write</option>
          <option value="notify">notify</option>
        </select>
        <textarea
          placeholder='Config JSON, e.g. {"prompt":"hello"}'
          value={configText}
          rows={3}
          onChange={(e) => setConfigText(e.target.value)}
          style={{ width: "50%", padding: 4, marginRight: 8, verticalAlign: "top" }}
        />
        <button onClick={handleSubmit} disabled={loading}>
          {loading ? "Adding..." : "Add Step"}
        </button>
      </div>
      {error && <p style={{ color: "red" }}>{error.message}</p>}
    </div>
  );
}

function StepDetails({ sr }) {
  const out = sr.output || {};
  const preview =
    out.answer || out.text || (out.json ? JSON.stringify(out.json) : null);
  const flags = out.guardrail?.flags || [];
  const hasMetrics = sr.latency_ms !== null && sr.latency_ms !== undefined;
  return (
    <div style={{ fontSize: 13, color: "#444", marginTop: 4 }}>
      {hasMetrics && (
        <div>
          {sr.latency_ms} ms
          {sr.total_tokens !== null && sr.total_tokens !== undefined
            ? ` · ${sr.total_tokens} tokens (in ${sr.prompt_tokens} / out ${sr.completion_tokens})`
            : ""}
          {sr.model ? ` · ${sr.model}` : ""}
          {sr.attempt_count > 1 ? ` · ${sr.attempt_count} attempts` : ""}
        </div>
      )}
      {preview && sr.status === "succeeded" && (
        <div style={{ whiteSpace: "pre-wrap" }}>
          {String(preview).slice(0, 400)}
        </div>
      )}
      {out.tool_calls?.length > 0 && (
        <div>Tools used: {out.tool_calls.map((t) => t.name).join(", ")}</div>
      )}
      {out.sources?.length > 0 && (
        <div>
          Sources:{" "}
          {out.sources
            .filter((s) => s.cited)
            .map((s) => `${s.document} #${s.chunk}`)
            .join(", ") || "none cited"}
        </div>
      )}
      {flags.length > 0 && (
        <div style={{ color: "darkorange" }}>
          Guardrail flags: {flags.join(", ")}
        </div>
      )}
    </div>
  );
}

function DocumentsPanel({ orgId, userId, canEdit }) {
  const { data, refetch } = useQuery(GET_DOCUMENTS, {
    variables: { org_id: orgId },
  });
  const [addDocument, { loading, error }] = useMutation(ADD_DOCUMENT);
  const [deleteDocument, { error: deleteError }] = useMutation(DELETE_DOCUMENT);
  const [name, setName] = useState("");
  const [content, setContent] = useState("");
  const [fileError, setFileError] = useState(null);

  const handleFile = async (e) => {
    const file = e.target.files[0];
    e.target.value = "";
    if (!file) return;
    setFileError(null);
    if (!/\.(txt|md|csv|json)$/i.test(file.name)) {
      setFileError("Only .txt, .md, .csv or .json files are supported.");
      return;
    }
    const text = await file.text();
    if (text.length > MAX_DOC_CHARS) {
      setFileError(`File is too large (max ${MAX_DOC_CHARS.toLocaleString()} characters).`);
      return;
    }
    setName(file.name);
    setContent(text);
  };

  const handleSave = async () => {
    if (!name.trim() || !content.trim()) return;
    if (content.length > MAX_DOC_CHARS) {
      setFileError(`Text is too long (max ${MAX_DOC_CHARS.toLocaleString()} characters).`);
      return;
    }
    setFileError(null);
    try {
      await addDocument({
        variables: { org_id: orgId, name: name.trim(), content, created_by: userId },
      });
    } catch {
      return;
    }
    setName("");
    setContent("");
    refetch();
  };

  const handleDelete = async (id) => {
    try {
      await deleteDocument({ variables: { id } });
      refetch();
    } catch {
      // shown below via `deleteError`
    }
  };

  return (
    <div style={{ background: "#f0f0f0", padding: 10, marginBottom: 20 }}>
      <strong>Documents (searched by rag_query steps)</strong>
      {data?.documents.length === 0 && <p>No documents uploaded yet.</p>}
      {data?.documents.map((d) => (
        <div key={d.id} style={{ fontSize: 14, margin: "4px 0" }}>
          {d.name} — {d.char_count.toLocaleString()} chars{" "}
          <code style={{ fontSize: 11 }}>{d.id}</code>
          {canEdit && (
            <button style={{ marginLeft: 8 }} onClick={() => handleDelete(d.id)}>
              Delete
            </button>
          )}
        </div>
      ))}
      {canEdit && (
        <div style={{ marginTop: 8 }}>
          <input type="file" accept=".txt,.md,.csv,.json" onChange={handleFile} />
          <div style={{ marginTop: 6 }}>
            <input
              placeholder="Document name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              style={{ padding: 4, marginRight: 8 }}
            />
            <button onClick={handleSave} disabled={loading}>
              {loading ? "Saving..." : "Save document"}
            </button>
          </div>
          <textarea
            placeholder="…or paste text here"
            value={content}
            rows={4}
            onChange={(e) => setContent(e.target.value)}
            style={{ width: "100%", marginTop: 6, padding: 4, boxSizing: "border-box" }}
          />
        </div>
      )}
      {(fileError || error || deleteError) && (
        <p style={{ color: "red" }}>{fileError || (error || deleteError).message}</p>
      )}
    </div>
  );
}

function RunStatus({ runId, canApprove }) {
  const { data, loading } = useSubscription(STEP_RUNS_SUB, {
    variables: { run_id: runId },
  });
  const [approveStep, { loading: approving, error: approveError }] =
    useMutation(APPROVE_STEP);

  const handleApprove = async (stepRunId) => {
    try {
      await approveStep({ variables: { step_run_id: stepRunId } });
    } catch {
      // shown below via `approveError`
    }
  };

  if (loading) return <p>Loading run status...</p>;

  return (
    <div style={{ marginTop: 10, padding: 10, background: "#f5f5f5" }}>
      <strong>Live Run Status:</strong>
      {data?.step_runs.map((sr) => (
        <div
          key={sr.id}
          style={{
            padding: 8,
            margin: "4px 0",
            background: "#fff",
            border: "1px solid #ddd",
          }}
        >
          <span style={{ marginRight: 8 }}>
            #{sr.workflow_step?.step_order} {sr.workflow_step?.step_type}
          </span>
          <span
            style={{
              fontWeight: "bold",
              color:
                sr.status === "succeeded"
                  ? "green"
                  : sr.status === "failed"
                    ? "red"
                    : sr.status === "paused"
                      ? "orange"
                      : "blue",
            }}
          >
            {sr.status.toUpperCase()}
          </span>
          {sr.status === "paused" && canApprove && (
            <button
              style={{ marginLeft: 10 }}
              disabled={approving}
              onClick={() => handleApprove(sr.id)}
            >
              {approving ? "Approving..." : "Approve"}
            </button>
          )}
          {sr.error && <p style={{ color: "red" }}>{sr.error}</p>}
          <StepDetails sr={sr} />
        </div>
      ))}
      {approveError && <p style={{ color: "red" }}>{approveError.message}</p>}
    </div>
  );
}

function Dashboard() {
  const userId = useUserId();
  const { signOut } = useSignOut();
  const accessToken = useAccessToken();
  setApolloToken(accessToken);
  const {
    data: orgsData,
    loading: orgsLoading,
    error: orgsError,
  } = useQuery(GET_MY_ORGS);
  const [pickedOrgId, setPickedOrgId] = useState(null);
  const [activeRunId, setActiveRunId] = useState(null);
  const [activeWorkflowId, setActiveWorkflowId] = useState(null);
  const [runError, setRunError] = useState(null);

  const myOrgs = orgsData?.org_members || [];
  // open the first organization by default; a click on another one overrides it
  const selectedOrgId = pickedOrgId ?? myOrgs[0]?.org_id ?? null;
  const currentOrg = myOrgs.find((m) => m.org_id === selectedOrgId);

  const {
    data: workflowsData,
    loading: wfLoading,
    refetch,
    startPolling,
    stopPolling,
  } = useQuery(GET_WORKFLOWS, {
    variables: { org_id: selectedOrgId },
    skip: !selectedOrgId,
  });

  // keep "Last run" fresh (for owners, editors and viewers) while any run is in progress
  const hasActiveRun = workflowsData?.workflows.some((w) =>
    ["running", "paused"].includes(w.workflow_runs[0]?.status)
  );
  useEffect(() => {
    if (hasActiveRun) startPolling(3000);
    else stopPolling();
    return () => stopPolling();
  }, [hasActiveRun, startPolling, stopPolling]);

  const [triggerRun] = useMutation(TRIGGER_RUN);

  const handleRun = async (workflowId) => {
    setRunError(null);
    try {
      const res = await triggerRun({ variables: { workflow_id: workflowId } });
      setActiveRunId(res.data.triggerWorkflowRun.run_id);
      setActiveWorkflowId(workflowId);
      refetch();
    } catch (err) {
      setRunError({ workflowId, message: err.message });
    }
  };

  if (orgsLoading) return <p>Loading orgs...</p>;

  return (
    <div
      style={{ maxWidth: 800, margin: "40px auto", fontFamily: "sans-serif" }}
    >
      <div style={{ display: "flex", justifyContent: "space-between" }}>
        <h2>Workflow Builder</h2>
        <button onClick={signOut}>Sign Out</button>
      </div>

      <div style={{ marginBottom: 20 }}>
        <strong>Select Organization:</strong>
        {myOrgs.map((m) => (
          <button
            key={m.org_id}
            onClick={() => setPickedOrgId(m.org_id)}
            style={{
              marginLeft: 8,
              fontWeight: selectedOrgId === m.org_id ? "bold" : "normal",
            }}
          >
            {m.organization.name} ({m.role})
          </button>
        ))}
      </div>

      {currentOrg && (
        <p>
          Quota: {currentOrg.organization.quota_used} /{" "}
          {currentOrg.organization.quota_limit}
        </p>
      )}

      {currentOrg?.role === "viewer" && (
        <p style={{ color: "#555" }}>
          You have view-only access to this organization.
        </p>
      )}

      {currentOrg && currentOrg.role !== "viewer" && (
        <CreateWorkflowForm
          orgId={selectedOrgId}
          userId={userId}
          onCreated={refetch}
        />
      )}

      {currentOrg && (
        <DocumentsPanel
          key={selectedOrgId}
          orgId={selectedOrgId}
          userId={userId}
          canEdit={currentOrg.role !== "viewer"}
        />
      )}

      {wfLoading && <p>Loading workflows...</p>}

      {workflowsData?.workflows.map((wf) => (
        <div
          key={wf.id}
          style={{ border: "1px solid #ccc", padding: 15, marginBottom: 15 }}
        >
          <h3>{wf.name}</h3>
          <p>
            Steps:{" "}
            {wf.workflow_steps.map((s) => s.step_type).join(" → ") ||
              "none yet"}
          </p>
          <p>Last run: {wf.workflow_runs[0]?.status || "never run"}</p>

          {currentOrg?.role !== "viewer" && (
            <AddStepForm
              workflowId={wf.id}
              currentStepCount={wf.workflow_steps.length}
              onAdded={refetch}
            />
          )}

          {currentOrg?.role !== "viewer" && (
            <button onClick={() => handleRun(wf.id)}>Run Workflow</button>
          )}

          {runError?.workflowId === wf.id && (
            <p style={{ color: "red" }}>{runError.message}</p>
          )}

          {activeRunId && activeWorkflowId === wf.id && (
            <RunStatus
              runId={activeRunId}
              canApprove={currentOrg?.role !== "viewer"}
            />
          )}
        </div>
      ))}
    </div>
  );
}

export default function App() {
  const { isLoading, isAuthenticated } = useAuthenticationStatus();

  if (isLoading) return <p>Loading...</p>;
  if (!isAuthenticated) return <LoginScreen />;

  return <Dashboard />;
}