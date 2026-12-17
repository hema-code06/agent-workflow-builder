import { useState } from "react";
import { useMutation, useQuery } from "@apollo/client";
import { ADD_TRIGGER, DELETE_TRIGGER, GET_TRIGGERS } from "../queries";
import { BACKEND_URL } from "../config";
import { formatTime, randomSecret } from "../lib";

export default function TriggersPanel({ workflowId, role }) {
  const isOwner = role === "owner";
  const { data, loading, error, refetch } = useQuery(GET_TRIGGERS, {
    variables: { workflow_id: workflowId },
    fetchPolicy: "cache-and-network",
  });
  const [addTrigger, { loading: adding }] = useMutation(ADD_TRIGGER);
  const [deleteTrigger] = useMutation(DELETE_TRIGGER);

  const [secret, setSecret] = useState("");
  const [created, setCreated] = useState(null);
  const [message, setMessage] = useState(null);
  const [copied, setCopied] = useState(false);

  const webhooks = (data?.workflow_triggers || []).filter(
    (t) => t.trigger_type === "webhook"
  );
  const url = `${BACKEND_URL}/webhook-trigger/${workflowId}`;

  const handleAdd = async (e) => {
    e.preventDefault();
    setMessage(null);
    const config = secret.trim() ? { secret: secret.trim() } : {};
    try {
      await addTrigger({
        variables: { workflow_id: workflowId, trigger_type: "webhook", config },
      });
      setCreated(secret.trim() || null);
      setSecret("");
      refetch();
    } catch (err) {
      setMessage(err.message);
    }
  };

  const handleDelete = async (id) => {
    if (!window.confirm("Remove this webhook? Callers using its URL will get an error.")) return;
    setMessage(null);
    try {
      const res = await deleteTrigger({ variables: { id } });
      if (!res.data?.delete_workflow_triggers_by_pk) {
        throw new Error("You are not allowed to remove this trigger.");
      }
      setCreated(null);
      refetch();
    } catch (err) {
      setMessage(err.message);
    }
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setMessage("Could not copy. Select the address and copy it manually.");
    }
  };

  return (
    <div>
      <div className="list-row">
        <span className="badge type">manual</span>{" "}
        <span className="muted small">
          Always available through the Run workflow button.
        </span>
      </div>

      {loading && !data && <p className="muted">Loading triggers…</p>}
      {error && <p className="error">{error.message}</p>}

      {webhooks.map((t) => (
        <div key={t.id} className="list-row stack">
          <div className="row between">
            <span>
              <span className="badge type">webhook</span>{" "}
              <span className="muted small">
                {t.has_secret ? "secret required" : "no secret"} · added {formatTime(t.created_at)}
              </span>
            </span>
            {isOwner && (
              <button className="btn small danger" onClick={() => handleDelete(t.id)}>
                Remove
              </button>
            )}
          </div>
          <div className="row">
            <code className="url">POST {url}</code>
            <button className="btn small" onClick={handleCopy}>
              {copied ? "Copied" : "Copy URL"}
            </button>
          </div>
          {t.has_secret && (
            <p className="muted small">
              Send the secret in the <code>x-webhook-secret</code> header. It cannot be shown again.
            </p>
          )}
        </div>
      ))}

      {created && (
        <p className="notice">
          Webhook created. Save this secret now, it will not be shown again:{" "}
          <code>{created}</code>
        </p>
      )}

      {isOwner && webhooks.length === 0 && (
        <form className="stack" onSubmit={handleAdd}>
          <strong>Add a webhook</strong>
          <div className="row">
            <input
              placeholder="Secret (optional)"
              value={secret}
              onChange={(e) => setSecret(e.target.value)}
            />
            <button className="btn small" type="button" onClick={() => setSecret(randomSecret())}>
              Generate
            </button>
          </div>
          <button className="btn primary" type="submit" disabled={adding}>
            {adding ? "Adding…" : "Add webhook"}
          </button>
          <p className="muted small">
            Without a secret, anyone who knows the workflow id can start a run.
          </p>
        </form>
      )}
      {isOwner && webhooks.length > 0 && (
        <p className="muted small">To change the secret, remove the webhook and add a new one.</p>
      )}
      {!isOwner && (
        <p className="muted small">Only owners can add or remove webhook triggers.</p>
      )}
      {message && <p className="error">{message}</p>}
    </div>
  );
}
