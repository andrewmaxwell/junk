// Makes bodies.webp, the card's map: one small body for each spot in MAP.
// Run it with `node reactionDiffusion/bakeBodies.js` after changing the growth rules, PLAIN_GROWTH,
// the Reef colors or the lighting. It takes a few minutes and needs Google Chrome.
import {chromium} from 'playwright';
import express from 'express';
import sharp from 'sharp';
import path from 'path';

const here = import.meta.dirname;
const server = express().use(express.static(here)).listen(0);
const url = `http://localhost:${server.address().port}`;
const browser = await chromium.launch({
  channel: 'chrome',
  args: ['--enable-unsafe-webgpu'],
});
const page = await browser.newPage();
page.on('pageerror', (e) => console.error(e.message));
// Bodies on black, so that they can be added on top of the map's own color
await page.route('**/body.js', async (route) => {
  const code = await (await route.fetch()).text();
  const dark = code.replace(
    /(fn background\(uv: vec2f\) -> vec3f \{)[^}]*\}/,
    '$1 return vec3f(0); }',
  );
  if (dark === code) throw new Error('Could not find background() in body.js');
  await route.fulfill({body: dark, contentType: 'text/javascript'});
});
await page.route('**/blank', (route) =>
  route.fulfill({body: '<canvas id="c"></canvas>', contentType: 'text/html'}),
);
await page.goto(`${url}/blank`);
const picture = await page.evaluate(async () => {
  const [{createBody}, {MAP}, {palettes}] = await Promise.all(
    ['body', 'chemistry', 'presets'].map((name) => import(`/${name}.js`)),
  );
  const [across, down, tile, n] = [12, 9, 96, 160];
  const canvas = document.getElementById('c');
  canvas.width = canvas.height = tile * 2;
  const body = await createBody(canvas, {size: n, onLost: console.error});
  const palette = palettes.Reef.map((hex) =>
    [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255),
  );
  const make = (w, h) =>
    Object.assign(document.createElement('canvas'), {width: w, height: h});
  const map = make(across * tile, down * tile);
  const c = map.getContext('2d');
  c.fillStyle = '#0b1a26';
  c.fillRect(0, 0, map.width, map.height);
  c.globalCompositeOperation = 'lighter';
  const small = make(tile, tile);
  const s = small.getContext('2d', {willReadFrequently: true});
  const settle = async () => {
    await body.device.queue.onSubmittedWorkDone();
    await new Promise((done) => setTimeout(done, 10));
  };
  // Looking down at it from the front left, as the page does
  const [yaw, pitch, zoom] = [0.6, 0.35, 2.6];
  const [cy, sy, cp, sp] = [yaw, pitch].flatMap((a) => [
    Math.cos(a),
    Math.sin(a),
  ]);
  const forward = [-sy * cp, -sp, -cy * cp];
  const view = () => {
    const away = 1.12 * zoom * Math.max(body.stats.radius, 30);
    return {
      eye: forward.map((d) => n / 2 - d * away),
      forward,
      right: [cy, 0, -sy],
      up: [-sy * sp, cp, -cy * sp],
      zoom,
    };
  };
  const {fMin, fMax, kMin, kMax} = MAP;
  for (let j = 0; j < down; j++)
    for (let i = 0; i < across; i++) {
      const chemistry = {
        feed: fMax - ((j + 0.5) / down) * (fMax - fMin),
        kill: kMin + ((i + 0.5) / across) * (kMax - kMin),
        growth: 0.01, // PLAIN_GROWTH in main.js
        crowding: 8,
      };
      body.restart(3 + i * 31 + j);
      for (let k = 0; k < 75; k++) {
        body.frame({steps: 64, chemistry, view: view(), palette});
        if (k % 6 === 0) await settle();
      }
      await settle();
      // several frames, since the picture sharpens over time
      for (let k = 0; k < 16; k++) {
        body.frame({steps: 0, chemistry, view: view(), palette});
        if (k % 4 === 0) await settle();
      }
      s.clearRect(0, 0, tile, tile);
      s.drawImage(canvas, 0, 0, tile, tile);
      // Dim the ones without a pattern: all B or none.
      const {data} = s.getImageData(0, 0, tile, tile);
      let [red, pale] = [0, 0];
      for (let q = 0; q < data.length; q += 4)
        if (data[q] <= 40) continue;
        else if (data[q + 2] < data[q] * 0.45) red++;
        else pale++;
      const patterned =
        body.stats.b > 0.02 && Math.min(red, pale) > 0.03 * (red + pale);
      c.globalAlpha = patterned ? 1 : 0.3;
      c.drawImage(small, i * tile, j * tile);
    }
  return map.toDataURL();
});
await sharp(Buffer.from(picture.split(',')[1], 'base64'))
  .resize(768, 576)
  .webp({quality: 82})
  .toFile(path.join(here, 'bodies.webp'));
await browser.close();
server.close();
