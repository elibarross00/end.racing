// The segment roller: a small ball on the right edge that slides out into a wheel of segment names.
// Roll it with the mouse (just move up and down over it), scroll wheel, a swipe, arrow keys or a click.
// It only picks segments. map.js draws them.

const R = 340, INSET = 15;               // wheel radius, and the gap between its edge and the names
const ROW = 30;                          // space between names
const MOUSE_STEP = 46, TOUCH_STEP = 40;  // movement needed to roll one name
const mod = (a, n) => ((a % n) + n) % n;

/** @param list [{ id, name, detail }]
 *  @param onPick(id) a segment was rolled to  @param onToggle(open) */
export function startRoller(root, list, { selected, onPick, onToggle, sample = false }) {
  const N = list.length;
  const wheel = root.querySelector(".wheel"), box = root.querySelector(".list"), tab = root.querySelector(".tab");
  const still = matchMedia("(prefers-reduced-motion: reduce)");
  root.hidden = N === 0;
  if (!N) return null;
  root.classList.add("fresh");
  root.querySelector(".note").hidden = !sample;

  const loops = N >= 8; // a short list stops at its ends instead of going round
  const clamp = (t) => (loops ? t : Math.max(0, Math.min(N - 1, t)));
  let target = Math.max(0, list.findIndex((s) => s.id === selected));
  let pos = target, raw = target, active = -1, raf = 0, open = false;

  const items = list.map((s, i) => {
    const node = document.createElement("div"), name = document.createElement("b"), detail = document.createElement("i");
    node.className = "seg";
    node.id = `seg-${i}`;
    node.title = s.name;
    node.setAttribute("role", "option");
    name.textContent = s.name;
    detail.textContent = s.detail;
    node.append(name, detail);
    box.append(node);
    return node;
  });

  const offset = (i) => (loops ? mod(i - pos + N / 2, N) - N / 2 : i - pos);
  function draw() {
    items.forEach((node, i) => {
      const d = offset(i), far = Math.abs(d), near = Math.max(0, 1 - far);
      // Level rows, evenly spaced, with a little room held open under the picked one.
      const y = d * ROW + Math.min(far, 1) * (d > 0 ? 18 : -4);
      // Every name starts the same distance in from the rim.
      const x = R - 150 - Math.sqrt(R * R - Math.min(y * y, R * R * 0.8)) + INSET;
      node.style.transform = `translate(calc(var(--u) * ${x}), calc(var(--u) * ${y}))`;
      node.firstChild.style.transform = `translateY(-50%) scale(${1 + 0.18 * near})`;
      node.style.opacity = Math.max(0, Math.min(1, (3.5 - far) * 2));
      node.style.pointerEvents = far > 3.4 ? "none" : "";
      node.firstChild.style.opacity = near + (1 - near) * (0.85 - 0.09 * far);
      node.style.zIndex = near > 0.5 ? 2 : 1;
    });
    const now = mod(Math.round(pos), N);
    if (now === active) return;
    active = now;
    items.forEach((node, i) => { node.classList.toggle("on", i === now); node.setAttribute("aria-selected", i === now); });
    box.setAttribute("aria-activedescendant", `seg-${now}`);
    if (open) onPick(list[now].id);
  }
  function step() {
    const gap = target - pos;
    if (Math.abs(gap) < 0.002 || still.matches) { pos = target; raf = 0; draw(); return; }
    pos += gap * 0.22;
    draw();
    raf = requestAnimationFrame(step);
  }
  const go = (t) => { target = clamp(t); if (!raf) raf = requestAnimationFrame(step); };
  const pick = (t) => { raw = clamp(t); go(raw); };
  // Movement adds up in raw; the list clicks over one whole segment at a time.
  const roll = (by) => { raw = clamp(raw + by); if (Math.abs(raw - target) > 0.6) go(Math.round(raw)); };
  const nearest = (i) => (loops ? target + Math.round(mod(i - target + N / 2, N) - N / 2) : i);

  function toggle(to = !open) {
    if (to === open) return;
    open = to;
    root.classList.toggle("open", open);
    root.classList.remove("fresh");
    tab.setAttribute("aria-expanded", open);
    tab.setAttribute("aria-label", open ? "Hide segments" : "Show segments");
    box.tabIndex = open ? 0 : -1;
    lastY = null;
    raw = target;
    onToggle(open);
    if (open) onPick(list[mod(target, N)].id);
  }

  tab.addEventListener("click", () => toggle());
  root.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && open) { toggle(false); tab.focus(); return; }
    const by = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key];
    if (by && open) { e.preventDefault(); pick(target + by); }
  });

  root.addEventListener("wheel", (e) => {
    e.preventDefault(); // don't zoom the page
    if (!open) return;
    const px = e.deltaY * (e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 400 : 1);
    if (Math.abs(px) >= 60) raw = target; // a full wheel click always moves one name
    roll(Math.max(-1, Math.min(1, px * 0.01)));
  }, { passive: false });

  // Mouse: just move up or down over the wheel. Touch: swipe the list.
  let lastY = null, swiped = 0;
  root.addEventListener("pointerdown", (e) => { lastY = e.clientY; swiped = 0; });
  root.addEventListener("pointermove", (e) => {
    if (open && lastY !== null && !tab.contains(e.target)) {
      const dy = (e.clientY - lastY) / (wheel.offsetWidth / (2 * R));
      if (e.pointerType === "touch") { swiped += Math.abs(dy); roll(-dy / TOUCH_STEP); }
      else roll(dy / MOUSE_STEP);
    }
    lastY = e.clientY;
  });
  root.addEventListener("pointerleave", () => { lastY = null; raw = target; });
  root.addEventListener("click", (e) => {
    if (tab.contains(e.target)) return;
    if (!open) return toggle(true);
    const node = e.target.closest(".seg");
    if (node && swiped < 8) pick(nearest(items.indexOf(node)));
  });

  draw();
  return {
    /** Roll to a segment picked elsewhere, e.g. by clicking its line on the map. */
    show(id) { const i = list.findIndex((s) => s.id === id); if (i >= 0) pick(nearest(i)); },
    close() { toggle(false); },
    get isOpen() { return open; },
  };
}
