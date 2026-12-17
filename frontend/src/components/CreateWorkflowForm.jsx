import { useState } from "react";
import { useMutation } from "@apollo/client";
import { CREATE_WORKFLOW } from "../queries";

export default function CreateWorkflowForm({ orgId, userId, onCreated }) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [createWorkflow, { loading, error }] = useMutation(CREATE_WORKFLOW);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!name.trim()) return;
    try {
      await createWorkflow({
        variables: {
          org_id: orgId,
          name: name.trim(),
          description: description.trim() || null,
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
    <form className="card stack" onSubmit={handleSubmit}>
      <h3>New workflow</h3>
      <input
        placeholder="Workflow name"
        value={name}
        onChange={(e) => setName(e.target.value)}
      />
      <input
        placeholder="Description (optional)"
        value={description}
        onChange={(e) => setDescription(e.target.value)}
      />
      <button className="btn primary" type="submit" disabled={loading || !name.trim()}>
        {loading ? "Creating…" : "Create workflow"}
      </button>
      {error && <p className="error">{error.message}</p>}
    </form>
  );
}
