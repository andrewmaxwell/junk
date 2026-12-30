// Draws one frame of a scene from scenes.js: the crochet from render.js, with
// the words on top. make-video.js asks for the frames one at a time.
import {canvas, drawFrame, spot} from './render.js';
import {scenes, colors, ink, paper, FPS} from './scenes.js';
import {makeStitch, changeColor, scenes as poses} from './working.js';
import {ease} from './working.js';

const params = new URLSearchParams(location.search);
const scene = scenes[params.get('scene_name')];
const out = document.querySelector('#out');
out.width = canvas.width;
out.height = canvas.height;
const c = out.getContext('2d');
const unit = out.width / 1920; // everything below is laid out for 1920 x 1080

const serif = (size) => `${size}px 'Young Serif'`;
const sans = (size, weight = 400) =>
  `${weight} ${size}px 'Instrument Sans Variable'`;
await Promise.all(
  [serif(40), sans(40), sans(40, 650)].map((f) => document.fonts.load(f)),
);

const wrap = (text, width) => {
  const lines = [''];
  // keep "ch 3" and "4 times" together
  const words = text
    .replace(/\b(ch|sk|sc|mdc|row|Row|leaf|Leaf) (\d)/g, '$1\u00a0$2')
    .replace(/(\)) (\d+ times|twice)/g, '$1\u00a0$2')
    .replace(/(\d) times/g, '$1\u00a0times')
    .split(' ');
  for (const word of words) {
    const line = lines[lines.length - 1];
    const longer = line ? `${line} ${word}` : word;
    if (line && c.measureText(longer).width > width) lines.push(word);
    else lines[lines.length - 1] = longer;
  }
  return lines;
};
// Draws wrapped text with its first line's middle at y, and returns where the
// next line would go
const write = (
  text,
  x,
  y,
  font,
  {color = ink, width = 1600, gap = 1.32} = {},
) => {
  c.font = font;
  c.fillStyle = color;
  const step = parseFloat(font.match(/([\d.]+)px/)[1]) * gap;
  for (const line of wrap(text, width)) {
    c.fillText(line, x, y);
    y += step;
  }
  return y;
};
const box = (x, y, w, h, color, r = 18) => {
  c.fillStyle = color;
  c.beginPath();
  c.roundRect(x, y, w, h, r);
  c.fill();
};
const dot = (x, y, r, color) => {
  c.fillStyle = color;
  c.beginPath();
  c.arc(x, y, r, 0, 7);
  c.fill();
  c.strokeStyle = '#0003';
  c.lineWidth = 1.5;
  c.stroke();
};

