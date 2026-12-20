/**
 * Pure TypeScript, zero-dependency receipt geometry, camera viewfinder-to-sensor
 * mapping, paper-boundary detection, 4-corner perspective unwarp (homography),
 * and non-destructive OCR contrast polish.
 *
 * Works identically on Web (<canvas> RGBA buffers) and in Node unit tests.
 */

export interface Point2D {
  x: number;
  y: number;
}

export interface CropRect {
  originX: number;
  originY: number;
  width: number;
  height: number;
}

export interface Quad2D {
  topLeft: Point2D;
  topRight: Point2D;
  bottomRight: Point2D;
  bottomLeft: Point2D;
}

export interface ImageDimensions {
  width: number;
  height: number;
  aspectRatio: number;
}

export interface ReceiptDetectionResult {
  /** Whether a receipt boundary passed all confidence & safety guards. */
  found: boolean;
  /** Confidence score in [0, 1]. */
  confidence: number;
  /** Axis-aligned safe bounding box in source pixel coordinates (includes safety margin). */
  cropRect: CropRect;
  /** Detected 4-corner quadrilateral in source pixel coordinates, when available and skewed. */
  quad?: Quad2D;
  /** True when `quad` shows meaningful perspective skew worth unwarping. */
  shouldWarp: boolean;
  /** Reason string useful for telemetry and debugging. */
  reason: string;
  /** Ratio of detected receipt area to full image area. */
  areaRatio: number;
  /** Mean luminance delta between candidate receipt interior and exterior background. */
  contrastDelta: number;
}

export interface CoverCropMappingInput {
  viewWidth: number;
  viewHeight: number;
  guideRect: CropRect;
  photoWidth: number;
  photoHeight: number;
  /** Extra padding ratio added around the mapped guide rect (default 0.03 = 3%). */
  paddingRatio?: number;
}

export const DEFAULT_MAX_LONGEST_EDGE = 1800;
export const DEFAULT_SAFE_MARGIN_RATIO = 0.025; // 2.5% safety margin on every edge

/**
 * Returns validated positive dimensions and exact aspect ratio.
 */
export function validateImageDimensions(width: number, height: number): ImageDimensions {
  const safeW = Number.isFinite(width) && width > 0 ? Math.round(width) : 1;
  const safeH = Number.isFinite(height) && height > 0 ? Math.round(height) : 1;
  return {
    width: safeW,
    height: safeH,
    aspectRatio: safeW / safeH,
  };
}

/**
 * Proportionally scales dimensions so the longest edge is capped at `maxLongestEdge`
 * without ever distorting aspect ratio or upscaling smaller images.
 */
export function scaleToLongestEdge(
  width: number,
  height: number,
  maxLongestEdge: number = DEFAULT_MAX_LONGEST_EDGE
): ImageDimensions {
  const dims = validateImageDimensions(width, height);
  const longest = Math.max(dims.width, dims.height);
  if (longest <= maxLongestEdge || maxLongestEdge <= 0) {
    return dims;
  }
  const scale = maxLongestEdge / longest;
  const outW = Math.max(1, Math.round(dims.width * scale));
  const outH = Math.max(1, Math.round(dims.height * scale));
  return {
    width: outW,
    height: outH,
    aspectRatio: outW / outH,
  };
}

/**
 * Normalizes any manual rotation angle to 0, 90, 180, or 270 degrees.
 */
export function normalizeRightAngleRotation(degrees?: number): 0 | 90 | 180 | 270 {
  if (!Number.isFinite(degrees)) return 0;
  const snapped = Math.round(((degrees as number) % 360) / 90) * 90;
  const norm = ((snapped % 360) + 360) % 360;
  if (norm === 90 || norm === 180 || norm === 270) return norm;
  return 0;
}

/**
 * Clamps a crop rectangle strictly inside [0, imgWidth] x [0, imgHeight].
 */
export function clampCropRect(rect: CropRect, imgWidth: number, imgHeight: number): CropRect {
  const x0 = Math.max(0, Math.min(imgWidth - 1, Math.floor(rect.originX)));
  const y0 = Math.max(0, Math.min(imgHeight - 1, Math.floor(rect.originY)));
  const x1 = Math.max(x0 + 1, Math.min(imgWidth, Math.ceil(rect.originX + rect.width)));
  const y1 = Math.max(y0 + 1, Math.min(imgHeight, Math.ceil(rect.originY + rect.height)));
  return {
    originX: x0,
    originY: y0,
    width: x1 - x0,
    height: y1 - y0,
  };
}

