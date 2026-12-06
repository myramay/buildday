// "Show on drawing": render a close-up and a locator image for one rubric element.
//
// Works from the agent's annotated PNG (the only image the panel already loads). The engine
// draws that image as: banner (34 px) on top, the drawing scaled by f = min(1, 900 / max side),
// and a legend (230 px) on the right. Element boxes (`bbox`) are in the ORIGINAL upload's pixels
// (contracts §2), so they are multiplied by f and shifted down by the banner.
import { PNG } from 'pngjs';

export const ANNOTATION = { banner: 34, legend: 230, maxSide: 900 };
const ACCENT = [12, 102, 228]; // Atlassian blue (color.border.brand)
const CLOSEUP = 240;
const LOCATOR_W = 360;

/** Width and height from a PNG or JPEG header, without decoding the image. null if unknown. */
export function imageSize(buf) {
  if (!buf || buf.length < 24) return null;
  // PNG: signature, then the IHDR chunk with width/height as big-endian uint32.
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
  }
  // JPEG: walk the segments to the first start-of-frame marker.
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    let i = 2;
    while (i + 9 < buf.length) {
      if (buf[i] !== 0xff) { i += 1; continue; }
      const marker = buf[i + 1];
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { i += 2; continue; }
      const len = buf.readUInt16BE(i + 2);
      const isSof = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
      if (isSof) return { width: buf.readUInt16BE(i + 7), height: buf.readUInt16BE(i + 5) };
      i += 2 + len;
    }
  }
  return null;
}

/**
 * Scale from original-image pixels to annotated-image pixels.
 * If the drawing area is under 900 px on both sides the engine did not shrink it (f = 1).
 * Otherwise f = 900 / (original max side), which needs the original size.
 */
export function annotationScale(annotated, original) {
  const bw = annotated.width - ANNOTATION.legend;
  const bh = annotated.height - ANNOTATION.banner;
  if (Math.max(bw, bh) < ANNOTATION.maxSide) return 1;
  if (original?.width && original?.height) return Math.min(1, ANNOTATION.maxSide / Math.max(original.width, original.height));
  // Best guess without the original: the long side was scaled to exactly 900.
  return 1;
}

function sampleBilinear(src, x, y, out, o) {
  const { width: w, height: h, data } = src;
  if (x < 0 || y < 0 || x > w - 1 || y > h - 1) {
    out[o] = out[o + 1] = out[o + 2] = 255;
    out[o + 3] = 255;
    return;
  }
  const x0 = Math.floor(x), y0 = Math.floor(y);
  const x1 = Math.min(w - 1, x0 + 1), y1 = Math.min(h - 1, y0 + 1);
  const fx = x - x0, fy = y - y0;
  for (let c = 0; c < 3; c++) {
    const a = data[(y0 * w + x0) * 4 + c], b = data[(y0 * w + x1) * 4 + c];
    const d = data[(y1 * w + x0) * 4 + c], e = data[(y1 * w + x1) * 4 + c];
    out[o + c] = (a * (1 - fx) + b * fx) * (1 - fy) + (d * (1 - fx) + e * fx) * fy;
  }
  out[o + 3] = 255;
}

/** Area-average downscale of a region (sx, sy, sw, sh) of src into a w x h image. */
function resample(src, sx, sy, sw, sh, w, h) {
  const out = new PNG({ width: w, height: h });
  const kx = sw / w, ky = sh / h;
  const smooth = kx > 1.5 || ky > 1.5; // shrinking: average a small grid; enlarging: bilinear
  const tmp = [0, 0, 0, 0];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 4;
      if (!smooth) {
        sampleBilinear(src, sx + (x + 0.5) * kx - 0.5, sy + (y + 0.5) * ky - 0.5, out.data, o);
        continue;
      }
      let r = 0, g = 0, b = 0;
      const n = 3;
      for (let j = 0; j < n; j++) {
        for (let i = 0; i < n; i++) {
          sampleBilinear(src, sx + (x + (i + 0.5) / n) * kx - 0.5, sy + (y + (j + 0.5) / n) * ky - 0.5, tmp, 0);
          r += tmp[0]; g += tmp[1]; b += tmp[2];
        }
      }
      out.data[o] = r / (n * n); out.data[o + 1] = g / (n * n); out.data[o + 2] = b / (n * n); out.data[o + 3] = 255;
    }
  }
  return out;
}

