// End Racing segment map (DG-09).
// Static only: reads style.json, ../data/toronto.pmtiles and ../data/segments.geojson.
// It never calls Strava. The only Strava traffic is the rider clicking the link out.
import * as maplibregl from "./vendor/maplibre-gl.mjs";
import { segmentStatus, formatRaceTime, nextDropLabel } from "./race-time.js";
import { asciiStyle, asciiSupported, addAsciiTexture, SEGMENT_CODES } from "./ascii.js";

const TORONTO_CENTER = [-79.38, 43.7];
// Slightly larger than the pmtiles extract bbox (-79.64,43.58,-79.11,43.86) so edges aren't cramped.
const MAX_BOUNDS = [[-79.8, 43.5], [-78.95, 43.94]];

// Testing aid: ?now=2026-12-20T10:00:00-05:00 pretends it's that time. Display only.
const params = new URLSearchParams(location.search);
const fakeNow = params.has("now") ? Date.parse(params.get("now")) : NaN;
const now = () => (Number.isNaN(fakeNow) ? Date.now() : fakeNow);

const css = getComputedStyle(document.documentElement);
const color = (name) => css.getPropertyValue(name).trim();
const abs = (rel) => new URL(rel, location.href).href;

// --- base map --------------------------------------------------------------
const protocol = new pmtiles.Protocol();
maplibregl.addProtocol("pmtiles", protocol.tile);

// Labels are drawn from the Roboto Mono web font (map.css), so have it ready before the map starts.
// "ā" also pulls in the extended-Latin files. If a font fails to load, the map still works.
const fontsReady = Promise.allSettled(["400", "500", "700", "italic 400"].map(
  (face) => document.fonts.load(`${face} 16px "Roboto Mono"`, "Aā"),
));

const style = await (await fetch("style.json")).json();
// style.json keeps paths relative to this page (Maputnik-friendly); MapLibre needs absolute URLs.
style.sprite = abs(style.sprite);
for (const src of Object.values(style.sources)) {
  if (src.url?.startsWith("pmtiles://")) src.url = "pmtiles://" + abs(src.url.slice("pmtiles://".length));
}

await fontsReady;

// Light grey ASCII texture (ascii.js). ?plain shows the untextured base map for comparison.
const ascii = !params.has("plain") && asciiSupported();
const asciiColors = Object.fromEntries(
  ["paper", "highway", "road", "minor", "coast", "water", "park", "building", "label"]
    .map((name) => [name, color(`--ascii-${name}`)]),
);
asciiColors.segOpen = color("--seg-open");
asciiColors.segPast = color("--seg-past");

const map = new maplibregl.Map({
  container: "map",
  style: ascii ? asciiStyle(style, asciiColors) : style,
  center: TORONTO_CENTER,
  zoom: 11,
  minZoom: 9,
  maxZoom: 18,
  maxBounds: MAX_BOUNDS,
  attributionControl: { compact: true },
  dragRotate: false,
  pitchWithRotate: false,
});
if (ascii) map.on("style.load", () => addAsciiTexture(map, asciiColors));
map.touchZoomRotate.disableRotation();
map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "bottom-right");
map.addControl(
  new maplibregl.GeolocateControl({ positionOptions: { enableHighAccuracy: true }, trackUserLocation: false }),
  "bottom-right",
);

// --- segments --------------------------------------------------------------
const segments = await (await fetch("../data/segments.geojson")).json();

/** Copy of the data with a computed `status` on each feature. Upcoming/invalid ones are dropped. */
function withStatus() {
  const t = now();
  const features = [];
  for (const f of segments.features) {
    const status = segmentStatus(f.properties, t);
    if (status === "upcoming" || status === "invalid") {
      // Defence in depth only: the real rule is that such features are never shipped (brief 4.2).
      console.warn(`Segment ${f.properties.id} is ${status}; not drawn.`);
      continue;
    }
    features.push({ ...f, properties: { ...f.properties, status } });
  }
  return { type: "FeatureCollection", features };
}

const isOpen = ["==", ["get", "status"], "open"];

