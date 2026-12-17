export const STEP_TYPES = [
  "llm_call",
  "rag_query",
  "http_request",
  "conditional_branch",
  "approval_gate",
  "db_write",
  "notify",
];

// Only owners may create or change these (enforced by Hasura; the UI just hides them).
export const OWNER_ONLY_STEP_TYPES = ["db_write", "notify"];

export const STEP_TEMPLATES = {
  llm_call: '{"prompt":"Summarize the input in one sentence."}',
  rag_query: '{"question":"What is the refund policy?","top_k":3}',
  http_request: '{"url":"https://api.github.com/zen","method":"GET"}',
  conditional_branch:
    '{"field":"text","condition":"refund","if_true":"escalate","if_false":"close"}',
  approval_gate: "{}",
  db_write: "{}",
  notify: '{"message":"Workflow finished"}',
};

export const MAX_DOC_CHARS = 100000;

export function canUseStepType(role, stepType) {
  if (role === "owner") return true;
  if (role === "editor") return !OWNER_ONLY_STEP_TYPES.includes(stepType);
  return false;
}

export function summarizeConfig(config, max = 90) {
  const text = JSON.stringify(config ?? {});
  if (text === "{}") return "no settings";
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

export function parseConfig(text) {
  try {
    const value = JSON.parse(text || "{}");
    if (value === null || typeof value !== "object" || Array.isArray(value)) {
      return { error: "Config must be a JSON object, e.g. {\"prompt\": \"hello\"}" };
    }
    return { value };
  } catch {
    return { error: "Config is not valid JSON." };
  }
}

export function formatTime(iso) {
  if (!iso) return "—";
  return new Date(iso).toLocaleString(undefined, {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

export function formatDuration(start, end) {
  if (!start || !end) return "—";
  const ms = new Date(end) - new Date(start);
  if (ms < 1000) return `${ms} ms`;
  return `${(ms / 1000).toFixed(1)} s`;
}

export function randomSecret() {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}
