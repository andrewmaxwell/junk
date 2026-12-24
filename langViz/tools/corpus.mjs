// The text the model learned from, as token ids, for “Is it copying?”.
//
//   node langViz/tools/corpus.mjs        (re-run after a retrain)
//
// Writes corpus.bin.gz: ln_f.w (ties the file to the vocabulary and weights),
// then uint16 ids. train.py holds out the last 5% to measure the model, so that
// part is left out here: the model never read it.
import {readFile, writeFile} from 'fs/promises';
import {gzipSync} from 'zlib';
import {ROOT, loaded, tokenizer} from './node-model.mjs';

const HELD_OUT = 0.05; // VAL_FRACTION in train.py
const text = await readFile(ROOT + '../jibberjabber/bible.txt', 'utf8');
const all = tokenizer.encode(text);
const ids = all.slice(0, all.length - Math.floor(all.length * HELD_OUT));
const {tensors, config} = loaded;
const file = Buffer.concat([
  Buffer.from(tensors.get('ln_f.w').buffer),
  Buffer.from(Uint16Array.from(ids).buffer),
]);
const zipped = gzipSync(file, {level: 9});
await writeFile(ROOT + 'corpus.bin.gz', zipped);
console.log(
  `corpus.bin.gz: ${ids.length.toLocaleString()} of ${all.length.toLocaleString()} tokens, ` +
    `${config.vocab.length} words, ${(zipped.length / 1024).toFixed(0)} KB`,
);
