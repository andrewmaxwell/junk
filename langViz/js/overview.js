// The river and the architecture use the same camera and operation spacing.
import {changes, ribbons, riverPath, riverLine} from './river.js';
const colors = [
  '#75dcd4',
  '#ffc373',
  '#b69aff',
  '#ff9987',
  '#98df9d',
  '#86bcff',
  '#ffaaca',
];
const pct = (p) =>
  p < 0.0001
    ? '<0.01%'
    : p > 0.9999
      ? '>99.99%'
      : (100 * p).toFixed(p > 0.99 || p < 0.01 ? 2 : 1) + '%';

export function makeLandscape(ctx, vocab, step, count) {
  const width = step * count;
  let paths,
    snap,
    points,
    bands = [],
    inks,
    hover = null;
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
      '” · Largest preview shift in Block ' +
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
  const top = 950,
    height = 340;
  // A lane represents a head or a group of MLP units. Its brightness
  // encodes RMS activity relative to the strongest group in that branch.
  function lanes(values, n, inverted) {
    const size = values.length / n;
    const levels = Array.from({length: n}, (_, i) => {
      let sum = 0;
      for (let j = 0; j < size; j++) sum += values[i * size + j] ** 2;
      return Math.sqrt(sum / size);
    });
    const max = Math.max(...levels, 1e-8);
    return levels.map((value, i) => {
      const y = (inverted ? 1 : -1) * (225 + (203 * i) / (n - 1));
      const path = new Path2D();
      path.moveTo(0, 0);
      path.bezierCurveTo(85, 0, 72, y, 193, y);
      path.lineTo(step - 193, y);
      path.bezierCurveTo(step - 72, y, step - 85, 0, step, 0);
      return {path, level: value / max, y};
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

  function load(s) {
    snap = s;
    points = s.activations.checkpoints;
    paths = s.activations.layers.flatMap((l, b) => [
      lanes(
        l.attnOut.subarray((s.lastPos * l.attnOut.length) / (s.lastPos + 1)),
        s.attention[b].length,
        false,
      ),
      lanes(
        l.mlp_post.subarray((s.lastPos * l.mlp_post.length) / (s.lastPos + 1)),
        12,
        true,
      ),
    ]);
    select(null);
    inks = new Map();
    bands = ribbons(points, s.tokenId).map(({bands, id}, i) => {
      const ink = colors[i] || 'hsl(' + i * 137.5 + ' 58% 72%)';
      inks.set(id, ink);
      const lines = new Path2D();
      const n = Math.floor(12 * Math.max(...bands.map(([a, b]) => b - a)));
      for (let j = 1; j <= n; j++)
        lines.addPath(new Path2D(riverLine(bands, j / (n + 1))));
      return {id, ink, path: new Path2D(riverPath(bands)), lines};
    });
  }
  function riverAt({x, y}) {
    return x >= 0 && x <= width && y >= top && y <= top + height;
  }
  function track(w) {
    if (!riverAt(w)) return select(null);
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
    const small = scale < 0.14;
    const text = (str, x, y, px, color, max = step * 0.94, bold = false) => {
      ctx.font =
        (bold ? '600 ' : '') +
        Math.min(px / scale, small ? 130 : 108) +
        'px system-ui';
      ctx.fillStyle = color;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(str, x, y, max);
    };
    const gold = '#ffda94',
      muted = '#a3b3c9';

    ctx.save();
    ctx.globalAlpha = 1 - detail;
    if (detail < 1) drawBranches(scale, t, off);
    for (let b = 0; b < count / 2; b++) {
      const x = step * 2 * b;
      const active = Math.max(0, Math.floor((Math.floor(t) - 1) / 2)) === b;
      text(
        'Block ' + b,
        x + step,
        -692,
        small ? 11 : 16,
        active ? gold : '#e1e6f1',
        step,
        true,
      );
      for (let m = 0; m < 2; m++) {
        const mid = x + step * (m + 0.5),
          i = b * 2 + m + 1;
        const ink = m ? '#c4a7ff' : '#85d9eb';
        const disabled = off.has((m ? 'm' : 'a') + b);
        text(
          (m ? 'MLP' : small ? 'Attn' : 'Attention') + (disabled ? ' ×' : ''),
          mid,
          m ? 572 : -558,
          small ? 10 : 14,
          disabled ? '#ff927f' : ink,
          step * 0.92,
          true,
        );
        if (shifts.length) {
          text(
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
          text(
            m ? 'Transform this position' : 'Mix information from tokens',
            mid,
            y,
            14,
            ink,
          );
          const before = points[i - 1].top[0],
            after = points[i].top[0];
          const same = before.id === after.id;
          text(
            same
              ? '“' + vocab[after.id] + '”'
              : '“' + vocab[before.id] + '” → “' + vocab[after.id] + '”',
            mid,
            y + 82,
            16,
            '#fff1cf',
          );
          text(
            pct(before.prob) + ' → ' + pct(after.prob),
            mid,
            y + 158,
            12,
            muted,
          );
        }
      }
    }
    text('INPUT', -step * 0.56, -140, 12, muted);
    text(
      snap.windowTokens.at(-1),
      -step * 0.56,
      0,
      19,
      gold,
      step * 0.87,
      true,
    );
    text('OUTPUT', width + step * 1.08, -420, 12, muted);
    const shown = snap.topOutputs.slice(0, 3);
    if (t >= count && !shown.some((o) => o.sampled))
      shown[2] = snap.topOutputs.find((o) => o.sampled);
    shown.forEach(({token, prob, sampled}, i) => {
      text(
        token,
        width + step * 1.5,
        -252 + 240 * i,
        15,
        sampled && t > count ? gold : '#eef0f6',
        step * 0.73,
        true,
      );
      text(
        pct(prob),
        width + step * 1.5,
        -149 + 240 * i,
        12,
        muted,
        step * 0.72,
      );
    });
    if (!shifts.length && t >= count && detail < 1) {
      // During selection show how the sampled token becomes the next input.
      const x = width + step * 1.16;
      ctx.strokeStyle = '#ffd58988';
      ctx.lineWidth = 1 / scale;
      ctx.beginPath();
      ctx.moveTo(x, 340);
      ctx.quadraticCurveTo(x, 750, x - 380, 750);
      ctx.lineTo(-40, 750);
      ctx.quadraticCurveTo(-step * 0.56, 750, -step * 0.56, 410);
      ctx.lineTo(-step * 0.56, 170);
      ctx.stroke();
      // Follow the two quadratic bends as well as the straight return.
      const progress = t - count;
      const left = -step * 0.56;
      let px, py;
      if (progress < 0.1) {
        const q = progress / 0.1;
        px = x - 380 * q * q;
        py = 750 - 410 * (1 - q) ** 2;
      } else if (progress < 0.86) {
        px = x - 380 - ((x - 340) * (progress - 0.1)) / 0.76;
        py = 750;
      } else if (progress < 0.94) {
        const q = (progress - 0.86) / 0.08;
        px = left + (-40 - left) * (1 - q) ** 2;
        py = 750 - 340 * q * q;
      } else {
        px = left;
        py = 410 - (240 * (progress - 0.94)) / 0.06;
      }
      if (progress > 0.1 && progress < 0.86)
        text('“' + snap.token + '”', px, 665, 13, gold);
      ctx.fillStyle = gold;
      ctx.beginPath();
      ctx.arc(px, py, 4 / scale, 0, 2 * Math.PI);
      ctx.fill();
      text('↑', -step * 0.56, 165, 16, gold);
    }
    ctx.globalAlpha = 1;
    ctx.translate(0, top);
    ctx.save();
    ctx.scale(width / 800, height / 160);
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
    for (let i = 0; i <= count; i++) {
      const x = step * i;
      ctx.fillStyle = i % 2 ? '#10151c45' : '#10151c99';
      ctx.fillRect(x, 0, 1 / scale, height);
      if (i % 2 && scale < 0.25) continue;
      const p = points[i],
        id = hover ?? p.top[0].id;
      text(
        vocab[id],
        x,
        height + 110,
        small ? 12 : 16,
        inks.get(id),
        step * 0.98,
        true,
      );
      text(
        pct(p.probs[id]),
        x,
        height + 218,
        small ? 10 : 13,
        muted,
        step * 0.96,
      );
      if (scale > 0.25)
        text(
          i === 0 ? 'Input' : i % 2 ? 'Attention' : 'MLP',
          x,
          height + 315,
          12,
          muted,
        );
    }
    const x = step * Math.min(t, count);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(x - 1 / scale, -20, 2 / scale, height + 40);
    ctx.beginPath();
    ctx.arc(x, -20, 4 / scale, 0, 2 * Math.PI);
    ctx.fill();
    if (!small) {
      text(
        shifts.length ? 'CHANGE' : 'PREDICTION',
        -step * 0.6,
        height / 2 - 48,
        11,
        muted,
        step,
      );
      text(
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
    riverAt,
    get inspecting() {
      return hover != null;
    },
    nearest: (w) => Math.round(w.x / step),
  };
}
