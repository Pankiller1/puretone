/**
 * Generates Apple macOS HIG-compliant `src-tauri/icons/icon.icns` (824x824 continuous
 * superellipse squircle inside a 1024x1024 transparent canvas with subtle specular rim
 * & Dock drop shadow, preventing macOS Tahoe "gray squircle jail") and a monochrome
 * 44x44@2x Menu Bar template icon (`src-tauri/icons/tray-macos-template.png`).
 *
 * Pure Node.js (zero native image dependencies, 100% deterministic across OSes).
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const iconsDir = path.join(repoRoot, 'src-tauri', 'icons');
const srcIconPath = path.join(iconsDir, 'icon.png');
const outIcnsPath = path.join(iconsDir, 'icon.icns');
const outTrayTemplatePath = path.join(iconsDir, 'tray-macos-template.png');
const outMacPreviewPath = path.join(iconsDir, 'icon-macos-1024.png');

// ---- Minimal lossless RGBA PNG decoder & encoder ----

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function paeth(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

function decodePng(buf) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  if (!buf.subarray(0, 8).equals(sig)) throw new Error('Invalid PNG signature');
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  const idatParts = [];
  let off = 8;
  while (off + 8 <= buf.length) {
    const len = buf.readUInt32BE(off);
    const type = buf.subarray(off + 4, off + 8).toString('ascii');
    const data = buf.subarray(off + 8, off + 8 + len);
    off += 12 + len;
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
    } else if (type === 'IDAT') {
      idatParts.push(data);
    } else if (type === 'IEND') {
      break;
    }
  }
  if (bitDepth !== 8 || (colorType !== 6 && colorType !== 2)) {
    throw new Error(`Unsupported PNG format: bitDepth=${bitDepth}, colorType=${colorType}`);
  }
  const bpp = colorType === 6 ? 4 : 3;
  const raw = zlib.inflateSync(Buffer.concat(idatParts));
  const stride = width * bpp;
  const recon = new Uint8Array(height * stride);
  for (let y = 0; y < height; y += 1) {
    const filter = raw[y * (stride + 1)];
    const rowIn = y * (stride + 1) + 1;
    const rowOut = y * stride;
    for (let x = 0; x < stride; x += 1) {
      const byte = raw[rowIn + x];
      const a = x >= bpp ? recon[rowOut + x - bpp] : 0;
      const b = y > 0 ? recon[rowOut - stride + x] : 0;
      const c = x >= bpp && y > 0 ? recon[rowOut - stride + x - bpp] : 0;
      let val = byte;
      if (filter === 1) val = (byte + a) & 0xff;
      else if (filter === 2) val = (byte + b) & 0xff;
      else if (filter === 3) val = (byte + ((a + b) >> 1)) & 0xff;
      else if (filter === 4) val = (byte + paeth(a, b, c)) & 0xff;
      recon[rowOut + x] = val;
    }
  }
  const rgba = new Uint8Array(width * height * 4);
  if (bpp === 4) {
    rgba.set(recon);
  } else {
    for (let i = 0, j = 0; i < recon.length; i += 3, j += 4) {
      rgba[j] = recon[i];
      rgba[j + 1] = recon[i + 1];
      rgba[j + 2] = recon[i + 2];
      rgba[j + 3] = 255;
    }
  }
  return { width, height, data: rgba };
}

function makePngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function encodePng(width, height, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // 8-bit
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * (stride + 1);
    raw[rowStart] = 1; // Sub filter for clean compression
    for (let x = 0; x < stride; x += 1) {
      const cur = rgba[y * stride + x];
      const left = x >= 4 ? rgba[y * stride + x - 4] : 0;
      raw[rowStart + 1 + x] = (cur - left) & 0xff;
    }
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    makePngChunk('IHDR', ihdr),
    makePngChunk('IDAT', idat),
    makePngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function sampleBilinear(src, fx, fy) {
  const x0 = Math.max(0, Math.min(src.width - 1, Math.floor(fx)));
  const y0 = Math.max(0, Math.min(src.height - 1, Math.floor(fy)));
  const x1 = Math.min(src.width - 1, x0 + 1);
  const y1 = Math.min(src.height - 1, y0 + 1);
  const tx = Math.max(0, Math.min(1, fx - x0));
  const ty = Math.max(0, Math.min(1, fy - y0));

  const out = [0, 0, 0, 0];
  const idx00 = (y0 * src.width + x0) * 4;
  const idx10 = (y0 * src.width + x1) * 4;
  const idx01 = (y1 * src.width + x0) * 4;
  const idx11 = (y1 * src.width + x1) * 4;

  const w00 = (1 - tx) * (1 - ty);
  const w10 = tx * (1 - ty);
  const w01 = (1 - tx) * ty;
  const w11 = tx * ty;

  for (let c = 0; c < 4; c += 1) {
    out[c] =
      src.data[idx00 + c] * w00 +
      src.data[idx10 + c] * w10 +
      src.data[idx01 + c] * w01 +
      src.data[idx11 + c] * w11;
  }
  return out;
}

function resizeArea(src, dstW, dstH) {
  const out = new Uint8Array(dstW * dstH * 4);
  const scaleX = src.width / dstW;
  const scaleY = src.height / dstH;
  for (let y = 0; y < dstH; y += 1) {
    const sy0 = y * scaleY;
    const sy1 = (y + 1) * scaleY;
    const iy0 = Math.floor(sy0);
    const iy1 = Math.min(src.height - 1, Math.ceil(sy1) - 1);
    for (let x = 0; x < dstW; x += 1) {
      const sx0 = x * scaleX;
      const sx1 = (x + 1) * scaleX;
      const ix0 = Math.floor(sx0);
      const ix1 = Math.min(src.width - 1, Math.ceil(sx1) - 1);
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      let wSum = 0;
      for (let sy = iy0; sy <= iy1; sy += 1) {
        const wy = Math.min(sy + 1, sy1) - Math.max(sy, sy0);
        if (wy <= 0) continue;
        for (let sx = ix0; sx <= ix1; sx += 1) {
          const wx = Math.min(sx + 1, sx1) - Math.max(sx, sx0);
          if (wx <= 0) continue;
          const w = wx * wy;
          const idx = (sy * src.width + sx) * 4;
          const sa = src.data[idx + 3] / 255;
          r += src.data[idx] * sa * w;
          g += src.data[idx + 1] * sa * w;
          b += src.data[idx + 2] * sa * w;
          a += sa * w;
          wSum += w;
        }
      }
      const dstIdx = (y * dstW + x) * 4;
      const avgA = wSum > 0 ? a / wSum : 0;
      if (avgA > 1e-4) {
        out[dstIdx] = Math.round(Math.min(255, r / (a || 1)));
        out[dstIdx + 1] = Math.round(Math.min(255, g / (a || 1)));
        out[dstIdx + 2] = Math.round(Math.min(255, b / (a || 1)));
        out[dstIdx + 3] = Math.round(Math.min(255, avgA * 255));
      }
    }
  }
  return { width: dstW, height: dstH, data: out };
}

/**
 * Generates Apple macOS HIG 1024x1024 icon:
 * - Centered 824x824 continuous superellipse squircle (n = 5, 100px safe transparent margin on all sides)
 * - Soft Dock ambient shadow below the squircle
 * - Subtle top specular rim highlight
 */
