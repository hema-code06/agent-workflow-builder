import { useMutation, useSubscription } from "@apollo/client";
import { APPROVE_STEP, STEP_RUNS_SUB } from "../queries";

function StepDetails({ sr }) {
  const out = sr.output || {};
  const preview =
    out.answer || out.text || (out.json ? JSON.stringify(out.json) : null);
  const flags = out.guardrail?.flags || [];
  const hasMetrics = sr.latency_ms !== null && sr.latency_ms !== undefined;
  const cited = (out.sources || []).filter((s) => s.cited);

  return (
    <div className="step-details">
      {hasMetrics && (
        <div className="muted small">
          {sr.latency_ms} ms
          {sr.total_tokens !== null && sr.total_tokens !== undefined
            ? ` · ${sr.total_tokens} tokens (in ${sr.prompt_tokens} / out ${sr.completion_tokens})`
            : ""}
          {sr.model ? ` · ${sr.model}` : ""}
          {sr.attempt_count > 1 ? ` · ${sr.attempt_count} attempts` : ""}
        </div>
      )}
      {preview && sr.status === "succeeded" && (
        <div className="output">{String(preview).slice(0, 400)}</div>
      )}
      {out.tool_calls?.length > 0 && (
        <div className="muted small">
          Tools used: {out.tool_calls.map((t) => t.name).join(", ")}
        </div>
      )}
      {out.sources?.length > 0 && (
        <div className="muted small">
          Sources:{" "}
          {cited.map((s) => `${s.document} #${s.chunk}`).join(", ") ||
            "none cited"}
        </div>
      )}
      {flags.length > 0 && (
        <div className="warn small">Guardrail flags: {flags.join(", ")}</div>
      )}
    </div>
  );
}

export default function RunStatus({ runId, canApprove, onClose }) {
  const { data, loading, error } = useSubscription(STEP_RUNS_SUB, {
    variables: { run_id: runId },
  });
  const [approveStep, { loading: approving, error: approveError }] =
    useMutation(APPROVE_STEP);

  const handleApprove = async (stepRunId) => {
    try {
      await approveStep({ variables: { step_run_id: stepRunId } });
    } catch {
      // the message is shown below through approveError
    }
  };

  return (
    <div className="run-status">
      <div className="row between">
        <strong>Run status</strong>
        {onClose && (
          <button className="btn small" onClick={onClose}>
            Close
          </button>
        )}
      </div>

      {loading && <p className="muted">Loading run status…</p>}
      {error && <p className="error">{error.message}</p>}
      {data?.step_runs.length === 0 && (
        <p className="muted">No steps have started yet.</p>
      )}

      {data?.step_runs.map((sr) => (
        <div key={sr.id} className="step-run">
          <div className="row between">
            <span>
              #{sr.workflow_step?.step_order} {sr.workflow_step?.step_type}
            </span>
            <span className="row">
              <span className={`badge ${sr.status}`}>{sr.status}</span>
              {sr.status === "paused" && canApprove && (
                <button
                  className="btn small primary"
                  disabled={approving}
                  onClick={() => handleApprove(sr.id)}
                >
                  {approving ? "Approving…" : "Approve"}
                </button>
              )}
            </span>
          </div>
          {sr.error && <p className="error">{sr.error}</p>}
          <StepDetails sr={sr} />
        </div>
      ))}
      {approveError && <p className="error">{approveError.message}</p>}
    </div>
  );
}
