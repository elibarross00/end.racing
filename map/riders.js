// Pretend riders on the open segment: white "*" sprites with a hard navy outline, leaving a blocky
// trail, in an old console game style. Each glides at its own steady speed.
// Purely decorative, not real data. Shown from about zoom 13 up.
//
// ?riders=film stops the clock so a video can be recorded frame by frame with window.riders.draw(seconds).

const MIN_ZOOM = 12.6, FULL_ZOOM = 13.4;
const RIDERS = 6;
const LAP_SECONDS = 48;        // time for an average rider to ride the segment; each rider is a bit faster or slower
const PAPER = "#fafafa";
const TRAIL = 14;              // blocks in each trail
const TRAIL_PX = 4.7;          // on-screen distance between blocks

// Seeded randomness, so every visit (and every video frame) looks the same.
function rng(seed) {
  return () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
}

export function startRiders(map, getOpenSegment, { film = false, color = "#00376d" } = {}) {
  const canvas = document.createElement("canvas");
  canvas.className = "riders";
  map.getCanvasContainer().prepend(canvas);
  map.getCanvas().after(canvas);
  const ctx = canvas.getContext("2d");

  const rand = rng(7);
  // Each rider holds their own steady speed. Two pairs and two riders on their own, so it looks like a race, not a conveyor belt.
  const bunch = [0, 0, 1, 1, 2, 3];
  const riders = Array.from({ length: RIDERS }, (_, i) => ({
    speed: 0.82 + rand() * 0.36,       // laps per LAP_SECONDS, fixed for this rider
    offset: [0, 0.27, 0.52, 0.76][bunch[i]] + rand() * 0.02, // where in the lap they start
    lane: (rand() - 0.5) * 2,           // -1..1 across the line
  }));

  let line = null, lengths = null, total = 0;
  function measure(coords) {
    line = coords;
    lengths = [0];
    for (let i = 1; i < coords.length; i++) {
      const [a, b] = [coords[i - 1], coords[i]];
      const k = Math.cos((a[1] * Math.PI) / 180);
      lengths.push(lengths[i - 1] + Math.hypot((b[0] - a[0]) * k, b[1] - a[1]));
    }
    total = lengths.at(-1);
  }
  function along(f) {
    const d = Math.min(Math.max(f, 0), 1) * total;
    let i = 1;
    while (i < lengths.length - 1 && lengths[i] < d) i++;
    const t = (d - lengths[i - 1]) / (lengths[i] - lengths[i - 1] || 1);
    const [a, b] = [line[i - 1], line[i]];
    const p = map.project([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
    const q = map.project(b), o = map.project(a);
    const len = Math.hypot(q.x - o.x, q.y - o.y) || 1;
    return { x: p.x, y: p.y, nx: -(q.y - o.y) / len, ny: (q.x - o.x) / len };
  }

  // How far along (0..1) rider r is at time t, or null between laps.
  function progress(r, t) {
    const lap = LAP_SECONDS / r.speed;
    const pause = 3; // a beat at the finish before they line up again
    const u = ((t / (lap + pause)) + r.offset) % 1;
    const f = (u * (lap + pause)) / lap;
    if (f > 1) return null;
    return f;
  }

  function draw(seconds) {
    const ratio = devicePixelRatio || 1;
    const { clientWidth: w, clientHeight: h } = map.getCanvas();
    if (canvas.width !== Math.round(w * ratio) || canvas.height !== Math.round(h * ratio)) {
      canvas.width = Math.round(w * ratio);
      canvas.height = Math.round(h * ratio);
      canvas.style.width = `${w}px`;
      canvas.style.height = `${h}px`;
    }
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, w, h);

    const seg = getOpenSegment();
    const zoom = map.getZoom();
    if (!seg || zoom < MIN_ZOOM) return;
    if (seg.geometry.coordinates !== line) measure(seg.geometry.coordinates);

    // Fade in by steps, not smoothly: 0, 1/3, 2/3, 1.
    const fade = Math.round(Math.min(1, (zoom - MIN_ZOOM) / (FULL_ZOOM - MIN_ZOOM)) * 3) / 3;
    ctx.globalAlpha = fade;
    const t = seconds;
    const size = zoom >= 15 ? 4 : 3;
    const lane = zoom >= 15 ? 2.2 : 1.4;

    // Length of the line on screen, so trails are the same length whatever the zoom.
    let screenLength = 0;
    for (let i = 1; i < line.length; i++) {
      const a = map.project(line[i - 1]), b = map.project(line[i]);
      screenLength += Math.hypot(b.x - a.x, b.y - a.y);
    }
    const gap = TRAIL_PX / (screenLength || 1);

    // Trails: square blocks in three flat shades, no smooth fade.
    ctx.fillStyle = PAPER;
    for (const r of riders) {
      const now = progress(r, t);
      if (now === null) continue;
      for (let k = TRAIL; k >= 1; k--) {
        const f = now - k * gap;
        if (f < 0) continue;
        const p = along(f);
        const s = k <= 4 ? size : size - 1;
        ctx.globalAlpha = (k <= 4 ? 1 : k <= 9 ? 0.55 : 0.25) * fade;
        ctx.fillRect(p.x + p.nx * r.lane * lane - s / 2, p.y + p.ny * r.lane * lane - s / 2, s, s);
      }
    }

    ctx.globalAlpha = fade;
    ctx.font = `700 ${zoom >= 15 ? 22 : 17}px "Roboto Mono", monospace`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    for (const r of riders) {
      const f = progress(r, t);
      if (f === null) continue; // between laps
      const p = along(f);
      outlined("*", p.x + p.nx * r.lane * lane, p.y + p.ny * r.lane * lane + 3, PAPER, color);
    }
    ctx.globalAlpha = 1;
  }

  // Text with a hard one-pixel outline, like a sprite.
  function outlined(text, x, y, fill, edge) {
    ctx.fillStyle = edge;
    for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [1, 1], [-1, 1], [1, -1]]) ctx.fillText(text, x + dx, y + dy);
    ctx.fillStyle = fill;
    ctx.fillText(text, x, y);
  }

  if (film) return { draw };
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
    // This visitor has asked for less motion: riders stand still on the course.
    map.on("render", () => draw(20));
    map.triggerRepaint();
  } else {
    const loop = (ms) => { draw(ms / 1000); requestAnimationFrame(loop); };
    requestAnimationFrame(loop);
  }
  return { draw };
}
