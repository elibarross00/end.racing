// End Racing segment map (DG-09).
// Static only: reads style.json, ../data/toronto.pmtiles and ../data/segments.geojson.
// It never calls Strava.
import * as maplibregl from "./vendor/maplibre-gl.mjs";
import { segmentStatus } from "./race-time.js";
import { asciiStyle, asciiSupported, addAsciiTexture, SEGMENT_CODES } from "./ascii.js";
import { startRiders } from "./riders.js";
import { startRoller } from "./roller.js";

const TORONTO_CENTER = [-79.38, 43.7];
// The pmtiles extract bbox. Any larger and very wide screens show a blank strip where the data ends.
const MAX_BOUNDS = [[-79.64, 43.58], [-79.11, 43.86]];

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
  attributionControl: false, // added below, bottom left
  dragRotate: false,
  pitchWithRotate: false,
});
if (ascii) map.on("style.load", () => addAsciiTexture(map, asciiColors));
map.touchZoomRotate.disableRotation();
map.addControl(new maplibregl.AttributionControl({ compact: true }), "bottom-left");
map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "bottom-left");
map.addControl(
  new maplibregl.GeolocateControl({ positionOptions: { enableHighAccuracy: true }, trackUserLocation: false }),
  "bottom-left",
);

// --- segments --------------------------------------------------------------
const segments = await (await fetch("../data/segments.geojson")).json();
// Until there's a real race, the roller shows made-up sample segments, labelled as samples.
// (Samples have strava_id 0 in segments.geojson. One real race is enough to hide them all.)
const isSample = (f) => f.properties.strava_id === 0;
const sample = segments.features.every(isSample);
if (!sample) segments.features = segments.features.filter((f) => !isSample(f));

// Every race so far is painted on the map in faded blue. This week's is "live": thick navy, with riders.
// The picked one (the live race until another is chosen) also gets START and END.
let pickedId = null;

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

const isLive = ["==", ["get", "status"], "open"];
pickedId = withStatus().features.find((f) => f.properties.status === "open")?.properties.id ?? null;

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
    layout: { "line-cap": "round", "line-join": "round", "line-sort-key": ["case", isLive, 1, 0] },
    paint: {
      "line-color": ascii ? "#000000" : color("--seg-casing"),
      "line-width": ["interpolate", ["linear"], ["zoom"], 10, ["case", isLive, 10, 6.5], 13, ["case", isLive, 13, 8], 16, ["case", isLive, 16, 10]],
    },
  }, under);
  map.addLayer({
    id: "segments-line",
    type: "line",
    source: "segments",
    layout: { "line-cap": "round", "line-join": "round", "line-sort-key": ["case", isLive, 1, 0] },
    paint: {
      "line-color": ascii ? ["case", isLive, SEGMENT_CODES.open, SEGMENT_CODES.past] : ["case", isLive, color("--seg-open"), color("--seg-past")],
      "line-opacity": ascii ? 1 : ["case", isLive, 1, 0.65],
      "line-width": ["interpolate", ["linear"], ["zoom"], 10, ["case", isLive, 6, 3.5], 13, ["case", isLive, 8, 4.5], 16, ["case", isLive, 10, 6]],
    },
  }, under);
  // Which way to ride: ">" marks along the open segment. Coordinates run start to finish.
  map.addLayer({
    id: "segments-direction",
    type: "symbol",
    source: "segments",
    filter: isLive,
    minzoom: 12.5,
    layout: {
      "symbol-placement": "line",
      "symbol-spacing": 56,
      "text-field": ">",
      "text-font": ["Roboto Mono Bold", "Roboto Mono"],
      "text-size": ["interpolate", ["linear"], ["zoom"], 12.5, 9, 16, 13],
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
      // Prefer this week's race if lines overlap.
      const f = e.features.find((x) => x.properties.status === "open") ?? e.features[0];
      select(f.properties.id);
      roller?.show(f.properties.id);
    });
  }

  renderEnds();
  map.on("zoom", placeEnds);
  const film = params.get("riders") === "film";
  const riders = startRiders(map, () => liveSegment, { film, color: color("--seg-open") });
  if (film) Object.assign(window, { map, riders });
  // The live race first, then newest to oldest.
  const names = withStatus().features.map((f) => f.properties)
    .sort((a, b) => (b.status === "open") - (a.status === "open") || b.week - a.week);
  roller = startRoller(document.getElementById("roller"), names.map((p) => ({ id: p.id, name: p.name, detail: detail(p) })), {
    selected: pickedId, sample, onPick: select,
    onToggle: (open) => { rollerOpen = open; if (!open && pickedSegment) zoomSoon(); },
  });
  // Clicking the map puts the roller away.
  map.on("click", (e) => { if (!map.queryRenderedFeatures(e.point, { layers: ["segments-hit"] }).length) roller?.close(); });

  // Flip open -> closed at Saturday 11:59 PM without a reload.
  setInterval(refresh, 60_000);
  document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && refresh());
});

