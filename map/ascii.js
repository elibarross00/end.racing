// ASCII texture for the base map.
//
// How it works: the base map's shapes are painted in flat "code" colours instead of real ones
// (red = roads, green = water, blue = parks and buildings). A MapLibre custom layer sits right above
// them, copies that picture, and redraws the whole screen as a grid of characters:
//   roads, coastline, buildings -> small dots, 3x6 per character cell (braille-style, like MapSCII)
//   water                       -> ~ near shore, then -, then . further out, with gaps
//   parks                       -> " ^ * %
//   race segments               -> bigger dots in the segment colour (map.js paints them in SEGMENT_CODES)
// Labels and the race segments are drawn after it, so they stay crisp.
//
// The grid is anchored to a point on the ground, so characters move with the map when it's dragged.
// Colours are the --ascii-* variables at the top of map.css (6-digit hex). Sizes are just below.

const DOT_PITCH = 2.8;           // css px between dots (rounded to whole screen pixels). Smaller = finer.
const CELL = [3, 6];             // dots per character cell, across and down. Keep the second one even.
const ANCHOR = [-79.38, 43.7];
const LAYER_ID = "ascii-texture";

// Flat colours map.js paints the segments in, under this layer. Each needs a black casing around it.
export const SEGMENT_CODES = { open: "#ff00ff", past: "#ff00a0" };

// Order matters: the shader refers to these by position.
const GLYPHS = ["~", "-", ".", '"', "^", "*", "%"];

// --- 1. code colours for the base map ---------------------------------------

const zoomWidth = (...stops) => ["interpolate", ["exponential", 1.4], ["zoom"], ...stops];
const ROADS = {
  highway: { color: "#ff0000", width: zoomWidth(9, 2.5, 11, 4, 14, 8, 18, 30) },
  major:   { color: "#c80000", width: zoomWidth(9, 1, 11, 3.8, 14, 6, 18, 24) },
  minor:   { color: "#960000", width: zoomWidth(12, 0, 12.8, 3, 15, 4, 18, 16) },
  path:    { color: "#640000", width: zoomWidth(14, 0, 15, 2.5, 18, 5) },
};

function roadClass(id) {
  if (/casing|runway|taxiway|pier/.test(id)) return null;
  if (/highway/.test(id)) return ROADS.highway;
  if (/major|link/.test(id)) return ROADS.major;
  if (/minor/.test(id)) return ROADS.minor;
  return ROADS.path; // other, rail
}

const FILLS = {
  earth: "#000000",
  landuse_pier: "#000000",
  water: "#00ff00",
  landuse_park: "#0000ff",
  landuse_urban_green: "#0000ff",
  buildings: "#000080",
};

/** Returns a copy of the style with shapes in code colours and labels in grey. */
export function asciiStyle(style, colors) {
  const layers = [];
  for (const layer of style.layers) {
    const { id, type } = layer;
    if (type === "background") {
      layers.push({ ...layer, paint: { "background-color": "#000000" } });
    } else if (type === "fill") {
      if (FILLS[id]) layers.push({ ...layer, paint: { "fill-color": FILLS[id] } });
    } else if (type === "line") {
      if (id === "water_river" || id === "water_stream") {
        layers.push({ ...layer, paint: { "line-color": "#00ff00", "line-width": zoomWidth(9, 1, 12, 3, 18, 14) } });
      } else if (id.startsWith("roads_")) {
        const road = roadClass(id);
        if (road) layers.push({ ...layer, paint: { "line-color": road.color, "line-width": road.width } });
      }
    } else if (type === "symbol") {
      layers.push({
        ...layer,
        paint: {
          "text-color": colors.label,
          "text-halo-color": colors.paper,
          "text-halo-width": 2.5,
          // The point-of-interest icons are full colour, which fights the texture.
          "icon-opacity": id === "pois" ? 0 : 1,
        },
      });
    }
  }
  return { ...style, layers };
}

// --- 2. the texture layer ----------------------------------------------------

const VERTEX = `#version 300 es
void main() {
  // One triangle that covers the screen.
  vec2 p = vec2(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0);
  gl_Position = vec4(p, 0.0, 1.0);
}`;