map.on("load", () => {
  map.addSource("segments", { type: "geojson", data: withStatus(), attribution: "Segments: Powered by Strava" });

  // With the ASCII texture on, the segments are painted in code colours under it and come out as
  // dots (ascii.js). The black casing clears the map around them. Without it, a plain solid line.
  const under = ascii ? "ascii-texture" : undefined;
  // Casing under every segment so lines read on any base colour.
  map.addLayer({
    id: "segments-casing",
    type: "line",
    source: "segments",
    layout: { "line-cap": "round", "line-join": "round", "line-sort-key": ["case", isOpen, 1, 0] },
    paint: {
      "line-color": ascii ? "#000000" : color("--seg-casing"),
      "line-width": ["interpolate", ["linear"], ["zoom"], 10, ["case", isOpen, 12, 6], 13, ["case", isOpen, 15, 8], 16, ["case", isOpen, 20, 10]],
    },
  }, under);
  map.addLayer({
    id: "segments-line",
    type: "line",
    source: "segments",
    layout: { "line-cap": "round", "line-join": "round", "line-sort-key": ["case", isOpen, 1, 0] },
    paint: {
      "line-color": ascii ? ["case", isOpen, SEGMENT_CODES.open, SEGMENT_CODES.past] : ["case", isOpen, color("--seg-open"), color("--seg-past")],
      "line-opacity": ascii ? 1 : ["case", isOpen, 1, 0.65],
      "line-width": ["interpolate", ["linear"], ["zoom"], 10, ["case", isOpen, 8, 3.5], 13, ["case", isOpen, 10, 4], 16, ["case", isOpen, 14, 6]],
    },
  }, under);
  // Which way to ride: ">" marks along the open segment. Coordinates run start to finish.
  map.addLayer({
    id: "segments-direction",
    type: "symbol",
    source: "segments",
    filter: isOpen,
    minzoom: 12.5,
    layout: {
      "symbol-placement": "line",
      "symbol-spacing": 56,
      "text-field": ">",
      "text-font": ["Roboto Mono Bold", "Roboto Mono"],
      "text-size": ["interpolate", ["linear"], ["zoom"], 12.5, 11, 16, 18],
      "text-offset": [0, -0.11], // ">" sits low in the font; this centres it
      "text-keep-upright": false,
      "text-allow-overlap": true,
      "text-ignore-placement": true,
      "text-padding": 0,
    },
    paint: { "text-color": color("--paper") },
  });
  // Invisible fat line: makes thin segments easy to tap on a phone.
  map.addLayer({
    id: "segments-hit",
    type: "line",
    source: "segments",
    layout: { "line-cap": "round" },
    paint: { "line-color": "#000", "line-opacity": 0, "line-width": 24 },
  });

  for (const id of ["segments-hit"]) {
    map.on("mouseenter", id, () => (map.getCanvas().style.cursor = "pointer"));
    map.on("mouseleave", id, () => (map.getCanvas().style.cursor = ""));
    map.on("click", id, (e) => {
      // Prefer the open segment if lines overlap.
      const f = e.features.find((x) => x.properties.status === "open") ?? e.features[0];
      openPopup(f, e.lngLat);
    });
  }

  renderEnds();
  map.on("zoom", placeEnds);
  renderStatus();
  // Flip open -> closed at Saturday 11:59 PM without a reload.
  setInterval(refresh, 60_000);
  document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && refresh());
});

function refresh() {
  map.getSource("segments")?.setData(withStatus());
  renderEnds();
  renderStatus();
}

// --- start and finish markers ----------------------------------------------
// Open segments only. Labels sit away from the line, and hide when zoomed out (see .seg-end in map.css).
let ends = [];

function endMarker(kind, label, lngLat) {
  const node = el("div", { class: `seg-end ${kind}` }, el("span", { class: "node" }), el("span", { class: "tag" }, label));
  return { node, lngLat, marker: new maplibregl.Marker({ element: node }).setLngLat(lngLat).addTo(map) };
}

function renderEnds() {
  for (const { all } of ends) for (const e of all) e.marker.remove();
  ends = withStatus().features.filter((f) => f.properties.status === "open").map((f) => {
    const line = f.geometry.coordinates;
    const [first, last] = [line[0], line.at(-1)];
    const gap = new maplibregl.LngLat(...first).distanceTo(new maplibregl.LngLat(...last));
    if (gap < 25) return { line, all: [endMarker("start finish", "START / END", first)] };
    return { line, all: [endMarker("start", "START", first), endMarker("finish", "END", last)] };
  });
  placeEnds();
}

