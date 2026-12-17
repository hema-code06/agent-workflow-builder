import { gql } from "@apollo/client";

export const GET_MY_ORGS = gql`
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

export const GET_WORKFLOWS = gql`
  query GetWorkflows($org_id: uuid!) {
    workflows(where: { org_id: { _eq: $org_id } }, order_by: { created_at: asc }) {
      id
      name
      description
      workflow_steps(order_by: { step_order: asc }) {
        id
        step_type
        step_order
        config
      }
      workflow_runs(order_by: { started_at: desc }, limit: 1) {
        id
        status
      }
    }
  }
`;

export const CREATE_WORKFLOW = gql`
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

export const ADD_STEP = gql`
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
    }
  }
`;

export const UPDATE_STEP = gql`
  mutation UpdateStep($id: uuid!, $step_type: String!, $config: jsonb!) {
    update_workflow_steps_by_pk(
      pk_columns: { id: $id }
      _set: { step_type: $step_type, config: $config }
    ) {
      id
    }
  }
`;

export const SWAP_STEPS = gql`
  mutation SwapSteps($a: uuid!, $aOrder: Int!, $b: uuid!, $bOrder: Int!) {
    first: update_workflow_steps_by_pk(
      pk_columns: { id: $a }
      _set: { step_order: $aOrder }
    ) {
      id
    }
    second: update_workflow_steps_by_pk(
      pk_columns: { id: $b }
      _set: { step_order: $bOrder }
    ) {
      id
    }
  }
`;

export const DELETE_STEP = gql`
  mutation DeleteStep($id: uuid!) {
    delete_workflow_steps_by_pk(id: $id) {
      id
    }
  }
`;

export const GET_TRIGGERS = gql`
  query GetTriggers($workflow_id: uuid!) {
    workflow_triggers(
      where: { workflow_id: { _eq: $workflow_id } }
      order_by: { created_at: asc }
    ) {
      id
      trigger_type
      has_secret
      created_at
    }
  }
`;

export const ADD_TRIGGER = gql`
  mutation AddTrigger($workflow_id: uuid!, $trigger_type: String!, $config: jsonb!) {
    insert_workflow_triggers_one(
      object: { workflow_id: $workflow_id, trigger_type: $trigger_type, config: $config }
    ) {
      id
    }
  }
`;

export const DELETE_TRIGGER = gql`
  mutation DeleteTrigger($id: uuid!) {
    delete_workflow_triggers_by_pk(id: $id) {
      id
    }
  }
`;

export const GET_RUNS = gql`
  query GetRuns($workflow_id: uuid!) {
    workflow_runs(
      where: { workflow_id: { _eq: $workflow_id } }
      order_by: { started_at: desc }
      limit: 20
    ) {
      id
      status
      started_at
      completed_at
    }
  }
`;

export const TRIGGER_RUN = gql`
  mutation TriggerRun($workflow_id: uuid!) {
    triggerWorkflowRun(workflow_id: $workflow_id) {
      run_id
      status
    }
  }
`;

export const APPROVE_STEP = gql`
  mutation Approve($step_run_id: uuid!) {
    approveStep(step_run_id: $step_run_id) {
      success
      message
    }
  }
`;

export const STEP_RUNS_SUB = gql`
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

export const GET_DOCUMENTS = gql`
  query GetDocuments($org_id: uuid!) {
    documents(where: { org_id: { _eq: $org_id } }, order_by: { created_at: desc }) {
      id
      name
      char_count
      created_at
    }
  }
`;

export const ADD_DOCUMENT = gql`
  mutation AddDocument($org_id: uuid!, $name: String!, $content: String!, $created_by: uuid!) {
    insert_documents_one(
      object: { org_id: $org_id, name: $name, content: $content, created_by: $created_by }
    ) {
      id
    }
  }
`;

export const DELETE_DOCUMENT = gql`
  mutation DeleteDocument($id: uuid!) {
    delete_documents_by_pk(id: $id) {
      id
    }
  }
`;
