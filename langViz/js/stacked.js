// The overview for narrow screens: the same network and river as overview.js,
// running top to bottom so it can use the height of a phone. It is drawn in
// screen pixels and does not zoom. Tapping a part opens its close-up instead.
import {placeWord, riverPath} from './river.js';
import {flowBands, laneLevels, nameOf, pct} from './overview.js';

const GOLD = '#ffda94',
  MUTED = '#a3b3c9',
  TEAL = '#69dce2',
  PURPLE = '#bb99ff';
const unit = (x) => Math.max(0, Math.min(1, x));

// `text` gives screen positions under the words of the text at the top.
export function makeStacked(ctx, vocab, count, text) {
  let snap,
    points,
    levels, // [operation][lane] brightness
    bands = [],
    rest,
    names,
    placed, // the size of river the words were placed for
    box = {x: 0, y: 0, w: 1, h: 1}; // what the network was last drawn into

  function load(s) {
    snap = s;
    points = s.activations.checkpoints;
    levels = laneLevels(s);
    placed = '';
    ({bands, rest} = flowBands(points, s.tokenId));
    for (const band of bands) band.path = new Path2D(riverPath(band.bands));
  }
  function label(str, x, y, px, color, align = 'center', max = 90) {
    ctx.font = `600 ${px}px system-ui`;
    ctx.textAlign = align;
    ctx.textBaseline = 'middle';
    ctx.strokeStyle = '#131c2a';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 4;
    ctx.strokeText(str, x, y, max);
    ctx.fillStyle = color;
    ctx.fillText(str, x, y, max);
  }
  // Rows of the network: operation i runs from y(i) to y(i + 1).
  const row = () => (box.h - 76) / count;
  const y = (i) => box.y + 30 + i * row();
  const spine = () => box.x + box.w * 0.34;
  const river = () => ({x: box.x + box.w * 0.62, w: box.w * 0.38});
  // Attention swings left of the line and the MLP right.
  const laneX = (i, j, n) =>
    spine() + (i % 2 ? 1 : -1) * box.w * (0.05 + (0.11 * j) / (n - 1));

  function drawBranches(t, off) {
    for (let i = 0; i < count; i++) {
      const b = Math.floor(i / 2),
        mlp = i % 2 === 1;
      const active = Math.max(0, 1 - Math.abs(t - i - 0.5) * 1.55);
      const disabled = off.has((mlp ? 'm' : 'a') + b);
      const top = y(i),
        h = row(),
        s = spine();
      levels[i].forEach((level, j) => {
        const x = laneX(i, j, levels[i].length);
        const muted = disabled || (!mlp && off.has('a' + b + 'h' + j));
        ctx.strokeStyle = mlp ? PURPLE : TEAL;
        ctx.globalAlpha = muted ? 0.1 : 0.2 + 0.55 * level + 0.25 * active;
        ctx.lineWidth = (mlp ? 0.5 : 0.9) + (mlp ? 1 : 2) * level;
        ctx.beginPath();
        ctx.moveTo(s, top);
        ctx.bezierCurveTo(s, top + 0.2 * h, x, top + 0.1 * h, x, top + 0.4 * h);
        ctx.lineTo(x, top + 0.6 * h);
        ctx.bezierCurveTo(x, top + 0.9 * h, s, top + 0.8 * h, s, top + h);
        ctx.stroke();
      });
      ctx.globalAlpha = 1;
      const mid = top + h / 2;
      const ink = disabled ? '#ff927f' : mlp ? '#c4a7ff' : '#85d9eb';
      if (mlp)
        label(
          disabled ? 'MLP off' : 'MLP',
          s + box.w * 0.18,
          mid,
          11,
          ink,
          'left',
          box.w * 0.1,
        );
      else {
        const now = Math.floor((Math.ceil(t) - 1) / 2) === b;
        label('Block ' + b, box.x, mid - 7, 12, now ? GOLD : '#e1e6f1', 'left');
        label(
          disabled ? 'Attention off' : 'Attention',
          box.x,
          mid + 7,
          11,
          ink,
          'left',
          box.w * 0.2,
        );
      }
    }
  }
  // Curves from the words to each head that is reading them.
  function drawReading(t, off) {
    const {attention, lastPos} = snap;
    attention.forEach((heads, b) => {
      const u = t - 2 * b;
      const shown = unit(u * 6) * unit((1.2 - u) * 5);
      if (!shown || off.has('a' + b)) return;
      const words = text.words();
      heads.forEach((head, h) => {
        if (off.has('a' + b + 'h' + h)) return;
        const x = laneX(2 * b, h, heads.length),
          end = y(2 * b) + row() * (0.35 + (0.3 * h) / (heads.length - 1));
        words.forEach((word, i) => {
          const w = head[lastPos][i];
          if (w < 0.02) return;
          const mid = (word.y + end) / 2;
          ctx.strokeStyle = GOLD;
          ctx.globalAlpha = shown * (0.12 + 0.6 * w);
          ctx.lineWidth = 0.7 + 5 * w;
          ctx.beginPath();
          ctx.moveTo(word.x, word.y);
          ctx.bezierCurveTo(word.x, mid, x, mid, x, end);
          ctx.stroke();
        });
      });
    });
    ctx.globalAlpha = 1;
  }
  function placeNames(h, w) {
    const key = Math.round(h) + ' ' + Math.round(w);
    if (key === placed) return;
    placed = key;
    names = [...bands, rest].flatMap((band) => {
      const word = nameOf(vocab, band.id);
      const fit = (sizes, turned) =>
        placeWord(band.edges, h, w, sizes, (px) => {
          ctx.font = `600 ${px}px system-ui`;
          const size = [ctx.measureText(word).width + 8, px * 1.2];
          return turned ? size : size.reverse();
        });
      // across the river if there is room, else along a thin ribbon
      const across = fit(band.id == null ? [12] : [22, 18, 15, 13], false);
      const spot = across ?? fit([13, 11.5, 10], true);
      if (spot) spot.turned = !across;
      return spot ? [{...spot, word, id: band.id}] : [];
    });
  }
  function drawRiver(t) {
    const {x, w} = river(),
      top = y(0),
      h = count * row(),
      seen = Math.min(t, count);
    ctx.fillStyle = '#ffffff0a';
    ctx.fillRect(x, top, w, h);
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, top, w, (h * seen) / count);
    ctx.clip();
    ctx.fillStyle = '#364457';
    ctx.fillRect(x, top, w, h);
    // the river's own coordinates run left to right, 800 by 160
    ctx.transform(0, h / 800, w / 160, 0, x, top);
    ctx.globalAlpha = 0.88;
    for (const band of bands) {
      ctx.fillStyle = band.ink;
      ctx.fill(band.path);
    }
    ctx.restore();
    placeNames(h, w);
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, top, w, (h * seen) / count);
    ctx.clip();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const {word, id, size, along, across, turned} of names) {
      ctx.save();
      ctx.translate(x + across, top + along);
      if (turned) ctx.rotate(Math.PI / 2);
      ctx.font = `600 ${size}px system-ui`;
      ctx.fillStyle = id == null ? MUTED : '#10182a';
      ctx.fillText(word, 0, 0);
      ctx.restore();
    }
    ctx.restore();
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(x - 5, y(seen) - 1, w + 10, 2);
  }
  function drawOutput(t) {
    const base = y(count) + 24,
      s = spine();
    const shown = t < count ? [] : snap.topOutputs.slice(0, 3);
    if (!shown.length) return label('?', s, base, 18, MUTED);
    if (!shown.some((o) => o.sampled))
      shown[2] = snap.topOutputs.find((o) => o.sampled);
    const gap = box.w * 0.22;
    shown.forEach(({token, prob, sampled}, i) => {
      const x = box.x + gap * (i + 0.5);
      const chosen = sampled && t > count;
      label(token, x, base - 6, 15, chosen ? GOLD : '#eef0f6', 'center', gap);
      label(pct(prob), x, base + 9, 11, MUTED, 'center', gap);
    });
    const next = t > count && text.next();
    const at = shown.findIndex((o) => o.sampled);
    const p = unit((t - count - 0.25) / 0.75);
    if (!next || !p || p === 1) return;
    // the chosen word flies up to join the text
    const q = 1 - p,
      x0 = box.x + gap * (at + 0.5);
    label(
      snap.token,
      q * q * x0 + 2 * q * p * (box.x + box.w * 0.55) + p * p * next.x,
      q * (base - 6) + p * next.y,
      19,
      GOLD,
    );
  }
  return {
    load,
    // The operation under a point: 1 to `count`, 0 above the network, or null.
    // `river` says whether the point is on the river.
    hit(px, py) {
      const {x} = river();
      if (px > x - 10)
        return {
          river: true,
          op: Math.max(0, Math.min(count, Math.round((py - y(0)) / row()))),
        };
      if (py < y(0)) return {op: 0};
      if (py > y(count)) return {op: count + 1};
      return {op: Math.min(count, Math.floor((py - y(0)) / row()) + 1)};
    },
    draw(area, t, off) {
      if (!snap) return;
      box = area;
      ctx.save();
      ctx.lineCap = 'round';
      drawBranches(t, off);
      const s = spine();
      ctx.strokeStyle = '#c8b48c99';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(s, y(0));
      ctx.lineTo(s, y(count) + 8);
      ctx.stroke();
      drawReading(t, off);
      for (let i = 1; i <= count; i++) {
        ctx.fillStyle = '#101826';
        ctx.strokeStyle = i % 2 ? TEAL : PURPLE;
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.arc(s, y(i), 4, 0, 2 * Math.PI);
        ctx.fill();
        ctx.stroke();
      }
      ctx.fillStyle = '#ffe7af';
      ctx.shadowColor = '#ffb454';
      ctx.shadowBlur = 12;
      ctx.beginPath();
      ctx.arc(s, y(Math.min(t, count)), 5, 0, 2 * Math.PI);
      ctx.fill();
      ctx.shadowBlur = 0;
      label(snap.windowTokens.at(-1), s, y(0) - 15, 16, GOLD);
      drawRiver(t);
      drawOutput(t);
      ctx.restore();
    },
  };
}
