import { ONDES_LOW, ONDES_HIGH } from './ondes.js';
import { isBlackKey } from './music.js';

// Ondes Thinker's stage: the intensity key on the left; on the right the
// keyboard with the ribbon in front of it, and above them the melody so far,
// rising from the keys.

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const PAD = 16;

export function ondesLayout(W, H) {
  const intensity = { x: PAD, y: PAD, w: clamp(W * 0.12, 64, 120), h: H - 2 * PAD };
  const x0 = intensity.x + intensity.w + 20;
  const x1 = W - PAD;
  const ribbon = { x: x0, w: x1 - x0, h: clamp(H * 0.12, 48, 76) };
  ribbon.y = H - PAD - ribbon.h;
  const keys = { x: x0, w: x1 - x0, h: clamp(H * 0.3, 110, 220) };
  keys.y = ribbon.y - 14 - keys.h;
  const display = { x: x0, y: PAD, w: x1 - x0, h: keys.y - 10 - PAD };

  // Key rectangles, and the centre of each note: white keys in the middle,
  // black keys on the line between their two neighbours.
  const whites = [];
  for (let m = ONDES_LOW; m <= ONDES_HIGH; m++) if (!isBlackKey(m)) whites.push(m);
  const ww = keys.w / whites.length;
  const rects = {};
  const centers = {};
  whites.forEach((m, i) => {
    rects[m] = { x: keys.x + i * ww, y: keys.y, w: ww, h: keys.h, black: false };
    centers[m] = keys.x + (i + 0.5) * ww;
  });
  for (let m = ONDES_LOW; m <= ONDES_HIGH; m++) {
    if (!isBlackKey(m)) continue;
    const edge = rects[m - 1].x + ww;
    rects[m] = { x: edge - ww * 0.31, y: keys.y, w: ww * 0.62, h: keys.h * 0.6, black: true };
    centers[m] = edge;
  }
  return { intensity, keys, ribbon, display, rects, centers };
}

// Screen x of a (fractional) note, and back: straight lines between the
// note centres, so the ribbon lines up with the keys.
export function xOfMidi(layout, midi) {
  const m = clamp(midi, ONDES_LOW, ONDES_HIGH);
  const lo = Math.min(Math.floor(m), ONDES_HIGH - 1);
  return layout.centers[lo] + (m - lo) * (layout.centers[lo + 1] - layout.centers[lo]);
}

export function midiOfX(layout, x) {
  const { centers } = layout;
  if (x <= centers[ONDES_LOW]) return ONDES_LOW;
  for (let m = ONDES_LOW; m < ONDES_HIGH; m++) {
    if (x <= centers[m + 1]) return m + (x - centers[m]) / (centers[m + 1] - centers[m]);
  }
  return ONDES_HIGH;
}

// What a finger at (x, y) touches.
export function hitTest(layout, x, y) {
  const { intensity, keys, ribbon } = layout;
  if (x < keys.x - 10) {
    return { role: 'intensity', value: clamp((intensity.y + intensity.h - y) / intensity.h, 0, 1) };
  }
  if (y >= keys.y + keys.h + 4) return { role: 'ribbon', midi: midiOfX(layout, x) };
  if (y < keys.y) return null;
  // Black keys sit on top of the white ones.
  let found = null;
  for (const [midi, r] of Object.entries(layout.rects)) {
    if (x < r.x || x > r.x + r.w || y > r.y + r.h) continue;
    if (r.black) return { role: 'key', midi: Number(midi) };
    found = Number(midi);
  }
  return found === null ? null : { role: 'key', midi: found };
}

