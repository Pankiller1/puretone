// Reuse a tile of smooth noise for every wash. Offset and warp it differently for
// each line so replaying a lyric brings back the same pigment trails.
const TILE = 512;
let noiseTile: Float32Array | undefined;

function randomStream(seed: number) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

function buildNoiseTile() {
  const random = randomStream(729);
  const tile = new Float32Array(TILE * TILE);
  const smooth = (t: number) => t * t * (3 - 2 * t);
  for (let step = 128; step >= 2; step /= 2) {
    const n = TILE / step;
    const grid = Float32Array.from({ length: n * n }, () => random() - 0.5);
    const weight = Math.pow(step / 128, 0.64);
    for (let y = 0; y < TILE; y++) {
      const a = Math.floor(y / step) * n;
      const b = (a + n) % grid.length;
      const v = smooth((y % step) / step);
      for (let x = 0; x < TILE; x++) {
        const i = Math.floor(x / step);
        const j = (i + 1) % n;
        const u = smooth((x % step) / step);
        const top = grid[a + i] * (1 - u) + grid[a + j] * u;
        const bottom = grid[b + i] * (1 - u) + grid[b + j] * u;
        tile[y * TILE + x] += (top * (1 - v) + bottom * v) * weight;
      }
    }
  }
  return tile;
}

function noiseSampler() {
  const tile = (noiseTile ??= buildNoiseTile());
  const mask = TILE - 1;
  return (x: number, y: number) => tile[(y & mask) * TILE + (x & mask)];
}

const rgb = (hex: string) => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
const clamp = (x: number) => Math.max(0, Math.min(1, x));

// A wet, irregular stain with a dense center and two broken fans of pigment.
// Only the flecks move independently, so this texture is painted once per cue.
export function paintTheaterWash(
  ctx: CanvasRenderingContext2D,
  seed: number,
  pigments: readonly [string, string, string],
) {
  const sample = noiseSampler();
  const random = randomStream(seed);
  const ox = random() * TILE;
  const oy = random() * TILE;
  const lean = random() > 0.5 ? 1 : -1;
  const { width, height } = ctx.canvas;
  const image = ctx.createImageData(width, height);
  const pixels = image.data;
  const [ink, light, tint] = pigments.map(rgb);
  const bend = random() * 0.74 - 0.37;
  const spread = 0.84 + random() * 0.42;

  for (let y = 0; y < height; y++) {
    const v = y / height * 2 - 1;
    for (let x = 0; x < width; x++) {
      const u = x / width * 2 - 1;
      const nx = ox + u * 410;
      const ny = oy + v * 305;
      const curl = sample(nx, ny);
      const billow = sample(nx + 117 + 68 * curl, ny + 196 - 76 * curl);
      const detail = sample(nx * 2.7 + 85 * billow, ny * 2.1 + 85 * curl);
      const grain = random() - 0.5;

      // Pull the outer edges along the direction of the throw. Leave gaps
      // between lobes, with pigment pooling along the torn boundaries.
      const a = u + curl * 0.17;
      const b = v * spread + bend * u * u + billow * 0.36;
      const core = 1 - a * a * 2.95 - b * b * 2.42;
      const fan = 0.73 - (a - 0.28) ** 2 * 2.5 - (b + lean * 0.38 * a) ** 2 * 7;
      const streak = 0.56 - (a + 0.06) ** 2 - (b - lean * 0.46 * a + curl * 0.15) ** 2 * 25;
      const density = Math.max(core, fan, streak) + curl * 0.43 + billow * 0.65 + detail * 0.21;
      if (density < -0.32) continue;

      const edge = clamp((1 - Math.max(Math.abs(u), Math.abs(v))) * 9);
      const rim = clamp(1 - Math.abs(density + grain * 0.04) * 8);
      const body = clamp(0.52 + density * 5 + grain * 0.28);
      const depth = clamp(0.32 + detail * 0.72 + curl + grain * 0.17 + rim * 0.58);
      const hue = clamp(0.18 + u * 1.35 + b * lean * 0.95 + billow * 1.15);
      const shade = 1 - 0.74 * clamp(1 - u * u * 3 - v * v * 3 + curl * 0.32);
      const offset = (y * width + x) * 4;
      for (let c = 0; c < 3; c++) {
        const base = ink[c] + (light[c] - ink[c]) * depth;
        const color = base + (tint[c] - base) * hue;
        pixels[offset + c] = shade * (color * (0.66 + depth * 0.46) + 38 * rim + grain * 20);
      }
      pixels[offset + 3] = 255 * edge * (body * 0.75 + clamp(0.48 + density) * 0.25);
    }
  }
  ctx.putImageData(image, 0, 0);
}

// One row per pigment, with a ragged brush stroke and a detached blot side
// by side. Reuse the textured stamps during flight instead of sampling noise
// for the entire screen on every frame.
const STROKE = 384;
const BLOT = 80;

