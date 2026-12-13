class LlmError extends Error {
  constructor(message, { code = 'llm_error', retryable = false, status, usage } = {}) {
    super(message);
    this.name = 'LlmError';
    this.code = code;
    this.retryable = retryable;
    this.status = status;
    this.usage = usage;
  }
}

class GuardrailError extends Error {
  constructor(message, { flags = [] } = {}) {
    super(message);
    this.name = 'GuardrailError';
    this.code = 'guardrail';
    this.retryable = false;
    this.flags = flags;
  }
}

module.exports = { LlmError, GuardrailError };
