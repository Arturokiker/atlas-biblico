import { crearSlug, normalizar } from './search.js';
import { deleteMapRecord, resolveMapImageUrl, saveMap } from './firebase.js';
import { saveLocalMapImage } from './localImages.js';

function escapeHtml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function normLabel(s) {
  return String(s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]/g, '');
}

function getBox(c) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of c || []) {
    if (p[0] < minX) minX = p[0];
    if (p[0] > maxX) maxX = p[0];
    if (p[1] < minY) minY = p[1];
    if (p[1] > maxY) maxY = p[1];
  }
  const w = Math.max(1, maxX - minX);
  const h = Math.max(1, maxY - minY);
  return { minX, minY, maxX, maxY, w, h, cx: (minX + maxX) / 2, cy: (minY + maxY) / 2 };
}

function getIoU(a, b) {
  const ix0 = Math.max(a.minX, b.minX);
  const iy0 = Math.max(a.minY, b.minY);
  const ix1 = Math.min(a.maxX, b.maxX);
  const iy1 = Math.min(a.maxY, b.maxY);
  const inter = Math.max(0, ix1 - ix0) * Math.max(0, iy1 - iy0);
  if (inter <= 0) return 0;
  const union = a.w * a.h + b.w * b.h - inter;
  return union > 0 ? inter / union : 0;
}

function getContainment(a, b) {
  const ix0 = Math.max(a.minX, b.minX);
  const iy0 = Math.max(a.minY, b.minY);
  const ix1 = Math.min(a.maxX, b.maxX);
  const iy1 = Math.min(a.maxY, b.maxY);
  const inter = Math.max(0, ix1 - ix0) * Math.max(0, iy1 - iy0);
  if (inter <= 0) return 0;
  const minArea = Math.min(a.w * a.h, b.w * b.h);
  return minArea > 0 ? inter / minArea : 0;
}

function clampCrop(natW, natH, crop = {}) {
  const w = Math.max(20, Math.round(Number(natW) || 20));
  const h = Math.max(20, Math.round(Number(natH) || 20));
  const left = Math.max(0, Math.min(w - 20, Math.round(Number(crop.left) || 0)));
  const top = Math.max(0, Math.min(h - 20, Math.round(Number(crop.top) || 0)));
  const right = Math.max(0, Math.min(w - left - 20, Math.round(Number(crop.right) || 0)));
  const bottom = Math.max(0, Math.min(h - top - 20, Math.round(Number(crop.bottom) || 0)));
  return {
    sx: left,
    sy: top,
    sw: Math.max(20, w - left - right),
    sh: Math.max(20, h - top - bottom),
    natW: w,
    natH: h,
    croppedLeft: left > 0,
    croppedTop: top > 0,
    croppedRight: right > 0,
    croppedBottom: bottom > 0
  };
}

function median(values) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * Calcula la geometría exacta de unión de 2–8 partes (tira vertical, horizontal o cuadrícula 2×2).
 * Función pura (sin DOM) reutilizable para vista previa, renderizado final y pruebas unitarias.
 */
export function computeStitchLayout(parts, options = {}) {
  const list = Array.isArray(parts) ? parts : [];
  if (list.length === 0) {
    return { outW: 0, outH: 0, finalScale: 1, placements: [], seamLines: [] };
  }

  const layout =
    options.layout === 'horizontal' || options.layout === 'grid2x2' ? options.layout : 'vertical';
  const equalize = options.equalize !== false;
  const seams = Array.isArray(options.seams) ? options.seams : [];
  const maxDim = Math.max(512, Number(options.maxDim) || 8192);
  const maxPixels = Math.max(500_000, Number(options.maxPixels) || 18_000_000);

  const cropped = list.map((p) => clampCrop(p.natW, p.natH, p.crop));
  const raw = [];
  const rawSeams = [];

  if (layout === 'grid2x2' && cropped.length >= 4) {
    const c0 = cropped[0];
    const c1 = cropped[1];
    const c2 = cropped[2];
    const c3 = cropped[3];
    const seamTop = seams[0] || { overlap: 0, offset: 0 };
    const seamBot = seams[1] || { overlap: 0, offset: 0 };
    const seamMid = seams[2] || { overlap: 0, offset: 0 };

    const s0 = 1;
    const dw0 = c0.sw * s0;
    const dh0 = c0.sh * s0;
    const s1 = equalize ? dh0 / c1.sh : 1;
    const dw1 = c1.sw * s1;
    const dh1 = c1.sh * s1;

    const topOv = Number(seamTop.overlap) || 0;
    const topOff = Number(seamTop.offset) || 0;
    const x0 = 0;
    const y0 = 0;
    const x1 = dw0 - topOv;
    const y1 = topOff;

    const row0MinX = Math.min(x0, x1);
    const row0MaxX = Math.max(x0 + dw0, x1 + dw1);
    const row0MaxY = Math.max(y0 + dh0, y1 + dh1);
    const row0W = Math.max(1, row0MaxX - row0MinX);

    const botOv = Number(seamBot.overlap) || 0;
    const botOff = Number(seamBot.offset) || 0;
    const midOv = Number(seamMid.overlap) || 0;
    const midOff = Number(seamMid.offset) || 0;

    let s2 = 1;
    let s3 = equalize ? c2.sh / c3.sh : 1;
    const dw2p = c2.sw * s2;
    const dw3p = c3.sw * s3;
    const pMinX = Math.min(0, dw2p - botOv);
    const pMaxX = Math.max(dw2p, dw2p - botOv + dw3p);
    const row1Wp = Math.max(1, pMaxX - pMinX);

    const rowScale = equalize ? row0W / row1Wp : 1;
    s2 *= rowScale;
    s3 *= rowScale;

    const dw2 = c2.sw * s2;
    const dh2 = c2.sh * s2;
    const dw3 = c3.sw * s3;
    const dh3 = c3.sh * s3;

    const x2 = row0MinX + midOff - pMinX * rowScale;
    const y2 = row0MaxY - midOv;
    const x3 = x2 + dw2 - botOv * rowScale;
    const y3 = y2 + botOff * rowScale;

    raw.push(
      { ...c0, rawX: x0, rawY: y0, dw: dw0, dh: dh0, partScale: s0 },
      { ...c1, rawX: x1, rawY: y1, dw: dw1, dh: dh1, partScale: s1 },
      { ...c2, rawX: x2, rawY: y2, dw: dw2, dh: dh2, partScale: s2 },
      { ...c3, rawX: x3, rawY: y3, dw: dw3, dh: dh3, partScale: s3 }
    );
    rawSeams.push(
      { axis: 'vertical-line', pos: x1, start: Math.min(y0, y1), end: Math.max(y0 + dh0, y1 + dh1) },
      { axis: 'vertical-line', pos: x3, start: Math.min(y2, y3), end: Math.max(y2 + dh2, y3 + dh3) },
      { axis: 'horizontal-line', pos: y2, start: Math.min(row0MinX, x2), end: Math.max(row0MaxX, x3 + dw3) }
    );
  } else if (layout === 'horizontal') {
    const targetH = equalize ? Math.max(...cropped.map((c) => c.sh)) : 0;
    for (let i = 0; i < cropped.length; i++) {
      const c = cropped[i];
      const partScale = equalize ? targetH / c.sh : 1;
      const dw = c.sw * partScale;
      const dh = c.sh * partScale;
      if (i === 0) {
        raw.push({ ...c, rawX: 0, rawY: 0, dw, dh, partScale });
      } else {
        const prev = raw[i - 1];
        const seam = seams[i - 1] || { overlap: 0, offset: 0 };
        const ov = Number(seam.overlap) || 0;
        const off = Number(seam.offset) || 0;
        const rawX = prev.rawX + prev.dw - ov;
        const rawY = prev.rawY + off;
        raw.push({ ...c, rawX, rawY, dw, dh, partScale });
        rawSeams.push({
          axis: 'vertical-line',
          pos: rawX,
          start: Math.min(prev.rawY, rawY),
          end: Math.max(prev.rawY + prev.dh, rawY + dh)
        });
      }
    }
  } else {
    const targetW = equalize ? Math.max(...cropped.map((c) => c.sw)) : 0;
    for (let i = 0; i < cropped.length; i++) {
      const c = cropped[i];
      const partScale = equalize ? targetW / c.sw : 1;
      const dw = c.sw * partScale;
      const dh = c.sh * partScale;
      if (i === 0) {
        raw.push({ ...c, rawX: 0, rawY: 0, dw, dh, partScale });
      } else {
        const prev = raw[i - 1];
        const seam = seams[i - 1] || { overlap: 0, offset: 0 };
        const ov = Number(seam.overlap) || 0;
        const off = Number(seam.offset) || 0;
        const rawX = prev.rawX + off;
        const rawY = prev.rawY + prev.dh - ov;
        raw.push({ ...c, rawX, rawY, dw, dh, partScale });
        rawSeams.push({
          axis: 'horizontal-line',
          pos: rawY,
          start: Math.min(prev.rawX, rawX),
          end: Math.max(prev.rawX + prev.dw, rawX + dw)
        });
      }
    }
  }

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const r of raw) {
    if (r.rawX < minX) minX = r.rawX;
    if (r.rawY < minY) minY = r.rawY;
    if (r.rawX + r.dw > maxX) maxX = r.rawX + r.dw;
    if (r.rawY + r.dh > maxY) maxY = r.rawY + r.dh;
  }

  const unclampedW = Math.max(1, maxX - minX);
  const unclampedH = Math.max(1, maxY - minY);
  const finalScale = Math.min(
    1,
    maxDim / Math.max(unclampedW, unclampedH),
    Math.sqrt(maxPixels / Math.max(1, unclampedW * unclampedH))
  );

  const outW = Math.max(1, Math.round(unclampedW * finalScale));
  const outH = Math.max(1, Math.round(unclampedH * finalScale));

  const placements = raw.map((r) => ({
    sx: r.sx,
    sy: r.sy,
    sw: r.sw,
    sh: r.sh,
    dx: (r.rawX - minX) * finalScale,
    dy: (r.rawY - minY) * finalScale,
    dw: r.dw * finalScale,
    dh: r.dh * finalScale,
    totalScaleX: r.partScale * finalScale,
    totalScaleY: r.partScale * finalScale,
    natW: r.natW,
    natH: r.natH,
    croppedLeft: r.croppedLeft,
    croppedTop: r.croppedTop,
    croppedRight: r.croppedRight,
    croppedBottom: r.croppedBottom
  }));

  const seamLines = rawSeams.map((s) =>
    s.axis === 'horizontal-line'
      ? {
          axis: 'horizontal-line',
          pos: (s.pos - minY) * finalScale,
          start: (s.start - minX) * finalScale,
          end: (s.end - minX) * finalScale
        }
      : {
          axis: 'vertical-line',
          pos: (s.pos - minX) * finalScale,
          start: (s.start - minY) * finalScale,
          end: (s.end - minY) * finalScale
        }
  );

  return { outW, outH, finalScale, placements, seamLines };
}

