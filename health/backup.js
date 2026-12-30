// Backs up data/ to Google Drive as one compressed file per run, in a "Health
// backups" folder. data/ isn't in git, and some of it (old CPAP nights, old
// Aranet readings) can't be fetched again. Leaves out the Google credentials
// and what build.js makes from the rest. Older backups are kept.
// Usage: node health/backup.js

import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {createReadStream, mkdtempSync, openAsBlob, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pipeline} from 'node:stream/promises';
import {dataDir, googleFetch} from './googleAuth.js';

const skip = [
  'google-token.json',
  'google-client.json',
  'client_secret*',
  'health.duckdb*',
  'tables',
  'viz.json',
  '.DS_Store',
];
const api = 'https://www.googleapis.com/drive/v3/files';
const upload = 'https://www.googleapis.com/upload/drive/v3/files';
const folderType = 'application/vnd.google-apps.folder';

const post = (url, metadata) =>
  googleFetch('backup', url, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify(metadata),
  });

const day = new Date().toLocaleDateString('en-CA');
const name = `health-data-${day}.tar.gz`;
const tmp = mkdtempSync(join(tmpdir(), 'health-backup-'));
const path = join(tmp, name);
try {
  execFileSync(
    'tar',
    ['-czf', path, ...skip.map((s) => `--exclude=./${s}`), '-C', dataDir, '.'],
    {env: {...process.env, COPYFILE_DISABLE: '1'}},
  );
  const file = await openAsBlob(path);
  const hash = createHash('md5');
  await pipeline(createReadStream(path), hash);
  const md5 = hash.digest('hex');
  console.log(`${name}: ${Math.round(file.size / 1e6)} MB, uploading...`);

  // This app can only see files it made, so this never finds another folder.
  const q = `name = 'Health backups' and mimeType = '${folderType}' and trashed = false`;
  const {files} = await (
    await googleFetch('backup', `${api}?${new URLSearchParams({q})}`)
  ).json();
  const folder =
    files[0] ??
    (await (
      await post(api, {name: 'Health backups', mimeType: folderType})
    ).json());

  const session = await post(
    `${upload}?uploadType=resumable&fields=id,name,size,md5Checksum`,
    {name, parents: [folder.id]},
  );
  const saved = await (
    await googleFetch('backup', session.headers.get('location'), {
      method: 'PUT',
      body: file,
    })
  ).json();
  if (saved.md5Checksum !== md5)
    throw new Error(`Drive's copy doesn't match (${saved.md5Checksum})`);
  console.log(`Backed up to Drive: Health backups/${name}, checksum matches`);
} finally {
  rmSync(tmp, {recursive: true, force: true});
}