function buildMacosHigIcon1024(src) {
  const S = 1024;
  const half = 412; // 824 / 2 (exact Apple macOS Big Sur / Sonoma / Sequoia / Tahoe HIG grid)
  const cx = 512;
  const cy = 512;
  const exp = 4.85; // Apple continuous squircle curvature

  const rgba = new Uint8Array(S * S * 4);
  const srcCropMargin = Math.round(src.width * 0.045); // skip outer transparent corners of icon.png
  const srcSpan = src.width - srcCropMargin * 2;

  for (let y = 0; y < S; y += 1) {
    for (let x = 0; x < S; x += 1) {
      // 4x4 supersampled squircle coverage for razor-smooth anti-aliased edge
      let inside = 0;
      for (let sy = 0; sy < 4; sy += 1) {
        const py = y + (sy + 0.5) / 4 - cy;
        const ay = Math.pow(Math.abs(py) / half, exp);
        for (let sx = 0; sx < 4; sx += 1) {
          const px = x + (sx + 0.5) / 4 - cx;
          const ax = Math.pow(Math.abs(px) / half, exp);
          if (ax + ay <= 1.0) inside += 1;
        }
      }
      const fgCov = inside / 16;

      // Soft Apple HIG Dock drop shadow (shifted down by 14px, smooth radial falloff)
      const shDx = Math.abs(x + 0.5 - cx) / (half + 18);
      const shDy = Math.abs(y + 0.5 - (cy + 14)) / (half + 18);
      const shDist = Math.pow(Math.pow(shDx, exp) + Math.pow(shDy, exp), 1 / exp);
      let shadowA = 0;
      if (shDist < 1.045) {
        const edge = Math.max(0, Math.min(1, (1.045 - shDist) / 0.075));
        shadowA = edge * edge * 0.30;
      }

      const dstIdx = (y * S + x) * 4;
      if (fgCov <= 0 && shadowA <= 0) continue;

      let fgR = 0;
      let fgG = 0;
      let fgB = 0;
      if (fgCov > 0) {
        const u = (x + 0.5 - (cx - half)) / (half * 2);
        const v = (y + 0.5 - (cy - half)) / (half * 2);
        const sx = srcCropMargin + Math.max(0, Math.min(1, u)) * (srcSpan - 1);
        const sy = srcCropMargin + Math.max(0, Math.min(1, v)) * (srcSpan - 1);
        const [r, g, b] = sampleBilinear(src, sx, sy);

        // Subtle glass specular rim on outer 4px of squircle (stronger on top edge)
        const nx = Math.abs(x + 0.5 - cx) / half;
        const ny = Math.abs(y + 0.5 - cy) / half;
        const dNorm = Math.pow(Math.pow(nx, exp) + Math.pow(ny, exp), 1 / exp);
        let rim = 0;
        if (dNorm > 0.985 && dNorm <= 1.0) {
          const topBoost = y < cy ? 1.0 : 0.32;
          rim = ((dNorm - 0.985) / 0.015) * 0.22 * topBoost;
        }

        fgR = r * (1 - rim) + 255 * rim;
        fgG = g * (1 - rim) + 255 * rim;
        fgB = b * (1 - rim) + 255 * rim;
      }

      // Premultiplied source-over composite of foreground squircle onto drop shadow (black)
      const outA = fgCov + shadowA * (1 - fgCov);
      if (outA > 1e-4) {
        rgba[dstIdx] = Math.round(Math.min(255, (fgR * fgCov) / outA));
        rgba[dstIdx + 1] = Math.round(Math.min(255, (fgG * fgCov) / outA));
        rgba[dstIdx + 2] = Math.round(Math.min(255, (fgB * fgCov) / outA));
        rgba[dstIdx + 3] = Math.round(Math.min(255, outA * 255));
      }
    }
  }
  return { width: S, height: S, data: rgba };
}