/**
 * Traslada y deduplica todas las etiquetas de las partes al espacio de coordenadas del mapa unido.
 */
export function mergeStitchedLabels(parts, layoutResult) {
  const outW = layoutResult?.outW || 1;
  const outH = layoutResult?.outH || 1;
  const placements = layoutResult?.placements || [];
  const candidates = [];

  for (let i = 0; i < parts.length && i < placements.length; i++) {
    const part = parts[i];
    const p = placements[i];
    const data = Array.isArray(part?.data) ? part.data : [];
    const natW = Number(part?.natW) || p.natW || 1;
    const natH = Number(part?.natH) || p.natH || 1;
    const refW = Number(part?.refW) || natW;
    const refH = Number(part?.refH) || natH;
    const inScaleX = natW / Math.max(1, refW);
    const inScaleY = natH / Math.max(1, refH);

    // Determinar qué bordes de esta parte son internos (comparten unión con otra parte) o recortados
    const hasLeftEdge = p.croppedLeft || p.dx > 2;
    const hasRightEdge = p.croppedRight || p.dx + p.dw < outW - 2;
    const hasTopEdge = p.croppedTop || p.dy > 2;
    const hasBottomEdge = p.croppedBottom || p.dy + p.dh < outH - 2;

    for (const lbl of data) {
      if (!lbl || !lbl.t || !Array.isArray(lbl.c) || lbl.c.length < 3) continue;
      const nativePts = lbl.c.map((pt) => [Number(pt[0]) * inScaleX, Number(pt[1]) * inScaleY]);
      const nBox = getBox(nativePts);
      if (
        nBox.cx < p.sx - 4 ||
        nBox.cx > p.sx + p.sw + 4 ||
        nBox.cy < p.sy - 4 ||
        nBox.cy > p.sy + p.sh + 4
      ) {
        continue;
      }

      const mapped = nativePts.map(([nx, ny]) => [
        Math.max(0, Math.min(outW, Math.round((nx - p.sx) * p.totalScaleX + p.dx))),
        Math.max(0, Math.min(outH, Math.round((ny - p.sy) * p.totalScaleY + p.dy)))
      ]);
      const box = getBox(mapped);
      if (box.w < 2 || box.h < 2) continue;

      const margins = [];
      if (hasLeftEdge) margins.push(box.minX - p.dx);
      if (hasRightEdge) margins.push(p.dx + p.dw - box.maxX);
      if (hasTopEdge) margins.push(box.minY - p.dy);
      if (hasBottomEdge) margins.push(p.dy + p.dh - box.maxY);
      const edgeMargin = margins.length > 0 ? Math.max(0, Math.round(Math.min(...margins))) : 9999;

      const t = String(lbl.t).trim();
      const norm = normLabel(t);
      if (!norm) continue;

      candidates.push({
        t,
        c: mapped,
        type: lbl.type === 'rect' ? 'rect' : 'poly',
        manual: Boolean(lbl.manual),
        edgeMargin,
        box,
        norm
      });
    }
  }

  candidates.sort((a, b) => {
    const aClip = a.edgeMargin < 10 ? 1 : 0;
    const bClip = b.edgeMargin < 10 ? 1 : 0;
    if (aClip !== bClip) return aClip - bClip;
    if (a.manual !== b.manual) return a.manual ? -1 : 1;
    if (Math.abs(b.edgeMargin - a.edgeMargin) > 8) return b.edgeMargin - a.edgeMargin;
    return b.norm.length - a.norm.length;
  });

  const sameTextDist = Math.max(36, outW * 0.038);
  const kept = [];
  for (const cand of candidates) {
    let isDup = false;
    for (const ex of kept) {
      const iou = getIoU(cand.box, ex.box);
      const cont = getContainment(cand.box, ex.box);
      const dist = Math.hypot(cand.box.cx - ex.box.cx, cand.box.cy - ex.box.cy);
      const isExact = cand.norm === ex.norm;
      const isSubstr =
        !isExact &&
        Math.min(cand.norm.length, ex.norm.length) >= 3 &&
        (cand.norm.includes(ex.norm) || ex.norm.includes(cand.norm));

      if (isExact && (dist < sameTextDist || iou >= 0.15 || cont >= 0.35)) {
        isDup = true;
        break;
      }
      if (isSubstr && (iou >= 0.22 || cont >= 0.55)) {
        isDup = true;
        break;
      }
      if (iou >= 0.45 && cont >= 0.7 && Math.abs(cand.box.cy - ex.box.cy) < 10) {
        isDup = true;
        break;
      }
    }
    if (!isDup) kept.push(cand);
  }

  return kept.map(({ t, c, type, manual }) => ({ t, c, type, manual }));
}

