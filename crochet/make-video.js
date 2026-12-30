// Makes windfall.mp4: node make-video.js [scene ...|--join]
// Films every scene (or just the ones named, or none with --join, keeping the
// rest from last time), joins them, and adds the music. Also makes the thumbnail and youtube.txt.
import {execFileSync, spawn} from 'child_process';
import {once} from 'events';
import fs from 'fs';
import express from 'express';
import sharp from 'sharp';
import {openBrowser} from './browser.js';
import {makeMusic} from './music.js';
import {scenes, FPS} from './scenes.js';

const here = import.meta.dirname;
const work = `${here}/video`;
fs.mkdirSync(work, {recursive: true});
const [w, h] = [2560, 1440];
const names = Object.keys(scenes);
const wanted = process.argv.slice(2);
const queue = wanted.length ? wanted.filter((n) => scenes[n]) : [...names];

// Frames come in as JPEGs and go straight to ffmpeg
const encoders = {};
const encoder = (name) => {
  const ffmpeg = spawn(
    'ffmpeg',
    [
      ...['-y', '-loglevel', 'error', '-f', 'image2pipe', '-c:v', 'mjpeg'],
      ...['-framerate', `${FPS}`, '-i', '-'],
      '-vf',
      'scale=in_color_matrix=bt601:in_range=pc:out_color_matrix=bt709:out_range=tv,format=yuv420p',
      ...['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '17', '-g', '60'],
      ...['-color_primaries', 'bt709', '-color_trc', 'bt709'],
      ...['-colorspace', 'bt709', `${work}/${name}.mp4`],
    ],
    {stdio: ['pipe', 'inherit', 'inherit']},
  );
  return {ffmpeg, closed: once(ffmpeg, 'close')};
};
const {browser, url, close} = await openBrowser((server) =>
  server.post(
    '/frame/:name',
    express.raw({type: '*/*', limit: '50mb'}),
    async (req, res) => {
      const {stdin} = encoders[req.params.name].ffmpeg;
      for (let i = 0; i < +req.query.repeat; i++)
        if (!stdin.write(req.body)) await once(stdin, 'drain');
      res.end();
    },
  ),
);
const open = async (name, extra = '') => {
  const page = await browser.newPage();
  page.on('pageerror', (e) => {
    console.error(name, e);
    process.exit(1);
  });
  await page.goto(
    `${url}/video.html?${extra}video&scene_name=${name}&w=${w}&h=${h}&shadow=2048&${scenes[name].query}&passes=32`,
  );
  await page.waitForFunction('window.ready', null, {timeout: 60000});
  return page;
};
const film = async (name) => {
  const start = Date.now();
  encoders[name] = encoder(name);
  const page = await open(name);
  await page.evaluate(() => window.film());
  await page.close();
  encoders[name].ffmpeg.stdin.end();
  await encoders[name].closed;
  console.log(name, `${((Date.now() - start) / 1000).toFixed(0)} s`);
};
const worker = async () => {
  while (queue.length) await film(queue.shift());
};
await Promise.all([worker(), worker()]);

if (!wanted.length || wanted.includes('title')) {
  const page = await open('title', 'passes=300&');
  const still = await page.evaluate(() => window.still(6));
  await sharp(Buffer.from(still.split(',')[1], 'base64'))
    .resize(1280, 720)
    .jpeg({quality: 90})
    .toFile(`${here}/youtube-thumbnail.jpg`);
}
await close();

const missing = names.filter((n) => !fs.existsSync(`${work}/${n}.mp4`));
if (missing.length) {
  console.log(`Not joined yet. Still to film: ${missing.join(', ')}`);
  process.exit();
}
const run = (command, args) => execFileSync(command, args, {encoding: 'utf8'});
const length = (file) =>
  +run('ffprobe', [
    ...['-v', 'error', '-show_entries', 'format=duration'],
    ...['-of', 'csv=p=0', file],
  ]);

// Chapters start where the scenes really start
let time = 0;
const chapters = [];
for (const name of names) {
  const {chapter} = scenes[name];
  const s = Math.round(time);
  // YouTube wants the first at 0:00, so the title belongs to the tour
  const stamp = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  if (chapter) chapters.push(`${chapters.length ? stamp : '0:00'} ${chapter}`);
  time += length(`${work}/${name}.mp4`);
}
const about = fs.readFileSync(`${here}/youtube-about.txt`, 'utf8');
fs.writeFileSync(
  `${here}/youtube.txt`,
  about.replace('{chapters}', chapters.join('\n')),
);

let seed = 7;
makeMusic(time, `${work}/music.wav`, () => {
  seed = (seed * 48271) % 2147483647;
  return seed / 2147483647;
});
fs.writeFileSync(
  `${work}/list.txt`,
  names.map((n) => `file '${n}.mp4'`).join('\n'),
);
run('ffmpeg', [
  ...['-y', '-loglevel', 'error', '-f', 'concat', '-i', `${work}/list.txt`],
  ...['-i', `${work}/music.wav`, '-c:v', 'copy'],
  ...['-af', `loudnorm=I=-20:TP=-2:LRA=9,afade=t=out:st=${time - 3}:d=3`],
  ...['-c:a', 'aac', '-b:a', '256k', '-ar', '48000', '-shortest'],
  ...['-movflags', '+faststart', `${here}/windfall.mp4`],
]);
console.log(`windfall.mp4, ${(time / 60).toFixed(1)} minutes`);