/** Puts each label on the side the line isn't: behind the start, beyond the finish. */
function placeEnds() {
  const zoom = map.getZoom();
  for (const { line, all } of ends) {
    const px = line.map((c) => map.project(c));
    // Average x of the nearest stretch of line, compared with the end itself.
    const lineIsRight = (from, step) => {
      let sum = 0, n = 0;
      for (let i = from; px[i] && Math.hypot(px[i].x - px[from].x, px[i].y - px[from].y) < 90; i += step) { sum += px[i].x; n++; }
      const next = px[from + step * n];
      if (next) { sum += next.x; n++; }
      return sum / n > px[from].x;
    };
    const left = [lineIsRight(0, 1), lineIsRight(px.length - 1, -1)];
    const [a, b] = [px[0], px.at(-1)];
    // Start and finish close together: one label each side.
    if (all.length === 2 && left[0] === left[1] && Math.abs(a.y - b.y) < 28 && Math.abs(a.x - b.x) < 100) {
      left[0] = a.x <= b.x;
      left[1] = !left[0];
    }
    all.forEach((e, i) => {
      e.node.classList.toggle("left", left[i]);
      e.node.classList.toggle("small", zoom < 12);
    });
  }
}

// --- popup ----------------------------------------------------------------
let popup;

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  node.append(...children); // strings become text nodes: no HTML injection from segment names
  return node;
}

function popupContent(p) {
  const open = p.status === "open";
  return el("div", { class: "seg-popup" },
    el("h2", {}, p.name),
    el("p", { class: "meta" }, `Week ${p.week} · ${Number(p.length_km).toFixed(1)} km`),
    el("p", { class: `state ${open ? "open" : "closed"}` },
      open ? `Race open until ${formatRaceTime(p.closes)}` : `Closed ${formatRaceTime(p.closes)}`),
    el("a", { class: "strava-link", href: p.strava_url, target: "_blank", rel: "noopener" }, "View on Strava"),
    stravaAttribution(),
  );
}

// Strava API Brand Guidelines (developers.strava.com/guidelines, last revised 2025-09-29):
//  - interoperability must be referred to as "Powered by Strava" (official logo, unmodified)
//  - the logo must not be more prominent than our own name/logo
//  - links back to Strava data must read "View on Strava", styled bold/underline/#FC5200
function stravaAttribution() {
  return el("p", { class: "strava-attr" },
    el("img", { src: "assets/strava/powered-by-strava-orange.svg", alt: "Powered by Strava", width: "138", height: "14" }));
}

function openPopup(feature, lngLat, options = {}) {
  popup?.remove();
  popup = new maplibregl.Popup({ maxWidth: "280px", focusAfterOpen: false, ...options })
    .setLngLat(lngLat)
    .setDOMContent(popupContent(feature.properties))
    .addTo(map);
}

// --- status banner --------------------------------------------------------
const statusEl = document.getElementById("status");

function renderStatus() {
  const open = withStatus().features.find((f) => f.properties.status === "open");
  statusEl.hidden = false;
  statusEl.replaceChildren();
  if (open) {
    const p = open.properties;
    statusEl.dataset.state = "open";
    statusEl.append(el("span", { class: "dot", "aria-hidden": "true" }),
      `Week ${p.week} is open · closes ${formatRaceTime(p.closes)}`);
    statusEl.onclick = () => {
      const coords = open.geometry.coordinates;
      const bounds = coords.reduce((b, c) => b.extend(c), new maplibregl.LngLatBounds(coords[0], coords[0]));
      const { clientWidth, clientHeight } = map.getCanvas();
      const side = Math.min(110, clientWidth * 0.23); // room for the START / FINISH labels
      const bottom = Math.min(240, clientHeight * 0.4); // room for the popup, which hangs below the segment
      map.fitBounds(bounds, { padding: { top: Math.min(120, clientHeight * 0.3), bottom, left: side, right: side }, maxZoom: 15 });
      const south = coords.reduce((a, c) => (c[1] < a[1] ? c : a));
      map.once("moveend", () => {
        // Keep the popup on screen when that point is near the left or right edge.
        const { x } = map.project(south);
        const anchor = x < 150 ? "top-left" : x > clientWidth - 150 ? "top-right" : "top";
        openPopup(open, { lng: south[0], lat: south[1] }, { anchor, offset: 14 });
      });
    };
  } else {
    statusEl.dataset.state = "none";
    statusEl.textContent = `No race open right now · next segment drops ${nextDropLabel(now())} at 11:59 PM`;
    statusEl.onclick = null;
  }
}