// opts: { ondes, scale, key, noteName, labels, now, echoRing: { midi, filled } | null,
// pressedKeys: Set of midi }
export function drawOndes(ctx, W, H, layout, opts) {
  const { ondes, scale, key, noteName, now } = opts;
  const { intensity, keys, ribbon, display, rects } = layout;
  const inScale = (midi) => !scale || scale.includes((((midi - key) % 12) + 12) % 12);
  const showKey = scale && scale.length < 12;
  const isHome = (midi) => showKey && (((midi - key) % 12) + 12) % 12 === 0;

  ctx.fillStyle = '#141416';
  ctx.fillRect(0, 0, W, H);

  // A faint line above each note, brighter for the scale's notes.
  for (let midi = ONDES_LOW; midi <= ONDES_HIGH; midi++) {
    const x = xOfMidi(layout, midi);
    ctx.strokeStyle = isHome(midi) ? 'rgba(242, 210, 46, 0.35)'
      : `rgba(255, 255, 255, ${midi % 12 === 0 ? 0.16 : scale && inScale(midi) ? 0.1 : 0.04})`;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x, display.y);
    ctx.lineTo(x, display.y + display.h);
    ctx.stroke();
  }

  // The melody: the newest point sits on the keys, older ones float up.
  const base = display.y + display.h;
  const yOfTime = (t) => base - ((now - t) / ondes.traceSeconds) * display.h;
  ctx.strokeStyle = '#2fb9d3';
  ctx.lineWidth = 6;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  let penDown = false;
  for (const { t, midi } of ondes.trace) {
    if (midi === null) {
      penDown = false;
      continue;
    }
    const x = xOfMidi(layout, midi);
    if (penDown) ctx.lineTo(x, yOfTime(t));
    else ctx.moveTo(x, yOfTime(t));
    penDown = true;
  }
  ctx.stroke();

  if (ondes.sounding) {
    const x = xOfMidi(layout, ondes.pitch);
    ctx.fillStyle = '#2fb9d3';
    ctx.beginPath();
    ctx.arc(x, base - 4, 9, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.font = '600 26px Fredoka, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.fillText(noteName(Math.round(ondes.pitch)), clamp(x, display.x + 30, display.x + display.w - 30), base - 20);
  }

  // Keys: white first, then black on top. Notes outside the scale are dimmed
  // and don't play; the home note has a yellow dot.
  const playingKey = ondes.sounding && ondes.source === 'key' ? Math.round(ondes.pitch) : null;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'bottom';
  ctx.font = '600 12px Fredoka, system-ui, sans-serif';
  for (const black of [false, true]) {
    for (const [m, r] of Object.entries(rects)) {
      if (r.black !== black) continue;
      const midi = Number(m);
      const on = inScale(midi);
      const pressed = opts.pressedKeys.has(midi) && midi === playingKey;
      ctx.fillStyle = pressed ? '#2fb9d3' : black ? (on ? '#1c1c1f' : '#55545a') : on ? '#e9e5dc' : '#77756f';
      ctx.strokeStyle = '#141416';
      ctx.lineWidth = 2;
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(r.x + 1, r.y, r.w - 2, r.h, [0, 0, 6, 6]);
      else ctx.rect(r.x + 1, r.y, r.w - 2, r.h);
      ctx.fill();
      ctx.stroke();
      if (isHome(midi)) {
        ctx.fillStyle = '#f2d22e';
        ctx.beginPath();
        ctx.arc(r.x + r.w / 2, r.y + r.h - (black ? 12 : 30), 5, 0, Math.PI * 2);
        ctx.fill();
      }
      if (!black && midi % 12 === 0) {
        ctx.fillStyle = '#555';
        ctx.fillText(noteName(midi), r.x + r.w / 2, r.y + r.h - 6);
      }
    }
  }

  // Echo game: a filled ring over the note being played, a hollow one over
  // the note to find when a hint is due.
  if (opts.echoRing) {
    const x = xOfMidi(layout, opts.echoRing.midi);
    ctx.strokeStyle = ctx.fillStyle = '#f2d22e';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(x, keys.y - 20, 12, 0, Math.PI * 2);
    if (opts.echoRing.filled) ctx.fill();
    else ctx.stroke();
  }

  // The ribbon: a wire with a mark for each note, and the ring on it.
  ctx.fillStyle = '#232326';
  ctx.beginPath();
  if (ctx.roundRect) ctx.roundRect(ribbon.x, ribbon.y, ribbon.w, ribbon.h, 12);
  else ctx.rect(ribbon.x, ribbon.y, ribbon.w, ribbon.h);
  ctx.fill();
  const wireY = ribbon.y + ribbon.h / 2;
  for (let midi = ONDES_LOW; midi <= ONDES_HIGH; midi++) {
    const x = xOfMidi(layout, midi);
    const big = midi % 12 === 0 || isHome(midi);
    const len = big ? ribbon.h * 0.32 : scale && inScale(midi) ? ribbon.h * 0.22 : ribbon.h * 0.12;
    ctx.strokeStyle = isHome(midi) ? '#f2d22e' : `rgba(255, 255, 255, ${scale && !inScale(midi) ? 0.18 : 0.45})`;
    ctx.lineWidth = big ? 2 : 1.5;
    ctx.beginPath();
    ctx.moveTo(x, wireY - len);
    ctx.lineTo(x, wireY + len);
    ctx.stroke();
  }
  ctx.strokeStyle = '#e9e5dc';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(ribbon.x + 8, wireY);
  ctx.lineTo(ribbon.x + ribbon.w - 8, wireY);
  ctx.stroke();
  const ringOn = ondes.sounding && ondes.source === 'ribbon';
  const ringX = xOfMidi(layout, ringOn ? opts.ribbonMidi : opts.lastRibbonMidi);
  ctx.strokeStyle = '#2fb9d3';
  ctx.globalAlpha = ringOn ? 1 : 0.45;
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.arc(ringX, wireY, ribbon.h * 0.26, 0, Math.PI * 2);
  ctx.stroke();
  ctx.globalAlpha = 1;

  // The intensity key: a glass key filled as loud as the finger sets it. The
  // dashed line is the loudness used when it isn't touched.
  ctx.fillStyle = '#232326';
  ctx.beginPath();
  if (ctx.roundRect) ctx.roundRect(intensity.x, intensity.y, intensity.w, intensity.h, 14);
  else ctx.rect(intensity.x, intensity.y, intensity.w, intensity.h);
  ctx.fill();
  const levelY = (v) => intensity.y + intensity.h - v * intensity.h;
  if (ondes.loudness !== null) {
    ctx.save();
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(intensity.x, intensity.y, intensity.w, intensity.h, 14);
    else ctx.rect(intensity.x, intensity.y, intensity.w, intensity.h);
    ctx.clip();
    ctx.fillStyle = 'rgba(242, 163, 94, 0.55)';
    ctx.fillRect(intensity.x, levelY(ondes.loudness), intensity.w, intensity.h);
    ctx.restore();
  } else {
    ctx.strokeStyle = 'rgba(242, 163, 94, 0.6)';
    ctx.setLineDash([6, 6]);
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(intensity.x + 10, levelY(opts.defaultLoudness));
    ctx.lineTo(intensity.x + intensity.w - 10, levelY(opts.defaultLoudness));
    ctx.stroke();
    ctx.setLineDash([]);
  }
  ctx.fillStyle = '#f2a35e';
  ctx.font = '600 14px Fredoka, system-ui, sans-serif';
  ctx.textBaseline = 'top';
  ctx.fillText(`↑ ${opts.labels.louder}`, intensity.x + intensity.w / 2, intensity.y + 12);
  ctx.textBaseline = 'bottom';
  ctx.fillText(`↓ ${opts.labels.softer}`, intensity.x + intensity.w / 2, intensity.y + intensity.h - 12);
  ctx.save();
  ctx.translate(intensity.x + intensity.w / 2, intensity.y + intensity.h / 2);
  ctx.rotate(-Math.PI / 2);
  ctx.textBaseline = 'middle';
  ctx.fillStyle = 'rgba(255, 255, 255, 0.35)';
  ctx.font = '600 16px Fredoka, system-ui, sans-serif';
  ctx.fillText(opts.labels.intensity, 0, 0);
  ctx.restore();
  ctx.textAlign = 'start';
  ctx.textBaseline = 'alphabetic';
}