function strokeRect(img, x0, y0, x1, y1, color, width) {
  const { width: w, height: h, data } = img;
  const put = (x, y) => {
    if (x < 0 || y < 0 || x >= w || y >= h) return;
    const o = (y * w + x) * 4;
    data[o] = color[0]; data[o + 1] = color[1]; data[o + 2] = color[2]; data[o + 3] = 255;
  };
  x0 = Math.round(x0); y0 = Math.round(y0); x1 = Math.round(x1); y1 = Math.round(y1);
  for (let t = 0; t < width; t++) {
    for (let x = x0 - t; x <= x1 + t; x++) { put(x, y0 - t); put(x, y1 + t); }
    for (let y = y0 - t; y <= y1 + t; y++) { put(x0 - t, y); put(x1 + t, y); }
  }
}

/** Fade everything outside the rectangle so the element stands out. */
function dimOutside(img, x0, y0, x1, y1) {
  const { width: w, height: h, data } = img;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (x >= x0 && x <= x1 && y >= y0 && y <= y1) continue;
      const o = (y * w + x) * 4;
      for (let c = 0; c < 3; c++) data[o + c] = data[o + c] * 0.45 + 70 * 0.55;
    }
  }
}

const toDataUri = (png) => `data:image/png;base64,${PNG.sync.write(png).toString('base64')}`;

/**
 * @param {Buffer} annotatedPng  the agent's annotated image
 * @param {number[]} bbox        [x, y, w, h] in original-image pixels
 * @param {{width:number,height:number}|null} originalSize
 * @returns {{closeUp: string, locator: string, box: number[]}} PNG data URIs
 */
export function renderElementViews(annotatedPng, bbox, originalSize) {
  if (!Array.isArray(bbox) || bbox.length !== 4 || !(bbox[2] > 0) || !(bbox[3] > 0)) {
    throw new Error('This element has no location on the drawing.');
  }
  const src = PNG.sync.read(annotatedPng);
  const f = annotationScale(src, originalSize);
  const [bx, by, bw, bh] = bbox.map((v) => v * f);
  const x = bx, y = by + ANNOTATION.banner;

  // Close-up: a square around the element with some context, enlarged.
  const side = Math.max(bw, bh) * 1.7 + 24;
  const sx = x + bw / 2 - side / 2, sy = y + bh / 2 - side / 2;
  const close = resample(src, sx, sy, side, side, CLOSEUP, CLOSEUP);
  const s = CLOSEUP / side;
  strokeRect(close, (x - sx) * s - 4, (y - sy) * s - 4, (x + bw - sx) * s + 4, (y + bh - sy) * s + 4, ACCENT, 3);

  // Locator: the whole drawing (no banner or legend), the rest dimmed, the element boxed.
  const dw = src.width - ANNOTATION.legend, dh = src.height - ANNOTATION.banner;
  const lw = Math.min(LOCATOR_W, dw);
  const lh = Math.max(1, Math.round((dh * lw) / dw));
  const loc = resample(src, 0, ANNOTATION.banner, dw, dh, lw, lh);
  const k = lw / dw, pad = 5;
  const r = [(x - pad) * k, (y - ANNOTATION.banner - pad) * k, (x + bw + pad) * k, (y - ANNOTATION.banner + bh + pad) * k];
  dimOutside(loc, r[0], r[1], r[2], r[3]);
  strokeRect(loc, r[0], r[1], r[2], r[3], ACCENT, 3);

  return { closeUp: toDataUri(close), locator: toDataUri(loc), box: [x, y, bw, bh].map(Math.round) };
}