/**
 * Maps an on-screen camera guide rectangle into raw captured photo coordinates,
 * accurately accounting for `resizeMode="cover"` scaling and centering.
 */
export function computeCameraCoverCropRect(input: CoverCropMappingInput): CropRect {
  const {
    viewWidth,
    viewHeight,
    guideRect,
    photoWidth,
    photoHeight,
    paddingRatio = 0.03,
  } = input;

  if (
    viewWidth <= 0 ||
    viewHeight <= 0 ||
    photoWidth <= 0 ||
    photoHeight <= 0 ||
    guideRect.width <= 0 ||
    guideRect.height <= 0
  ) {
    return { originX: 0, originY: 0, width: Math.max(1, photoWidth), height: Math.max(1, photoHeight) };
  }

  // `cover` scales the photo uniformly so it fills the entire viewfinder.
  const scale = Math.max(viewWidth / photoWidth, viewHeight / photoHeight);
  const renderedWidth = photoWidth * scale;
  const renderedHeight = photoHeight * scale;
  const offsetX = (renderedWidth - viewWidth) / 2;
  const offsetY = (renderedHeight - viewHeight) / 2;

  const rawX = (guideRect.originX + offsetX) / scale;
  const rawY = (guideRect.originY + offsetY) / scale;
  const rawW = guideRect.width / scale;
  const rawH = guideRect.height / scale;

  const padX = rawW * Math.max(0, paddingRatio);
  const padY = rawH * Math.max(0, paddingRatio);

  return clampCropRect(
    {
      originX: rawX - padX,
      originY: rawY - padY,
      width: rawW + padX * 2,
      height: rawH + padY * 2,
    },
    photoWidth,
    photoHeight
  );
}

/**
 * Computes luminance (0..255) and color saturation (0..255) for a downsampled analysis grid.
 */
function buildAnalysisMaps(
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  maxAnalysisDim: number = 220
) {
  const scale = Math.min(1, maxAnalysisDim / Math.max(width, height));
  const aw = Math.max(8, Math.round(width * scale));
  const ah = Math.max(8, Math.round(height * scale));
  const luma = new Float32Array(aw * ah);
  const paperScore = new Float32Array(aw * ah);

  for (let y = 0; y < ah; y++) {
    const sy = Math.min(height - 1, Math.floor((y + 0.5) / scale));
    for (let x = 0; x < aw; x++) {
      const sx = Math.min(width - 1, Math.floor((x + 0.5) / scale));
      const idx = (sy * width + sx) * 4;
      const r = rgba[idx];
      const g = rgba[idx + 1];
      const b = rgba[idx + 2];
      const maxC = Math.max(r, g, b);
      const minC = Math.min(r, g, b);
      const sat = maxC - minC;
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      const pIdx = y * aw + x;
      luma[pIdx] = lum;
      // Paper receipts are bright AND low-saturation (white/off-white/cream/thermal grey).
      paperScore[pIdx] = lum - sat * 0.65;
    }
  }

  return { aw, ah, scale, luma, paperScore };
}

/**
 * Estimates the border background luminance & paperScore by sampling the outer perimeter ring.
 */
function samplePerimeterStats(
  paperScore: Float32Array,
  luma: Float32Array,
  aw: number,
  ah: number
) {
  const samples: number[] = [];
  const lumaSamples: number[] = [];
  const ring = Math.max(2, Math.floor(Math.min(aw, ah) * 0.04));

  for (let y = 0; y < ah; y++) {
    for (let x = 0; x < aw; x++) {
      if (x < ring || x >= aw - ring || y < ring || y >= ah - ring) {
        const i = y * aw + x;
        samples.push(paperScore[i]);
        lumaSamples.push(luma[i]);
      }
    }
  }

  samples.sort((a, b) => a - b);
  lumaSamples.sort((a, b) => a - b);
  const medianPaper = samples[Math.floor(samples.length * 0.5)] ?? 128;
  const p75Paper = samples[Math.floor(samples.length * 0.75)] ?? medianPaper;
  const medianLuma = lumaSamples[Math.floor(lumaSamples.length * 0.5)] ?? 128;

  // Variance / spread on border helps distinguish uniform dark tables from white tablecloths.
  let sumSq = 0;
  for (let i = 0; i < samples.length; i++) {
    const d = samples[i] - medianPaper;
    sumSq += d * d;
  }
  const stdPaper = Math.sqrt(sumSq / Math.max(1, samples.length));

  return { medianPaper, p75Paper, medianLuma, stdPaper };
}