function refresh() {
  map.getSource("segments")?.setData(withStatus());
  renderEnds();
}

// --- start and finish emblems -----------------------------------------------
// On the picked segment. START is a race arch standing over the line; END is the logo's "e" on the
// finish, spelling "end". Zoomed out they shrink to a plain arch and the "e" (.seg-end in map.css).
let ends = [];
let liveSegment, pickedSegment; // the riders follow the live one

const EMBLEMS = {
  start: `<svg viewBox="0 0 516 361" role="img" aria-label="Start">
    <path d="M0 361V94L94 0H423L516 94V361H439V195H84V361Z"/>
    <text x="258" y="163" text-anchor="middle">start</text></svg>`,
  finish: `<img src="assets/end-logo.png" alt="End"><span aria-hidden="true">nd</span>`,
};

function endMarker(kind, lngLat) {
  const node = el("div", { class: `seg-end ${kind}` });
  node.innerHTML = EMBLEMS[kind]; // fixed markup from above, never segment data
  // The arch stands on the start point; the "e" sits on the finish.
  const marker = new maplibregl.Marker({ element: node, anchor: kind === "start" ? "bottom" : "center" });
  return { node, kind, marker: marker.setLngLat(lngLat).addTo(map) };
}

function renderEnds() {
  for (const { all } of ends) for (const e of all) e.marker.remove();
  const { features } = withStatus();
  liveSegment = features.find((f) => f.properties.status === "open");
  pickedSegment = features.find((f) => f.properties.id === pickedId);
  ends = [pickedSegment].filter(Boolean).map((f) => {
    const line = f.geometry.coordinates;
    return { line, all: [endMarker("start", line[0]), endMarker("finish", line.at(-1))] };
  });
  placeEnds();
}

/** Keeps "end" readable: off the line, and out from under the arch on loops. */
function placeEnds() {
  const zoom = map.getZoom();
  for (const { line, all } of ends) {
    const px = line.map((c) => map.project(c));
    const [a, b] = [px[0], px.at(-1)];
    // Which side is the last stretch of line on? Average x of the points near the finish.
    let sum = 0, n = 0, i = px.length - 1;
    for (; px[i] && Math.hypot(px[i].x - b.x, px[i].y - b.y) < 90; i--) { sum += px[i].x; n++; }
    if (px[i]) { sum += px[i].x; n++; }
    const lineIsRight = sum / n > b.x + 12;
    const loop = Math.abs(a.x - b.x) < 80 && b.y - a.y < 25 && a.y - b.y < 75;
    for (const { node, kind } of all) {
      node.classList.toggle("small", zoom < 12);
      if (kind !== "finish") continue;
      node.classList.toggle("below", loop);
      node.classList.toggle("left", !loop && lineIsRight);
    }
  }
}

// --- picking a segment ------------------------------------------------------
let roller, rollerOpen = false, zoomTimer;

/** Second line in the roller. */
const detail = (p) => `${Number(p.length_km).toFixed(1)} km${p.status === "open" ? "  live now" : ""}`;

/** Marks a segment's START and END and zooms to it. */
function select(id) {
  if (id !== pickedId) { pickedId = id; refresh(); }
  zoomSoon();
}
// Waits for the roller to settle, so the map doesn't chase every name that rolls past.
function zoomSoon() {
  clearTimeout(zoomTimer);
  zoomTimer = setTimeout(() => pickedSegment && zoomTo(pickedSegment), 220);
}

function zoomTo(segment) {
  const coords = segment.geometry.coordinates;
  const bounds = coords.reduce((b, c) => b.extend(c), new maplibregl.LngLatBounds(coords[0], coords[0]));
  const { clientWidth, clientHeight } = map.getCanvas();
  // Keep the segment and its START / END labels clear of the nav, the frame and the roller.
  const phone = clientWidth < 560;
  const short = Math.min(clientWidth, clientHeight);
  map.fitBounds(bounds, {
    padding: {
      top: Math.min(150, clientHeight * 0.25),
      bottom: Math.min(80, clientHeight * 0.2),
      left: phone ? 88 : Math.min(short * 0.03 + 135, clientWidth * 0.25),
      right: rollerOpen
        ? 190 * Math.min(1.6, Math.max(0.95, short / 850)) + (phone ? 10 : 85)
        : Math.min(short * 0.08 + 85, clientWidth * 0.28),
    },
    maxZoom: 15.5,
  });
}

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  node.append(...children); // strings become text nodes, never HTML
  return node;
}
