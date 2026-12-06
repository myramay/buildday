import test from 'node:test';
import assert from 'node:assert/strict';
import { PNG } from 'pngjs';
import { ANNOTATION, annotationScale, imageSize, renderElementViews } from '../src/review/highlight.js';

const decode = (uri) => PNG.sync.read(Buffer.from(uri.split(',')[1], 'base64'));
const px = (img, x, y) => {
  const o = (y * img.width + x) * 4;
  return [img.data[o], img.data[o + 1], img.data[o + 2]];
};

/** A fake annotated image: white drawing area of dw x dh with a black square, plus banner and legend. */
function fakeAnnotated(dw, dh, square) {
  const png = new PNG({ width: dw + ANNOTATION.legend, height: dh + ANNOTATION.banner });
  png.data.fill(255);
  const [sx, sy, s] = square;
  for (let y = sy; y < sy + s; y++) {
    for (let x = sx; x < sx + s; x++) {
      const o = ((y + ANNOTATION.banner) * png.width + x) * 4;
      png.data[o] = png.data[o + 1] = png.data[o + 2] = 0;
    }
  }
  return PNG.sync.write(png);
}

test('imageSize reads PNG and JPEG headers', () => {
  const png = PNG.sync.write(new PNG({ width: 321, height: 123 }));
  assert.deepEqual(imageSize(png), { width: 321, height: 123 });
  // SOI, APP0 (len 16), SOF0: len 17, precision 8, height 0x01E0 (480), width 0x0280 (640)
  const app0 = [0xff, 0xe0, 0x00, 0x10, ...new Array(14).fill(0)];
  const sof0 = [0xff, 0xc0, 0x00, 0x11, 0x08, 0x01, 0xe0, 0x02, 0x80, 0x03, ...new Array(9).fill(0)];
  const jpeg = Buffer.from([0xff, 0xd8, ...app0, ...sof0, 0xff, 0xd9]);
  assert.deepEqual(imageSize(jpeg), { width: 640, height: 480 });
  assert.equal(imageSize(Buffer.from('not an image at all, really')), null);
});

test('annotationScale: unshrunk drawings are 1, shrunk ones use the original size', () => {
  assert.equal(annotationScale({ width: 800 + 230, height: 600 + 34 }, null), 1);
  assert.equal(annotationScale({ width: 900 + 230, height: 675 + 34 }, { width: 1800, height: 1350 }), 0.5);
});

test('close-up is centred on the element and the locator boxes it', () => {
  // square at (300, 200), 40 px; bbox in original pixels (no shrink: f = 1)
  const ann = fakeAnnotated(800, 600, [300, 200, 40]);
  const views = renderElementViews(ann, [300, 200, 40, 40], { width: 800, height: 600 });
  const close = decode(views.closeUp);
  assert.equal(close.width, 240);
  assert.equal(close.height, 240);
  assert.deepEqual(px(close, 120, 120), [0, 0, 0], 'centre of the close-up is the black square');
  assert.ok(px(close, 5, 5)[0] > 200, 'corners show the white page around it');

  const loc = decode(views.locator);
  assert.equal(loc.width, 360);
  assert.equal(loc.height, Math.round((600 * 360) / 800));
  const k = 360 / 800;
  assert.ok(px(loc, Math.round(320 * k), Math.round(220 * k))[0] < 60, 'element itself is not dimmed');
  assert.ok(px(loc, 10, 10)[0] < 200, 'far away from the element is dimmed');
});

test('boxes follow the engine shrink when the original was larger than 900 px', () => {
  // original 1800x1200 -> drawing area 900x600; square at original (600, 400) size 80 -> annotated (300, 200) size 40
  const ann = fakeAnnotated(900, 600, [300, 200, 40]);
  const views = renderElementViews(ann, [600, 400, 80, 80], { width: 1800, height: 1200 });
  assert.deepEqual(views.box, [300, 234, 40, 40]);
  assert.deepEqual(px(decode(views.closeUp), 120, 120), [0, 0, 0]);
});

test('elements without a location are refused', () => {
  const ann = fakeAnnotated(200, 200, [10, 10, 5]);
  assert.throws(() => renderElementViews(ann, [0, 0, 0, 0], null), /no location/);
});
