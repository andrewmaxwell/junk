// "Is it copying?": the text cut into the longest pieces that appear word for
// word in the book the model learned from, and what the book says next where
// each piece ends.
import {loadCorpus, makeCorpus} from './corpus.js';

const esc = (s) =>
  s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const PASSAGES = 4;

// `odds(ids, word)` is the chance the model gives `word` (token ids) after
// `ids`, and `guesses(ids)` its likeliest next tokens. `text()` is the text on
// screen and `typed()` how much of it the visitor wrote. `redraw` runs when the pieces or the chosen one change.
export function makeCopying({
  root,
  loaded,
  tokenizer,
  chance,
  text,
  typed,
  odds,
  guesses,
  redraw,
}) {
  const {vocab} = loaded.config;
  const isPiece = (id) => vocab[id].startsWith('##');
  let corpus,
    loading,
    pieces = [],
    chosen = 0;

  const write = (ids) =>
    ids
      .map((id, i) => {
        const tok = vocab[id];
        const space = tokenizer.needsSpaceBefore(vocab[ids[i - 1]], tok);
        return (space ? ' ' : '') + tok.replace('##', '');
      })
      .join('');
  const wordCount = (ids) =>
    ids.filter((id) => /^[a-z]/i.test(vocab[id])).length;
  const times = (n) =>
    n < 3 ? ['once', 'twice'][n - 1] : `${n.toLocaleString('en')} times`;

  function row(word, share, p, picked) {
    const bar = (x, cls) =>
      `<i class="${cls}" style="width:${(100 * x).toFixed(1)}%"></i>`;
    return `<tr${picked ? ' class="picked"' : ''}><th>${esc(write(word))}</th>
      <td>${bar(share, 'book')}<span>${share === 1 ? '100%' : share ? chance(share) : 'never'}</span></td>
      <td>${bar(p, 'model')}<span>${chance(p)}</span></td></tr>`;
  }

  // What comes after the piece: in the book, and in the model's opinion.
  function sequel(piece, ids) {
    const context = ids.slice(0, piece.end);
    const next = corpus.following(piece);
    const total = next.reduce((sum, w) => sum + w.n, 0);
    let end = piece.end;
    while (end < ids.length && (end === piece.end || isPiece(ids[end]))) end++;
    const actual = ids.slice(piece.end, end);
    const words = next.slice(0, 4).map((w) => w.ids);
    const add = (word) =>
      words.some((w) => w.join() === word.join()) || words.push(word);
    guesses(context)
      .slice(0, 3)
      .forEach((id) => add([id]));
    if (actual.length) add(actual);
    const rows = words.map((word) => ({
      word,
      share: (next.find((w) => w.ids.join() === word.join())?.n ?? 0) / total,
      p: odds(context, word),
      picked: word.join() === actual.join(),
    }));
    rows.sort((a, b) => b.share - a.share || b.p - a.p);
    return `<table><thead><tr><th>What came next</th><td>in its Bible</td><td>model’s odds</td></tr></thead>
      ${rows.map((r) => row(r.word, r.share, r.p, r.picked)).join('')}</table>
      ${actual.length ? `<p>Here the text went on with <b>“${esc(write(actual))}”</b>, which never follows these words in its Bible. So a new piece starts.</p>` : ''}`;
  }

  function passages({start, end, at}) {
    const n = end - start;
    const {text} = corpus;
    const shown = Array.from(
      {length: Math.min(PASSAGES, at.length)},
      (_, i) => at[Math.floor((i * at.length) / Math.min(PASSAGES, at.length))],
    );
    const items = shown.map((p) => {
      let from = Math.max(0, p - 12),
        to = Math.min(text.length, p + n + 18);
      while (from < p && isPiece(text[from])) from++;
      while (to < text.length && isPiece(text[to])) to++;
      const part = (a, b) => Array.from(text.subarray(a, b));
      const gap = (i) =>
        tokenizer.needsSpaceBefore(vocab[text[i - 1]], vocab[text[i]])
          ? ' '
          : '';
      return `<li>…${esc(write(part(from, p)))}${p > from ? gap(p) : ''}<mark>${esc(write(part(p, p + n)))}</mark>${gap(p + n)}${esc(write(part(p + n, to)))}…</li>`;
    });
    return `<h3>Where it says that${at.length > PASSAGES ? `: ${PASSAGES} of ${at.length.toLocaleString('en')} places` : ''}</h3><ul>${items.join('')}</ul>`;
  }

  function summary() {
    const n = pieces.length,
      found = pieces.filter((p) => p.at.length).length;
    if (n === 1 && found)
      return 'All of this appears, word for word, in the Bible it learned from.';
    const unknown = n - found;
    return `This text is a patchwork of ${n} piece${n === 1 ? '' : 's'}. ${
      unknown
        ? `Except for ${unknown === 1 ? 'a word' : unknown + ' words'} it never read, each`
        : 'Each'
    } appears word for word in the Bible it learned from.`;
  }

  function render() {
    const ids = text();
    if (!corpus) return;
    const piece = pieces[chosen];
    const words = ids.slice(piece.start, piece.end);
    const n = wordCount(words);
    const verdict = !piece.at.length
      ? 'Its Bible never uses this word. The model has to spell it out in pieces.'
      : `In its Bible <b>${times(piece.at.length)}</b>. ` +
        (piece.start < typed()
          ? `${piece.end <= typed() ? 'You typed this' : 'You typed the start of this'}, so it says little about the model.`
          : n >= 8
            ? 'A run this long is hard to explain unless it memorized it.'
            : n <= 3
              ? 'A match this short proves little.'
              : '');
    root.innerHTML = `<h2>Is it copying?</h2>
      <p>${summary()} The brighter the patch, the longer the piece.</p>
      <div class="pieceNav"><button data-go="-1" aria-label="Previous piece"${chosen ? '' : ' disabled'}>←</button><span>Piece ${chosen + 1} of ${pieces.length} · ${n} word${n === 1 ? '' : 's'}</span><button data-go="1" aria-label="Next piece"${chosen < pieces.length - 1 ? '' : ' disabled'}>→</button></div>
      <blockquote style="${style(chosen)}">${esc(write(words))}</blockquote>
      <p>${verdict}</p>
      ${piece.at.length ? sequel(piece, ids) + passages(piece) : ''}
      <p class="fine">A match shows the words are in the book, not that the model took them from there. The book is the King James Bible without its last 5%, which was kept back to test the model.</p>`;
  }
  // Longer pieces get stronger color. Neighbors get different ones.
  const hues = [172, 36, 258, 8, 128, 212];
  function style(i) {
    const {start, end, at} = pieces[i];
    const strength = Math.min(1, (end - start) / 12);
    return at.length
      ? `--patch:hsl(${hues[i % hues.length]} 65% 62% / ${(0.13 + 0.5 * strength).toFixed(2)})`
      : '--patch:none';
  }
  function choose(i) {
    chosen = Math.max(0, Math.min(pieces.length - 1, i));
    render();
    root.scrollTop = 0;
    redraw();
  }
  root.addEventListener('click', (e) => {
    const go = e.target.closest('[data-go]')?.dataset.go;
    if (!go) return;
    choose(chosen + +go);
    const again = root.querySelector(`[data-go="${go}"]`);
    (again.disabled
      ? root.querySelector('[data-go]:not(:disabled)')
      : again
    )?.focus();
  });

  // The text changed: cut it again, keeping the chosen piece if it is still there.
  function update() {
    if (root.hidden || !corpus) return;
    const was = pieces[chosen];
    pieces = corpus.pieces(text());
    const same = pieces.findIndex((p) => p.start === was?.start);
    // at first, show the longest one that the model wrote
    const size = (p) =>
      p.at.length && p.start >= typed() ? p.end - p.start : 0;
    chosen =
      same >= 0
        ? same
        : pieces.reduce((a, p, i) => (size(p) > size(pieces[a]) ? i : a), 0);
    render();
  }

  return {
    update,
    async open() {
      pieces = [];
      chosen = 0;
      if (corpus) {
        update();
        return redraw();
      }
      root.innerHTML =
        '<h2>Is it copying?</h2><p>Fetching the Bible it learned from…</p>';
      try {
        const book = await (loading ??= loadCorpus(loaded));
        corpus ??= makeCorpus(book, vocab.length, isPiece);
      } catch (e) {
        loading = null; // opening it again retries
        console.error(e);
        root.innerHTML =
          '<h2>Is it copying?</h2><p>The Bible it learned from didn’t load. Check the connection, then close this and open it again.</p>';
        return;
      }
      update();
      redraw();
    },
    // For drawing the text: how to show the piece starting at word `a`, and
    // where it ends. Null if none starts there or the panel is closed.
    patch(a) {
      if (root.hidden) return null;
      const i = pieces.findIndex((p) => p.start === a);
      return i < 0
        ? null
        : {
            end: pieces[i].end,
            style: style(i),
            cls: `${pieces[i].at.length ? '' : ' unknown'}${i === chosen ? ' chosenPatch' : ''}`,
          };
    },
    choose: (a) => choose(pieces.findIndex((p) => a >= p.start && a < p.end)),
    get ready() {
      return !root.hidden && pieces.length > 0;
    },
  };
}
