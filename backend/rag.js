// Dependency-free retrieval for the rag_query step: paragraph-aware chunking and
// BM25 keyword ranking over the organization's uploaded text.

const STOPWORDS = new Set(
  'a an and are as at be but by for from has have how i if in into is it its of on or that the their then there these they this to was were what when where which who why will with you your'.split(' ')
);

function tokenize(text) {
  return (String(text || '').toLowerCase().match(/[\p{L}\p{N}]+/gu) || [])
    .filter((t) => t.length > 1 && !STOPWORDS.has(t))
    .map((t) => (t.length > 3 && t.endsWith('s') ? t.slice(0, -1) : t));
}

// Splits text into ~size-character chunks along paragraph boundaries; paragraphs longer
// than `size` are cut into overlapping windows.
function chunkText(text, size = 800, overlap = 100) {
  const paragraphs = String(text || '').replace(/\r\n/g, '\n').split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
  const pieces = [];
  for (const p of paragraphs) {
    if (p.length <= size) { pieces.push(p); continue; }
    for (let start = 0; start < p.length; start += size - overlap) {
      pieces.push(p.slice(start, start + size));
      if (start + size >= p.length) break;
    }
  }
  const chunks = [];
  let current = '';
  for (const piece of pieces) {
    if (current && current.length + piece.length + 2 > size) { chunks.push(current); current = piece; }
    else current = current ? `${current}\n\n${piece}` : piece;
  }
  if (current) chunks.push(current);
  return chunks;
}

// docs: [{ id, name, content }] -> flat chunk list
function buildChunks(docs, size, overlap) {
  const out = [];
  for (const doc of docs) {
    chunkText(doc.content, size, overlap).forEach((text, index) => {
      out.push({ doc_id: doc.id, doc_name: doc.name, chunk: index + 1, text });
    });
  }
  return out;
}

// BM25 ranking. Returns up to topK chunks with score > 0, best first.
function retrieve(query, chunks, topK = 3) {
  const terms = [...new Set(tokenize(query))];
  if (!terms.length || !chunks.length) return [];
  const docs = chunks.map((c) => {
    const tokens = tokenize(c.text);
    const tf = new Map();
    tokens.forEach((t) => tf.set(t, (tf.get(t) || 0) + 1));
    return { c, tf, len: tokens.length || 1 };
  });
  const avgLen = docs.reduce((s, d) => s + d.len, 0) / docs.length;
  const k1 = 1.5;
  const b = 0.75;
  const idf = new Map();
  for (const t of terms) {
    const df = docs.filter((d) => d.tf.has(t)).length;
    idf.set(t, Math.log(1 + (docs.length - df + 0.5) / (df + 0.5)));
  }
  return docs
    .map((d) => {
      let score = 0;
      for (const t of terms) {
        const f = d.tf.get(t) || 0;
        if (f) score += idf.get(t) * ((f * (k1 + 1)) / (f + k1 * (1 - b + (b * d.len) / avgLen)));
      }
      return { ...d.c, score: Math.round(score * 1000) / 1000 };
    })
    .filter((x) => x.score > 0)
    .sort((a, z) => z.score - a.score)
    .slice(0, topK);
}

module.exports = { tokenize, chunkText, buildChunks, retrieve };