/**
 * Estima el solapamiento y desfase lateral entre dos partes consecutivas usando etiquetas compartidas.
 */
export function estimateSeamFromSharedLabels(partA, partB, axis = 'vertical', opts = {}) {
  const cA = clampCrop(partA.natW, partA.natH, partA.crop);
  const cB = clampCrop(partB.natW, partB.natH, partB.crop);
  const scaleA = Number(opts.scaleA) > 0 ? Number(opts.scaleA) : 1;
  const scaleB = Number(opts.scaleB) > 0 ? Number(opts.scaleB) : 1;

  const dwA = cA.sw * scaleA;
  const dhA = cA.sh * scaleA;
  const dwB = cB.sw * scaleB;
  const dhB = cB.sh * scaleB;

  const refAX = cA.natW / Math.max(1, Number(partA.refW) || cA.natW);
  const refAY = cA.natH / Math.max(1, Number(partA.refH) || cA.natH);
  const refBX = cB.natW / Math.max(1, Number(partB.refW) || cB.natW);
  const refBY = cB.natH / Math.max(1, Number(partB.refH) || cB.natH);

  const zoneA = new Map();
  for (const lbl of partA.data || []) {
    const key = normalizar(lbl?.t || '');
    if (!key || key.length < 2) continue;
    const b = getBox((lbl.c || []).map((pt) => [pt[0] * refAX, pt[1] * refAY]));
    const inZone =
      axis === 'horizontal'
        ? b.cx >= cA.sx + cA.sw * 0.65 && b.cx <= cA.sx + cA.sw && b.cy >= cA.sy && b.cy <= cA.sy + cA.sh
        : b.cy >= cA.sy + cA.sh * 0.65 && b.cy <= cA.sy + cA.sh && b.cx >= cA.sx && b.cx <= cA.sx + cA.sw;
    if (!inZone) continue;
    if (!zoneA.has(key)) zoneA.set(key, []);
    zoneA.get(key).push({
      t: lbl.t,
      x: (b.cx - cA.sx) * scaleA,
      y: (b.cy - cA.sy) * scaleA
    });
  }

  const maxOv = axis === 'horizontal' ? Math.min(dwA, dwB) * 0.45 : Math.min(dhA, dhB) * 0.45;
  const maxOff = axis === 'horizontal' ? Math.max(dhA, dhB) * 0.25 : Math.max(dwA, dwB) * 0.25;

  const overlaps = [];
  const offsets = [];
  const matchedNames = [];

  for (const lbl of partB.data || []) {
    const key = normalizar(lbl?.t || '');
    if (!key || !zoneA.has(key)) continue;
    const listA = zoneA.get(key);
    // Evitar ambigüedad si hay múltiples etiquetas con el mismo nombre en la franja
    if (listA.length !== 1) continue;
    const a = listA[0];
    const bBox = getBox((lbl.c || []).map((pt) => [pt[0] * refBX, pt[1] * refBY]));
    const inZoneB =
      axis === 'horizontal'
        ? bBox.cx >= cB.sx && bBox.cx <= cB.sx + cB.sw * 0.35 && bBox.cy >= cB.sy && bBox.cy <= cB.sy + cB.sh
        : bBox.cy >= cB.sy && bBox.cy <= cB.sy + cB.sh * 0.35 && bBox.cx >= cB.sx && bBox.cx <= cB.sx + cB.sw;
    if (!inZoneB) continue;

    const bx = (bBox.cx - cB.sx) * scaleB;
    const by = (bBox.cy - cB.sy) * scaleB;
    const ov = axis === 'horizontal' ? dwA + bx - a.x : dhA + by - a.y;
    const off = axis === 'horizontal' ? a.y - by : a.x - bx;
    if (ov >= 0 && ov <= maxOv && Math.abs(off) <= maxOff) {
      overlaps.push(ov);
      offsets.push(off);
      matchedNames.push(a.t);
    }
  }

  if (overlaps.length === 0) return null;
  return {
    overlap: Math.round(median(overlaps)),
    offset: Math.round(median(offsets)),
    matchedNames: [...new Set(matchedNames)]
  };
}

function getGrayscaleStrip(img, sx, sy, sw, sh, outW, outH) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(outW));
  canvas.height = Math.max(1, Math.round(outH));
  const ctx = canvas.getContext('2d');
  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
  const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
  const gray = new Float32Array(canvas.width * canvas.height);
  for (let i = 0; i < gray.length; i++) {
    const k = i * 4;
    gray[i] = 0.299 * data[k] + 0.587 * data[k + 1] + 0.114 * data[k + 2];
  }
  return { gray, w: canvas.width, h: canvas.height };
}

/**
 * Fallback de auto-alineación por correlación de franjas de píxeles (NCC)
 * cuando las partes todavía no comparten nombres en la zona de solapamiento.
 */
