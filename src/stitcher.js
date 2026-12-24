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
 * Calcula la geometría exacta de unión de partes (tira vertical, horizontal o cuadrícula C×F).
 * Admite celdas vacías (`{ empty: true }`) en cuadrícula y escala individual (`scale`) por parte.
 * Función pura (sin DOM) reutilizable para vista previa, renderizado final y pruebas unitarias.
 */
export function computeStitchLayout(parts, options = {}) {
  const list = Array.isArray(parts) ? parts : [];
  if (list.length === 0) {
    return { outW: 0, outH: 0, finalScale: 1, placements: [], seamLines: [], aspectMismatch: null };
  }

  let layout = options.layout;
  let cols = Math.max(2, Math.min(5, Math.round(Number(options.cols) || 2)));
  let rows = Math.max(2, Math.min(6, Math.round(Number(options.rows) || 2)));
  if (layout === 'grid2x2') {
    layout = 'grid';
    cols = 2;
    rows = 2;
  } else if (layout !== 'horizontal' && layout !== 'grid') {
    layout = 'vertical';
  }

  const equalize = options.equalize !== false;
  const seams = Array.isArray(options.seams) ? options.seams : [];
  const maxDim = Math.max(512, Number(options.maxDim) || 10000);
  const maxPixels = Math.max(500_000, Number(options.maxPixels) || 22_000_000);

  const cells = list.map((p) => {
    if (!p || p.empty || !p.natW || !p.natH) return { empty: true };
    const userScale = Math.max(0.1, Math.min(5, Number(p.scale) || 1));
    return { ...clampCrop(p.natW, p.natH, p.crop), userScale, empty: false };
  });

  const populated = cells.filter((c) => !c.empty);
  if (populated.length === 0) {
    return { outW: 0, outH: 0, finalScale: 1, placements: cells.map(() => ({ empty: true })), seamLines: [], aspectMismatch: null };
  }

  const raw = new Array(cells.length);
  const rawSeams = [];
  let aspectMismatch = null;

  if (layout === 'grid') {
    const totalSlots = cols * rows;
    while (cells.length < totalSlots) cells.push({ empty: true });

    const fallbackW = median(populated.map((c) => c.sw * c.userScale)) || 1000;
    const fallbackH = median(populated.map((c) => c.sh * c.userScale)) || 1000;

    const colRefW = [];
    for (let c = 0; c < cols; c++) {
      const colPop = [];
      for (let r = 0; r < rows; r++) {
        const cell = cells[r * cols + c];
        if (cell && !cell.empty) colPop.push(cell.sw * cell.userScale);
      }
      colRefW.push(colPop.length ? median(colPop) : fallbackW);
    }

    const rowRefH = [];
    for (let r = 0; r < rows; r++) {
      const rowPop = [];
      for (let c = 0; c < cols; c++) {
        const cell = cells[r * cols + c];
        if (cell && !cell.empty) rowPop.push(cell);
      }
      if (rowPop.length === 0) {
        rowRefH.push(fallbackH);
      } else if (equalize) {
        rowRefH.push(Math.max(...rowPop.map((x) => x.sh)));
      } else {
        rowRefH.push(median(rowPop.map((x) => x.sh * x.userScale)));
      }
    }

    const rowLayouts = [];
    let row0W = 0;

    for (let r = 0; r < rows; r++) {
      const rowCells = [];
      const rowHSeams = [];
      let curX = 0;
      let curY = 0;
      let prevDw = 0;

      for (let c = 0; c < cols; c++) {
        const idx = r * cols + c;
        const cell = cells[idx] || { empty: true };
        let dw;
        let dh;
        let partScale = 1;
        if (!cell.empty) {
          const eqS = equalize ? rowRefH[r] / cell.sh : 1;
          partScale = eqS * cell.userScale;
          dw = cell.sw * partScale;
          dh = cell.sh * partScale;
        } else {
          dw = colRefW[c];
          dh = equalize ? rowRefH[r] : fallbackH;
        }

        if (c === 0) {
          curX = 0;
          curY = 0;
        } else {
          const hSeamIdx = r * (cols - 1) + (c - 1);
          const seam = seams[hSeamIdx] || { overlap: 0, offset: 0 };
          const ov = Number(seam.overlap) || 0;
          const off = Number(seam.offset) || 0;
          curX = curX + prevDw - ov;
          curY = curY + off;
          rowHSeams.push({
            pos: curX,
            start: Math.min(rowCells[c - 1].y, curY),
            end: Math.max(rowCells[c - 1].y + rowCells[c - 1].dh, curY + dh)
          });
        }
        prevDw = dw;
        rowCells.push({ idx, cell, x: curX, y: curY, dw, dh, partScale });
      }

      let rMinX = Math.min(...rowCells.map((rc) => rc.x));
      let rMaxX = Math.max(...rowCells.map((rc) => rc.x + rc.dw));
      let rMinY = Math.min(...rowCells.map((rc) => rc.y));
      let rMaxY = Math.max(...rowCells.map((rc) => rc.y + rc.dh));
      let rW = Math.max(1, rMaxX - rMinX);

      let rowScale = 1;
      if (r === 0) {
        row0W = rW;
      } else if (equalize && row0W > 0) {
        rowScale = Math.max(0.5, Math.min(2.0, row0W / rW));
      }

      if (rowScale !== 1) {
        for (const rc of rowCells) {
          rc.x *= rowScale;
          rc.y *= rowScale;
          rc.dw *= rowScale;
          rc.dh *= rowScale;
          rc.partScale *= rowScale;
        }
        for (const hs of rowHSeams) {
          hs.pos *= rowScale;
          hs.start *= rowScale;
          hs.end *= rowScale;
        }
        rMinX *= rowScale;
        rMaxX *= rowScale;
        rMinY *= rowScale;
        rMaxY *= rowScale;
      }

      rowLayouts.push({ r, rowCells, rowHSeams, rMinX, rMaxX, rMinY, rMaxY });
    }

    let prevRowMinX = 0;
    let prevRowMaxX = 0;
    let prevRowMaxY = 0;

    for (let r = 0; r < rows; r++) {
      const rl = rowLayouts[r];
      let xOff = 0;
      let yOff = 0;
      if (r > 0) {
        const vSeamIdx = rows * (cols - 1) + (r - 1);
        const vSeam = seams[vSeamIdx] || { overlap: 0, offset: 0 };
        const ov = Number(vSeam.overlap) || 0;
        const off = Number(vSeam.offset) || 0;
        xOff = prevRowMinX + off - rl.rMinX;
        yOff = prevRowMaxY - ov - rl.rMinY;
        rawSeams.push({
          axis: 'horizontal-line',
          pos: yOff + rl.rMinY,
          start: Math.min(prevRowMinX, xOff + rl.rMinX),
          end: Math.max(prevRowMaxX, xOff + rl.rMaxX)
        });
      }

      for (const rc of rl.rowCells) {
        if (rc.idx < list.length) {
          raw[rc.idx] = rc.cell.empty
            ? { empty: true }
            : {
                ...rc.cell,
                rawX: rc.x + xOff,
                rawY: rc.y + yOff,
                dw: rc.dw,
                dh: rc.dh,
                partScale: rc.partScale
              };
        }
      }
      for (const hs of rl.rowHSeams) {
        rawSeams.push({
          axis: 'vertical-line',
          pos: hs.pos + xOff,
          start: hs.start + yOff,
          end: hs.end + yOff
        });
      }

      prevRowMinX = rl.rMinX + xOff;
      prevRowMaxX = rl.rMaxX + xOff;
      prevRowMaxY = rl.rMaxY + yOff;
    }
  } else if (layout === 'horizontal') {
    const heights = populated.map((c) => c.sh);
    const maxH = Math.max(...heights);
    const minH = Math.min(...heights);
    if (equalize && maxH / Math.max(1, minH) > 1.35) {
      aspectMismatch = { axis: 'alto', ratio: Number((maxH / Math.max(1, minH)).toFixed(2)) };
    }
    let prev = null;
    let seamIdx = 0;
    for (let i = 0; i < cells.length; i++) {
      const c = cells[i];
      if (c.empty) {
        raw[i] = { empty: true };
        continue;
      }
      const baseScale = equalize ? maxH / c.sh : 1;
      const partScale = baseScale * c.userScale;
      const dw = c.sw * partScale;
      const dh = c.sh * partScale;
      if (!prev) {
        prev = { ...c, rawX: 0, rawY: 0, dw, dh, partScale };
        raw[i] = prev;
      } else {
        const seam = seams[seamIdx++] || { overlap: 0, offset: 0 };
        const ov = Number(seam.overlap) || 0;
        const off = Number(seam.offset) || 0;
        const rawX = prev.rawX + prev.dw - ov;
        const rawY = prev.rawY + off;
        const cur = { ...c, rawX, rawY, dw, dh, partScale };
        raw[i] = cur;
        rawSeams.push({
          axis: 'vertical-line',
          pos: rawX,
          start: Math.min(prev.rawY, rawY),
          end: Math.max(prev.rawY + prev.dh, rawY + dh)
        });
        prev = cur;
      }
    }
  } else {
    const widths = populated.map((c) => c.sw);
    const maxW = Math.max(...widths);
    const minW = Math.min(...widths);
    if (equalize && maxW / Math.max(1, minW) > 1.35) {
      aspectMismatch = { axis: 'ancho', ratio: Number((maxW / Math.max(1, minW)).toFixed(2)) };
    }
    let prev = null;
    let seamIdx = 0;
    for (let i = 0; i < cells.length; i++) {
      const c = cells[i];
      if (c.empty) {
        raw[i] = { empty: true };
        continue;
      }
      const baseScale = equalize ? maxW / c.sw : 1;
      const partScale = baseScale * c.userScale;
      const dw = c.sw * partScale;
      const dh = c.sh * partScale;
      if (!prev) {
        prev = { ...c, rawX: 0, rawY: 0, dw, dh, partScale };
        raw[i] = prev;
      } else {
        const seam = seams[seamIdx++] || { overlap: 0, offset: 0 };
        const ov = Number(seam.overlap) || 0;
        const off = Number(seam.offset) || 0;
        const rawX = prev.rawX + off;
        const rawY = prev.rawY + prev.dh - ov;
        const cur = { ...c, rawX, rawY, dw, dh, partScale };
        raw[i] = cur;
        rawSeams.push({
          axis: 'horizontal-line',
          pos: rawY,
          start: Math.min(prev.rawX, rawX),
          end: Math.max(prev.rawX + prev.dw, rawX + dw)
        });
        prev = cur;
      }
    }
  }

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const r of raw) {
    if (!r || r.empty) continue;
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

  const placements = raw.map((r) => {
    if (!r || r.empty) return { empty: true };
    return {
      empty: false,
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
    };
  });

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

  return { outW, outH, finalScale, placements, seamLines, aspectMismatch };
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
    if (!part || part.empty || !p || p.empty) continue;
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
    layout: 'vertical', // 'vertical' | 'grid' | 'horizontal'
    cols: 2,
    rows: 2,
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

  const loadedCache = new Map(); // mapId -> { img, natW, natH, map, missing }

  container.innerHTML = `
    <div class="stitch-view">
      <aside class="stitch-controls">
        <div class="stitch-head">
          <h2>Unir mapas</h2>
          <p>Junta tiras o cuadrículas de cualquier tamaño (ej. 2×2, 2×3, 3×4…) en un solo mapa continuo. Todo se procesa localmente (0 MB en la nube).</p>
        </div>

        <div class="stitch-scroll">
          <div class="stitch-section">
            <label class="stitch-label">Disposición</label>
            <div class="seg-group" id="st-layout-group">
              <button type="button" class="seg-btn active" data-layout="vertical">↕ Vertical</button>
              <button type="button" class="seg-btn" data-layout="grid">⊞ Cuadrícula</button>
              <button type="button" class="seg-btn" data-layout="horizontal">↔ Horizontal</button>
            </div>
            <div id="st-grid-opts" class="stitch-grid-opts" style="display:none;">
              <div class="stitch-grid-dims">
                <label>Columnas
                  <select id="st-cols">
                    <option value="2">2</option>
                    <option value="3">3</option>
                    <option value="4">4</option>
                    <option value="5">5</option>
                  </select>
                </label>
                <label>Filas
                  <select id="st-rows">
                    <option value="2">2</option>
                    <option value="3">3</option>
                    <option value="4">4</option>
                    <option value="5">5</option>
                    <option value="6">6</option>
                  </select>
                </label>
              </div>
              <div class="stitch-preset-chips" id="st-grid-presets">
                <button type="button" data-cols="2" data-rows="2">2×2</button>
                <button type="button" data-cols="2" data-rows="3">2×3</button>
                <button type="button" data-cols="2" data-rows="4">2×4</button>
                <button type="button" data-cols="3" data-rows="2">3×2</button>
                <button type="button" data-cols="3" data-rows="3">3×3</button>
              </div>
            </div>
          </div>

          <div id="st-mismatch-banner" class="stitch-warn-banner" style="display:none;">
            <span id="st-mismatch-text"></span>
            <button type="button" class="btn-secondary stitch-xs-btn" id="st-btn-disable-eq">Desactivar igualado</button>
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
              Elige las partes escaneadas en la columna izquierda, usa <strong>✂/⚙</strong> para ajustar escala individual o recortar márgenes, y alinea cada unión con precisión.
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
  const gridOptsEl = container.querySelector('#st-grid-opts');
  const colsSel = container.querySelector('#st-cols');
  const rowsSel = container.querySelector('#st-rows');
  const gridPresetsEl = container.querySelector('#st-grid-presets');
  const mismatchBanner = container.querySelector('#st-mismatch-banner');
  const mismatchText = container.querySelector('#st-mismatch-text');
  const btnDisableEq = container.querySelector('#st-btn-disable-eq');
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

  let lastLayout = { outW: 0, outH: 0, finalScale: 1, placements: [], seamLines: [], aspectMismatch: null };
  let lastMergedLabels = [];
  let previewScale = 1;

  const newPart = (mapId = '') => ({
    mapId,
    crop: { top: 0, bottom: 0, left: 0, right: 0 },
    scale: 1
  });

  function ensureSeamsShape() {
    if (state.layout === 'grid') {
      const needed = state.rows * (state.cols - 1) + (state.rows - 1);
      while (state.seams.length < needed) state.seams.push({ overlap: 0, offset: 0 });
      state.seams.length = needed;
    } else {
      const needed = Math.max(0, state.parts.length - 1);
      while (state.seams.length < needed) state.seams.push({ overlap: 0, offset: 0 });
      state.seams.length = needed;
    }
  }

  function ensurePartsForLayout() {
    const maps = getMaps();
    if (state.parts.length === 0 && maps.length >= 2) {
      state.parts.push(newPart(maps[0].id), newPart(maps[1].id));
    }
    if (state.layout === 'grid') {
      const total = state.cols * state.rows;
      while (state.parts.length < total) state.parts.push(newPart(''));
      if (state.parts.length > total) state.parts.length = total;
    }
    for (const p of state.parts) {
      if (!p.crop) p.crop = { top: 0, bottom: 0, left: 0, right: 0 };
      if (!Number.isFinite(p.scale) || p.scale <= 0) p.scale = 1;
    }
    ensureSeamsShape();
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

  function getActivePartsArray() {
    const maps = getMaps();
    const out = state.parts.map((part) => {
      if (!part.mapId) return { empty: true };
      const map = maps.find((m) => m.id === part.mapId);
      const cached = loadedCache.get(part.mapId);
      if (!map || !cached || cached.missing || !cached.img) return { empty: true, missing: Boolean(cached?.missing) };
      return {
        ...part,
        empty: false,
        map,
        img: cached.img,
        natW: cached.natW,
        natH: cached.natH,
        refW: map.refW || cached.natW,
        refH: map.refH || cached.natH,
        data: map.data || [],
        scale: Number(part.scale) || 1
      };
    });
    const populatedCount = out.filter((x) => !x.empty).length;
    if (populatedCount < 2) return null;
    if (state.layout !== 'grid' && out.some((x) => x.empty)) return null;
    return out;
  }

  function renderPreviewCanvas({ refit = false } = {}) {
    const active = getActivePartsArray();
    if (!active) {
      emptyEl.style.display = 'flex';
      worldEl.style.display = 'none';
      zoomBadge.style.display = 'none';
      mismatchBanner.style.display = 'none';
      statsPill.textContent = 'Elige y vincula al menos 2 mapas';
      btnSave.disabled = true;
      btnDownload.disabled = true;
      return;
    }

    btnSave.disabled = state.isSaving;
    btnDownload.disabled = state.isSaving;

    lastLayout = computeStitchLayout(active, {
      layout: state.layout,
      cols: state.cols,
      rows: state.rows,
      equalize: state.equalize,
      seams: state.seams,
      maxDim: 10000,
      maxPixels: 22_000_000
    });
    lastMergedLabels = mergeStitchedLabels(active, lastLayout);

    if (lastLayout.aspectMismatch) {
      mismatchText.textContent = `⚠ Las partes tienen distinto ${lastLayout.aspectMismatch.axis} (${lastLayout.aspectMismatch.ratio}×). Igualarlas puede agrandar demasiado la parte pequeña.`;
      mismatchBanner.style.display = 'flex';
    } else {
      mismatchBanner.style.display = 'none';
    }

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

    let drawnIdx = 0;
    lastLayout.placements.forEach((p, idx) => {
      if (!p || p.empty || !active[idx] || active[idx].empty || !active[idx].img) return;
      ctx.save();
      if (state.ghostSeams && drawnIdx > 0) ctx.globalAlpha = 0.58;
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
      drawnIdx++;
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
      for (const l of lastMergedLabels.slice(0, 700)) {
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
    gridOptsEl.style.display = state.layout === 'grid' ? 'flex' : 'none';
    colsSel.value = String(state.cols);
    rowsSel.value = String(state.rows);
    gridPresetsEl.querySelectorAll('button').forEach((b) => {
      b.classList.toggle('active', Number(b.dataset.cols) === state.cols && Number(b.dataset.rows) === state.rows);
    });

    btnAdd.style.display = state.layout === 'grid' ? 'none' : 'inline-flex';
    btnAdd.disabled = state.parts.length >= 12;

    partsListEl.innerHTML = state.parts
      .map((part, idx) => {
        const cached = part.mapId ? loadedCache.get(part.mapId) : null;
        const map = maps.find((m) => m.id === part.mapId);
        let slotTitle = `Parte ${idx + 1}`;
        if (state.layout === 'grid') {
          const r = Math.floor(idx / state.cols) + 1;
          const c = (idx % state.cols) + 1;
          slotTitle = `F${r} · C${c}`;
        }
        const scalePct = Math.round((Number(part.scale) || 1) * 100);
        const scaleTag = scalePct !== 100 ? ` · <strong style="color:var(--sea);">${scalePct}%</strong>` : '';
        const meta = !map
          ? state.layout === 'grid'
            ? 'Celda vacía (pendiente)'
            : 'Elige un mapa'
          : cached?.missing
            ? '<span class="local-status-missing">⚠ Falta imagen local</span>'
            : cached
              ? `${cached.natW} × ${cached.natH} px · ${map.data?.length || 0} etiq.${scaleTag}`
              : 'Cargando...';
        const cropOpen = state.openCropIdx === idx;
        const c = part.crop || { top: 0, bottom: 0, left: 0, right: 0 };

        return `
          <div class="stitch-part-card ${!map && state.layout === 'grid' ? 'empty-slot' : ''}" data-idx="${idx}">
            <div class="stitch-part-head">
              <span class="stitch-part-badge">${escapeHtml(slotTitle)}</span>
              <div class="stitch-part-actions">
                ${idx > 0 ? `<button type="button" class="btn-icon stitch-xs" data-act="up" title="Mover antes">↑</button>` : ''}
                ${idx < state.parts.length - 1 ? `<button type="button" class="btn-icon stitch-xs" data-act="down" title="Mover después">↓</button>` : ''}
                <button type="button" class="btn-icon stitch-xs ${cropOpen ? 'active' : ''}" data-act="crop" title="Escala individual y recorte de márgenes">✂/⚙</button>
                ${state.layout !== 'grid' && state.parts.length > 2 ? `<button type="button" class="btn-icon stitch-xs" data-act="remove" title="Quitar">×</button>` : ''}
              </div>
            </div>
            <select class="stitch-part-select" data-idx="${idx}">
              <option value="">${state.layout === 'grid' ? '— Vacío (pendiente) —' : '— Selecciona un mapa —'}</option>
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
                ? `<div class="stitch-part-tune">
                    <div class="stitch-slider-row">
                      <span>Escala</span>
                      <input type="range" min="25" max="250" step="1" data-scale-rng="${idx}" value="${scalePct}">
                      <input type="number" class="stitch-num" min="10" max="500" step="1" data-scale-num="${idx}" value="${scalePct}">
                    </div>
                    <div class="compare-quick" style="justify-content:flex-end;">
                      <button type="button" data-qscale="50">50%</button>
                      <button type="button" data-qscale="100">100%</button>
                      <button type="button" data-qscale="200">200%</button>
                    </div>
                    <div class="stitch-crop-grid">
                      <label>Arriba <input type="number" min="0" step="2" data-crop="top" value="${c.top || 0}"></label>
                      <label>Abajo <input type="number" min="0" step="2" data-crop="bottom" value="${c.bottom || 0}"></label>
                      <label>Izq. <input type="number" min="0" step="2" data-crop="left" value="${c.left || 0}"></label>
                      <label>Der. <input type="number" min="0" step="2" data-crop="right" value="${c.right || 0}"></label>
                    </div>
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
        state.parts[idx].scale = 1;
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

      const applyScalePct = (pct) => {
        const clamped = Math.max(10, Math.min(500, Math.round(Number(pct) || 100)));
        state.parts[idx].scale = clamped / 100;
        const rng = card.querySelector(`[data-scale-rng="${idx}"]`);
        const num = card.querySelector(`[data-scale-num="${idx}"]`);
        if (rng) rng.value = String(Math.max(25, Math.min(250, clamped)));
        if (num) num.value = String(clamped);
        renderPreviewCanvas({ refit: false });
      };

      card.querySelector(`[data-scale-rng="${idx}"]`)?.addEventListener('input', (e) => applyScalePct(e.target.value));
      card.querySelector(`[data-scale-num="${idx}"]`)?.addEventListener('input', (e) => applyScalePct(e.target.value));
      card.querySelectorAll('[data-qscale]').forEach((b) => {
        b.addEventListener('click', () => applyScalePct(b.dataset.qscale));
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
    const hasMapAt = (idx) => Boolean(state.parts[idx]?.mapId);
    let seamDefs = [];

    if (state.layout === 'grid') {
      for (let r = 0; r < state.rows; r++) {
        for (let c = 0; c < state.cols - 1; c++) {
          const idxA = r * state.cols + c;
          const idxB = r * state.cols + (c + 1);
          if (!hasMapAt(idxA) || !hasMapAt(idxB)) continue;
          seamDefs.push({
            idx: r * (state.cols - 1) + c,
            label: `F${r + 1}·C${c + 1} ↔ F${r + 1}·C${c + 2}`,
            axis: 'horizontal',
            pair: [idxA, idxB]
          });
        }
      }
      for (let r = 0; r < state.rows - 1; r++) {
        let aIdx = -1;
        let bIdx = -1;
        for (let c = 0; c < state.cols; c++) {
          const top = r * state.cols + c;
          const bot = (r + 1) * state.cols + c;
          if (hasMapAt(top) && hasMapAt(bot)) {
            aIdx = top;
            bIdx = bot;
            break;
          }
        }
        if (aIdx === -1) {
          for (let c = 0; c < state.cols; c++) {
            if (aIdx === -1 && hasMapAt(r * state.cols + c)) aIdx = r * state.cols + c;
            if (bIdx === -1 && hasMapAt((r + 1) * state.cols + c)) bIdx = (r + 1) * state.cols + c;
          }
        }
        if (aIdx !== -1 && bIdx !== -1) {
          seamDefs.push({
            idx: state.rows * (state.cols - 1) + r,
            label: `Fila ${r + 1} ↔ Fila ${r + 2}`,
            axis: 'vertical',
            pair: [aIdx, bIdx]
          });
        }
      }
    } else {
      seamDefs = state.seams.map((_, i) => ({
        idx: i,
        label: `Parte ${i + 1} ↔ Parte ${i + 2}`,
        axis: state.layout === 'horizontal' ? 'horizontal' : 'vertical',
        pair: [i, i + 1]
      }));
    }

    if (seamDefs.length === 0) {
      seamsSection.style.display = 'none';
      return;
    }
    seamsSection.style.display = 'block';

    // Rangos dinámicos basados en el tamaño real de las imágenes cargadas
    let maxPartDim = 1200;
    for (const p of state.parts) {
      const cached = p.mapId ? loadedCache.get(p.mapId) : null;
      if (cached && !cached.missing) {
        maxPartDim = Math.max(maxPartDim, cached.natW || 0, cached.natH || 0);
      }
    }
    const maxOverlap = Math.max(900, Math.round(maxPartDim * 0.75));
    const maxOffset = Math.max(1200, Math.round(maxPartDim * 1.25));

    seamsListEl.innerHTML = seamDefs
      .map((sd) => {
        const s = state.seams[sd.idx] || { overlap: 0, offset: 0 };
        const ovMax = Math.max(maxOverlap, Math.abs(s.overlap || 0) + 100);
        const offMax = Math.max(maxOffset, Math.abs(s.offset || 0) + 100);
        return `
          <div class="stitch-seam-card" data-seam="${sd.idx}">
            <div class="stitch-seam-head">
              <span>${escapeHtml(sd.label)}</span>
              <button type="button" class="btn-secondary stitch-xs-btn" data-auto="${sd.idx}" data-axis="${sd.axis}" data-a="${sd.pair[0]}" data-b="${sd.pair[1]}">✨ Auto</button>
            </div>
            <div class="stitch-slider-row">
              <span>Solap.</span>
              <input type="range" min="0" max="${ovMax}" step="1" data-field="overlap" value="${s.overlap || 0}">
              <input type="number" class="stitch-num" data-num="overlap" value="${s.overlap || 0}">
            </div>
            <div class="stitch-slider-row">
              <span>Desfase</span>
              <input type="range" min="${-offMax}" max="${offMax}" step="1" data-field="offset" value="${s.offset || 0}">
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
          const curVal = state.seams[idx][field];
          if (field === 'overlap' && curVal > Number(rng.max)) rng.max = String(curVal + 200);
          if (field === 'offset' && Math.abs(curVal) > Number(rng.max)) {
            const m = Math.abs(curVal) + 200;
            rng.min = String(-m);
            rng.max = String(m);
          }
          rng.value = String(curVal);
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
        const active = getActivePartsArray();
        if (!active || !active[idxA] || active[idxA].empty || !active[idxB] || active[idxB].empty) {
          toast?.('Primero vincula las imágenes de ambas partes', 'error');
          return;
        }
        const partA = active[idxA];
        const partB = active[idxB];
        const cA = clampCrop(partA.natW, partA.natH, partA.crop);
        const cB = clampCrop(partB.natW, partB.natH, partB.crop);
        const userSA = Number(partA.scale) || 1;
        const userSB = Number(partB.scale) || 1;
        const target =
          axis === 'horizontal'
            ? Math.max(cA.sh, cB.sh)
            : Math.max(cA.sw, cB.sw);
        const scaleA = (state.equalize ? (axis === 'horizontal' ? target / cA.sh : target / cA.sw) : 1) * userSA;
        const scaleB = (state.equalize ? (axis === 'horizontal' ? target / cB.sh : target / cB.sw) : 1) * userSB;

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
    const active = getActivePartsArray();
    if (!active) throw new Error('Faltan imágenes locales de una o más partes');

    const layoutRes = computeStitchLayout(active, {
      layout: state.layout,
      cols: state.cols,
      rows: state.rows,
      equalize: state.equalize,
      seams: state.seams,
      maxDim: 10000,
      maxPixels: 22_000_000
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
      if (!p || p.empty || !active[idx] || active[idx].empty || !active[idx].img) return;
      ctx.drawImage(active[idx].img, p.sx, p.sy, p.sw, p.sh, p.dx, p.dy, p.dw, p.dh);
    });

    const blob = await canvasToJpegBlob(outCanvas, 0.9);
    const sourceMaps = active.filter((a) => !a.empty && a.map).map((a) => a.map);
    return { blob, layoutRes, labels, sourceMaps };
  }

  const refreshGridLayout = async (refit = true) => {
    ensurePartsForLayout();
    await Promise.all(state.parts.map((p) => (p.mapId ? ensurePartLoaded(p.mapId) : null)));
    renderPartsUI();
    renderSeamsUI();
    renderPreviewCanvas({ refit });
  };

  // Eventos principales
  layoutGroup.querySelectorAll('.seg-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.layout = btn.dataset.layout;
      layoutGroup.querySelectorAll('.seg-btn').forEach((b) =>
        b.classList.toggle('active', b.dataset.layout === state.layout)
      );
      refreshGridLayout(true);
    });
  });

  colsSel.addEventListener('change', () => {
    state.cols = Math.max(2, Math.min(5, Number(colsSel.value) || 2));
    state.seams = [];
    refreshGridLayout(true);
  });

  rowsSel.addEventListener('change', () => {
    state.rows = Math.max(2, Math.min(6, Number(rowsSel.value) || 2));
    state.seams = [];
    refreshGridLayout(true);
  });

  gridPresetsEl.querySelectorAll('button').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.cols = Number(btn.dataset.cols) || 2;
      state.rows = Number(btn.dataset.rows) || 2;
      state.seams = [];
      refreshGridLayout(true);
    });
  });

  btnDisableEq.addEventListener('click', () => {
    state.equalize = false;
    chkEqualize.checked = false;
    renderSeamsUI();
    renderPreviewCanvas({ refit: true });
    toast?.('Igualado automático desactivado — ahora puedes usar Escala (%) por parte', 'info');
  });

  btnAdd.addEventListener('click', async () => {
    if (state.parts.length >= 12) return;
    const maps = getMaps();
    const unused = maps.find((m) => !state.parts.some((p) => p.mapId === m.id));
    state.parts.push(newPart(unused ? unused.id : ''));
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
      ensurePartsForLayout();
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
