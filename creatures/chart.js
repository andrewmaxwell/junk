// Each island's smoothed score over time: how far its champions keep from
// the ball, closest at the top. A null score breaks the line, where an
// island's species died out. A dashed line marks what a creature that never
// moves would score, the bar chasing has to beat.

const formatTime = (s) =>
  `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

export const drawChart = (canvas, islands, now, still) => {
  const dpr = devicePixelRatio || 1;
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  if (canvas.width !== width * dpr || canvas.height !== height * dpr) {
    canvas.width = width * dpr;
    canvas.height = height * dpr;
  }
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);

  const left = 30;
  const bottom = height - 14;
  const top = 4;
  const right = width - 4;
  const duration = Math.max(60, now);
  // Scores are negative distances; the chart runs from 0 m at the top to
  // the farthest at the bottom.
  let farthest = Math.max(4, still);
  for (const island of islands) {
    for (const p of island.history) {
      if (p.score !== null) farthest = Math.max(farthest, -p.score);
    }
  }
  farthest = Math.ceil(farthest / 2) * 2;
  const x = (t) => left + (t / duration) * (right - left);
  const y = (score) =>
    top + (Math.min(farthest, Math.max(0, -score)) / farthest) * (bottom - top);

  ctx.font = '10px system-ui, sans-serif';
  ctx.fillStyle = '#5b6b78';
  ctx.strokeStyle = 'rgba(30,45,60,0.12)';
  ctx.lineWidth = 1;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'right';
  for (let d = 0; d <= farthest; d += farthest / 2) {
    ctx.beginPath();
    ctx.moveTo(left, y(-d));
    ctx.lineTo(right, y(-d));
    ctx.stroke();
    ctx.fillText(`${d} m`, left - 4, y(-d));
  }
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  ctx.fillText('0:00', left, height - 2);
  ctx.textAlign = 'right';
  ctx.fillText(formatTime(duration), right, height - 2);

  ctx.save();
  ctx.setLineDash([3, 3]);
  ctx.strokeStyle = 'rgba(30,45,60,0.45)';
  ctx.beginPath();
  ctx.moveTo(left, y(-still));
  ctx.lineTo(right, y(-still));
  ctx.stroke();
  ctx.restore();

  ctx.lineWidth = 1.5;
  for (const island of islands) {
    ctx.strokeStyle = island.color.getStyle();
    ctx.beginPath();
    let gap = true;
    for (const p of island.history) {
      if (p.score === null) gap = true;
      else if (gap) {
        ctx.moveTo(x(p.t), y(p.score));
        gap = false;
      } else ctx.lineTo(x(p.t), y(p.score));
    }
    ctx.stroke();
  }

  // Labeled last, with a halo, so the lines don't hide it.
  ctx.textAlign = 'right';
  ctx.textBaseline = 'bottom';
  ctx.lineWidth = 3;
  ctx.lineJoin = 'round';
  ctx.strokeStyle = 'rgba(255,255,255,0.85)';
  ctx.strokeText('standing still', right, y(-still) - 1);
  ctx.fillStyle = '#5b6b78';
  ctx.fillText('standing still', right, y(-still) - 1);
};
