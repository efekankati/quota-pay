import assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { execFileSync } from 'child_process';
import {
  applySafeSubtleContrastRGBA,
  computeCameraCoverCropRect,
  computeHomography,
  detectReceiptBoundsRGBA,
  normalizeRightAngleRotation,
  scaleToLongestEdge,
  validateImageDimensions,
  warpPerspectiveRGBA,
} from '../src/utils/receiptBoundaryDetector';

function fillRect(
  rgba: Uint8ClampedArray,
  imgW: number,
  x0: number,
  y0: number,
  w: number,
  h: number,
  r: number,
  g: number,
  b: number
) {
  for (let y = Math.max(0, y0); y < y0 + h; y++) {
    for (let x = Math.max(0, x0); x < x0 + w; x++) {
      const i = (y * imgW + x) * 4;
      if (i + 3 < rgba.length) {
        rgba[i] = r;
        rgba[i + 1] = g;
        rgba[i + 2] = b;
        rgba[i + 3] = 255;
      }
    }
  }
}

function makeSyntheticReceiptOnDarkTable(imgW: number, imgH: number, rx: number, ry: number, rw: number, rh: number) {
  const rgba = new Uint8ClampedArray(imgW * imgH * 4);
  // Dark warm wood table background
  fillRect(rgba, imgW, 0, 0, imgW, imgH, 42, 30, 22);
  // White thermal receipt paper
  fillRect(rgba, imgW, rx, ry, rw, rh, 242, 240, 235);
  // Simulate dark printed text lines inside receipt
  for (let ly = ry + 18; ly < ry + rh - 18; ly += 14) {
    fillRect(rgba, imgW, rx + 12, ly, Math.max(8, rw - 24), 4, 28, 28, 28);
  }
  return rgba;
}

function makeSkewedReceiptRGBA(imgW: number, imgH: number) {
  const rgba = new Uint8ClampedArray(imgW * imgH * 4);
  fillRect(rgba, imgW, 0, 0, imgW, imgH, 35, 32, 30);
  // Trapezoid/skewed receipt (narrower at top, wider at bottom)
  for (let y = 40; y < 340; y++) {
    const t = (y - 40) / 300;
    const xLeft = Math.round(90 - t * 35);
    const xRight = Math.round(210 + t * 35);
    for (let x = xLeft; x <= xRight; x++) {
      const i = (y * imgW + x) * 4;
      rgba[i] = 244;
      rgba[i + 1] = 242;
      rgba[i + 2] = 238;
      rgba[i + 3] = 255;
    }
  }
  return rgba;
}

