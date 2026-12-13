const nodeFetch = require('node-fetch');
const { withRetry } = require('./retry');
const { LlmError } = require('./errors');

const API_BASE = 'https://generativelanguage.googleapis.com/v1beta';
<<<<<<< HEAD
const DEFAULT_MODEL = 'gemini-3.5-flash-lite';
=======
const DEFAULT_MODEL = 'gemini-2.5-flash'; 
>>>>>>> 2fa32a6cec8f13fc291810e86027aa9f6fccc21d
function getSettings(env = process.env) {
  return {
    apiKey: env.GEMINI_API_KEY || env.LLM_API_KEY || '',
    provider: String(env.LLM_PROVIDER || 'gemini').toLowerCase(), 
    model: env.GEMINI_MODEL || DEFAULT_MODEL,
    backoffBaseMs: 1000,
  };
}

function redact(text, apiKey) {
  let s = String(text || '');
  if (apiKey) s = s.split(apiKey).join('[redacted]');
<<<<<<< HEAD
  return s.slice(0, 300);
=======
  return s.slice(0, 200);
>>>>>>> 2fa32a6cec8f13fc291810e86027aa9f6fccc21d
}


const SCHEMA_TYPES = ['STRING', 'NUMBER', 'INTEGER', 'BOOLEAN', 'ARRAY', 'OBJECT'];

function normalizeSchema(schema) {
  if (!schema || typeof schema !== 'object' || Array.isArray(schema)) {
    throw new LlmError('config.response_schema must be a JSON schema object, e.g. {"type":"object","properties":{...}}.', { code: 'bad_config' });
  }
  const out = {};
  let type = schema.type;
  if (Array.isArray(type)) {
    if (type.includes('null')) out.nullable = true;
    type = type.find((t) => t !== 'null');
  }
  type = String(type || '').toUpperCase();
  if (!SCHEMA_TYPES.includes(type)) {
    throw new LlmError(`config.response_schema has an unsupported type "${schema.type}". Use string, number, integer, boolean, array or object.`, { code: 'bad_config' });
  }
  out.type = type;
  if (schema.nullable) out.nullable = true;
  ['format', 'description'].forEach((k) => { if (schema[k] !== undefined) out[k] = schema[k]; });
  if (Array.isArray(schema.enum)) out.enum = schema.enum.map(String);
  if (Array.isArray(schema.required)) out.required = schema.required;
  if (schema.properties && typeof schema.properties === 'object') {
    out.properties = {};
    for (const [k, v] of Object.entries(schema.properties)) out.properties[k] = normalizeSchema(v);
  }
  if (schema.items) out.items = normalizeSchema(schema.items);
  return out;
}

function validateJson(value, schema, path = '$') {
  if (value === null) return schema.nullable ? null : `${path} is null`;
  switch (schema.type) {
    case 'STRING': if (typeof value !== 'string') return `${path} must be a string`; break;
    case 'NUMBER': if (typeof value !== 'number') return `${path} must be a number`; break;
    case 'INTEGER': if (!Number.isInteger(value)) return `${path} must be an integer`; break;
    case 'BOOLEAN': if (typeof value !== 'boolean') return `${path} must be a boolean`; break;
    case 'ARRAY': {
      if (!Array.isArray(value)) return `${path} must be an array`;
      if (schema.items) {
        for (let i = 0; i < value.length; i++) {
          const e = validateJson(value[i], schema.items, `${path}[${i}]`);
          if (e) return e;
        }
      }
      break;
    }
    case 'OBJECT': {
      if (typeof value !== 'object' || Array.isArray(value)) return `${path} must be an object`;
      for (const key of schema.required || []) {
        if (!(key in value)) return `${path}.${key} is required`;
      }
      for (const [key, sub] of Object.entries(schema.properties || {})) {
        if (key in value) {
          const e = validateJson(value[key], sub, `${path}.${key}`);
          if (e) return e;
        }
      }
      break;
    }
    default: break;
  }
  if (schema.enum && !schema.enum.includes(String(value))) return `${path} must be one of ${schema.enum.join(', ')}`;
  return null;
}


function httpError(status, payload, settings, model) {
  const apiMessage = redact(payload?.error?.message || payload?._raw || '', settings.apiKey);
  const detail = apiMessage ? ` (${apiMessage})` : '';
  if (status === 429) {
    return new LlmError(`Gemini rate limit or free-tier quota reached${detail}. Wait a moment and retry, or check your Gemini quota.`, { code: 'rate_limited', retryable: true, status });
  }
  if (status >= 500) {
    return new LlmError(`Gemini is temporarily unavailable (HTTP ${status})${detail}.`, { code: 'unavailable', retryable: true, status });
  }
  if (status === 404) {
    return new LlmError(`Gemini model "${model}" was not found${detail}. Check GEMINI_MODEL or config.model.`, { code: 'model_not_found', status });
  }
  if (status === 401 || status === 403 || /api key/i.test(apiMessage)) {
    return new LlmError(`Gemini rejected the API key or denied access (HTTP ${status}). Check GEMINI_API_KEY on the server${detail}.`, { code: 'auth', status });
  }
  return new LlmError(`Gemini rejected the request (HTTP ${status})${detail}.`, { code: 'bad_request', status });
}


function sampleFromSchema(s) {
  switch (s.type) {
    case 'STRING': return s.enum ? s.enum[0] : 'sample';
    case 'NUMBER': case 'INTEGER': return 0;
    case 'BOOLEAN': return true;
    case 'ARRAY': return s.items ? [sampleFromSchema(s.items)] : [];
    case 'OBJECT': return Object.fromEntries(Object.entries(s.properties || {}).map(([k, v]) => [k, sampleFromSchema(v)]));
    default: return null;
  }
}