/**
 * Finds the largest 4-connected foreground component using iterative flood fill.
 */
function findLargestComponent(mask: Uint8Array, aw: number, ah: number) {
  const visited = new Uint8Array(aw * ah);
  let bestCount = 0;
  let bestPixels: number[] = [];
  const stack: number[] = [];

  for (let i = 0; i < aw * ah; i++) {
    if (!mask[i] || visited[i]) continue;
    const pixels: number[] = [];
    stack.push(i);
    visited[i] = 1;

    while (stack.length > 0) {
      const curr = stack.pop()!;
      pixels.push(curr);
      const x = curr % aw;
      const y = (curr - x) / aw;

      if (x > 0 && mask[curr - 1] && !visited[curr - 1]) {
        visited[curr - 1] = 1;
        stack.push(curr - 1);
      }
      if (x < aw - 1 && mask[curr + 1] && !visited[curr + 1]) {
        visited[curr + 1] = 1;
        stack.push(curr + 1);
      }
      if (y > 0 && mask[curr - aw] && !visited[curr - aw]) {
        visited[curr - aw] = 1;
        stack.push(curr - aw);
      }
      if (y < ah - 1 && mask[curr + aw] && !visited[curr + aw]) {
        visited[curr + aw] = 1;
        stack.push(curr + aw);
      }
    }

    if (pixels.length > bestCount) {
      bestCount = pixels.length;
      bestPixels = pixels;
    }
  }

  return bestPixels;
}

/**
 * Simple 3x3 morphological closing (dilate then erode) to bridge dark ink lines inside a receipt.
 */
function closeMask3x3(src: Uint8Array, aw: number, ah: number): Uint8Array {
  const dilated = new Uint8Array(aw * ah);
  for (let y = 0; y < ah; y++) {
    for (let x = 0; x < aw; x++) {
      let hit = 0;
      for (let dy = -1; dy <= 1 && !hit; dy++) {
        const ny = y + dy;
        if (ny < 0 || ny >= ah) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          if (nx < 0 || nx >= aw) continue;
          if (src[ny * aw + nx]) {
            hit = 1;
            break;
          }
        }
      }
      dilated[y * aw + x] = hit;
    }
  }

  const closed = new Uint8Array(aw * ah);
  for (let y = 0; y < ah; y++) {
    for (let x = 0; x < aw; x++) {
      let all = 1;
      for (let dy = -1; dy <= 1 && all; dy++) {
        const ny = y + dy;
        if (ny < 0 || ny >= ah) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          if (nx < 0 || nx >= aw) continue;
          if (!dilated[ny * aw + nx]) {
            all = 0;
            break;
          }
        }
      }
      closed[y * aw + x] = all;
    }
  }

  return closed;
}

function dist(a: Point2D, b: Point2D): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/**
 * Estimates whether the detected quadrilateral has meaningful perspective skew
 * (corner offsets > ~4% of width or height) worth applying homography warp for.
 */
function isQuadSkewed(quad: Quad2D): boolean {
  const topW = dist(quad.topLeft, quad.topRight);
  const botW = dist(quad.bottomLeft, quad.bottomRight);
  const leftH = dist(quad.topLeft, quad.bottomLeft);
  const rightH = dist(quad.topRight, quad.bottomRight);
  const maxW = Math.max(topW, botW, 1);
  const maxH = Math.max(leftH, rightH, 1);

  const widthDiff = Math.abs(topW - botW) / maxW;
  const heightDiff = Math.abs(leftH - rightH) / maxH;
  const topTilt = Math.abs(quad.topLeft.y - quad.topRight.y) / maxW;
  const botTilt = Math.abs(quad.bottomLeft.y - quad.bottomRight.y) / maxW;
  const leftTilt = Math.abs(quad.topLeft.x - quad.bottomLeft.x) / maxH;
  const rightTilt = Math.abs(quad.topRight.x - quad.bottomRight.x) / maxH;

  return Math.max(widthDiff, heightDiff, topTilt, botTilt, leftTilt, rightTilt) >= 0.045;
}

