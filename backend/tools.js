// Server-side tools the model may call. Only tools named in a step's config.tools are
// exposed, and each one is pure/side-effect free.

// Safe arithmetic evaluator (no eval): + - * / % ^ and parentheses.
function calculate(expression) {
  const src = String(expression || '');
  if (!src.trim() || src.length > 200) throw new Error('expression must be 1-200 characters');
  const tokens = src.match(/\d+(?:\.\d+)?|[()+\-*/%^]|\S/g);
  let i = 0;
  const peek = () => tokens[i];
  const take = () => tokens[i++];

  function primary() {
    const t = take();
    if (t === '(') {
      const v = expr();
      if (take() !== ')') throw new Error('missing closing parenthesis');
      return v;
    }
    if (t !== undefined && /^\d/.test(t)) return parseFloat(t);
    throw new Error(`unexpected "${t ?? 'end of expression'}"`);
  }
  function unary() {
    if (peek() === '-') { take(); return -unary(); }
    if (peek() === '+') { take(); return unary(); }
    return primary();
  }
  function power() {
    const base = unary();
    if (peek() === '^') { take(); return Math.pow(base, power()); }
    return base;
  }
  function term() {
    let v = power();
    while (['*', '/', '%'].includes(peek())) {
      const op = take();
      const r = power();
      if (op === '*') v *= r;
      else if (op === '/') { if (r === 0) throw new Error('division by zero'); v /= r; }
      else v %= r;
    }
    return v;
  }
  function expr() {
    let v = term();
    while (['+', '-'].includes(peek())) {
      const op = take();
      const r = term();
      v = op === '+' ? v + r : v - r;
    }
    return v;
  }

  const result = expr();
  if (i < tokens.length) throw new Error(`unexpected "${tokens[i]}"`);
  if (!Number.isFinite(result)) throw new Error('result is not a finite number');
  return result;
}

const TOOLS = {
  calculator: {
    declaration: {
      name: 'calculator',
      description: 'Evaluate an arithmetic expression using + - * / % ^ and parentheses. Use it for any calculation instead of computing by hand.',
      parameters: {
        type: 'OBJECT',
        properties: { expression: { type: 'STRING', description: 'e.g. "(1200 * 0.18) + 15"' } },
        required: ['expression'],
      },
    },
    run: (args) => ({ result: calculate(args.expression) }),
  },
  get_current_time: {
    declaration: {
      name: 'get_current_time',
      description: 'Get the current date and time, optionally in an IANA timezone such as "Asia/Kolkata".',
      parameters: {
        type: 'OBJECT',
        properties: { timezone: { type: 'STRING', description: 'IANA timezone name; defaults to UTC' } },
      },
    },
    run: (args) => {
      const timeZone = args.timezone || 'UTC';
      const now = new Date();
      try {
        const formatted = new Intl.DateTimeFormat('en-US', { timeZone, dateStyle: 'full', timeStyle: 'long' }).format(now);
        return { iso: now.toISOString(), timezone: timeZone, formatted };
      } catch {
        throw new Error(`unknown timezone "${timeZone}"`);
      }
    },
  },
};

const TOOL_NAMES = Object.keys(TOOLS);

function getDeclarations(names) {
  return names.map((n) => TOOLS[n].declaration);
}

function runTool(name, args, allowed) {
  if (!allowed.includes(name) || !TOOLS[name]) return { error: `tool "${name}" is not allowed` };
  try {
    return TOOLS[name].run(args && typeof args === 'object' ? args : {});
  } catch (err) {
    return { error: err.message };
  }
}

module.exports = { TOOL_NAMES, getDeclarations, runTool, calculate };
