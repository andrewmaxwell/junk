// Copies the CPAP SD card into data/cpap/ if it's plugged in. The card is the
// volume with a ResMed Identification.json. Only the machine's own files are
// copied, since the card also has old music on it. Files only get added or
// updated, so nights the machine has since deleted from the card stay. The
// card is ejected after a successful copy, ready to go back in the machine.
//
// STR.edf (the nightly summaries) only goes back about a year: the machine
// drops the oldest months from it now and then. So each one is saved under the
// day it starts, like STR-2025-11-22.edf, and ingest/cpap.js merges them.
// Usage: node health/copyCpapCard.js

import {execFileSync} from 'node:child_process';
import {copyFileSync, existsSync, mkdirSync, readdirSync} from 'node:fs';
import {join} from 'node:path';
import {dataDir} from './googleAuth.js';
import {readEdf} from './ingest/edf.js';

const cpapDir = join(dataDir, 'cpap');
const card = readdirSync('/Volumes')
  .map((v) => join('/Volumes', v))
  .find((v) => existsSync(join(v, 'Identification.json')));

if (card) {
  mkdirSync(cpapDir, {recursive: true});
  const out = execFileSync(
    'rsync',
    [
      '-a',
      '--itemize-changes',
      '--exclude=.*',
      '--include=/DATALOG/***',
      '--include=/SETTINGS/***',
      '--include=/Identification.*',
      '--exclude=*',
      `${card}/`,
      `${cpapDir}/`,
    ],
    {encoding: 'utf8'},
  );
  const strPath = join(card, 'STR.edf');
  const {start} = await readEdf(strPath);
  const strName = `STR-${start.toISOString().slice(0, 10)}.edf`;
  copyFileSync(strPath, join(cpapDir, strName));

  const changed = out.split('\n').filter((l) => l.startsWith('>f')).length;
  console.log(`CPAP: ${changed} files and ${strName} copied from ${card}`);
  try {
    execFileSync('diskutil', ['eject', card], {stdio: 'pipe'});
    console.log('CPAP: card ejected');
  } catch (e) {
    console.log(`CPAP: couldn't eject the card: ${e.stderr}`.trim());
  }
} else console.log('CPAP: SD card not plugged in');