/**
 * Detects paper receipt boundaries against the surrounding environment (table, hands, shadows)
 * from raw RGBA pixels, with strict low-confidence safety guards so low-contrast or
 * white-on-white receipts never get over-cropped.
 */
export function detectReceiptBoundsRGBA(
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  safeMarginRatio: number = DEFAULT_SAFE_MARGIN_RATIO
): ReceiptDetectionResult {
  const fullRect: CropRect = { originX: 0, originY: 0, width, height };

  if (width < 24 || height < 24 || rgba.length < width * height * 4) {
    return {
      found: false,
      confidence: 0,
      cropRect: fullRect,
      shouldWarp: false,
      reason: 'image_too_small',
      areaRatio: 1,
      contrastDelta: 0,
    };
  }

  const { aw, ah, scale, luma, paperScore } = buildAnalysisMaps(rgba, width, height, 220);
  const border = samplePerimeterStats(paperScore, luma, aw, ah);

  // Measure high percentile (paper interior candidate).
  const sortedPaper = Array.from(paperScore).sort((a, b) => a - b);
  const p92Paper = sortedPaper[Math.floor(sortedPaper.length * 0.92)] ?? 200;
  const contrastDelta = p92Paper - border.medianPaper;

  // Safety Guard 1: Low contrast (e.g. white receipt on white tablecloth) — never slice off content.
  if (contrastDelta < 26) {
    return {
      found: false,
      confidence: 0,
      cropRect: fullRect,
      shouldWarp: false,
      reason: 'low_contrast_fallback',
      areaRatio: 1,
      contrastDelta,
    };
  }

  // Adaptive threshold sitting cleanly between border background and bright paper.
  const threshold = Math.min(
    p92Paper - 12,
    Math.max(border.medianPaper + contrastDelta * 0.42, border.p75Paper + 10)
  );

  const rawMask = new Uint8Array(aw * ah);
  for (let i = 0; i < aw * ah; i++) {
    rawMask[i] = paperScore[i] >= threshold ? 1 : 0;
  }

  // Bridge dark text strokes / horizontal separators inside the receipt.
  const closed = closeMask3x3(rawMask, aw, ah);
  const largest = findLargestComponent(closed, aw, ah);
  const compAreaRatio = largest.length / (aw * ah);

  // Safety Guard 2: Area sanity check.
  if (compAreaRatio < 0.08) {
    return {
      found: false,
      confidence: 0.1,
      cropRect: fullRect,
      shouldWarp: false,
      reason: 'component_too_small',
      areaRatio: compAreaRatio,
      contrastDelta,
    };
  }

  // Extract bounding box & extreme 4 corners from the largest paper component.
  let minX = aw;
  let minY = ah;
  let maxX = 0;
  let maxY = 0;
  let tlScore = Infinity;
  let trScore = -Infinity;
  let brScore = -Infinity;
  let blScore = Infinity;
  let tl: Point2D = { x: 0, y: 0 };
  let tr: Point2D = { x: aw - 1, y: 0 };
  let br: Point2D = { x: aw - 1, y: ah - 1 };
  let bl: Point2D = { x: 0, y: ah - 1 };

  let interiorLumaSum = 0;
  for (let k = 0; k < largest.length; k++) {
    const idx = largest[k];
    const x = idx % aw;
    const y = (idx - x) / aw;
    interiorLumaSum += luma[idx];

    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;

    const sum = x + y;
    const diff = x - y;
    if (sum < tlScore) {
      tlScore = sum;
      tl = { x, y };
    }
    if (diff > trScore) {
      trScore = diff;
      tr = { x, y };
    }
    if (sum > brScore) {
      brScore = sum;
      br = { x, y };
    }
    if (diff < blScore) {
      blScore = diff;
      bl = { x, y };
    }
  }

  const bboxW = maxX - minX + 1;
  const bboxH = maxY - minY + 1;
  const bboxAreaRatio = (bboxW * bboxH) / (aw * ah);
  const fillRatio = largest.length / Math.max(1, bboxW * bboxH);
  const meanInteriorLuma = interiorLumaSum / Math.max(1, largest.length);
  const actualContrast = meanInteriorLuma - border.medianLuma;

  // Safety Guard 3: If receipt already fills almost the entire frame, no crop needed.
  if (bboxAreaRatio > 0.96 && fillRatio > 0.88) {
    return {
      found: false,
      confidence: 0.95,
      cropRect: fullRect,
      shouldWarp: false,
      reason: 'already_tightly_framed',
      areaRatio: bboxAreaRatio,
      contrastDelta: actualContrast,
    };
  }

  // Safety Guard 4: Reject irregular non-receipt blobs (e.g. cluttered table reflections).
  if (fillRatio < 0.48 || actualContrast < 22) {
    return {
      found: false,
      confidence: 0.25,
      cropRect: fullRect,
      shouldWarp: false,
      reason: 'low_fill_or_contrast',
      areaRatio: bboxAreaRatio,
      contrastDelta: actualContrast,
    };
  }

  // Aspect ratio sanity check (receipts can be tall 1:5 or wide if sideways 5:1).
  const aspect = bboxW / Math.max(1, bboxH);
  if (aspect < 0.14 || aspect > 4.5) {
    return {
      found: false,
      confidence: 0.2,
      cropRect: fullRect,
      shouldWarp: false,
      reason: 'invalid_aspect_ratio',
      areaRatio: bboxAreaRatio,
      contrastDelta: actualContrast,
    };
  }

  // Convert back to source pixel coordinates with ~2.5% safety margin on every side.
  const srcMinX = minX / scale;
  const srcMinY = minY / scale;
  const srcMaxX = (maxX + 1) / scale;
  const srcMaxY = (maxY + 1) / scale;
  const srcW = srcMaxX - srcMinX;
  const srcH = srcMaxY - srcMinY;
  const padX = Math.max(4, srcW * safeMarginRatio);
  const padY = Math.max(4, srcH * safeMarginRatio);

  const cropRect = clampCropRect(
    {
      originX: srcMinX - padX,
      originY: srcMinY - padY,
      width: srcW + padX * 2,
      height: srcH + padY * 2,
    },
    width,
    height
  );

  // Convert quad corners back to source pixels & pad slightly outward from centroid.
  const rawQuad: Quad2D = {
    topLeft: { x: tl.x / scale, y: tl.y / scale },
    topRight: { x: (tr.x + 1) / scale, y: tr.y / scale },
    bottomRight: { x: (br.x + 1) / scale, y: (br.y + 1) / scale },
    bottomLeft: { x: bl.x / scale, y: (bl.y + 1) / scale },
  };
  const cx =
    (rawQuad.topLeft.x + rawQuad.topRight.x + rawQuad.bottomRight.x + rawQuad.bottomLeft.x) / 4;
  const cy =
    (rawQuad.topLeft.y + rawQuad.topRight.y + rawQuad.bottomRight.y + rawQuad.bottomLeft.y) / 4;
  const expandPoint = (p: Point2D): Point2D => {
    const dx = p.x - cx;
    const dy = p.y - cy;
    const factor = 1 + safeMarginRatio;
    return {
      x: Math.max(0, Math.min(width - 1, cx + dx * factor)),
      y: Math.max(0, Math.min(height - 1, cy + dy * factor)),
    };
  };
  const quad: Quad2D = {
    topLeft: expandPoint(rawQuad.topLeft),
    topRight: expandPoint(rawQuad.topRight),
    bottomRight: expandPoint(rawQuad.bottomRight),
    bottomLeft: expandPoint(rawQuad.bottomLeft),
  };

  const quadSkewed = isQuadSkewed(rawQuad);
  // Check quad area vs bbox area so we only warp when corners look genuinely quadrilateral.
  const quadArea =
    Math.abs(
      (rawQuad.topLeft.x * rawQuad.topRight.y - rawQuad.topRight.x * rawQuad.topLeft.y) +
      (rawQuad.topRight.x * rawQuad.bottomRight.y - rawQuad.bottomRight.x * rawQuad.topRight.y) +
      (rawQuad.bottomRight.x * rawQuad.bottomLeft.y - rawQuad.bottomLeft.x * rawQuad.bottomRight.y) +
      (rawQuad.bottomLeft.x * rawQuad.topLeft.y - rawQuad.topLeft.x * rawQuad.bottomLeft.y)
    ) / 2;
  const srcBboxArea = Math.max(1, srcW * srcH);
  const quadRectangularity = quadArea / srcBboxArea;
  const shouldWarp = quadSkewed && fillRatio >= 0.62 && quadRectangularity >= 0.68 && quadRectangularity <= 0.99;

  const confidence = Math.max(
    0,
    Math.min(
      1,
      (Math.min(1, actualContrast / 95) * 0.45) +
        (Math.min(1, fillRatio / 0.85) * 0.35) +
        (Math.min(1, Math.max(0, 1 - Math.abs(bboxAreaRatio - 0.55))) * 0.2)
    )
  );

  if (confidence < 0.42) {
    return {
      found: false,
      confidence,
      cropRect: fullRect,
      shouldWarp: false,
      reason: 'confidence_below_threshold',
      areaRatio: bboxAreaRatio,
      contrastDelta: actualContrast,
    };
  }

  return {
    found: true,
    confidence,
    cropRect,
    quad,
    shouldWarp,
    reason: shouldWarp ? 'quad_detected' : 'bbox_detected',
    areaRatio: bboxAreaRatio,
    contrastDelta: actualContrast,
  };
}

