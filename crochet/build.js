// Makes windfall-scarf.pdf: node build.js [picture ...|--no-images]
// Renders the pictures (or just the ones named), lays out pattern.html,
// crochets the scarf from the words on the page to make sure they're right, and
// prints it.
import fs from 'fs';
import sharp from 'sharp';
import {openBrowser} from './browser.js';
import {allShots} from './shots.js';
import {check} from './check.js';
import {PAIRS_PER_LEAF, WIDTH} from './pattern.js';

const here = import.meta.dirname;
const {browser, url, close} = await openBrowser();

const render = async ([file, query]) => {
  const page = await browser.newPage();
  page.on('pageerror', (e) => console.error(file, e));
  await page.goto(`${url}/render.html?${query}`);
  await page.waitForFunction('window.done', null, {timeout: 120000});
  const data = await page.evaluate(() =>
    document.querySelector('canvas').toDataURL('image/png'),
  );
  await page.close();
  await sharp(Buffer.from(data.split(',')[1], 'base64'))
    .jpeg({quality: 88, mozjpeg: true})
    .toFile(`${here}/images/${file}.jpg`);
};

const named = process.argv.slice(2);
if (!named.includes('--no-images')) {
  fs.mkdirSync(`${here}/images`, {recursive: true});
  const queue = allShots.filter(([f]) => !named.length || named.includes(f));
  const worker = async () => {
    while (queue.length) await render(queue.shift());
  };
  await Promise.all([worker(), worker(), worker()]);
}

const page = await browser.newPage();
page.on('pageerror', (e) => {
  throw e;
});
await page.goto(`${url}/pattern.html`, {waitUntil: 'networkidle'});
await page.waitForSelector('body[data-ready]');

const words = async (selector) =>
  (await page.locator(selector).allInnerTexts()).map((t) =>
    t.replaceAll('\u00a0', ' '),
  );
// Rows are split at the center stitch, so put their parts back together
const rows = async (selector) => {
  const parts = await page
    .locator(selector)
    .evaluateAll((all) =>
      all.map((row) =>
        [...row.querySelectorAll('.part')].map((p) => p.innerText),
      ),
    );
  return parts.map((p) => p.join(', ').replaceAll('\u00a0', ' '));
};
const tip = await rows('#tipFirst .row');
const stem = await rows('#stemFirst .row');
const [first] = await words('#stemFirst .first');
const [middle] = await words('#middle .row');
if (tip.length !== PAIRS_PER_LEAF || stem.length !== PAIRS_PER_LEAF)
  throw new Error('rows are missing from the page');
check([
  ...[`sc in all ${WIDTH} sts`, ...tip.slice(1)],
  ...tip,
  ...tip,
  middle,
  ...[first, ...stem.slice(1)],
  ...stem,
  ...stem,
]);
console.log('The written rows make the scarf in the chart');

const spills = await page.evaluate(() =>
  [...document.querySelectorAll('.page')].flatMap((p, i) =>
    p.scrollHeight > p.clientHeight + 1 ? [i + 1] : [],
  ),
);
if (spills.length) console.error(`Too much on page ${spills.join(', ')}`);
await page.pdf({
  path: `${here}/windfall-scarf.pdf`,
  preferCSSPageSize: true,
  printBackground: true,
});
await close();