function estimateSeamByPixels(imgA, cropA, imgB, cropB, axis = 'vertical', scaleA = 1, scaleB = 1) {
  const cA = clampCrop(imgA.naturalWidth, imgA.naturalHeight, cropA);
  const cB = clampCrop(imgB.naturalWidth, imgB.naturalHeight, cropB);
  const dwA = cA.sw * scaleA;
  const dhA = cA.sh * scaleA;
  const dwB = cB.sw * scaleB;
  const dhB = cB.sh * scaleB;

  const isHoriz = axis === 'horizontal';
  const maxDim = 220;

  if (!isHoriz) {
    const stripRatio = 0.32;
    const stripH_eq = Math.min(dhA, dhB) * stripRatio;
    const srcStripHA = stripH_eq / scaleA;
    const srcStripHB = stripH_eq / scaleB;
    const targetW = Math.min(maxDim, Math.max(80, Math.round(Math.min(dwA, dwB))));
    const ratio = targetW / Math.max(1, dwA);
    const stripH = Math.max(24, Math.round(stripH_eq * ratio));
    const stripA = getGrayscaleStrip(imgA, cA.sx, cA.sy + cA.sh - srcStripHA, cA.sw, srcStripHA, targetW, stripH);
    const stripB = getGrayscaleStrip(imgB, cB.sx, cB.sy, cB.sw, srcStripHB, Math.round(dwB * ratio), stripH);

    const ncc = (ovPx, offPx) => {
      const yStartA = stripA.h - ovPx;
      const xMin = Math.max(0, offPx);
      const xMax = Math.min(stripA.w, stripB.w + offPx);
      const w = xMax - xMin;
      if (w < Math.min(stripA.w, stripB.w) * 0.55 || ovPx < 8) return -1;
      let sumA = 0;
      let sumB = 0;
      let count = 0;
      for (let r = 0; r < ovPx; r += 2) {
        const ra = (yStartA + r) * stripA.w;
        const rb = r * stripB.w;
        for (let x = xMin; x < xMax; x += 2) {
          sumA += stripA.gray[ra + x];
          sumB += stripB.gray[rb + (x - offPx)];
          count++;
        }
      }
      if (count < 40) return -1;
      const meanA = sumA / count;
      const meanB = sumB / count;
      let num = 0;
      let denA = 0;
      let denB = 0;
      for (let r = 0; r < ovPx; r += 2) {
        const ra = (yStartA + r) * stripA.w;
        const rb = r * stripB.w;
        for (let x = xMin; x < xMax; x += 2) {
          const da = stripA.gray[ra + x] - meanA;
          const db = stripB.gray[rb + (x - offPx)] - meanB;
          num += da * db;
          denA += da * da;
          denB += db * db;
        }
      }
      const den = Math.sqrt(denA * denB);
      return den > 1e-3 ? num / den : -1;
    };

    let best = { ov: 0, off: 0, score: -1 };
    const maxOffPx = 16;
    for (let ov = 10; ov <= stripH; ov += 3) {
      for (let off = -maxOffPx; off <= maxOffPx; off += 3) {
        const sc = ncc(ov, off);
        if (sc > best.score) best = { ov, off, score: sc };
      }
    }
    const cOv = best.ov;
    const cOff = best.off;
    for (let ov = Math.max(8, cOv - 3); ov <= Math.min(stripH, cOv + 3); ov++) {
      for (let off = Math.max(-maxOffPx, cOff - 3); off <= Math.min(maxOffPx, cOff + 3); off++) {
        const sc = ncc(ov, off);
        if (sc > best.score) best = { ov, off, score: sc };
      }
    }
    if (best.score < 0.35) return null;
    return {
      overlap: Math.round(best.ov / ratio),
      offset: Math.round(best.off / ratio),
      score: best.score
    };
  }

  // Eje horizontal
  const stripRatio = 0.32;
  const stripW_eq = Math.min(dwA, dwB) * stripRatio;
  const srcStripWA = stripW_eq / scaleA;
  const srcStripWB = stripW_eq / scaleB;
  const targetH = Math.min(maxDim, Math.max(80, Math.round(Math.min(dhA, dhB))));
  const ratio = targetH / Math.max(1, dhA);
  const stripW = Math.max(24, Math.round(stripW_eq * ratio));
  const stripA = getGrayscaleStrip(imgA, cA.sx + cA.sw - srcStripWA, cA.sy, srcStripWA, cA.sh, stripW, targetH);
  const stripB = getGrayscaleStrip(imgB, cB.sx, cB.sy, srcStripWB, cB.sh, stripW, Math.round(dhB * ratio));

  const nccH = (ovPx, offPx) => {
    const xStartA = stripA.w - ovPx;
    const yMin = Math.max(0, offPx);
    const yMax = Math.min(stripA.h, stripB.h + offPx);
    const h = yMax - yMin;
    if (h < Math.min(stripA.h, stripB.h) * 0.55 || ovPx < 8) return -1;
    let sumA = 0;
    let sumB = 0;
    let count = 0;
    for (let y = yMin; y < yMax; y += 2) {
      const ra = y * stripA.w;
      const rb = (y - offPx) * stripB.w;
      for (let c = 0; c < ovPx; c += 2) {
        sumA += stripA.gray[ra + xStartA + c];
        sumB += stripB.gray[rb + c];
        count++;
      }
    }
    if (count < 40) return -1;
    const meanA = sumA / count;
    const meanB = sumB / count;
    let num = 0;
    let denA = 0;
    let denB = 0;
    for (let y = yMin; y < yMax; y += 2) {
      const ra = y * stripA.w;
      const rb = (y - offPx) * stripB.w;
      for (let c = 0; c < ovPx; c += 2) {
        const da = stripA.gray[ra + xStartA + c] - meanA;
        const db = stripB.gray[rb + c] - meanB;
        num += da * db;
        denA += da * da;
        denB += db * db;
      }
    }
    const den = Math.sqrt(denA * denB);
    return den > 1e-3 ? num / den : -1;
  };

  let best = { ov: 0, off: 0, score: -1 };
  const maxOffPx = 16;
  for (let ov = 10; ov <= stripW; ov += 3) {
    for (let off = -maxOffPx; off <= maxOffPx; off += 3) {
      const sc = nccH(ov, off);
      if (sc > best.score) best = { ov, off, score: sc };
    }
  }
  const cOv = best.ov;
  const cOff = best.off;
  for (let ov = Math.max(8, cOv - 3); ov <= Math.min(stripW, cOv + 3); ov++) {
    for (let off = Math.max(-maxOffPx, cOff - 3); off <= Math.min(maxOffPx, cOff + 3); off++) {
      const sc = nccH(ov, off);
      if (sc > best.score) best = { ov, off, score: sc };
    }
  }
  if (best.score < 0.35) return null;
  return {
    overlap: Math.round(best.ov / ratio),
    offset: Math.round(best.off / ratio),
    score: best.score
  };
}

function loadImgFromUrl(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('No se pudo cargar la imagen local'));
    img.src = url;
  });
}

function canvasToJpegBlob(canvas, quality = 0.9) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error('No se pudo generar la imagen unida'));
      },
      'image/jpeg',
      quality
    );
  });
}