/**
 * Solves an 8x8 linear system (Gaussian elimination with partial pivoting)
 * to compute a projective homography mapping `src` -> `dst`.
 */
export function computeHomography(src: [Point2D, Point2D, Point2D, Point2D], dst: [Point2D, Point2D, Point2D, Point2D]): number[] | null {
  const A: number[][] = [];
  const b: number[] = [];

  for (let i = 0; i < 4; i++) {
    const { x, y } = src[i];
    const { x: u, y: v } = dst[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]);
    b.push(u);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y]);
    b.push(v);
  }

  const n = 8;
  for (let col = 0; col < n; col++) {
    let pivotRow = col;
    for (let row = col + 1; row < n; row++) {
      if (Math.abs(A[row][col]) > Math.abs(A[pivotRow][col])) {
        pivotRow = row;
      }
    }
    if (Math.abs(A[pivotRow][col]) < 1e-10) {
      return null;
    }
    [A[col], A[pivotRow]] = [A[pivotRow], A[col]];
    [b[col], b[pivotRow]] = [b[pivotRow], b[col]];

    const pivot = A[col][col];
    for (let j = col; j < n; j++) A[col][j] /= pivot;
    b[col] /= pivot;

    for (let row = 0; row < n; row++) {
      if (row === col) continue;
      const factor = A[row][col];
      for (let j = col; j < n; j++) {
        A[row][j] -= factor * A[col][j];
      }
      b[row] -= factor * b[col];
    }
  }

  return [...b, 1];
}

