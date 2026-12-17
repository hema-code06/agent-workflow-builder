import { useState } from "react";
import { useMutation } from "@apollo/client";
import { ADD_STEP, DELETE_STEP, SWAP_STEPS, UPDATE_STEP } from "../queries";
import {
  STEP_TEMPLATES,
  STEP_TYPES,
  canUseStepType,
  parseConfig,
  summarizeConfig,
} from "../lib";

function StepForm({ types, initialType, initialConfig, submitLabel, busy, onSubmit, onCancel }) {
  const [stepType, setStepType] = useState(initialType);
  const [configText, setConfigText] = useState(initialConfig);
  const [formError, setFormError] = useState(null);

  const handleSubmit = (e) => {
    e.preventDefault();
    const parsed = parseConfig(configText);
    if (parsed.error) {
      setFormError(parsed.error);
      return;
    }
    setFormError(null);
    onSubmit(stepType, parsed.value);
  };

  return (
    <form className="step-form" onSubmit={handleSubmit}>
      <div className="row top">
        <select
          value={stepType}
          onChange={(e) => {
            setStepType(e.target.value);
            setConfigText(STEP_TEMPLATES[e.target.value] || "{}");
          }}
        >
          {types.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </select>
        <textarea
          rows={3}
          value={configText}
          onChange={(e) => setConfigText(e.target.value)}
          placeholder='Config JSON, e.g. {"prompt":"hello"}'
        />
      </div>
      <div className="row">
        <button className="btn primary small" type="submit" disabled={busy}>
          {submitLabel}
        </button>
        {onCancel && (
          <button className="btn small" type="button" onClick={onCancel}>
            Cancel
          </button>
        )}
      </div>
      {formError && <p className="error">{formError}</p>}
    </form>
  );
}

export default function StepsPanel({ workflowId, steps, role, onChanged }) {
  const canEdit = role !== "viewer";
  const allowedTypes = STEP_TYPES.filter((t) => canUseStepType(role, t));

  const [editingId, setEditingId] = useState(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(null);

  const [addStep] = useMutation(ADD_STEP);
  const [updateStep] = useMutation(UPDATE_STEP);
  const [swapSteps] = useMutation(SWAP_STEPS);
  const [deleteStep] = useMutation(DELETE_STEP);

  const run = async (action) => {
    setBusy(true);
    setMessage(null);
    try {
      await action();
      await onChanged();
    } catch (err) {
      setMessage(err.message);
    } finally {
      setBusy(false);
    }
  };

  const nextOrder = steps.reduce((max, s) => Math.max(max, s.step_order), 0) + 1;

  const handleAdd = (stepType, config) =>
    run(() =>
      addStep({
        variables: {
          workflow_id: workflowId,
          step_order: nextOrder,
          step_type: stepType,
          config,
        },
      })
    );

  const handleUpdate = (step, stepType, config) =>
    run(async () => {
      const { data } = await updateStep({
        variables: { id: step.id, step_type: stepType, config },
      });
      if (!data?.update_workflow_steps_by_pk) {
        throw new Error("You are not allowed to change this step.");
      }
      setEditingId(null);
    });

  const handleMove = (index, direction) =>
    run(async () => {
      const a = steps[index];
      const b = steps[index + direction];
      const { data } = await swapSteps({
        variables: { a: a.id, aOrder: b.step_order, b: b.id, bOrder: a.step_order },
      });
      if (!data?.first || !data?.second) {
        throw new Error("You are not allowed to move these steps.");
      }
    });

  const handleDelete = (step, index) => {
    const ok = window.confirm(
      `Delete step ${index + 1} (${step.step_type})?\n\nIts entries in past run histories are removed too.`
    );
    if (!ok) return;
    run(async () => {
      const { data } = await deleteStep({ variables: { id: step.id } });
      if (!data?.delete_workflow_steps_by_pk) {
        throw new Error("You are not allowed to delete this step.");
      }
    });
  };

  return (
    <div>
      {steps.length === 0 && <p className="muted">No steps yet.</p>}

      {steps.map((step, index) => {
        const mine = canUseStepType(role, step.step_type);
        const prev = steps[index - 1];
        const next = steps[index + 1];
        const canUp = canEdit && mine && prev && canUseStepType(role, prev.step_type);
        const canDown = canEdit && mine && next && canUseStepType(role, next.step_type);

        if (editingId === step.id) {
          return (
            <div key={step.id} className="step-row">
              <span className="step-num">{index + 1}</span>
              <StepForm
                types={allowedTypes}
                initialType={step.step_type}
                initialConfig={JSON.stringify(step.config ?? {}, null, 2)}
                submitLabel="Save step"
                busy={busy}
                onSubmit={(type, config) => handleUpdate(step, type, config)}
                onCancel={() => setEditingId(null)}
              />
            </div>
          );
        }

        return (
          <div key={step.id} className="step-row">
            <span className="step-num">{index + 1}</span>
            <div className="grow">
              <span className="badge type">{step.step_type}</span>{" "}
              <span className="muted small">{summarizeConfig(step.config)}</span>
            </div>
            {canEdit && (
              <div className="row actions">
                <button
                  className="btn small"
                  title="Move up"
                  disabled={busy || !canUp}
                  onClick={() => handleMove(index, -1)}
                >
                  ↑
                </button>
                <button
                  className="btn small"
                  title="Move down"
                  disabled={busy || !canDown}
                  onClick={() => handleMove(index, 1)}
                >
                  ↓
                </button>
                <button
                  className="btn small"
                  title={mine ? "Edit step" : "Only an owner can edit this step"}
                  disabled={busy || !mine}
                  onClick={() => setEditingId(step.id)}
                >
                  Edit
                </button>
                <button
                  className="btn small danger"
                  title={mine ? "Delete step" : "Only an owner can delete this step"}
                  disabled={busy || !mine}
                  onClick={() => handleDelete(step, index)}
                >
                  Delete
                </button>
              </div>
            )}
          </div>
        );
      })}

      {message && <p className="error">{message}</p>}

      {canEdit && (
        <div className="add-step">
          <strong>Add step {steps.length + 1}</strong>
          <StepForm
            key={steps.length}
            types={allowedTypes}
            initialType="llm_call"
            initialConfig={STEP_TEMPLATES.llm_call}
            submitLabel={busy ? "Working…" : "Add step"}
            busy={busy}
            onSubmit={handleAdd}
          />
          {role === "editor" && (
            <p className="muted small">
              Editors cannot add or change <code>db_write</code> and <code>notify</code> steps.
            </p>
          )}
        </div>
      )}
    </div>
  );
}