const words = {
  caption: (title, body, alpha) => {
    c.globalAlpha = alpha;
    c.textAlign = 'center';
    c.font = serif(46);
    const titles = wrap(title, 1640);
    c.font = sans(35);
    const bodies = body ? wrap(body, 1640) : [];
    const height = 44 + titles.length * 60 + bodies.length * 48;
    const top = 1080 - 44 - height;
    c.font = serif(46);
    let widest = Math.max(...titles.map((l) => c.measureText(l).width));
    c.font = sans(35);
    widest = Math.max(widest, ...bodies.map((l) => c.measureText(l).width));
    box(960 - widest / 2 - 50, top, widest + 100, height, `${paper}f2`);
    const y = write(title, 960, top + 54, serif(46), {
      color: colors.rust,
      width: 1640,
      gap: 60 / 46,
    });
    if (body) write(body, 960, y - 6, sans(35), {width: 1640, gap: 48 / 35});
    c.textAlign = 'left';
  },
  title: (alpha) => {
    c.globalAlpha = alpha;
    write('Windfall', 1010, 480, serif(170), {color: '#f6eedd'});
    write('A mosaic crochet scarf', 1020, 610, sans(50), {color: '#f6eedd'});
    write('The whole pattern, row by row', 1020, 680, sans(38), {
      color: '#e3d8bf',
    });
  },
  end: (alpha) => {
    c.globalAlpha = alpha;
    const light = {color: '#f6eedd', width: 800};
    write('Windfall', 1010, 330, serif(120), light);
    let y = write(
      'Designed and drawn by Claude, an AI. A program checked every row, but nobody has crocheted this scarf yet, so the gauge and yarn amounts are estimates.',
      1015,
      450,
      sans(38),
      light,
    );
    y = write(
      'If you make one, please share your gauge and how much yarn you used.',
      1015,
      y + 26,
      sans(38, 650),
      light,
    );
    write(
      'Chapters for every part are in the description.',
      1015,
      y + 26,
      sans(34),
      {
        ...light,
        color: '#e3d8bf',
      },
    );
  },
  materials: (alpha) => {
    c.globalAlpha = alpha;
    box(1010, 50, 860, 980, paper);
    write('What you need', 1062, 134, serif(62), {color: colors.rust});
    write('DK yarn (#3, light), smooth and plied', 1062, 210, sans(36, 650));
    [
      ['cream', 'Cream', '380 yd'],
      ['rust', 'Rust', '125 yd'],
      ['mustard', 'Mustard', '90 yd'],
      ['olive', 'Olive', '90 yd'],
    ].forEach(([color, name, yards], i) => {
      const y = 276 + i * 58;
      dot(1080, y - 12, 19, colors[color]);
      write(name, 1116, y, sans(36));
      write(yards, 1330, y, sans(36));
    });
    const rows = [
      ['Hook', '5 mm (H-8), or whatever gets you the gauge'],
      ['Gauge', '17 sts and 20 rows = 4 in, in the pattern'],
      ['Size', 'About 9½ by 58½ in, plus 5 in of fringe at each end'],
      ['Also', '2 stitch markers, yarn needle, scissors, towel and pins'],
      ['Terms', 'US crochet terms'],
    ];
    let y = 540;
    for (const [name, text] of rows) {
      write(name, 1062, y, sans(34, 650));
      y = write(text, 1200, y, sans(34), {width: 630}) + 20;
    }
    write('Yarn amounts and gauge are estimates.', 1062, 990, sans(29), {
      color: '#6d6055',
    });
  },
  heading: (title, label) => {
    box(1010, 50, 860, 980, paper);
    write(title, 1062, 480, serif(76), {color: colors.rust, width: 760});
    write(label, 1064, 566, sans(40), {width: 750});
  },
  row: ({row, color, parts, note, back, progress, total}) => {
    box(1010, 50, 860, 980, paper);
    c.globalAlpha = back ? 0.38 : 1;
    write(`Row ${row}`, 1062, 150, serif(76), {color: colors.rust});
    const right = 1062 + c.measureText(`Row ${row}`).width + 50;
    dot(right, 124, 21, colors[color]);
    write(color, right + 36, 138, sans(40));
    c.globalAlpha = 1;
    let y = 238;
    if (parts.length === 1)
      write(
        parts[0].replace('in all 37 sts', 'in each ch: 37 sc'),
        1062,
        y + 20,
        sans(46),
      );
    else
      [
        'Stitches 1 to 18',
        'Stitch 19, the center',
        'Stitches 20 to 37',
      ].forEach((name, i) => {
        write(name, 1062, y, sans(27, 650), {color: '#85776a'});
        y = write(parts[i], 1062, y + 52, sans(43), {width: 770}) + 24;
      });
    c.globalAlpha = back ? 1 : 0.38;
    write(`Row ${row + 1}`, 1062, 800, serif(46), {color: colors.rust});
    write(
      'Back the same way: sc in each stitch, chain over each chain.',
      1062,
      852,
      sans(33),
      {
        width: 770,
      },
    );
    c.globalAlpha = 1;
    if (note) write(note, 1062, 946, sans(31, 650), {width: 770});
    for (let i = 0; i < total; i++)
      box(
        1062 + i * 32,
        990,
        24,
        9,
        i <= progress ? colors.rust : '#d9ccb6',
        4,
      );
  },
};

const loose = ({work, change, scene: pose}) => {
  if (pose) return poses[pose](spot);
  if (change !== undefined) return changeColor(spot, change);
  if (!work) return {};
  const {hook, strands, mouth} = makeStitch(spot, work);
  const paths = strands.map((path) => [work.color, path]);
  if (mouth) paths.push([work.below, mouth]);
  return {hook, strands: paths};
};

const total = Math.round(scene.seconds * FPS);
window.total = total;
let drawn = {};
const draw = (i) => {
  const t = i / FPS;
  const {text, ...frame} = scene.at(t);
  const key = JSON.stringify(frame);
  if (key !== drawn.crochet) drawFrame({...frame, ...loose(frame)});
  const fade =
    1 - ease(0, 0.4, t) + ease(scene.seconds - 0.4, scene.seconds - 1 / FPS, t);
  const all = JSON.stringify([key, text, fade]);
  const same = all === drawn.all;
  drawn = {crochet: key, all};
  if (same) return false;
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.globalAlpha = 1;
  c.drawImage(canvas, 0, 0);
  c.scale(unit, unit);
  for (const [name, ...rest] of text) {
    words[name](...rest);
    c.globalAlpha = 1;
  }
  if (fade > 0) {
    c.globalAlpha = fade;
    c.fillStyle = ink;
    c.fillRect(0, 0, 1920, 1080);
  }
  return true;
};
const jpeg = () =>
  new Promise((resolve) => out.toBlob(resolve, 'image/jpeg', 0.96));

// A single frame, for checking
window.still = async (t) => {
  draw(Math.round(t * FPS));
  return out.toDataURL('image/jpeg', 0.9);
};
// Sends every frame to make-video.js in order, saying how long each one lasts
window.film = async () => {
  let blob;
  let repeat = 0;
  let sending;
  const send = async () => {
    await sending;
    if (blob)
      sending = fetch(`/frame/${params.get('scene_name')}?repeat=${repeat}`, {
        method: 'POST',
        body: blob,
      });
  };
  for (let i = 0; i < total; i++) {
    if (draw(i)) {
      await send();
      blob = await jpeg();
      repeat = 0;
    }
    repeat++;
  }
  await send();
  await sending;
};
window.ready = true;