const FRAGMENT = `#version 300 es
precision highp float;
const ivec2 DOTS = ivec2(${CELL});
uniform sampler2D u_scene, u_glyphs;
uniform vec2 u_res;      // canvas size, device px
uniform vec2 u_offset;   // where the grid starts, device px
uniform vec2 u_first;    // number of the first cell, counted from the anchor
uniform float u_pitch;   // dot spacing, device px
uniform float u_zoom;
uniform vec3 u_paper, u_highway, u_road, u_minor, u_coast, u_water, u_park, u_building, u_segOpen, u_segPast;
out vec4 color;

vec3 scene(vec2 p) { return texture(u_scene, vec2(p.x, u_res.y - p.y) / u_res).rgb; }
float hash(vec2 c) {
  vec3 q = fract(vec3(c.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
// Smooth noise, stretched sideways so the lake forms long swells.
float swell(vec2 c) {
  vec2 q = c / vec2(9.0, 3.0), i = floor(q), f = fract(q);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
// Segment code colours: magenta (open) or a redder magenta (past), possibly faded by antialiasing.
float segKind(vec3 s) {
  // Where a red road blends into a blue park, red + blue stays at 1 or less. Segments go above it.
  if (s.r < 0.5 || s.g > 0.25 || s.r + s.b < 1.12) return 0.0;
  float k = s.b / s.r;
  return k > 0.85 ? 2.0 : k > 0.45 ? 1.0 : 0.0;
}
bool isLand(vec2 p) { vec3 s = scene(p); return s.g < 0.5 && s.r < 0.25; }
bool shoreWithin(vec2 c, float r) {
  float d = r * 0.7;
  return isLand(c + vec2(r, 0)) || isLand(c - vec2(r, 0)) || isLand(c + vec2(0, r)) || isLand(c - vec2(0, r))
      || isLand(c + vec2(d, d)) || isLand(c - vec2(d, d)) || isLand(c + vec2(d, -d)) || isLand(c + vec2(-d, d));
}

void main() {
  vec2 cellSize = vec2(DOTS) * u_pitch;
  vec2 p = vec2(gl_FragCoord.x, u_res.y - gl_FragCoord.y) - u_offset;
  vec2 cell = floor(p / cellSize);
  vec2 local = p - cell * cellSize;
  vec2 corner = cell * cellSize + u_offset;
  vec2 id = mod(cell + u_first, 4096.0);

  // What's under each dot in this cell?
  float road = 0.0, water = 0.0, park = 0.0, seg = 0.0;
  for (int i = 0; i < DOTS.x * DOTS.y; i++) {
    vec3 s = scene(corner + (vec2(i % DOTS.x, i / DOTS.x) + 0.5) * u_pitch);
    seg = max(seg, segKind(s));
    road = max(road, segKind(s) > 0.0 ? 0.0 : s.r);
    water += step(0.5, s.g);
    park += step(0.75, s.b);
  }
  float dots = float(DOTS.x * DOTS.y);
  water /= dots;
  park /= dots;
  vec2 dotIndex = floor(local / u_pitch);
  vec3 here = scene(corner + (dotIndex + 0.5) * u_pitch);
  float d = length(local - (dotIndex + 0.5) * u_pitch);
  float dotShape = 1.0 - smoothstep(u_pitch * 0.36 - 0.5, u_pitch * 0.36 + 0.5, d);

  vec3 ink = u_paper;
  float amount = 0.0;
  int glyph = -1;

  // Zoomed out, streets step back: parks and ravines cover them and they fade, leaving the
  // highways, green space and lake as the main shapes.
  float close = smoothstep(11.0, 13.0, u_zoom);
  bool parkWins = close < 0.6 && park > 0.35 && road < 0.9;
  ivec2 glyphPixel = ivec2(local);

  if (seg > 0.0) {
    // Race segment: the same dot grid as the roads, in the segment colour, over a light wash of it.
    float kind = segKind(here);
    ink = seg > 1.5 ? u_segOpen : u_segPast;
    float big = 1.0 - smoothstep(u_pitch * 0.5 - 0.5, u_pitch * 0.5 + 0.5, d);
    float wash = segKind(scene(gl_FragCoord.xy * vec2(1, -1) + vec2(0, u_res.y))) > 0.0 ? 0.45 : 0.0;
    amount = kind > 0.0 ? big : 0.0;
    amount = max(amount, wash * (seg > 1.5 ? 1.0 : 0.5));
  } else if (road > 0.25 && !parkWins) {
    // Toned dot by dot, so a main road keeps a clean edge where side streets meet it.
    // Side streets start faint and firm up as you zoom in.
    vec3 side = mix(mix(u_paper, u_minor, 0.65), u_minor, smoothstep(13.0, 15.0, u_zoom));
    ink = here.r > 0.9 ? u_highway : here.r > 0.7 ? mix(u_minor, u_road, close) : side;
    amount = here.r > 0.25 ? dotShape : 0.0;
  } else if (water > 0.99) {
    ink = u_water;
    // Waves sit in half-height rows, so the lake is a woven surface rather than ruled lines.
    float rowH = cellSize.y * 0.5;
    float lower = step(rowH, local.y);
    vec2 wave = vec2(id.x, id.y * 2.0 + lower);
    vec2 mid = corner + vec2(cellSize.x * 0.5, rowH * (lower + 0.5));
    glyphPixel = ivec2(local.x, local.y - lower * rowH + rowH * 0.5);
    float w = swell(wave) + (hash(wave) - 0.5) * 0.15;
    // Solid ~ along the shore, breaking up into swells further out.
    if (shoreWithin(mid, cellSize.y * 1.2)) glyph = 0;
    else if (shoreWithin(mid, cellSize.y * 3.0)) glyph = w > 0.45 ? 0 : 1;
    else glyph = w > 0.6 ? 0 : w > 0.45 ? 1 : w > 0.3 ? 2 : -1;
  } else if (water > 0.0) {
    ink = u_coast;
    amount = here.g > 0.5 ? dotShape : 0.0;
  } else if (park > 0.35) {
    ink = u_park;
    glyph = 3 + int(hash(id) * 4.0);
  } else if (here.b > 0.25) {
    // Buildings only appear once there's room for them between the streets.
    ink = mix(u_paper, u_building, smoothstep(14.0, 15.0, u_zoom));
    amount = dotShape;
  }

  if (glyph >= 0) amount = texelFetch(u_glyphs, glyphPixel + ivec2(glyph * int(cellSize.x), 0), 0).a;
  color = vec4(mix(u_paper, ink, amount), 1.0);
}`;

