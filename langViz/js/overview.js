// The river and the architecture use the same camera and operation spacing.
import {
  changes,
  edges,
  placeWord,
  ribbons,
  riverPath,
  riverLine,
} from './river.js';
export const colors = [
  '#75dcd4',
  '#ffc373',
  '#b69aff',
  '#ff9987',
  '#98df9d',
  '#86bcff',
  '#ffaaca',
];
export const pct = (p) =>
  p < 0.0001
    ? '<0.01%'
    : p > 0.9999
      ? '>99.99%'
      : (100 * p).toFixed(p > 0.99 || p < 0.01 ? 2 : 1) + '%';

// The ribbons of a step with their colors and edges, then the gray remainder.
export function flowBands(points, sampled) {
  const bands = ribbons(points, sampled).map(({id, bands}, i) => ({
    id,
    bands,
    ink: colors[i] || 'hsl(' + i * 137.5 + ' 58% 72%)',
    edges: edges(bands),
  }));
  const rest = bands.at(-1).bands.map(([, y]) => [y, 1]);
  return {bands, rest: {id: null, edges: edges(rest)}};
}
// How a ribbon is labeled. A bare comma would be hard to notice.
const MARKS = {
  ',': 'comma',
  '.': 'period',
  ':': 'colon',
  ';': 'semicolon',
  '?': 'question mark',
  '!': 'exclamation mark',
  "'": 'apostrophe',
  '-': 'hyphen',
};
export function nameOf(vocab, id) {
  return id == null ? 'any other word' : (MARKS[vocab[id]] ?? vocab[id]);
}

// How active each lane of each operation is, against the busiest in its branch.
// A lane represents a head or a group of MLP units.
export function laneLevels({activations, attention, lastPos}) {
  const levels = (values, n) => {
    const last = values.subarray((lastPos * values.length) / (lastPos + 1));
    const size = last.length / n;
    const rms = Array.from({length: n}, (_, i) =>
      Math.hypot(...last.subarray(i * size, (i + 1) * size)),
    );
    const max = Math.max(...rms, 1e-8);
    return rms.map((x) => x / max);
  };
  return activations.layers.flatMap((l, b) => [
    levels(l.attnOut, attention[b].length),
    levels(l.mlp_post, 12),
  ]);
}

const LANE_X = 193; // where a lane levels off after leaving the line

