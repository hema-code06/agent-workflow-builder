const test = require('node:test');
const assert = require('node:assert');
const { calculate, runTool } = require('../tools');
const rag = require('../rag');

test('calculator evaluates safely', () => {
  assert.strictEqual(calculate('(1200 * 0.18) + 15'), 231);
  assert.strictEqual(calculate('2 ^ 3 ^ 2'), 512);
  assert.strictEqual(calculate('-4 + 10 % 4'), -2);
  assert.throws(() => calculate('1 / 0'), /division by zero/);
  assert.throws(() => calculate('process.exit()'), /unexpected/);
  assert.throws(() => calculate('2 +'), /unexpected/);
});

test('runTool enforces the allow-list and returns errors as data', () => {
  assert.deepStrictEqual(runTool('calculator', { expression: '1+1' }, ['calculator']), { result: 2 });
  assert.match(runTool('calculator', { expression: '1+1' }, []).error, /not allowed/);
  assert.match(runTool('calculator', { expression: '1/0' }, ['calculator']).error, /division/);
  assert.match(runTool('get_current_time', { timezone: 'Nope/Zone' }, ['get_current_time']).error, /unknown timezone/);
  assert.ok(runTool('get_current_time', { timezone: 'Asia/Kolkata' }, ['get_current_time']).iso);
});

const docs = [
  { id: 'd1', name: 'Refund policy', content: 'Refunds are issued within 14 days of a damaged product report.\n\nShipping is free above $50.' },
  { id: 'd2', name: 'Support hours', content: 'Support is available Monday to Friday, 9am to 6pm IST.' },
];

test('chunkText splits long text and keeps short paragraphs together', () => {
  assert.strictEqual(rag.chunkText('one\n\ntwo', 800).length, 1);
  const long = 'word '.repeat(1000);
  const chunks = rag.chunkText(long, 800, 100);
  assert.ok(chunks.length > 1 && chunks.every((c) => c.length <= 800));
});

test('retrieve ranks the relevant passage first and drops irrelevant ones', () => {
  const chunks = rag.buildChunks(docs);
  const top = rag.retrieve('How long do refunds take for a damaged product?', chunks, 2);
  assert.strictEqual(top[0].doc_id, 'd1');
  assert.deepStrictEqual(rag.retrieve('quantum chromodynamics', chunks, 3), []);
  assert.deepStrictEqual(rag.retrieve('the and of', chunks, 3), []);
});
