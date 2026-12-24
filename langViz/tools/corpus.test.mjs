import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'fs/promises';
import {ROOT, loaded, tokenizer} from './node-model.mjs';
import {loadCorpus, makeCorpus} from '../js/corpus.js';

const isPiece = (id) => !!tokenizer.idToToken(id)?.startsWith('##');
const text = await loadCorpus(loaded);
const corpus = makeCorpus(text, loaded.config.vocab_size, isPiece);
const plain = await readFile(ROOT + '../jibberjabber/bible.txt', 'utf8');
const spoken = (ids) =>
  ids
    .map((id, i) => {
      const tok = tokenizer.idToToken(id);
      const before = i ? tokenizer.idToToken(ids[i - 1]) : null;
      return (
        (tokenizer.needsSpaceBefore(before, tok) ? ' ' : '') +
        tok.replace('##', '')
      );
    })
    .join('');

test('the corpus is the training part of the Bible, and only that', () => {
  const all = tokenizer.encode(plain);
  assert.equal(text.length, all.length - Math.floor(all.length * 0.05));
  assert.ok(text.every((id, i) => id === all[i]));
});

test('counts agree with a plain search of the book', () => {
  for (const phrase of [
    'And it came to pass',
    'Thus saith the LORD',
    'the king of Babylon',
    'children of Israel went up',
  ]) {
    const ids = tokenizer.encode(phrase);
    const [piece, more] = corpus.pieces(ids);
    assert.equal(more, undefined);
    // none of these appear in the held-out part either
    const found = plain.match(new RegExp(`\\b${phrase}\\b`, 'g')).length;
    assert.equal(piece.at.length, found, phrase);
  }
});

test('pieces cover the text, are found where they say, and could not be longer', () => {
  const ids = tokenizer.encode(
    'And it came to pass, that the programmer went up to Jerusalem, and the ' +
      'word of the LORD came unto Jeremiah, saying, Eat no bread with Nebuzaradan',
  );
  const pieces = corpus.pieces(ids);
  let at = 0;
  for (const p of pieces) {
    assert.equal(p.start, at);
    at = p.end;
    const words = ids.slice(p.start, p.end);
    for (const q of p.at)
      assert.deepEqual(Array.from(text.subarray(q, q + words.length)), words);
    assert.ok(!isPiece(words[0]));
    if (!p.at.length || p.end === ids.length) continue;
    // the word that comes next never follows it in the book
    let end = p.end + 1;
    while (end < ids.length && isPiece(ids[end])) end++;
    const next = ids.slice(p.end, end).join();
    assert.ok(!corpus.following(p).some((w) => w.ids.join() === next));
  }
  assert.equal(at, ids.length);
  const unknown = pieces.filter((p) => !p.at.length);
  assert.deepEqual(
    unknown.map((p) => spoken(ids.slice(p.start, p.end))),
    ['programmer'],
  );
});

test('what follows a phrase adds up to its count', () => {
  const [piece] = corpus.pieces(tokenizer.encode('And it came to'));
  const next = corpus.following(piece);
  assert.deepEqual(
    next.map(({ids, n}) => [spoken(ids), n]),
    [['pass', 352]],
  );
});