async function mockGenerate(opts) {
  const started = Date.now();
  const last = opts.contents[opts.contents.length - 1];
  const prompt = (last.parts || []).map((p) => p.text || '').join('\n');
  let text;
  if (opts.schema) text = JSON.stringify(sampleFromSchema(opts.schema));
  else if (/refund/i.test(prompt)) text = 'This appears to be a refund request due to a damaged product. Recommending escalation for manual approval.';
  else text = 'Mock response: no special action needed.';
  const result = {
    text,
    functionCalls: [],
    content: { role: 'model', parts: [{ text }] },
    finishReason: 'STOP',
    model: 'mock',
    usage: { prompt_tokens: Math.ceil(prompt.length / 4), completion_tokens: Math.ceil(text.length / 4), total_tokens: 0 },
    attempts: 1,
    latency_ms: Date.now() - started,
  };
  result.usage.total_tokens = result.usage.prompt_tokens + result.usage.completion_tokens;
  if (opts.validate) opts.validate(result);
  return result;
}
async function generate(opts, deps = {}) {
  const settings = deps.settings || getSettings();
  const fetchImpl = deps.fetchImpl || nodeFetch;
  const model = opts.model || settings.model;
  const timeoutMs = opts.timeoutMs;

  if (settings.provider === 'mock') return mockGenerate({ ...opts, model });
  if (!settings.apiKey) {
    throw new LlmError('LLM is not configured: set GEMINI_API_KEY in the server environment (or set LLM_PROVIDER=mock for offline demos).', { code: 'not_configured' });
  }

  const generationConfig = {
    temperature: opts.temperature,
    maxOutputTokens: opts.maxOutputTokens,
  };
  if (opts.schema) {
    generationConfig.responseMimeType = 'application/json';
    generationConfig.responseSchema = opts.schema;
  }
  const budget = process.env.GEMINI_THINKING_BUDGET;
  if (budget !== undefined && budget !== '') generationConfig.thinkingConfig = { thinkingBudget: Number(budget) };
  else if (/^gemini-2\.5-flash/.test(model)) generationConfig.thinkingConfig = { thinkingBudget: 0 };

  const body = { contents: opts.contents, generationConfig };
  if (opts.system) body.systemInstruction = { parts: [{ text: opts.system }] };
  if (opts.tools && opts.tools.length) body.tools = [{ functionDeclarations: opts.tools }];

  const usage = { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 };
  const started = Date.now();

  async function callOnce() {
    let status;
    let payload;
    try {
      const res = await fetchImpl(`${API_BASE}/models/${encodeURIComponent(model)}:generateContent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': settings.apiKey },
        body: JSON.stringify(body),
        timeout: timeoutMs,
      });
      status = res.status;
      const raw = await res.text();
      try { payload = raw ? JSON.parse(raw) : {}; } catch { payload = { _raw: raw.slice(0, 200) }; }
    } catch (err) {
      if (err.type === 'request-timeout' || err.type === 'body-timeout' || err.name === 'AbortError') {
        throw new LlmError(`Gemini did not respond within ${timeoutMs} ms.`, { code: 'timeout', retryable: true });
      }
      throw new LlmError(`Could not reach Gemini (${err.code || err.type || 'network error'}).`, { code: 'network', retryable: true });
    }

    if (status < 200 || status >= 300) throw httpError(status, payload, settings, model);

    const meta = payload.usageMetadata || {};
    const prompt = meta.promptTokenCount || 0;
    const total = meta.totalTokenCount || prompt + (meta.candidatesTokenCount || 0);
    usage.prompt_tokens += prompt;
    usage.completion_tokens += Math.max(total - prompt, 0);
    usage.total_tokens += total;

    if (payload.promptFeedback?.blockReason) {
      throw new LlmError(`Gemini blocked the prompt (${payload.promptFeedback.blockReason}).`, { code: 'blocked' });
    }
    const cand = payload.candidates && payload.candidates[0];
    if (!cand) throw new LlmError('Gemini returned no response candidates.', { code: 'empty', retryable: true });
    if (['SAFETY', 'RECITATION', 'PROHIBITED_CONTENT', 'BLOCKLIST', 'SPII'].includes(cand.finishReason)) {
      throw new LlmError(`Gemini stopped the response (${cand.finishReason}).`, { code: 'blocked' });
    }
    const parts = (cand.content && cand.content.parts) || [];
    const text = parts.filter((p) => typeof p.text === 'string' && !p.thought).map((p) => p.text).join('');
    const functionCalls = parts.filter((p) => p.functionCall).map((p) => ({ name: p.functionCall.name, args: p.functionCall.args || {} }));
    if (cand.finishReason === 'MAX_TOKENS' && !functionCalls.length) {
      throw new LlmError('Gemini response was cut off (max_output_tokens reached). Increase config.max_output_tokens.', { code: 'truncated' });
    }
    if (!text && !functionCalls.length) throw new LlmError('Gemini returned an empty response.', { code: 'empty', retryable: true });

    const result = { text, functionCalls, content: cand.content, finishReason: cand.finishReason, model };
    if (opts.validate) opts.validate(result);
    return result;
  }

  try {
    const { value, attempts } = await withRetry(callOnce, {
      retries: opts.retries,
      shouldRetry: (e) => e.retryable === true,
      backoffMs: (attempt) => Math.min(settings.backoffBaseMs * 2 ** (attempt - 1), 8000),
    });
    return { ...value, usage, attempts, latency_ms: Date.now() - started };
  } catch (err) {
    err.usage = usage;
    err.latency_ms = Date.now() - started;
    throw err;
  }
}

module.exports = { generate, getSettings, normalizeSchema, validateJson, DEFAULT_MODEL };
