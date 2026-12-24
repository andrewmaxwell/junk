// The text the model learned from, and how to find words in it.

// Uint16Array of token ids. The file starts with ln_f.w, which ties it to the
// model it was made for (tools/corpus.mjs).
export async function loadCorpus({config, tensors}, base = '.') {
  const res = await fetch(`${base}/corpus.bin.gz`);
  if (!res.ok) throw new Error(`corpus.bin.gz: ${res.status}`);
  let buf = await res.arrayBuffer();
  // some servers unzip it on the way
  const [a, b] = new Uint8Array(buf, 0, 2);
  if (a === 0x1f && b === 0x8b)
    buf = await new Response(
      new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip')),
    ).arrayBuffer();
  const mark = new Float32Array(buf, 0, config.d_model);
  if (!mark.every((x, i) => x === tensors.get('ln_f.w')[i]))
    throw new Error('corpus.bin.gz is for another model');
  return new Uint16Array(buf, mark.byteLength);
}

// `isPiece(id)` says whether a token continues the word before it. Words only
// match whole: “king” is not found inside a longer word the model spells out.
export function makeCorpus(text, vocabSize, isPiece) {
  // where each token appears: places.subarray(from[id], from[id + 1])
  const from = new Uint32Array(vocabSize + 1);
  for (const id of text) from[id + 1]++;
  for (let i = 0; i < vocabSize; i++) from[i + 1] += from[i];
  const places = new Uint32Array(text.length);
  const next = from.slice();
  text.forEach((id, i) => (places[next[id]++] = i));

  // The longest run of whole words in `ids`, starting at `start`, that appears
  // in the text, and where: {start, end, at}. If even the first word never
  // does, that word alone with `at` empty.
  function longest(ids, start) {
    let hits = places.subarray(from[ids[start]], from[ids[start] + 1]);
    let end = start + 1;
    while (end < ids.length && isPiece(ids[end])) end++;
    let best = {start, end, at: []};
    for (end = start + 1; hits.length; end++) {
      const n = end - start;
      if (end === ids.length) {
        // it may still be spelling its last word, so take a partial match
        best = {start, end, at: hits};
        break;
      }
      if (!isPiece(ids[end])) {
        const whole = hits.filter((p) => !isPiece(text[p + n]));
        if (whole.length) best = {start, end, at: whole};
      }
      hits = hits.filter((p) => text[p + n] === ids[end]);
    }
    return best;
  }

  return {
    text,
    // Cut `ids` into as few pieces as possible that each appear in the text.
    pieces(ids) {
      const out = [];
      for (let i = 0; i < ids.length; i = out.at(-1).end)
        out.push(longest(ids, i));
      return out;
    },
    // The whole word starting at `at`, as token ids.
    wordAt(at) {
      let end = at + 1;
      while (end < text.length && isPiece(text[end])) end++;
      return Array.from(text.subarray(at, end));
    },
    // The words that follow a piece in the text: [{ids, n}], commonest first.
    following({start, end, at}) {
      const counts = new Map();
      for (const p of at) {
        const ids = this.wordAt(p + end - start);
        if (!ids.length) continue;
        const key = ids.join();
        const seen = counts.get(key);
        if (seen) seen.n++;
        else counts.set(key, {ids, n: 1});
      }
      return [...counts.values()].sort((a, b) => b.n - a.n);
    },
  };
}