/**
 * Extracts crisp monochrome black silhouette of the Feather deep-gold line mark
 * on 100% transparent background for macOS Menu Bar `icon_as_template(true)` (44x44@2x).
 */
function buildMacosTrayTemplate44(src) {
  const S = src.width;
  const mask = new Uint8Array(S * S * 4);
  let minX = S;
  let minY = S;
  let maxX = 0;
  let maxY = 0;

  // Center region only (avoid outer rim/shadow)
  const pad = Math.round(S * 0.14);
  for (let y = pad; y < S - pad; y += 1) {
    for (let x = pad; x < S - pad; x += 1) {
      const idx = (y * S + x) * 4;
      const r = src.data[idx];
      const g = src.data[idx + 1];
      const b = src.data[idx + 2];
      const a = src.data[idx + 3];
      if (a < 180) continue;
      // Feather mark pixels are deep gold: warm chroma with a much lower blue channel
      // than the warm-ivory background (whose r-b difference stays below ~30).
      const goldDiff = r - b;
      const goldMid = g - b;
      const luma = 0.299 * r + 0.587 * g + 0.114 * b;
      if (goldDiff > 34 && goldMid > 12 && luma < 235) {
        const cov = Math.max(0, Math.min(1, (goldDiff - 30) / 68));
        mask[idx] = 0;
        mask[idx + 1] = 0;
        mask[idx + 2] = 0;
        mask[idx + 3] = Math.round(cov * 255);
        if (cov > 0.35) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }
  }

  // Crop tightly around the note silhouette and center inside 44x44 with crisp ~6px optical padding
  const glyphW = Math.max(1, maxX - minX + 1);
  const glyphH = Math.max(1, maxY - minY + 1);
  const box = Math.max(glyphW, glyphH);
  const paddedBox = Math.round(box * 1.42);
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;

  const square = new Uint8Array(paddedBox * paddedBox * 4);
  const offX = Math.round(cx - paddedBox / 2);
  const offY = Math.round(cy - paddedBox / 2);
  for (let y = 0; y < paddedBox; y += 1) {
    const sy = y + offY;
    if (sy < 0 || sy >= S) continue;
    for (let x = 0; x < paddedBox; x += 1) {
      const sx = x + offX;
      if (sx < 0 || sx >= S) continue;
      const sIdx = (sy * S + sx) * 4;
      const dIdx = (y * paddedBox + x) * 4;
      square[dIdx + 3] = mask[sIdx + 3];
    }
  }
  return resizeArea({ width: paddedBox, height: paddedBox, data: square }, 44, 44);
}

function buildIcnsBuffer(base1024) {
  // Standard modern macOS ICNS PNG chunk table (16px through 1024px + @2x Retina)
  const specs = [
    { type: 'icp4', size: 16 },
    { type: 'icp5', size: 32 },
    { type: 'icp6', size: 64 },
    { type: 'ic07', size: 128 },
    { type: 'ic08', size: 256 },
    { type: 'ic09', size: 512 },
    { type: 'ic10', size: 1024 },
    { type: 'ic11', size: 32 },  // 16@2x
    { type: 'ic12', size: 64 },  // 32@2x
    { type: 'ic13', size: 256 }, // 128@2x
    { type: 'ic14', size: 512 }, // 256@2x
  ];

  const pngBySize = new Map();
  pngBySize.set(1024, encodePng(1024, 1024, base1024.data));
  for (const size of [512, 256, 128, 64, 32, 16]) {
    const resized = resizeArea(base1024, size, size);
    pngBySize.set(size, encodePng(size, size, resized.data));
  }

  const chunks = specs.map(({ type, size }) => {
    const png = pngBySize.get(size);
    const hdr = Buffer.alloc(8);
    hdr.write(type, 0, 4, 'ascii');
    hdr.writeUInt32BE(png.length + 8, 4);
    return Buffer.concat([hdr, png]);
  });

  const body = Buffer.concat(chunks);
  const fileHdr = Buffer.alloc(8);
  fileHdr.write('icns', 0, 4, 'ascii');
  fileHdr.writeUInt32BE(body.length + 8, 4);
  return { icns: Buffer.concat([fileHdr, body]), png1024: pngBySize.get(1024) };
}

const src = decodePng(fs.readFileSync(srcIconPath));
const mac1024 = buildMacosHigIcon1024(src);
const { icns, png1024 } = buildIcnsBuffer(mac1024);
fs.writeFileSync(outIcnsPath, icns);
fs.writeFileSync(outMacPreviewPath, png1024);

const tray44 = buildMacosTrayTemplate44(src);
fs.writeFileSync(outTrayTemplatePath, encodePng(tray44.width, tray44.height, tray44.data));

// Verify corners of generated 1024px macOS icon are 100% transparent (never triggers Tahoe gray jail!)
const cornerAlphas = [
  mac1024.data[3],
  mac1024.data[(1023) * 4 + 3],
  mac1024.data[(1023 * 1024) * 4 + 3],
  mac1024.data[(1023 * 1024 + 1023) * 4 + 3],
];
console.log('Generated macOS icons:', {
  icnsBytes: icns.length,
  previewBytes: png1024.length,
  trayTemplateBytes: fs.statSync(outTrayTemplatePath).size,
  cornerAlphas,
});
