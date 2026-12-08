import fs from 'fs';
import {execSync, execFile} from 'child_process';
import {promisify} from 'util';
import sharp from 'sharp';
import {optimizeImage, makeThumb} from './optimizeImages.js';

const run = promisify(execFile);

// README text to search, without markdown syntax, capped so long READMEs don't dominate
const searchText = (markdown) =>
  markdown
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/^\s*[-*+]\s+/gm, ' ')
    .replace(/[#*`>|~]+|-{2,}/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 4000);

// When each project was made: the median age of its code. Every line of code is dated by the
// commit that last changed it (git blame, ignoring whitespace and the formatting-only commits in
// .git-blame-ignore-revs), and uncommitted lines count as today. So a project started long ago
// and remade recently lands on the remake.
const code = /\.(js|html|css|glsl|wgsl|frag|vert)$/;
const lineTimes = async (file) => {
  const {stdout} = await run(
    'git',
    [
      'blame',
      '-w',
      '--ignore-revs-file',
      '.git-blame-ignore-revs',
      '--line-porcelain',
      file,
    ],
    {maxBuffer: 1 << 28},
  );
  return [...stdout.matchAll(/^author-time (\d+)$/gm)].map((m) => +m[1]);
};
const madeOn = async (dir) => {
  const files = execSync(`git ls-files -- ${dir}`)
    .toString()
    .split('\n')
    .filter((f) => code.test(f));
  const times = (await Promise.all(files.map(lineTimes)))
    .flat()
    .sort((a, b) => a - b);
  if (!times.length) return new Date().toISOString().slice(0, 10);
  const median = times[Math.floor(times.length / 2)];
  return new Date(median * 1000).toISOString().slice(0, 10);
};

const dirs = fs
  .readdirSync('.')
  .filter(
    (filePath) =>
      fs.existsSync(`./${filePath}/README.md`) &&
      fs.existsSync(`./${filePath}/index.html`) &&
      fs.existsSync(`./${filePath}/image.png`),
  );
const data = [];
for (const filePath of dirs) {
  const [firstLine, ...rest] = fs
    .readFileSync(filePath + '/README.md')
    .toString()
    .split('\n');
  // `Title - Short description`, or `Title - 2013 - Short description` for a project from before
  // this repo's history began, where git can't tell; a month or day (2013-06, 2013-06-14) works too
  const [title, ...parts] = firstLine.trim().split(' - ');
  const made = /^\d{4}(-\d\d){0,2}$/.test(parts[0]) ? parts.shift() : null;
  const date = made ?? (await madeOn(filePath));
  data.push({
    filePath,
    title,
    date,
    year: Number(date.slice(0, 4)),
    desc: parts.join(' - '),
    preview: fs.existsSync(`home/previews/${filePath}.mp4`),
    text: searchText(rest.join('\n')),
  });
}
// newest first
data.sort(
  (a, b) => b.date.localeCompare(a.date) || (a.title < b.title ? -1 : 1),
);

fs.writeFileSync('./home/data.json', JSON.stringify(data, null, 2));

// shrink any screenshots that are bigger than they need to be, and make the homepage thumbnails
fs.mkdirSync('home/thumbs', {recursive: true});
for (const {filePath} of data) {
  const {before, after} = await optimizeImage(`${filePath}/image.png`);
  if (after) {
    console.log(
      `${filePath}/image.png: ${Math.round(before / 1024)}KB -> ${Math.round(after / 1024)}KB`,
    );
  }
  const thumb = await makeThumb(
    `${filePath}/image.png`,
    `home/thumbs/${filePath}.webp`,
  );
  if (thumb)
    console.log(`home/thumbs/${filePath}.webp: ${Math.round(thumb / 1024)}KB`);
}

// the link preview image: a collage of the newest projects
const TILE_W = 300;
const TILE_H = 210;
const tiles = await Promise.all(
  data.slice(0, 12).map(async ({filePath}, i) => ({
    input: await sharp(`home/thumbs/${filePath}.webp`)
      .resize(TILE_W, TILE_H, {fit: 'cover'})
      .toBuffer(),
    left: (i % 4) * TILE_W,
    top: Math.floor(i / 4) * TILE_H,
  })),
);
const firstYear = Math.min(...data.map((p) => p.year));
const caption = Buffer.from(`<svg width="1200" height="630">
  <defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0.45" stop-color="#0f1115" stop-opacity="0"/>
    <stop offset="0.85" stop-color="#0f1115" stop-opacity="0.92"/>
  </linearGradient></defs>
  <rect width="1200" height="630" fill="url(#g)"/>
  <text x="48" y="560" font-family="Helvetica Neue, Helvetica, Arial" font-weight="700" font-size="64" fill="#f9fafb">Junk made by Andrew</text>
  <text x="50" y="600" font-family="Helvetica Neue, Helvetica, Arial" font-size="28" fill="#d1d5db">${data.length} experiments since ${firstYear}: simulations, games and visualizations</text>
</svg>`);
const og = await sharp({
  create: {width: 1200, height: 630, channels: 3, background: '#0f1115'},
})
  .composite([...tiles, {input: caption, left: 0, top: 0}])
  .jpeg({quality: 82, mozjpeg: true})
  .toBuffer();
if (
  !fs.existsSync('home/og.jpg') ||
  !og.equals(fs.readFileSync('home/og.jpg'))
) {
  fs.writeFileSync('home/og.jpg', og);
}
