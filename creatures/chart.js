// Each island's best score per generation over time, with a dashed line
// wherever the ground got bumpier.

const formatTime = (s) =>
  `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

export const drawChart = (canvas, islands, levelUps, now) => {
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

  const left = 24;
  const bottom = height - 14;
  const top = 4;
  const right = width - 4;
  const duration = Math.max(60, now);
  let maxScore = 4;
  for (const island of islands) {
    for (const p of island.history) maxScore = Math.max(maxScore, p.score);
  }
  maxScore = Math.ceil(maxScore / 2) * 2;
  const x = (t) => left + (t / duration) * (right - left);
  const y = (score) =>
    bottom - (Math.max(0, score) / maxScore) * (bottom - top);

  ctx.font = '10px system-ui, sans-serif';
  ctx.fillStyle = '#5b6b78';
  ctx.strokeStyle = 'rgba(30,45,60,0.12)';
  ctx.lineWidth = 1;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'right';
  for (let s = 0; s <= maxScore; s += maxScore / 2) {
    ctx.beginPath();
    ctx.moveTo(left, y(s));
    ctx.lineTo(right, y(s));
    ctx.stroke();
    ctx.fillText(String(s), left - 4, y(s));
  }
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  ctx.fillText('0:00', left, height - 2);
  ctx.textAlign = 'right';
  ctx.fillText(formatTime(duration), right, height - 2);

  ctx.setLineDash([3, 3]);
  ctx.strokeStyle = 'rgba(120,85,40,0.55)';
  ctx.textAlign = 'left';
  ctx.fillStyle = 'rgba(120,85,40,0.9)';
  for (const {t, level} of levelUps) {
    ctx.beginPath();
    ctx.moveTo(x(t), top);
    ctx.lineTo(x(t), bottom);
    ctx.stroke();
    ctx.fillText(String(level), x(t) + 2, top + 8);
  }
  ctx.setLineDash([]);

  ctx.lineWidth = 1.5;
  for (const island of islands) {
    ctx.strokeStyle = island.color.getStyle();
    ctx.beginPath();
    island.history.forEach((p, i) => {
      if (i) ctx.lineTo(x(p.t), y(p.score));
      else ctx.moveTo(x(p.t), y(p.score));
    });
    ctx.stroke();
  }
};