function buildProgram(gl) {
  const program = gl.createProgram();
  for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]]) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader));
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
  return program;
}

/** Can this browser run the texture? Checked before the base map is switched to code colours. */
export function asciiSupported() {
  try {
    const gl = document.createElement("canvas").getContext("webgl2");
    if (!gl) return false;
    buildProgram(gl);
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    return true;
  } catch (e) {
    console.warn("ASCII texture unavailable, showing the plain map.", e);
    return false;
  }
}

/** All the characters side by side, one cell each. */
function drawGlyphs(pitch) {
  const w = pitch * CELL[0], h = pitch * CELL[1];
  const canvas = document.createElement("canvas");
  canvas.width = w * GLYPHS.length;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  ctx.font = `${Math.round(h * 0.88)}px "Roboto Mono", ui-monospace, monospace`;
  ctx.textAlign = "center";
  ctx.textBaseline = "alphabetic";
  GLYPHS.forEach((ch, i) => {
    ctx.save();
    ctx.beginPath();
    ctx.rect(i * w, 0, w, h);
    ctx.clip();
    ctx.fillText(ch, (i + 0.5) * w, ch === "." ? h * 0.58 : h * 0.76);
    ctx.restore();
  });
  return canvas;
}

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);

export function addAsciiTexture(map, colors) {
  if (map.getLayer(LAYER_ID)) return;
  let program, vao, sceneTex, glyphTex, uniforms, sceneSize = "", glyphPitch = 0;

  const makeTexture = (gl, filter) => {
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return tex;
  };

  const layer = {
    id: LAYER_ID,
    type: "custom",
    onAdd(_, gl) {
      program = buildProgram(gl);
      vao = gl.createVertexArray();
      sceneTex = makeTexture(gl, gl.LINEAR);
      glyphTex = makeTexture(gl, gl.NEAREST);
      uniforms = new Proxy({}, { get: (t, name) => (t[name] ??= gl.getUniformLocation(program, name)) });
    },
    onRemove(_, gl) {
      gl.deleteProgram(program);
      gl.deleteVertexArray(vao);
      gl.deleteTexture(sceneTex);
      gl.deleteTexture(glyphTex);
    },
    render(gl) {
      const width = gl.drawingBufferWidth, height = gl.drawingBufferHeight;
      const ratio = width / map.getCanvas().clientWidth;
      const pitch = Math.max(2, Math.round(DOT_PITCH * ratio)); // whole device px keeps dots even

      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, glyphTex);
      if (glyphPitch !== pitch) {
        glyphPitch = pitch;
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, drawGlyphs(pitch));
      }

      // Take a copy of everything drawn so far.
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, sceneTex);
      if (sceneSize !== `${width}x${height}`) {
        sceneSize = `${width}x${height}`;
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      }
      gl.copyTexSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 0, 0, width, height);

      const anchor = map.project(ANCHOR);
      const cell = CELL.map((n) => n * pitch);
      const origin = [Math.round(anchor.x * ratio), Math.round(anchor.y * ratio)];
      const first = origin.map((o, i) => -Math.floor(o / cell[i]));
      const mod = (n) => ((n % 4096) + 4096) % 4096;

      gl.useProgram(program);
      gl.bindVertexArray(vao);
      gl.uniform1i(uniforms.u_scene, 0);
      gl.uniform1i(uniforms.u_glyphs, 1);
      gl.uniform2f(uniforms.u_res, width, height);
      gl.uniform2f(uniforms.u_offset, origin[0] + first[0] * cell[0], origin[1] + first[1] * cell[1]);
      gl.uniform2f(uniforms.u_first, mod(first[0]), mod(first[1]));
      gl.uniform1f(uniforms.u_pitch, pitch);
      gl.uniform1f(uniforms.u_zoom, map.getZoom());
      for (const name of ["paper", "highway", "road", "minor", "coast", "water", "park", "building", "segOpen", "segPast"]) {
        gl.uniform3fv(uniforms[`u_${name}`], rgb(colors[name]));
      }
      gl.disable(gl.BLEND);
      gl.disable(gl.DEPTH_TEST);
      gl.disable(gl.STENCIL_TEST);
      gl.disable(gl.CULL_FACE);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.bindVertexArray(null);
    },
  };
  // Below the labels, above every shape.
  map.addLayer(layer, map.getStyle().layers.find((l) => l.type === "symbol")?.id);
}
