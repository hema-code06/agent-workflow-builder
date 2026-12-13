const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function withRetry(fn, options = 1) {
  const opts = typeof options === 'number' ? { retries: options } : options;
  const { retries = 1, shouldRetry = () => true, backoffMs = () => 0 } = opts;
  let lastErr;
  for (let attempt = 1; attempt <= retries + 1; attempt++) {
    try {
      return { value: await fn(attempt), attempts: attempt };
    } catch (err) {
      lastErr = err;
      lastErr.attempts = attempt;
      console.warn(`Attempt ${attempt} failed:`, err.message);
      if (attempt > retries || !shouldRetry(err)) break;
      const wait = backoffMs(attempt);
      if (wait > 0) await sleep(wait);
    }
  }
  throw lastErr;
}

module.exports = { withRetry, sleep };
