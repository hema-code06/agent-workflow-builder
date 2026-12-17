import { useEffect, useRef, useState } from "react";
import { useQuery } from "@apollo/client";
import { useAccessToken, useSignOut, useUserEmail, useUserId } from "@nhost/react";
import { setApolloToken } from "../apollo";
import { GET_MY_ORGS, GET_WORKFLOWS } from "../queries";
import CreateWorkflowForm from "./CreateWorkflowForm";
import DocumentsPanel from "./DocumentsPanel";
import WorkflowCard from "./WorkflowCard";

export default function Dashboard() {
  const userId = useUserId();
  const email = useUserEmail();
  const { signOut } = useSignOut();
  const accessToken = useAccessToken();
  setApolloToken(accessToken);

  const {
    data: orgsData,
    loading: orgsLoading,
    error: orgsError,
    refetch: refetchOrgs,
  } = useQuery(GET_MY_ORGS);
  const [pickedOrgId, setPickedOrgId] = useState(null);

  const myOrgs = orgsData?.org_members || [];
  const selectedOrgId = pickedOrgId ?? myOrgs[0]?.org_id ?? null;
  const currentOrg = myOrgs.find((m) => m.org_id === selectedOrgId);
  const role = currentOrg?.role;

  const {
    data: workflowsData,
    loading: wfLoading,
    error: wfError,
    refetch,
    startPolling,
    stopPolling,
  } = useQuery(GET_WORKFLOWS, {
    variables: { org_id: selectedOrgId },
    skip: !selectedOrgId,
  });

  const hasActiveRun = workflowsData?.workflows.some((w) =>
    ["running", "paused"].includes(w.workflow_runs[0]?.status)
  );
  const wasActive = useRef(false);
  useEffect(() => {
    if (hasActiveRun) {
      startPolling(3000);
    } else {
      stopPolling();
      if (wasActive.current) refetchOrgs();
    }
    wasActive.current = Boolean(hasActiveRun);
    return () => stopPolling();
  }, [hasActiveRun, startPolling, stopPolling, refetchOrgs]);

  if (orgsLoading) return <p className="center muted">Loading organizations…</p>;

  const quota = currentOrg?.organization;
  const quotaPercent = quota
    ? Math.min(100, Math.round((quota.quota_used / quota.quota_limit) * 100))
    : 0;

  return (
    <div className="page">
      <header className="topbar">
        <span className="brand">Agent Workflow Builder</span>
        <span className="row">
          <span className="muted small">{email}</span>
          <button className="btn small" onClick={signOut}>
            Sign out
          </button>
        </span>
      </header>


      <main className="container">
        {orgsError && <p className="error">{orgsError.message}</p>}

        {myOrgs.length === 0 && !orgsError && (
          <p className="muted">
            You are not a member of any organization yet.
            Ask an owner to add you.
          </p>
        )}

        <div className="org-tabs">
          {myOrgs.map((m) => (
            <button
              key={m.org_id}
              className={selectedOrgId === m.org_id ? "tab active" : "tab"}
              onClick={() => setPickedOrgId(m.org_id)}
            >
              {m.organization.name}
              <span className="muted small"> ({m.role})</span>
            </button>
          ))}
        </div>

        <div className="dashboard-layout">

          {/* LEFT: WORKFLOW MANAGEMENT */}
          <aside className="dashboard-left">

            {quota && (
              <section className="card">
                <div className="row between">
                  <strong>{quota.name}</strong>
                  <span className={`badge role-${role}`}>
                    {role}
                  </span>
                </div>

                <p className="muted small">
                  Usage: {quota.quota_used} / {quota.quota_limit} runs
                </p>

                <div className="meter">
                  <div
                    className="meter-fill"
                    style={{ width: `${quotaPercent}%` }}
                  />
                </div>
              </section>
            )}

            {currentOrg && role !== "viewer" && (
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
                canEdit={role !== "viewer"}
              />
            )}

          </aside>

          {/* RIGHT: EXECUTION MONITORING */}
          <section className="dashboard-right">

            <div className="section-title">
              <div>
                <h2>Workflow executions</h2>
                <p className="muted small">
                  Monitor workflow configuration and execution activity.
                </p>
              </div>
            </div>

            {wfLoading && !workflowsData && (
              <p className="muted">Loading workflows…</p>
            )}

            {wfError && (
              <p className="error">{wfError.message}</p>
            )}

            {workflowsData?.workflows.length === 0 && (
              <section className="card">
                <p className="muted">
                  No workflows in this organization yet.
                </p>
              </section>
            )}

            {workflowsData?.workflows.map((wf) => (
              <WorkflowCard
                key={wf.id}
                workflow={wf}
                role={role}
                onChanged={refetch}
              />
            ))}

          </section>
        </div>
      </main>
    </div>
  );
}