function makeBrushes(seed: number, pigments: readonly string[]) {
  const brush = document.createElement('canvas');
  brush.width = STROKE + BLOT;
  brush.height = BLOT * pigments.length;
  const ctx = brush.getContext('2d');
  if (!ctx) return null;
  const image = ctx.createImageData(brush.width, brush.height);
  const sample = noiseSampler();
  const random = randomStream(seed);
  pigments.forEach((hex, row) => {
    const color = rgb(hex);
    const shift = random() * TILE;
    for (let y = 0; y < BLOT; y++) {
      const v = 2 * y / BLOT - 1;
      for (let x = 0; x < brush.width; x++) {
        const grain = random() - 0.5;
        const pool = sample(shift + x * 2, y * 3);
        const detail = sample(x * 7, shift + y * 6);
        const noise = pool * 0.64 + detail * 0.23 + grain * 0.08;
        let density: number;
        if (x < STROKE) {
          const t = x / STROKE;
          const axis = 0.3 * Math.sin(t * Math.PI) + 0.16 * sample(x, shift);
          const width = (1 - t) ** 2 * 0.58 + 0.025;
          density = width * (1 + noise * 2) - Math.abs(v - axis + noise * 0.22);
          density = Math.min(density, (1 - t) * 2, 1 - Math.abs(v));
        } else {
          const u = 2 * (x - STROKE) / BLOT - 1;
          density = 0.52 - u * u - v * v + noise;
        }
        if (density <= 0) continue;
        const offset = ((row * BLOT + y) * brush.width + x) * 4;
        for (let c = 0; c < 3; c++) {
          image.data[offset + c] = color[c] * (0.85 + pool * 0.44) + grain * 30;
        }
        image.data[offset + 3] = 255 * clamp(density * 22) * clamp(0.84 + noise);
      }
    }
  });
  ctx.putImageData(image, 0, 0);
  return brush;
}

// The local x-axis follows the throw. A jet spreads quickly, then individual
// beads overtake its leading edge and contract as they settle on the surface.
export function createInkSpray(seed: number) {
  const random = randomStream(seed);
  return Array.from({ length: 26 }, (_, i) => {
    const angle = i < 10 ? (random() - 0.5) * 1.12
      : i < 16 ? Math.PI + (random() - 0.5) * 1.3 : random() * Math.PI * 2;
    const reach = 1 / Math.hypot(Math.cos(angle) / 860, Math.sin(angle) / 500);
    const length = reach * (0.52 + random() * 0.42);
    const width = (random() < 0.5 ? -1 : 1) * (24 + 174 * random() ** 2);
    const pigment = random() < 0.25 ? 0 : Math.cos(angle) > 0 ? 2 : 1;
    const droplets = Array.from({ length: 32 }, (_, n) => {
      const big = n === 0 || n === 1;
      return {
        x: length * (0.61 + random() * 0.58),
        y: (random() - 0.5) * (n < 9 ? 84 : 254),
        size: big ? 16 + random() ** 2 * 45 : 2.2 + random() ** 5 * 12,
        stretch: 1 + random() ** 5 * 1.3,
        speed: 1 + random() * 1.45,
        pigment: !big && random() < 0.14 ? 3 : pigment,
        opacity: 0.46 + random() * 0.54,
      };
    });
    return { angle, length, width, pigment, droplets, speed: 1.6 + random() };
  });
}

export function createSprayPainter(ctx: CanvasRenderingContext2D, seed: number, pigments: readonly string[]) {
  const brush = makeBrushes(seed, [...pigments, '#FFD58C']);
  const jets = createInkSpray(seed);
  return (progress: number) => {
    if (!brush || progress <= 0) return;
    const { width, height } = ctx.canvas;
    ctx.clearRect(0, 0, width, height);
    ctx.save();
    ctx.translate(width / 2, height / 2);
    ctx.scale(width / 1920, height / 1152);
    for (const jet of jets) {
      ctx.save();
      ctx.rotate(jet.angle);
      const t = 1 - (1 - clamp(progress * jet.speed)) ** 3;
      const w = Math.abs(jet.width) * t;
      ctx.scale(1, Math.sign(jet.width));
      ctx.drawImage(brush, 0, jet.pigment * BLOT, STROKE, BLOT, 0, -w / 2, jet.length * t, w);
      for (const bead of jet.droplets) {
        const flight = clamp(progress * bead.speed);
        const travel = 1 - (1 - flight) ** 3;
        const size = bead.size * clamp(travel * 2);
        const span = size * (bead.stretch + (1 - flight) ** 3 * 1.9);
        ctx.globalAlpha = bead.opacity;
        ctx.drawImage(brush, STROKE, bead.pigment * BLOT, BLOT, BLOT,
          bead.x * travel - span / 2, bead.y * travel ** 2 - size / 2, span, size);
      }
      ctx.restore();
    }
    ctx.restore();
  };
}