/**
 * Applies projective perspective unwarp from `quad` into a flat upright rectangle
 * using bilinear interpolation for crisp thermal receipt text.
 */
export function warpPerspectiveRGBA(
  srcRgba: Uint8ClampedArray | Uint8Array,
  srcWidth: number,
  srcHeight: number,
  quad: Quad2D,
  maxLongestEdge: number = DEFAULT_MAX_LONGEST_EDGE
): { rgba: Uint8ClampedArray; width: number; height: number } | null {
  const topW = dist(quad.topLeft, quad.topRight);
  const botW = dist(quad.bottomLeft, quad.bottomRight);
  const leftH = dist(quad.topLeft, quad.bottomLeft);
  const rightH = dist(quad.topRight, quad.bottomRight);

  const estW = Math.max(16, Math.round((topW + botW) / 2));
  const estH = Math.max(16, Math.round((leftH + rightH) / 2));
  const scaled = scaleToLongestEdge(estW, estH, maxLongestEdge);
  const dstW = scaled.width;
  const dstH = scaled.height;

  // Map destination corners -> source corners for inverse sampling (no holes).
  const H = computeHomography(
    [
      { x: 0, y: 0 },
      { x: dstW - 1, y: 0 },
      { x: dstW - 1, y: dstH - 1 },
      { x: 0, y: dstH - 1 },
    ],
    [quad.topLeft, quad.topRight, quad.bottomRight, quad.bottomLeft]
  );

  if (!H) return null;

  const out = new Uint8ClampedArray(dstW * dstH * 4);
  for (let y = 0; y < dstH; y++) {
    for (let x = 0; x < dstW; x++) {
      const denom = H[6] * x + H[7] * y + H[8];
      if (Math.abs(denom) < 1e-8) continue;
      const sx = (H[0] * x + H[1] * y + H[2]) / denom;
      const sy = (H[3] * x + H[4] * y + H[5]) / denom;

      const x0 = Math.max(0, Math.min(srcWidth - 1, Math.floor(sx)));
      const y0 = Math.max(0, Math.min(srcHeight - 1, Math.floor(sy)));
      const x1 = Math.min(srcWidth - 1, x0 + 1);
      const y1 = Math.min(srcHeight - 1, y0 + 1);
      const fx = Math.max(0, Math.min(1, sx - x0));
      const fy = Math.max(0, Math.min(1, sy - y0));

      const i00 = (y0 * srcWidth + x0) * 4;
      const i10 = (y0 * srcWidth + x1) * 4;
      const i01 = (y1 * srcWidth + x0) * 4;
      const i11 = (y1 * srcWidth + x1) * 4;
      const dIdx = (y * dstW + x) * 4;

      const w00 = (1 - fx) * (1 - fy);
      const w10 = fx * (1 - fy);
      const w01 = (1 - fx) * fy;
      const w11 = fx * fy;

      out[dIdx] = Math.round(
        srcRgba[i00] * w00 + srcRgba[i10] * w10 + srcRgba[i01] * w01 + srcRgba[i11] * w11
      );
      out[dIdx + 1] = Math.round(
        srcRgba[i00 + 1] * w00 + srcRgba[i10 + 1] * w10 + srcRgba[i01 + 1] * w01 + srcRgba[i11 + 1] * w11
      );
      out[dIdx + 2] = Math.round(
        srcRgba[i00 + 2] * w00 + srcRgba[i10 + 2] * w10 + srcRgba[i01 + 2] * w01 + srcRgba[i11 + 2] * w11
      );
      out[dIdx + 3] = 255;
    }
  }

  return { rgba: out, width: dstW, height: dstH };
}