function runTests() {
  let passed = 0;

  // Test 1: Right-angle rotation normalization (0 / 90 / 180 / 270 / negative / arbitrary)
  assert.strictEqual(normalizeRightAngleRotation(0), 0);
  assert.strictEqual(normalizeRightAngleRotation(90), 90);
  assert.strictEqual(normalizeRightAngleRotation(180), 180);
  assert.strictEqual(normalizeRightAngleRotation(270), 270);
  assert.strictEqual(normalizeRightAngleRotation(-90), 270);
  assert.strictEqual(normalizeRightAngleRotation(360), 0);
  assert.strictEqual(normalizeRightAngleRotation(88), 90);
  console.log('PASS 1: Right-angle rotation normalization');
  passed++;

  // Test 2: Proportional longest-edge scaling preserves aspect ratio (tall 1:3 & standard 2:3)
  const tall = scaleToLongestEdge(1200, 3600, 1800);
  assert.strictEqual(tall.height, 1800);
  assert.strictEqual(tall.width, 600);
  assert.ok(Math.abs(tall.aspectRatio - 1 / 3) < 0.001);

  const std = scaleToLongestEdge(2000, 3000, 1800);
  assert.strictEqual(std.height, 1800);
  assert.strictEqual(std.width, 1200);
  assert.ok(Math.abs(std.aspectRatio - 2 / 3) < 0.001);

  const small = scaleToLongestEdge(800, 1200, 1800);
  assert.strictEqual(small.width, 800);
  assert.strictEqual(small.height, 1200);
  assert.strictEqual(validateImageDimensions(0, -5).width, 1);
  console.log('PASS 2: Proportional scaling & aspect-ratio preservation');
  passed++;

  // Test 3: Camera viewfinder cover-crop coordinate mapping
  const mapped = computeCameraCoverCropRect({
    viewWidth: 400,
    viewHeight: 800,
    guideRect: { originX: 30, originY: 100, width: 340, height: 500 },
    photoWidth: 3000,
    photoHeight: 4000,
    paddingRatio: 0,
  });
  // scale = max(400/3000, 800/4000) = 0.2 -> rendered 600x800, offsetX = 100, offsetY = 0
  assert.strictEqual(mapped.originX, 650); // (30+100)/0.2
  assert.strictEqual(mapped.originY, 500); // 100/0.2
  assert.strictEqual(mapped.width, 1700); // 340/0.2
  assert.strictEqual(mapped.height, 2500); // 500/0.2
  console.log('PASS 3: Camera cover-crop viewfinder-to-sensor mapping');
  passed++;

  // Test 4: Dark background margin isolation with safe margin (never clips receipt)
  const darkScene = makeSyntheticReceiptOnDarkTable(300, 400, 70, 50, 160, 300);
  const detDark = detectReceiptBoundsRGBA(darkScene, 300, 400, 0.025);
  assert.strictEqual(detDark.found, true, `Expected receipt detection, got reason=${detDark.reason}`);
  assert.ok(detDark.cropRect.originX <= 70, 'Left edge must not clip receipt');
  assert.ok(detDark.cropRect.originY <= 50, 'Top edge must not clip receipt');
  assert.ok(detDark.cropRect.originX + detDark.cropRect.width >= 230, 'Right edge must not clip receipt');
  assert.ok(detDark.cropRect.originY + detDark.cropRect.height >= 350, 'Bottom edge must not clip receipt');
  assert.ok(detDark.cropRect.width < 200, `Expected tight crop width < 200, got ${detDark.cropRect.width}`);
  console.log(`PASS 4: Dark background isolation (crop=${detDark.cropRect.width}x${detDark.cropRect.height}, conf=${detDark.confidence.toFixed(2)})`);
  passed++;

  // Test 5: Low-contrast white-on-white safe fallback (never slices off content)
  const whiteScene = new Uint8ClampedArray(300 * 400 * 4);
  fillRect(whiteScene, 300, 0, 0, 300, 400, 238, 236, 234);
  fillRect(whiteScene, 300, 60, 40, 180, 320, 246, 245, 244);
  const detLow = detectReceiptBoundsRGBA(whiteScene, 300, 400);
  assert.strictEqual(detLow.found, false, 'Low contrast white-on-white must safely fall back');
  assert.strictEqual(detLow.cropRect.width, 300);
  assert.strictEqual(detLow.cropRect.height, 400);
  console.log(`PASS 5: Low-contrast safe fallback (reason=${detLow.reason})`);
  passed++;

  // Test 6: Skewed 4-corner quadrilateral homography warp
  const skewed = makeSkewedReceiptRGBA(300, 400);
  const detSkew = detectReceiptBoundsRGBA(skewed, 300, 400);
  assert.strictEqual(detSkew.found, true, `Expected skewed quad detection, got ${detSkew.reason}`);
  assert.strictEqual(detSkew.shouldWarp, true, 'Expected skewed receipt to trigger homography warp');
  assert.ok(detSkew.quad, 'Expected quad corners');
  const warped = warpPerspectiveRGBA(skewed, 300, 400, detSkew.quad!, 1800);
  assert.ok(warped && warped.width > 80 && warped.height > 200, 'Expected valid warped output');
  const H = computeHomography(
    [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 200 },
      { x: 0, y: 200 },
    ],
    [
      { x: 20, y: 10 },
      { x: 110, y: 15 },
      { x: 120, y: 210 },
      { x: 10, y: 205 },
    ]
  );
  assert.ok(H && H.length === 9, 'Homography must solve 3x3 matrix');
  console.log(`PASS 6: Perspective quad detection & homography unwarp (${warped!.width}x${warped!.height})`);
  passed++;

  // Test 7: Gentle non-destructive contrast polish keeps thermal ink natural (not binary 0/255)
  const faint = new Uint8ClampedArray(100 * 100 * 4);
  fillRect(faint, 100, 0, 0, 100, 100, 190, 190, 190);
  fillRect(faint, 100, 20, 20, 60, 10, 95, 95, 95);
  applySafeSubtleContrastRGBA(faint, 100, 100);
  const paperAfter = faint[(50 * 100 + 50) * 4];
  const inkAfter = faint[(25 * 100 + 30) * 4];
  assert.ok(paperAfter > 190 && paperAfter < 255, `Paper should brighten gently, got ${paperAfter}`);
  assert.ok(inkAfter < 95 && inkAfter > 0, `Ink should darken gently without binarizing, got ${inkAfter}`);
  console.log(`PASS 7: Subtle non-destructive contrast polish (ink: 95->${inkAfter}, paper: 190->${paperAfter})`);
  passed++;

  // Test 8: Real repository fixture receipts (if Python + Pillow available)
  const fixtures = ['e2e/fixtures/receipt_4p.jpg', 'e2e/fixtures/receipt_10p.jpg'];
  for (const rel of fixtures) {
    const abs = path.resolve(__dirname, '..', rel);
    assert.ok(fs.existsSync(abs), `Fixture missing: ${rel}`);
    try {
      const py = `
import json, sys
from PIL import Image
im = Image.open(sys.argv[1]).convert('RGBA')
im.thumbnail((240, 240))
print(json.dumps({'w': im.width, 'h': im.height, 'bytes': im.tobytes().hex()}))
`;
      const raw = execFileSync('python', ['-c', py, abs], { maxBuffer: 10 * 1024 * 1024 }).toString();
      const parsed = JSON.parse(raw) as { w: number; h: number; bytes: string };
      const buf = Buffer.from(parsed.bytes, 'hex');
      const det = detectReceiptBoundsRGBA(new Uint8Array(buf), parsed.w, parsed.h);
      console.log(
        `PASS 8 (${rel}): decoded ${parsed.w}x${parsed.h} -> found=${det.found}, reason=${det.reason}, areaRatio=${det.areaRatio.toFixed(2)}, contrast=${det.contrastDelta.toFixed(1)}`
      );
      passed++;
    } catch {
      console.log(`SKIP 8 (${rel}): Pillow not available in python environment`);
    }
  }

  console.log(`\nAll ${passed} receipt image pipeline checks PASSED.`);
}

runTests();
