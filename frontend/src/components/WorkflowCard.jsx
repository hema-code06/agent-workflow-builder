import { useState } from "react";
import { useMutation } from "@apollo/client";
import { TRIGGER_RUN } from "../queries";
import RunStatus from "./RunStatus";
import StepsPanel from "./StepsPanel";
import TriggersPanel from "./TriggersPanel";
import HistoryPanel from "./HistoryPanel";

const TABS = [
  ["steps", "Steps"],
  ["triggers", "Triggers"],
  ["history", "History"],
];

export default function WorkflowCard({ workflow, role, onChanged }) {
  const [tab, setTab] = useState("steps");
  const [viewRunId, setViewRunId] = useState(null);
  const [runError, setRunError] = useState(null);
  const [triggerRun, { loading: starting }] = useMutation(TRIGGER_RUN);

  const canRun = role !== "viewer";
  const lastStatus = workflow.workflow_runs[0]?.status;

  const handleRun = async () => {
    setRunError(null);
    try {
      const res = await triggerRun({ variables: { workflow_id: workflow.id } });
      setViewRunId(res.data.triggerWorkflowRun.run_id);
      onChanged();
    } catch (err) {
      setRunError(err.message);
    }
  };

  return (
    <section className="card">
      <div className="row between">
        <div>
          <h3>{workflow.name}</h3>
          {workflow.description && <p className="muted small">{workflow.description}</p>}
        </div>
        <div className="row">
          <span className={`badge ${lastStatus || "never"}`}>
            {lastStatus ? `last run: ${lastStatus}` : "never run"}
          </span>
          {canRun && (
            <button className="btn primary" onClick={handleRun} disabled={starting}>
              {starting ? "Starting…" : "Run workflow"}
            </button>
          )}
        </div>
      </div>

      {runError && <p className="error">{runError}</p>}

      {viewRunId && (
        <RunStatus
          runId={viewRunId}
          canApprove={canRun}
          onClose={() => setViewRunId(null)}
        />
      )}

      <div className="tabs">
        {TABS.map(([id, label]) => (
          <button
            key={id}
            className={tab === id ? "tab active" : "tab"}
            onClick={() => setTab(id)}
          >
            {label}
            {id === "steps" ? ` (${workflow.workflow_steps.length})` : ""}
          </button>
        ))}
      </div>

      {tab === "steps" && (
        <StepsPanel
          workflowId={workflow.id}
          steps={workflow.workflow_steps}
          role={role}
          onChanged={onChanged}
        />
      )}
      {tab === "triggers" && <TriggersPanel workflowId={workflow.id} role={role} />}
      {tab === "history" && (
        <HistoryPanel
          workflowId={workflow.id}
          activeRunId={viewRunId}
          onView={setViewRunId}
        />
      )}
    </section>
  );
}