/**
 * Gentle, non-destructive lighting/contrast cleanup for faint thermal ink.
 * Uses percentile linear stretching clamped tightly so clean photos stay natural
 * and receipts never turn into harsh unreadable binarized noise.
 */
export function applySafeSubtleContrastRGBA(
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number
): void {
  const totalPixels = width * height;
  if (totalPixels < 64) return;

  const stride = Math.max(1, Math.floor(totalPixels / 8000));
  const hist = new Uint32Array(256);
  let sampled = 0;

  for (let i = 0; i < totalPixels; i += stride) {
    const idx = i * 4;
    const lum = Math.min(255, Math.max(0, Math.round(0.299 * rgba[idx] + 0.587 * rgba[idx + 1] + 0.114 * rgba[idx + 2])));
    hist[lum]++;
    sampled++;
  }

  const p2Target = sampled * 0.02;
  const p98Target = sampled * 0.98;
  let acc = 0;
  let low = 0;
  let high = 255;
  let foundLow = false;

  for (let v = 0; v < 256; v++) {
    acc += hist[v];
    if (!foundLow && acc >= p2Target) {
      low = v;
      foundLow = true;
    }
    if (acc >= p98Target) {
      high = v;
      break;
    }
  }

  // Only apply a subtle stretch when dynamic range is visibly compressed (faint/dim lighting).
  const range = high - low;
  if (range < 45 || range > 215) return;

  // Blend 35% toward stretched output so ink darkens gently and paper brightens naturally.
  const blend = 0.35;
  const invRange = 255 / range;
  const lut = new Uint8Array(256);
  for (let v = 0; v < 256; v++) {
    const stretched = Math.max(0, Math.min(255, (v - low) * invRange));
    lut[v] = Math.round(v * (1 - blend) + stretched * blend);
  }

  for (let i = 0; i < totalPixels * 4; i += 4) {
    rgba[i] = lut[rgba[i]];
    rgba[i + 1] = lut[rgba[i + 1]];
    rgba[i + 2] = lut[rgba[i + 2]];
  }
}
