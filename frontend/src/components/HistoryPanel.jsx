import { useQuery } from "@apollo/client";
import { GET_RUNS } from "../queries";
import { formatDuration, formatTime } from "../lib";

export default function HistoryPanel({ workflowId, activeRunId, onView }) {
  const { data, loading, error, refetch } = useQuery(GET_RUNS, {
    variables: { workflow_id: workflowId },
    fetchPolicy: "cache-and-network",
  });
  const runs = data?.workflow_runs || [];

  return (
    <div>
      <div className="row between">
        <span className="muted small">Last 20 runs, newest first.</span>
        <button className="btn small" onClick={() => refetch()}>
          Refresh
        </button>
      </div>

      {loading && !data && <p className="muted">Loading history…</p>}
      {error && <p className="error">{error.message}</p>}
      {data && runs.length === 0 && <p className="muted">This workflow has not run yet.</p>}

      {runs.map((run) => (
        <div key={run.id} className="row between list-row">
          <span>
            <span className={`badge ${run.status}`}>{run.status}</span>{" "}
            <span className="small">{formatTime(run.started_at)}</span>{" "}
            <span className="muted small">· {formatDuration(run.started_at, run.completed_at)}</span>
          </span>
          <button
            className="btn small"
            disabled={activeRunId === run.id}
            onClick={() => onView(run.id)}
          >
            {activeRunId === run.id ? "Showing" : "View steps"}
          </button>
        </div>
      ))}
    </div>
  );
}