export function createStitcher(container, { getMaps, getUser, toast, onMapSaved, onOpenLocalImages }) {
  const state = {
    layout: 'vertical',
    equalize: true,
    ghostSeams: true,
    showLabels: true,
    deleteSources: false,
    title: '',
    category: 'Geografía',
    parts: [],
    seams: [],
    view: { scale: 0.3, x: 24, y: 24 },
    isDragging: false,
    dragStart: { x: 0, y: 0 },
    pinchStartDist: null,
    pinchStartScale: 1,
    isSaving: false,
    openCropIdx: -1
  };

  const loadedCache = new Map(); // mapId -> { img, natW, natH, url }

  container.innerHTML = `
    <div class="stitch-view">
      <aside class="stitch-controls">
        <div class="stitch-head">
          <h2>Unir mapas</h2>
          <p>Junta de 2 a 8 partes escaneadas (ej. las 4 páginas de <em>Perspicacia</em>) en un solo mapa continuo. Todo se procesa localmente (0 MB en la nube).</p>
        </div>

        <div class="stitch-scroll">
          <div class="stitch-section">
            <label class="stitch-label">Disposición</label>
            <div class="seg-group" id="st-layout-group">
              <button type="button" class="seg-btn active" data-layout="vertical">↕ Vertical</button>
              <button type="button" class="seg-btn" data-layout="grid2x2">⊞ 2×2</button>
              <button type="button" class="seg-btn" data-layout="horizontal">↔ Horizontal</button>
            </div>
          </div>

          <div class="stitch-section">
            <div class="stitch-section-row">
              <label class="stitch-label">Partes a unir</label>
              <button type="button" class="btn-secondary stitch-sm-btn" id="st-btn-add">+ Agregar parte</button>
            </div>
            <div id="st-parts-list" class="stitch-parts-list"></div>
          </div>

          <div class="stitch-section" id="st-seams-section" style="display:none;">
            <label class="stitch-label">Alineación de uniones</label>
            <div id="st-seams-list" class="stitch-seams-list"></div>
          </div>

          <div class="stitch-section">
            <label class="stitch-label">Opciones de vista y unión</label>
            <label class="stitch-check"><input type="checkbox" id="st-chk-equalize" checked> Igualar anchos/altos automáticamente</label>
            <label class="stitch-check"><input type="checkbox" id="st-chk-ghost" checked> Semitransparencia en uniones (50%)</label>
            <label class="stitch-check"><input type="checkbox" id="st-chk-labels" checked> Mostrar etiquetas sincronizadas</label>
          </div>

          <div class="stitch-section">
            <div class="form-field">
              <label for="st-title">Título del mapa unido</label>
              <input type="text" id="st-title" placeholder="Ej: Mapa detallado de Perspicacia (completo)">
            </div>
            <div class="form-field">
              <label for="st-category">Categoría / Época</label>
              <select id="st-category">
                <option value="Geografía">Geografía</option>
                <option value="General">General</option>
                <option value="Patriarcas">Patriarcas</option>
                <option value="Éxodo">Éxodo</option>
                <option value="Conquista">Conquista</option>
                <option value="Jueces">Jueces</option>
                <option value="Monarquía">Monarquía</option>
                <option value="Exilio">Exilio y regreso</option>
                <option value="Nuevo Testamento">Nuevo Testamento</option>
              </select>
            </div>
            <label class="stitch-check" style="margin-bottom:10px;">
              <input type="checkbox" id="st-chk-delete-src">
              Eliminar las partes sueltas al terminar
            </label>
            <div class="stitch-save-actions">
              <button type="button" class="btn-primary" id="st-btn-save" style="flex:1;">Unir y guardar mapa</button>
              <button type="button" class="btn-secondary" id="st-btn-download" title="Descargar imagen JPEG ya armada">↓ Imagen</button>
            </div>
          </div>
        </div>
      </aside>

      <section class="stitch-preview-stage">
        <div class="stage-toolbar">
          <div class="stage-title-group">
            <h2 class="stage-title" id="st-preview-title">Vista previa de unión</h2>
          </div>
          <div class="stage-controls">
            <span class="local-pill" id="st-stats-pill">Selecciona al menos 2 mapas</span>
            <button type="button" class="btn-icon" id="st-btn-zoom-out" title="Alejar">−</button>
            <button type="button" class="btn-icon" id="st-btn-zoom-in" title="Acercar">+</button>
            <button type="button" class="btn-icon" id="st-btn-fit" title="Ajustar al área visible">⊡</button>
          </div>
        </div>

        <div class="canvas-viewport" id="st-viewport">
          <div class="empty-stage" id="st-empty">
            <div style="font-size:2rem;opacity:0.65;">⊞</div>
            <div style="font-family:var(--font-serif);font-size:1.45rem;">Une varios pantallazos en un solo mapa</div>
            <div style="font-size:0.86rem;max-width:360px;opacity:0.8;">
              Elige las partes escaneadas en la columna izquierda, recorta márgenes si traen encabezados o números de página, y alinea cada unión con precisión.
            </div>
          </div>
          <div class="canvas-world" id="st-world" style="display:none;">
            <div class="stitch-canvas-wrap" id="st-canvas-wrap">
              <canvas id="st-preview-canvas"></canvas>
              <svg id="st-overlay-svg"></svg>
              <div class="labels-layer" id="st-labels-layer"></div>
            </div>
          </div>
          <div class="zoom-badge" id="st-zoom-badge" style="display:none;">100%</div>
        </div>
      </section>
    </div>
  `;

  const layoutGroup = container.querySelector('#st-layout-group');
  const btnAdd = container.querySelector('#st-btn-add');
  const partsListEl = container.querySelector('#st-parts-list');
  const seamsSection = container.querySelector('#st-seams-section');
  const seamsListEl = container.querySelector('#st-seams-list');
  const chkEqualize = container.querySelector('#st-chk-equalize');
  const chkGhost = container.querySelector('#st-chk-ghost');
  const chkLabels = container.querySelector('#st-chk-labels');
  const chkDeleteSrc = container.querySelector('#st-chk-delete-src');
  const titleInput = container.querySelector('#st-title');
  const catInput = container.querySelector('#st-category');
  const btnSave = container.querySelector('#st-btn-save');
  const btnDownload = container.querySelector('#st-btn-download');
  const statsPill = container.querySelector('#st-stats-pill');
  const btnZoomOut = container.querySelector('#st-btn-zoom-out');
  const btnZoomIn = container.querySelector('#st-btn-zoom-in');
  const btnFit = container.querySelector('#st-btn-fit');
  const viewportEl = container.querySelector('#st-viewport');
  const emptyEl = container.querySelector('#st-empty');
  const worldEl = container.querySelector('#st-world');
  const wrapEl = container.querySelector('#st-canvas-wrap');
  const previewCanvas = container.querySelector('#st-preview-canvas');
  const overlaySvg = container.querySelector('#st-overlay-svg');
  const labelsLayer = container.querySelector('#st-labels-layer');
  const zoomBadge = container.querySelector('#st-zoom-badge');

  let lastLayout = { outW: 0, outH: 0, finalScale: 1, placements: [], seamLines: [] };
  let lastMergedLabels = [];
  let previewScale = 1;

  function ensureSeamsShape() {
    if (state.layout === 'grid2x2') {
      while (state.seams.length < 3) state.seams.push({ overlap: 0, offset: 0 });
      state.seams.length = 3;
    } else {
      const needed = Math.max(0, state.parts.length - 1);
      while (state.seams.length < needed) state.seams.push({ overlap: 0, offset: 0 });
      state.seams.length = needed;
    }
  }

  function ensureInitialParts() {
    const maps = getMaps();
    if (state.parts.length === 0 && maps.length >= 2) {
      state.parts.push(
        { mapId: maps[0].id, crop: { top: 0, bottom: 0, left: 0, right: 0 } },
        { mapId: maps[1].id, crop: { top: 0, bottom: 0, left: 0, right: 0 } }
      );
      ensureSeamsShape();
    } else if (state.layout === 'grid2x2') {
      while (state.parts.length < 4) {
        const nextMap = maps[state.parts.length % Math.max(1, maps.length)];
        state.parts.push({
          mapId: nextMap ? nextMap.id : '',
          crop: { top: 0, bottom: 0, left: 0, right: 0 }
        });
      }
      if (state.parts.length > 4) state.parts.length = 4;
      ensureSeamsShape();
    }
  }

  async function ensurePartLoaded(mapId) {
    if (!mapId) return null;
    const maps = getMaps();
    const map = maps.find((m) => m.id === mapId);
    if (!map) return null;
    if (loadedCache.has(mapId)) return loadedCache.get(mapId);

    const url = await resolveMapImageUrl(map);
    if (!url) return { map, missing: true, img: null, natW: map.refW || 1200, natH: map.refH || 1573 };
    const img = await loadImgFromUrl(url);
    const entry = {
      map,
      missing: false,
      img,
      natW: img.naturalWidth || map.refW || 1200,
      natH: img.naturalHeight || map.refH || 1573
    };
    loadedCache.set(mapId, entry);
    return entry;
  }

  function applyTransform() {
    worldEl.style.transform = `translate(${state.view.x}px, ${state.view.y}px) scale(${state.view.scale})`;
    zoomBadge.textContent = `${Math.round(state.view.scale * 100)}%`;
    const inv = Math.max(0.35, Math.min(2.6, 1 / state.view.scale));
    labelsLayer.querySelectorAll('.editor-tag').forEach((el) => {
      el.style.transform = `translate(-50%, -100%) scale(${inv})`;
    });
  }

  function fitPreview() {
    const vw = viewportEl.clientWidth;
    const vh = viewportEl.clientHeight;
    const pw = previewCanvas.width;
    const ph = previewCanvas.height;
    if (!vw || !vh || !pw || !ph) return;
    const pad = 28;
    state.view.scale = Math.max(0.08, Math.min((vw - pad) / pw, (vh - pad) / ph, 1.4));
    state.view.x = (vw - pw * state.view.scale) / 2;
    state.view.y = (vh - ph * state.view.scale) / 2;
    applyTransform();
  }

  function getActiveLoadedParts() {
    const maps = getMaps();
    const out = [];
    for (const part of state.parts) {
      const map = maps.find((m) => m.id === part.mapId);
      const cached = part.mapId ? loadedCache.get(part.mapId) : null;
      if (!map || !cached || cached.missing || !cached.img) return null;
      out.push({
        ...part,
        map,
        img: cached.img,
        natW: cached.natW,
        natH: cached.natH,
        refW: map.refW || cached.natW,
        refH: map.refH || cached.natH,
        data: map.data || []
      });
    }
    if (state.layout === 'grid2x2' && out.length < 4) return null;
    if (out.length < 2) return null;
    return out;
  }

  function renderPreviewCanvas({ refit = false } = {}) {
    const active = getActiveLoadedParts();
    if (!active) {
      emptyEl.style.display = 'flex';
      worldEl.style.display = 'none';
      zoomBadge.style.display = 'none';
      statsPill.textContent = 'Vincula o elige las imágenes para ver la vista previa';
      btnSave.disabled = true;
      btnDownload.disabled = true;
      return;
    }

    btnSave.disabled = state.isSaving;
    btnDownload.disabled = state.isSaving;

    lastLayout = computeStitchLayout(active, {
      layout: state.layout,
      equalize: state.equalize,
      seams: state.seams,
      maxDim: 8192,
      maxPixels: 18_000_000
    });
    lastMergedLabels = mergeStitchedLabels(active, lastLayout);

    // Vista previa ligera (máximo 1800 px) para ajuste fluido de sliders
    const prevMax = 1800;
    previewScale = Math.min(1, prevMax / Math.max(1, lastLayout.outW, lastLayout.outH));
    const pw = Math.max(1, Math.round(lastLayout.outW * previewScale));
    const ph = Math.max(1, Math.round(lastLayout.outH * previewScale));

    previewCanvas.width = pw;
    previewCanvas.height = ph;
    wrapEl.style.width = `${pw}px`;
    wrapEl.style.height = `${ph}px`;

    const ctx = previewCanvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, pw, ph);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';

    lastLayout.placements.forEach((p, idx) => {
      ctx.save();
      if (state.ghostSeams && idx > 0) ctx.globalAlpha = 0.58;
      ctx.drawImage(
        active[idx].img,
        p.sx,
        p.sy,
        p.sw,
        p.sh,
        p.dx * previewScale,
        p.dy * previewScale,
        p.dw * previewScale,
        p.dh * previewScale
      );
      ctx.restore();
    });

    // Líneas punteadas de unión
    overlaySvg.setAttribute('viewBox', `0 0 ${pw} ${ph}`);
    const seamMarkup = lastLayout.seamLines
      .map((s) => {
        if (s.axis === 'horizontal-line') {
          const y = s.pos * previewScale;
          return `<line x1="${s.start * previewScale}" y1="${y}" x2="${s.end * previewScale}" y2="${y}" stroke="#9e2a2b" stroke-width="2" stroke-dasharray="6 4" vector-effect="non-scaling-stroke"/>`;
        }
        const x = s.pos * previewScale;
        return `<line x1="${x}" y1="${s.start * previewScale}" x2="${x}" y2="${s.end * previewScale}" stroke="#9e2a2b" stroke-width="2" stroke-dasharray="6 4" vector-effect="non-scaling-stroke"/>`;
      })
      .join('');

    const polyMarkup = state.showLabels
      ? lastMergedLabels
          .map(
            (l) =>
              `<polygon points="${l.c
                .map((pt) => `${Math.round(pt[0] * previewScale)},${Math.round(pt[1] * previewScale)}`)
                .join(' ')}" fill="rgba(31,94,120,0.12)" stroke="#1f9ec2" stroke-width="1" vector-effect="non-scaling-stroke"/>`
          )
          .join('')
      : '';
    overlaySvg.innerHTML = `${polyMarkup}${seamMarkup}`;

    labelsLayer.innerHTML = '';
    if (state.showLabels) {
      const frag = document.createDocumentFragment();
      for (const l of lastMergedLabels.slice(0, 600)) {
        const b = getBox(l.c);
        const tag = document.createElement('div');
        tag.className = 'editor-tag';
        if (l.manual) tag.classList.add('manual');
        tag.textContent = l.t;
        tag.style.left = `${b.cx * previewScale}px`;
        tag.style.top = `${b.minY * previewScale}px`;
        frag.appendChild(tag);
      }
      labelsLayer.appendChild(frag);
    }

    statsPill.textContent = `${lastLayout.outW} × ${lastLayout.outH} px · ${lastMergedLabels.length} etiquetas sincronizadas`;
    emptyEl.style.display = 'none';
    worldEl.style.display = 'block';
    zoomBadge.style.display = 'block';

    if (refit) fitPreview();
    else applyTransform();
  }

  function renderPartsUI() {
    const maps = getMaps();
    const slotNames2x2 = ['Sup-Izq (1)', 'Sup-Der (2)', 'Inf-Izq (3)', 'Inf-Der (4)'];

    btnAdd.style.display = state.layout === 'grid2x2' ? 'none' : 'inline-flex';
    btnAdd.disabled = state.parts.length >= 8;

    partsListEl.innerHTML = state.parts
      .map((part, idx) => {
        const cached = part.mapId ? loadedCache.get(part.mapId) : null;
        const map = maps.find((m) => m.id === part.mapId);
        const slotTitle =
          state.layout === 'grid2x2' ? slotNames2x2[idx] || `Parte ${idx + 1}` : `Parte ${idx + 1}`;
        const meta = !map
          ? 'Elige un mapa'
          : cached?.missing
            ? '<span class="local-status-missing">⚠ Falta imagen local</span>'
            : cached
              ? `${cached.natW} × ${cached.natH} px · ${map.data?.length || 0} etiq.`
              : 'Cargando...';
        const cropOpen = state.openCropIdx === idx;
        const c = part.crop || { top: 0, bottom: 0, left: 0, right: 0 };

        return `
          <div class="stitch-part-card" data-idx="${idx}">
            <div class="stitch-part-head">
              <span class="stitch-part-badge">${escapeHtml(slotTitle)}</span>
              <div class="stitch-part-actions">
                ${idx > 0 ? `<button type="button" class="btn-icon stitch-xs" data-act="up" title="Subir">↑</button>` : ''}
                ${idx < state.parts.length - 1 ? `<button type="button" class="btn-icon stitch-xs" data-act="down" title="Bajar">↓</button>` : ''}
                <button type="button" class="btn-icon stitch-xs ${cropOpen ? 'active' : ''}" data-act="crop" title="Recortar márgenes">✂</button>
                ${state.layout !== 'grid2x2' && state.parts.length > 2 ? `<button type="button" class="btn-icon stitch-xs" data-act="remove" title="Quitar">×</button>` : ''}
              </div>
            </div>
            <select class="stitch-part-select" data-idx="${idx}">
              <option value="">— Selecciona un mapa —</option>
              ${maps
                .map(
                  (m) =>
                    `<option value="${escapeHtml(m.id)}" ${m.id === part.mapId ? 'selected' : ''}>${escapeHtml(m.title)}</option>`
                )
                .join('')}
            </select>
            <div class="stitch-part-meta">
              <span>${meta}</span>
              ${cached?.missing ? `<button type="button" class="link-btn" data-act="open-local">Vincular</button>` : ''}
            </div>
            ${
              cropOpen
                ? `<div class="stitch-crop-grid">
                    <label>Arriba <input type="number" min="0" step="2" data-crop="top" value="${c.top || 0}"></label>
                    <label>Abajo <input type="number" min="0" step="2" data-crop="bottom" value="${c.bottom || 0}"></label>
                    <label>Izq. <input type="number" min="0" step="2" data-crop="left" value="${c.left || 0}"></label>
                    <label>Der. <input type="number" min="0" step="2" data-crop="right" value="${c.right || 0}"></label>
                  </div>`
                : ''
            }
          </div>
        `;
      })
      .join('');

    partsListEl.querySelectorAll('.stitch-part-select').forEach((sel) => {
      sel.addEventListener('change', async () => {
        const idx = Number(sel.dataset.idx);
        state.parts[idx].mapId = sel.value;
        state.parts[idx].crop = { top: 0, bottom: 0, left: 0, right: 0 };
        if (sel.value) await ensurePartLoaded(sel.value);
        renderPartsUI();
        renderSeamsUI();
        renderPreviewCanvas({ refit: true });
      });
    });

    partsListEl.querySelectorAll('.stitch-part-card').forEach((card) => {
      const idx = Number(card.dataset.idx);
      card.querySelectorAll('[data-act]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const act = btn.dataset.act;
          if (act === 'up' && idx > 0) {
            [state.parts[idx - 1], state.parts[idx]] = [state.parts[idx], state.parts[idx - 1]];
            renderPartsUI();
            renderSeamsUI();
            renderPreviewCanvas({ refit: false });
          } else if (act === 'down' && idx < state.parts.length - 1) {
            [state.parts[idx + 1], state.parts[idx]] = [state.parts[idx], state.parts[idx + 1]];
            renderPartsUI();
            renderSeamsUI();
            renderPreviewCanvas({ refit: false });
          } else if (act === 'remove' && state.parts.length > 2) {
            state.parts.splice(idx, 1);
            if (state.openCropIdx === idx) state.openCropIdx = -1;
            ensureSeamsShape();
            renderPartsUI();
            renderSeamsUI();
            renderPreviewCanvas({ refit: true });
          } else if (act === 'crop') {
            state.openCropIdx = state.openCropIdx === idx ? -1 : idx;
            renderPartsUI();
          } else if (act === 'open-local') {
            onOpenLocalImages?.();
          }
        });
      });

      card.querySelectorAll('input[data-crop]').forEach((inp) => {
        inp.addEventListener('input', () => {
          const side = inp.dataset.crop;
          state.parts[idx].crop[side] = Math.max(0, Math.round(Number(inp.value) || 0));
          renderPreviewCanvas({ refit: false });
        });
      });
    });
  }

  function renderSeamsUI() {
    ensureSeamsShape();
    const seamDefs =
      state.layout === 'grid2x2'
        ? [
            { idx: 0, label: 'Sup-Izq ↔ Sup-Der', axis: 'horizontal', pair: [0, 1] },
            { idx: 1, label: 'Inf-Izq ↔ Inf-Der', axis: 'horizontal', pair: [2, 3] },
            { idx: 2, label: 'Fila Sup. ↔ Fila Inf.', axis: 'vertical', pair: [0, 2] }
          ]
        : state.seams.map((_, i) => ({
            idx: i,
            label: `Parte ${i + 1} ↔ Parte ${i + 2}`,
            axis: state.layout === 'horizontal' ? 'horizontal' : 'vertical',
            pair: [i, i + 1]
          }));

    if (seamDefs.length === 0) {
      seamsSection.style.display = 'none';
      return;
    }
    seamsSection.style.display = 'block';

    seamsListEl.innerHTML = seamDefs
      .map((sd) => {
        const s = state.seams[sd.idx] || { overlap: 0, offset: 0 };
        return `
          <div class="stitch-seam-card" data-seam="${sd.idx}">
            <div class="stitch-seam-head">
              <span>${escapeHtml(sd.label)}</span>
              <button type="button" class="btn-secondary stitch-xs-btn" data-auto="${sd.idx}" data-axis="${sd.axis}" data-a="${sd.pair[0]}" data-b="${sd.pair[1]}">✨ Auto</button>
            </div>
            <div class="stitch-slider-row">
              <span>Solap.</span>
              <input type="range" min="0" max="900" step="1" data-field="overlap" value="${s.overlap || 0}">
              <input type="number" class="stitch-num" data-num="overlap" value="${s.overlap || 0}">
            </div>
            <div class="stitch-slider-row">
              <span>Desfase</span>
              <input type="range" min="-400" max="400" step="1" data-field="offset" value="${s.offset || 0}">
              <input type="number" class="stitch-num" data-num="offset" value="${s.offset || 0}">
            </div>
          </div>
        `;
      })
      .join('');

    seamsListEl.querySelectorAll('.stitch-seam-card').forEach((card) => {
      const idx = Number(card.dataset.seam);
      const syncField = (field, val) => {
        const rounded = Math.round(Number(val) || 0);
        state.seams[idx][field] = field === 'overlap' ? Math.max(0, rounded) : rounded;
        const rng = card.querySelector(`input[data-field="${field}"]`);
        const num = card.querySelector(`input[data-num="${field}"]`);
        if (rng) {
          if (field === 'overlap' && state.seams[idx][field] > Number(rng.max)) {
            rng.max = String(state.seams[idx][field] + 200);
          }
          rng.value = String(state.seams[idx][field]);
        }
        if (num) num.value = String(state.seams[idx][field]);
        renderPreviewCanvas({ refit: false });
      };
      card.querySelectorAll('input[data-field]').forEach((el) => {
        el.addEventListener('input', () => syncField(el.dataset.field, el.value));
      });
      card.querySelectorAll('input[data-num]').forEach((el) => {
        el.addEventListener('input', () => syncField(el.dataset.num, el.value));
      });
      card.querySelector('[data-auto]')?.addEventListener('click', (e) => {
        const btn = e.currentTarget;
        const axis = btn.dataset.axis;
        const idxA = Number(btn.dataset.a);
        const idxB = Number(btn.dataset.b);
        const active = getActiveLoadedParts();
        if (!active || !active[idxA] || !active[idxB]) {
          toast?.('Primero vincula las imágenes de ambas partes', 'error');
          return;
        }
        const partA = active[idxA];
        const partB = active[idxB];
        const cA = clampCrop(partA.natW, partA.natH, partA.crop);
        const cB = clampCrop(partB.natW, partB.natH, partB.crop);
        const target =
          axis === 'horizontal'
            ? Math.max(cA.sh, cB.sh)
            : Math.max(cA.sw, cB.sw);
        const scaleA = state.equalize
          ? axis === 'horizontal'
            ? target / cA.sh
            : target / cA.sw
          : 1;
        const scaleB = state.equalize
          ? axis === 'horizontal'
            ? target / cB.sh
            : target / cB.sw
          : 1;

        const byLabels = estimateSeamFromSharedLabels(partA, partB, axis, { scaleA, scaleB });
        if (byLabels) {
          state.seams[idx] = { overlap: byLabels.overlap, offset: byLabels.offset };
          renderSeamsUI();
          renderPreviewCanvas({ refit: false });
          toast?.(
            `Alineado con ${byLabels.matchedNames.length} lugar(es): ${byLabels.matchedNames.slice(0, 3).join(', ')}`,
            'ok'
          );
          return;
        }

        const byPx = estimateSeamByPixels(partA.img, partA.crop, partB.img, partB.crop, axis, scaleA, scaleB);
        if (byPx) {
          state.seams[idx] = { overlap: byPx.overlap, offset: byPx.offset };
          renderSeamsUI();
          renderPreviewCanvas({ refit: false });
          toast?.(`Alineado por coincidencia visual (${Math.round(byPx.score * 100)}%)`, 'ok');
          return;
        }

        toast?.('No se encontró solapamiento automático; ajusta manualmente con los controles', 'info');
      });
    });
  }

  async function renderFullOutputBlob() {
    const active = getActiveLoadedParts();
    if (!active) throw new Error('Faltan imágenes locales de una o más partes');

    const layoutRes = computeStitchLayout(active, {
      layout: state.layout,
      equalize: state.equalize,
      seams: state.seams,
      maxDim: 8192,
      maxPixels: 18_000_000
    });
    const labels = mergeStitchedLabels(active, layoutRes);

    const outCanvas = document.createElement('canvas');
    outCanvas.width = layoutRes.outW;
    outCanvas.height = layoutRes.outH;
    const ctx = outCanvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, outCanvas.width, outCanvas.height);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';

    layoutRes.placements.forEach((p, idx) => {
      ctx.drawImage(active[idx].img, p.sx, p.sy, p.sw, p.sh, p.dx, p.dy, p.dw, p.dh);
    });

    const blob = await canvasToJpegBlob(outCanvas, 0.9);
    return { blob, layoutRes, labels, sourceMaps: active.map((a) => a.map) };
  }

  // Eventos principales
  layoutGroup.querySelectorAll('.seg-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.layout = btn.dataset.layout;
      layoutGroup.querySelectorAll('.seg-btn').forEach((b) =>
        b.classList.toggle('active', b.dataset.layout === state.layout)
      );
      ensureInitialParts();
      Promise.all(state.parts.map((p) => ensurePartLoaded(p.mapId))).then(() => {
        renderPartsUI();
        renderSeamsUI();
        renderPreviewCanvas({ refit: true });
      });
    });
  });

  btnAdd.addEventListener('click', async () => {
    if (state.parts.length >= 8) return;
    const maps = getMaps();
    const unused = maps.find((m) => !state.parts.some((p) => p.mapId === m.id));
    state.parts.push({
      mapId: unused ? unused.id : '',
      crop: { top: 0, bottom: 0, left: 0, right: 0 }
    });
    ensureSeamsShape();
    if (unused) await ensurePartLoaded(unused.id);
    renderPartsUI();
    renderSeamsUI();
    renderPreviewCanvas({ refit: true });
  });

  chkEqualize.addEventListener('change', () => {
    state.equalize = chkEqualize.checked;
    renderPreviewCanvas({ refit: true });
  });
  chkGhost.addEventListener('change', () => {
    state.ghostSeams = chkGhost.checked;
    renderPreviewCanvas({ refit: false });
  });
  chkLabels.addEventListener('change', () => {
    state.showLabels = chkLabels.checked;
    renderPreviewCanvas({ refit: false });
  });
  chkDeleteSrc.addEventListener('change', () => {
    state.deleteSources = chkDeleteSrc.checked;
  });

  btnDownload.addEventListener('click', async () => {
    try {
      btnDownload.disabled = true;
      const { blob } = await renderFullOutputBlob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const slug = crearSlug(titleInput.value.trim() || 'mapa-unido').slice(0, 60);
      a.href = url;
      a.download = `${slug}.jpg`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1500);
      toast?.('Imagen unida descargada', 'ok');
    } catch (err) {
      toast?.(err.message || 'No se pudo generar la imagen', 'error');
    } finally {
      btnDownload.disabled = false;
    }
  });

  btnSave.addEventListener('click', async () => {
    if (state.isSaving) return;
    const title = titleInput.value.trim() || 'Mapa unido';
    state.isSaving = true;
    btnSave.disabled = true;
    btnSave.textContent = 'Uniendo mapa...';
    try {
      const { blob, layoutRes, labels, sourceMaps } = await renderFullOutputBlob();
      const baseSlug = crearSlug(title).slice(0, 90) || 'mapa-unido';
      const id = `${baseSlug}-${Date.now().toString(36).slice(-4)}`;
      const fileName = `${baseSlug}.jpg`;

      await saveLocalMapImage(id, blob, {
        fileName,
        mimeType: 'image/jpeg',
        width: layoutRes.outW,
        height: layoutRes.outH
      });

      const saved = await saveMap(
        {
          id,
          slug: id,
          title,
          category: catInput.value || 'Geografía',
          imageSource: 'local',
          imageUrl: '',
          localFileName: fileName,
          refW: layoutRes.outW,
          refH: layoutRes.outH,
          data: labels,
          missingLabels: []
        },
        getUser(),
        { isNew: true }
      );

      if (state.deleteSources) {
        const uniqueSrc = [...new Map(sourceMaps.map((m) => [m.id, m])).values()];
        for (const src of uniqueSrc) {
          if (src.id !== id) {
            try {
              await deleteMapRecord(src);
              loadedCache.delete(src.id);
            } catch (err) {
              console.warn('No se pudo eliminar parte fuente:', src.id, err);
            }
          }
        }
      }

      toast?.(`Mapa unido guardado: ${labels.length} etiquetas (${layoutRes.outW} × ${layoutRes.outH} px)`, 'ok');
      onMapSaved?.(saved.id);
    } catch (err) {
      toast?.(err.message || 'No se pudo guardar el mapa unido', 'error');
    } finally {
      state.isSaving = false;
      btnSave.disabled = false;
      btnSave.textContent = 'Unir y guardar mapa';
    }
  });

  // Pan & Zoom vista previa
  const zoomAt = (cx, cy, factor) => {
    const next = Math.min(Math.max(0.08, state.view.scale * factor), 8);
    state.view.x -= (cx - state.view.x) * (next / state.view.scale - 1);
    state.view.y -= (cy - state.view.y) * (next / state.view.scale - 1);
    state.view.scale = next;
    applyTransform();
  };

  btnZoomIn.addEventListener('click', () => zoomAt(viewportEl.clientWidth / 2, viewportEl.clientHeight / 2, 1.3));
  btnZoomOut.addEventListener('click', () => zoomAt(viewportEl.clientWidth / 2, viewportEl.clientHeight / 2, 1 / 1.3));
  btnFit.addEventListener('click', () => fitPreview());

  viewportEl.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      const rect = viewportEl.getBoundingClientRect();
      zoomAt(e.clientX - rect.left, e.clientY - rect.top, e.deltaY < 0 ? 1.15 : 1 / 1.15);
    },
    { passive: false }
  );

  viewportEl.addEventListener('mousedown', (e) => {
    if (e.button !== 0) return;
    state.isDragging = true;
    state.dragStart = { x: e.clientX, y: e.clientY };
    viewportEl.classList.add('dragging');
  });
  window.addEventListener('mousemove', (e) => {
    if (!state.isDragging) return;
    state.view.x += e.clientX - state.dragStart.x;
    state.view.y += e.clientY - state.dragStart.y;
    state.dragStart = { x: e.clientX, y: e.clientY };
    applyTransform();
  });
  window.addEventListener('mouseup', () => {
    state.isDragging = false;
    viewportEl.classList.remove('dragging');
  });

  viewportEl.addEventListener(
    'touchstart',
    (e) => {
      if (e.touches.length === 1) {
        state.isDragging = true;
        state.dragStart = { x: e.touches[0].clientX, y: e.touches[0].clientY };
      } else if (e.touches.length === 2) {
        state.isDragging = false;
        state.pinchStartDist = Math.hypot(
          e.touches[0].clientX - e.touches[1].clientX,
          e.touches[0].clientY - e.touches[1].clientY
        );
        state.pinchStartScale = state.view.scale;
      }
    },
    { passive: false }
  );
  viewportEl.addEventListener(
    'touchmove',
    (e) => {
      if (e.touches.length === 1 && state.isDragging) {
        e.preventDefault();
        state.view.x += e.touches[0].clientX - state.dragStart.x;
        state.view.y += e.touches[0].clientY - state.dragStart.y;
        state.dragStart = { x: e.touches[0].clientX, y: e.touches[0].clientY };
        applyTransform();
      } else if (e.touches.length === 2 && state.pinchStartDist) {
        e.preventDefault();
        const rect = viewportEl.getBoundingClientRect();
        const mx = (e.touches[0].clientX + e.touches[1].clientX) / 2 - rect.left;
        const my = (e.touches[0].clientY + e.touches[1].clientY) / 2 - rect.top;
        const dist = Math.hypot(
          e.touches[0].clientX - e.touches[1].clientX,
          e.touches[0].clientY - e.touches[1].clientY
        );
        zoomAt(mx, my, (state.pinchStartScale * (dist / state.pinchStartDist)) / state.view.scale);
      }
    },
    { passive: false }
  );
  viewportEl.addEventListener('touchend', () => {
    state.isDragging = false;
    state.pinchStartDist = null;
  });

  return {
    async refreshMaps({ clearCache = false } = {}) {
      if (clearCache) loadedCache.clear();
      ensureInitialParts();
      const maps = getMaps();
      for (const p of state.parts) {
        if (p.mapId && !maps.some((m) => m.id === p.mapId)) {
          p.mapId = '';
        }
      }
      await Promise.all(state.parts.map((p) => (p.mapId ? ensurePartLoaded(p.mapId) : null)));
      renderPartsUI();
      renderSeamsUI();
      renderPreviewCanvas({ refit: worldEl.style.display === 'none' });
    }
  };
}