// `text` gives world positions under the words of the text at the top.
export function makeLandscape(ctx, vocab, step, count, text) {
  const width = step * count;
  let paths,
    snap,
    points,
    bands = [],
    rest,
    names = [], // where each word is written in the river
    placed = '', // the size of river they were placed for
    hover = null,
    peek = -1, // block whose attention is under the cursor
    now = 0;
  let shifts = [];
  const readout = document.getElementById('riverReadout');
  const delta = (d) =>
    Math.abs(d) < 0.005
      ? d === 0
        ? '0'
        : (d > 0 ? '+' : '−') + '<0.01'
      : (d > 0 ? '+' : '−') + Math.abs(d).toFixed(2);
  const shade = (d) =>
    Math.abs(d) < 0.005 ? '#899ab4' : d > 0 ? '#79ebcf' : '#ff9987';
  function select(id) {
    if (hover === id) return;
    hover = id;
    readout.hidden = id == null;
    shifts = id == null ? [] : changes(points, id);
    if (id == null) return;
    const peak = shifts.reduce(
      (best, v, i) => (Math.abs(v) > Math.abs(shifts[best]) ? i : best),
      0,
    );
    readout.textContent =
      '“' +
      vocab[id] +
      '” · Biggest change in Block ' +
      Math.floor(peak / 2) +
      ' ' +
      (peak % 2 ? 'MLP' : 'attention') +
      ' · ' +
      pct(points[peak].probs[id]) +
      ' → ' +
      pct(points[peak + 1].probs[id]) +
      ' (' +
      delta(shifts[peak]) +
      ' percentage points)';
  }
  const top = 720;
  let height = 0,
    target = 0; // the height it is easing toward
  function lanes(levels, inverted) {
    return levels.map((level, i) => {
      const y = (inverted ? 1 : -1) * (225 + (203 * i) / (levels.length - 1));
      const path = new Path2D();
      path.moveTo(0, 0);
      path.bezierCurveTo(85, 0, 72, y, LANE_X, y);
      path.lineTo(step - LANE_X, y);
      path.bezierCurveTo(step - 72, y, step - 85, 0, step, 0);
      return {path, level, y};
    });
  }
  function drawBranches(scale, t, off) {
    ctx.save();
    ctx.lineCap = 'round';
    for (let i = 0; i < count; i++) {
      const b = Math.floor(i / 2),
        mlp = i % 2 === 1,
        color = shifts.length ? shade(shifts[i]) : mlp ? '#bb99ff' : '#69dce2';
      const active = Math.max(0, 1 - Math.abs(t - i - 0.5) * 1.55);
      const disabled = off.has((mlp ? 'm' : 'a') + b);
      ctx.save();
      ctx.translate(step * i, 0);
      if (shifts.length) {
        const strength = Math.sqrt(
          Math.abs(shifts[i]) / Math.max(0.001, ...shifts.map(Math.abs)),
        );
        ctx.globalAlpha *= 0.25 + 0.75 * strength;
        ctx.shadowColor = color;
        ctx.shadowBlur = 10 * strength;
      }
      ctx.strokeStyle = color;
      const opacity = ctx.globalAlpha;
      for (const [j, {path, level, y}] of paths[i].entries()) {
        const muted = disabled || (!mlp && off.has('a' + b + 'h' + j));
        ctx.globalAlpha =
          opacity * (muted ? 0.09 : 0.19 + 0.56 * level + 0.21 * active);
        ctx.lineWidth = (mlp ? 0.65 : 1.2) + (mlp ? 4 : 9) * level;
        ctx.stroke(path);
        if (muted) continue;
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(
          step / 2,
          y,
          (mlp ? 4 : 7) + level * (mlp ? 4 : 8),
          0,
          Math.PI * 2,
        );
        ctx.fill();
        if (active > 0) {
          ctx.save();
          ctx.globalAlpha = opacity * active * (0.32 + 0.68 * level);
          ctx.setLineDash([32, 124]);
          ctx.lineDashOffset = -t * 1030;
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 1.25 / scale;
          ctx.shadowBlur = 8;
          ctx.shadowColor = color;
          ctx.stroke(path);
          ctx.restore();
        }
      }
      ctx.globalAlpha = opacity;
      ctx.lineWidth = 1.25 / scale;
      ctx.fillStyle = '#101826';
      ctx.beginPath();
      ctx.arc(step, 0, Math.min(47, 7.5 / scale), 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(step - 20, 0);
      ctx.lineTo(step + 20, 0);
      ctx.moveTo(step, -20);
      ctx.lineTo(step, 20);
      ctx.stroke();
      ctx.restore();
    }
    ctx.restore();
  }

  // What each head of a block's attention reads: a curve from every word in the
  // text to the head's lane, as thick as the attention it gets. Shown while that
  // attention runs, or when the cursor is over it.
  const unit = (x) => Math.max(0, Math.min(1, x));
  function drawReading(scale, t, off) {
    const {attention, lastPos} = snap;
    let words;
    ctx.save();
    ctx.lineCap = 'round';
    for (let b = 0; b < attention.length; b++) {
      const u = t - 2 * b; // 0 to 1 while this attention runs
      const shown = b === peek ? 1 : unit(u * 6) * unit((1.2 - u) * 5);
      if (!shown || off.has('a' + b)) continue;
      words ??= text.words();
      attention[b].forEach((head, h) => {
        if (off.has('a' + b + 'h' + h)) return;
        // spread the heads out so each one's curves land apart
        const spread = (step - 2 * LANE_X) / (attention[b].length - 1);
        const x = step * 2 * b + LANE_X + spread * h,
          y = paths[2 * b][h].y;
        words.forEach((word, i) => {
          const w = head[lastPos][i];
          if (w < 0.02) return;
          const mid = (word.y + y) / 2;
          const path = new Path2D();
          path.moveTo(word.x, word.y);
          path.bezierCurveTo(word.x, mid, x, mid, x, y);
          ctx.strokeStyle = '#ffda94';
          ctx.globalAlpha = shown * (0.12 + 0.6 * w);
          ctx.lineWidth = (0.7 + 7 * w) / scale;
          ctx.stroke(path);
          if (w < 0.1) return;
          ctx.globalAlpha = shown * w;
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 1.4 / scale;
          ctx.setLineDash([5 / scale, 22 / scale]);
          ctx.lineDashOffset = (-t * 130) / scale;
          ctx.stroke(path);
          ctx.setLineDash([]);
        });
      });
    }
    // Before any of that, the last token's own numbers start down the line.
    const start = unit(1 - t * 2);
    if (start) {
      const word = (words ?? text.words())[lastPos];
      if (word) {
        const x = -step * 0.56;
        ctx.globalAlpha = 0.6 * start;
        ctx.strokeStyle = '#ffda94';
        ctx.lineWidth = 2 / scale;
        ctx.beginPath();
        ctx.moveTo(word.x, word.y);
        ctx.bezierCurveTo(word.x, word.y / 2, x, word.y, x, -200);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  function load(s) {
    peek = -1;
    snap = s;
    points = s.activations.checkpoints;
    paths = laneLevels(s).map((levels, i) => lanes(levels, i % 2 === 1));
    select(null);
    placed = '';
    ({bands, rest} = flowBands(points, s.tokenId));
    bands = bands.map((band) => {
      const lines = new Path2D();
      const n = Math.floor(12 * Math.max(...band.bands.map(([a, b]) => b - a)));
      for (let j = 1; j <= n; j++)
        lines.addPath(new Path2D(riverLine(band.bands, j / (n + 1))));
      return {...band, path: new Path2D(riverPath(band.bands)), lines};
    });
  }
  // Write each word inside its ribbon, as big as it fits.
  function placeNames(scale) {
    const key = scale.toFixed(4) + ' ' + Math.round(height);
    if (key === placed) return;
    placed = key;
    names = [...bands, rest].flatMap((band) => {
      const word = nameOf(vocab, band.id);
      const spot = placeWord(
        band.edges,
        width,
        height,
        band.id == null ? [15, 12] : [30, 24, 19, 15, 12],
        (px) => {
          ctx.font = `600 ${px}px system-ui`;
          return [
            (ctx.measureText(word).width + 14) / scale,
            (px * 1.15) / scale,
          ];
        },
      );
      return spot ? [{...spot, word, id: band.id}] : [];
    });
  }
  function riverAt({x, y}) {
    return x >= 0 && x <= width && y >= top && y <= top + height;
  }
  function track(w) {
    peek =
      Math.abs(w.y) < 700 && w.x > 0 && w.x < width && w.x % (2 * step) < step
        ? Math.floor(w.x / (2 * step))
        : -1;
    // the river is drawn only as far as playback, or all of it while tracing
    if (!riverAt(w) || (hover == null && w.x > step * now)) return select(null);
    ctx.save();
    ctx.resetTransform();
    const id =
      bands.find((b) =>
        ctx.isPointInPath(
          b.path,
          (w.x / width) * 800,
          ((w.y - top) / height) * 160,
        ),
      )?.id ?? null;
    ctx.restore();
    select(id);
  }
  function draw(scale, t, detail, off) {
    if (!snap) return;
    now = t;
    height += (target - height) * (Math.abs(target - height) < 1 ? 1 : 0.2);
    const small = scale < 0.14;
    const label = (
      str,
      x,
      y,
      px,
      color,
      max = step * 0.94,
      bold = false,
      halo = false,
    ) => {
      ctx.font =
        (bold ? '600 ' : '') +
        Math.min(px / scale, small ? 130 : 108) +
        'px system-ui';
      ctx.fillStyle = color;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      if (halo) {
        // keep it readable over the curves that pass behind it
        ctx.strokeStyle = '#131c2a';
        ctx.lineJoin = 'round';
        ctx.lineWidth = 7 / scale;
        ctx.strokeText(str, x, y, max);
      }
      ctx.fillText(str, x, y, max);
    };
    const gold = '#ffda94',
      muted = '#a3b3c9';

    ctx.save();
    ctx.globalAlpha = 1 - detail;
    if (detail < 1) {
      drawBranches(scale, t, off);
      if (!shifts.length) drawReading(scale, t, off);
    }
    for (let b = 0; b < count / 2; b++) {
      const x = step * 2 * b;
      const active = Math.floor((Math.ceil(t) - 1) / 2) === b;
      label(
        'Block ' + b,
        x + step,
        -692,
        small ? 11 : 16,
        active ? gold : '#e1e6f1',
        step,
        true,
        true,
      );
      for (let m = 0; m < 2; m++) {
        const mid = x + step * (m + 0.5),
          i = b * 2 + m + 1;
        const ink = m ? '#c4a7ff' : '#85d9eb';
        const disabled = off.has((m ? 'm' : 'a') + b);
        label(
          (m ? 'MLP' : small ? 'Attn' : 'Attention') + (disabled ? ' ×' : ''),
          mid,
          m ? 572 : -558,
          small ? 10 : 14,
          disabled ? '#ff927f' : ink,
          step * 0.92,
          true,
          true,
        );
        if (shifts.length) {
          label(
            delta(shifts[i - 1]),
            mid,
            m ? 119 : -119,
            small ? 10 : 15,
            shade(shifts[i - 1]),
            step * 0.89,
            true,
          );
        } else if (scale > 0.27) {
          const y = m ? -245 : 278;
          label(
            m ? 'Transform this position' : 'Mix information from tokens',
            mid,
            y,
            14,
            ink,
          );
          const before = points[i - 1].top[0],
            after = points[i].top[0];
          const same = before.id === after.id;
          label(
            same
              ? '“' + vocab[after.id] + '”'
              : '“' + vocab[before.id] + '” → “' + vocab[after.id] + '”',
            mid,
            y + 82,
            16,
            '#fff1cf',
          );
          label(
            pct(before.prob) + ' → ' + pct(after.prob),
            mid,
            y + 158,
            12,
            muted,
          );
        }
      }
    }
    label('LAST TOKEN', -step * 0.56, -140, 12, muted);
    label(
      snap.windowTokens.at(-1),
      -step * 0.56,
      0,
      19,
      gold,
      step * 0.87,
      true,
    );
    label('NEXT TOKEN', width + step * 1.08, -420, 12, muted);
    if (t < count) label('?', width + step * 1.5, 0, 24, muted, step, true);
    const shown = t < count ? [] : snap.topOutputs.slice(0, 3);
    if (shown.length && !shown.some((o) => o.sampled))
      shown[2] = snap.topOutputs.find((o) => o.sampled);
    shown.forEach(({token, prob, sampled}, i) => {
      label(
        token,
        width + step * 1.5,
        -252 + 240 * i,
        15,
        sampled && t > count ? gold : '#eef0f6',
        step * 0.73,
        true,
      );
      label(
        pct(prob),
        width + step * 1.5,
        -149 + 240 * i,
        12,
        muted,
        step * 0.72,
      );
    });
    const next = !shifts.length && t > count && detail < 1 && text.next();
    if (next) {
      // The chosen token flies up to the end of the text, where the next
      // prediction will read it.
      const x0 = width + step * 1.5,
        y0 = -252 + 240 * shown.findIndex((o) => o.sampled) - 80;
      const rise = next.y - y0;
      const at = (q) => {
        const r = 1 - q;
        const mix = (a, b, c, d) =>
          r ** 3 * a + 3 * r * r * q * b + 3 * r * q * q * c + q ** 3 * d;
        return [
          mix(x0, x0, next.x, next.x),
          mix(y0, y0 + rise * 0.7, next.y - rise * 0.35, next.y),
        ];
      };
      const p = unit((t - count - 0.25) / 0.75);
      ctx.strokeStyle = '#ffd58988';
      ctx.lineWidth = 1.5 / scale;
      ctx.beginPath();
      for (let q = 0; q <= 40; q++) ctx.lineTo(...at((p * q) / 40));
      ctx.stroke();
      if (p > 0 && p < 1) label(snap.token, ...at(p), 19, gold, step, true);
    }
    ctx.globalAlpha = 1;
    ctx.translate(0, top);
    ctx.save();
    ctx.scale(width / 800, height / 160);
    ctx.fillStyle = '#ffffff0a';
    ctx.fillRect(0, 0, 800, 160);
    // Reveal the river as playback reaches it. Tracing a token shows it all.
    const seen = hover == null ? Math.min(t, count) : count;
    ctx.beginPath();
    ctx.rect(0, 0, (800 * seen) / count, 160);
    ctx.clip();
    ctx.fillStyle = '#364457';
    ctx.fillRect(0, 0, 800, 160);
    for (const b of bands) {
      ctx.save();
      ctx.globalAlpha = hover == null || hover === b.id ? 0.88 : 0.18;
      ctx.fillStyle = b.ink;
      ctx.fill(b.path);
      ctx.clip(b.path);
      ctx.strokeStyle = '#ffffff60';
      ctx.lineWidth = 0.9;
      ctx.setLineDash([4, 19]);
      ctx.lineDashOffset = -t * 44;
      ctx.stroke(b.lines);
      ctx.restore();
    }
    ctx.restore();
    placeNames(scale);
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, (width * seen) / count, height);
    ctx.clip();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const {word, id, size, along, across} of names) {
      ctx.globalAlpha = hover == null || hover === id ? 1 : 0.25;
      ctx.font = `600 ${size / scale}px system-ui`;
      ctx.fillStyle = id == null ? '#a3b3c9' : '#10182a';
      ctx.fillText(word, along, across);
    }
    ctx.restore();
    for (let i = 0; i <= count; i++) {
      const x = step * i;
      ctx.fillStyle = i % 2 ? '#10151c30' : '#10151c70';
      ctx.fillRect(x, 0, 1 / scale, height);
      if (hover == null) continue;
      label(
        pct(points[i].probs[hover]),
        x,
        height + 90,
        small ? 10 : 13,
        bands.find((b) => b.id === hover).ink,
        step * 0.96,
        true,
      );
    }
    const x = step * Math.min(t, count);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(x - 1 / scale, -20, 2 / scale, height + 40);
    ctx.beginPath();
    ctx.arc(x, -20, 4 / scale, 0, 2 * Math.PI);
    ctx.fill();
    if (!small) {
      label(
        shifts.length ? 'CHANGE' : 'PREDICTION',
        -step * 0.6,
        height / 2 - 48,
        11,
        muted,
        step,
      );
      label(
        shifts.length ? 'IN POINTS' : 'RIVER',
        -step * 0.6,
        height / 2 + 48,
        11,
        muted,
        step,
      );
    }
    ctx.restore();
  }
  return {
    load,
    draw,
    track,
    // Fill the height on offer below the network, and return where that ends.
    resize(bottom) {
      target = Math.max(340, Math.min(1500, bottom - top - 150));
      height ||= target;
      return top + target + 150;
    },
    riverAt,
    get inspecting() {
      return hover != null;
    },
    nearest: (w) => Math.round(w.x / step),
  };
}
