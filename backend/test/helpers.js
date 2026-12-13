function fakeFetch(script) {
  const calls = [];
  const fn = async (url, opts) => {
    calls.push({ url, opts, body: JSON.parse(opts.body) });
    const next = script.shift();
    if (!next) throw new Error('fakeFetch: script exhausted');
    if (next instanceof Error) throw next;
    return { status: next.status, text: async () => (typeof next.body === 'string' ? next.body : JSON.stringify(next.body)) };
  };
  fn.calls = calls;
  return fn;
}

const ok = (parts, usage = { promptTokenCount: 10, candidatesTokenCount: 5, totalTokenCount: 15 }, finishReason = 'STOP') => ({
  status: 200,
  body: { candidates: [{ content: { role: 'model', parts }, finishReason }], usageMetadata: usage },
});

const settings = (extra = {}) => ({ apiKey: 'test-key-123456789', provider: 'gemini', model: 'gemini-2.5-flash', backoffBaseMs: 1, ...extra });

module.exports = { fakeFetch, ok, settings };
