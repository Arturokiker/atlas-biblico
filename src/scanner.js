import { createWorker } from 'tesseract.js';
import { crearSlug } from './search.js';
import {
  clearMapImageCache,
  getCurrentIdToken,
  saveMap
} from './firebase.js';
import { saveLocalMapImage } from './localImages.js';

function escapeHtml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function fileToImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('No se pudo leer la imagen'));
    };
    img.src = url;
  });
}

function compressImage(img, maxDim = 1400, targetMaxChars = 680000, initialQuality = 0.82) {
  const canvas = document.createElement('canvas');
  let scale = Math.min(1, maxDim / Math.max(img.naturalWidth, img.naturalHeight));
  let quality = initialQuality;
  let dataUrl = '';
  let w = 0;
  let h = 0;

  for (let attempt = 0; attempt < 6; attempt++) {
    w = Math.max(1, Math.round(img.naturalWidth * scale));
    h = Math.max(1, Math.round(img.naturalHeight * scale));
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0, w, h);
    dataUrl = canvas.toDataURL('image/jpeg', quality);
    if (dataUrl.length <= targetMaxChars) break;
    quality -= 0.1;
    if (quality < 0.45) {
      quality = 0.72;
      scale *= 0.82;
    }
  }
  return { dataUrl, mimeType: 'image/jpeg', width: w, height: h };
}

function applyAdaptiveMapFilter(ctx, width, height, contrast = false) {
  // Preprocesamiento adaptativo para mapas (incluyendo relieve verde/sombreado):
  // suprime líneas rojas de ruta y normaliza respecto al percentil 70 del fondo.
  const id = ctx.getImageData(0, 0, width, height);
  const d = id.data;
  const totalPx = Math.floor(d.length / 4);
  const stride = Math.max(1, Math.floor(totalPx / 12000));
  const samples = [];
  for (let p = 0; p < totalPx; p += stride) {
    const i = p * 4;
    samples.push(0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]);
  }
  samples.sort((a, b) => a - b);
  const p70 = samples[Math.min(samples.length - 1, Math.floor(samples.length * 0.7))] ?? 210;
  const bgLum = Math.max(125, Math.min(245, p70));

  for (let i = 0; i < d.length; i += 4) {
    const r = d[i];
    const g = d[i + 1];
    const b = d[i + 2];
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    const isStrongRedLine = r > 155 && r - g > 65 && r - b > 65;
    if (contrast) {
      const base = isStrongRedLine ? 245 : lum;
      const norm = Math.min(255, Math.max(0, (base / bgLum) * 245));
      const enhanced = Math.min(255, Math.max(0, (norm - 165) * 1.45 + 165));
      d[i] = d[i + 1] = d[i + 2] = enhanced;
    } else if (isStrongRedLine) {
      d[i] = d[i + 1] = d[i + 2] = 245;
    } else {
      d[i] = d[i + 1] = d[i + 2] = lum;
    }
  }
  ctx.putImageData(id, 0, 0);
}

function buildOcrCanvas(img, targetW, targetH, upscale = 1, contrast = false) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(targetW * upscale);
  canvas.height = Math.round(targetH * upscale);
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  applyAdaptiveMapFilter(ctx, canvas.width, canvas.height, contrast);
  return canvas;
}

function buildTileOcrCanvas(img, srcX, srcY, srcW, srcH, contrast = true) {
  const safeW = Math.max(1, srcW);
  const safeH = Math.max(1, srcH);
  const maxSrcDim = Math.max(safeW, safeH);
  const targetLong = Math.min(1600, Math.max(1100, Math.round(maxSrcDim * 1.6)));
  let ocrScale = Math.min(2.4, targetLong / maxSrcDim);
  const maxPixels = 2400000;
  if (safeW * ocrScale * safeH * ocrScale > maxPixels) {
    ocrScale = Math.sqrt(maxPixels / (safeW * safeH));
  }
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(safeW * ocrScale));
  canvas.height = Math.max(1, Math.round(safeH * ocrScale));
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, srcX, srcY, safeW, safeH, 0, 0, canvas.width, canvas.height);
  applyAdaptiveMapFilter(ctx, canvas.width, canvas.height, contrast);
  return { canvas, width: canvas.width, height: canvas.height };
}

function extractLabelsFromBlocks(blocks, invScale) {
  const out = [];
  if (!Array.isArray(blocks)) return out;

  const isUsefulText = (txt) => {
    const s = String(txt || '').trim();
    if (s.length < 2) return false;
    if (!/[a-záéíóúüñA-ZÁÉÍÓÚÜÑ]{2,}/.test(s)) return false;
    return true;
  };

  for (const block of blocks) {
    for (const para of block.paragraphs || []) {
      for (const line of para.lines || []) {
        const lineText = String(line.text || '').replace(/\s+/g, ' ').trim();
        const lineWords = (line.words || []).filter(
          (w) => w && w.bbox && isUsefulText(w.text) && Number(w.confidence || 0) >= 22
        );

        const groups = [];
        for (const w of lineWords) {
          const lastGroup = groups[groups.length - 1];
          if (lastGroup) {
            const prev = lastGroup[lastGroup.length - 1];
            const gap = w.bbox.x0 - prev.bbox.x1;
            const avgH = Math.max(12, ((prev.bbox.y1 - prev.bbox.y0) + (w.bbox.y1 - w.bbox.y0)) / 2);
            if (gap <= avgH * 1.4) {
              lastGroup.push(w);
              continue;
            }
          }
          groups.push([w]);
        }

        if (groups.length > 0) {
          for (const g of groups) {
            const txt = g
              .map((w) => String(w.text || '').trim())
              .join(' ')
              .replace(/^['‘’.,:;`•·*]+|['‘’.,:;`•·*]+$/g, '')
              .trim();
            if (!isUsefulText(txt)) continue;
            const avgConf = g.reduce((a, w) => a + Number(w.confidence || 0), 0) / g.length;
            if (avgConf < 28) continue;
            const x0 = Math.round(Math.min(...g.map((w) => w.bbox.x0)) * invScale);
            const y0 = Math.round(Math.min(...g.map((w) => w.bbox.y0)) * invScale);
            const x1 = Math.round(Math.max(...g.map((w) => w.bbox.x1)) * invScale);
            const y1 = Math.round(Math.max(...g.map((w) => w.bbox.y1)) * invScale);
            if (x1 - x0 < 6 || y1 - y0 < 6) continue;
            out.push({
              t: txt,
              c: [
                [x0, y0],
                [x1, y0],
                [x1, y1],
                [x0, y1]
              ],
              type: 'rect',
              manual: false,
              conf: Math.round(avgConf)
            });
          }
        } else if (line.bbox && isUsefulText(lineText) && Number(line.confidence || 0) >= 30) {
          const x0 = Math.round(line.bbox.x0 * invScale);
          const y0 = Math.round(line.bbox.y0 * invScale);
          const x1 = Math.round(line.bbox.x1 * invScale);
          const y1 = Math.round(line.bbox.y1 * invScale);
          out.push({
            t: lineText.replace(/^['‘’.,:;`•·*]+|['‘’.,:;`•·*]+$/g, '').trim(),
            c: [
              [x0, y0],
              [x1, y0],
              [x1, y1],
              [x0, y1]
            ],
            type: 'rect',
            manual: false,
            conf: Math.round(Number(line.confidence || 0))
          });
        }
      }
    }
  }
  return out;
}

function dedupeLabels(items) {
  const out = [];
  const seen = new Set();
  for (const it of items) {
    const cx = Math.round(it.c.reduce((a, p) => a + p[0], 0) / it.c.length);
    const cy = Math.round(it.c.reduce((a, p) => a + p[1], 0) / it.c.length);
    const key = `${it.t.toLowerCase()}@${Math.round(cx / 22)}:${Math.round(cy / 22)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(it);
  }
  return out;
}

function getLabelBox(c) {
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

function getBoxContainment(a, b) {
  const ix0 = Math.max(a.minX, b.minX);
  const iy0 = Math.max(a.minY, b.minY);
  const ix1 = Math.min(a.maxX, b.maxX);
  const iy1 = Math.min(a.maxY, b.maxY);
  const iw = Math.max(0, ix1 - ix0);
  const ih = Math.max(0, iy1 - iy0);
  const inter = iw * ih;
  if (inter <= 0) return 0;
  const minArea = Math.min(a.w * a.h, b.w * b.h);
  return minArea > 0 ? inter / minArea : 0;
}

function buildRefinementCrops(img, labels, refineIndices, refW, refH) {
  const quadrants = { TL: [], TR: [], BL: [], BR: [] };
  const halfX = refW / 2;
  const halfY = refH / 2;

  for (const idx of refineIndices) {
    const item = labels[idx];
    if (!item || !Array.isArray(item.c) || item.c.length < 3) continue;
    const b = getLabelBox(item.c);
    const key = `${b.cy < halfY ? 'T' : 'B'}${b.cx < halfX ? 'L' : 'R'}`;
    if (quadrants[key].length < 18) {
      quadrants[key].push({ idx, t: item.t, box: b });
    }
  }

  const natW = img.naturalWidth || refW;
  const natH = img.naturalHeight || refH;
  const scaleX = natW / refW;
  const scaleY = natH / refH;
  const padX = Math.max(170, Math.round(refW * 0.17));
  const padY = Math.max(150, Math.round(refH * 0.17));
  const minCropW = Math.min(refW, Math.round(refW * 0.42));
  const minCropH = Math.min(refH, Math.round(refH * 0.42));
  const maxCropDim = 768;

  const crops = [];
  for (const list of Object.values(quadrants)) {
    if (list.length === 0) continue;
    let x0 = Math.min(...list.map((it) => it.box.minX)) - padX;
    let y0 = Math.min(...list.map((it) => it.box.minY)) - padY;
    let x1 = Math.max(...list.map((it) => it.box.maxX)) + padX;
    let y1 = Math.max(...list.map((it) => it.box.maxY)) + padY;

    if (x1 - x0 < minCropW) {
      const cx = (x0 + x1) / 2;
      x0 = cx - minCropW / 2;
      x1 = cx + minCropW / 2;
    }
    if (y1 - y0 < minCropH) {
      const cy = (y0 + y1) / 2;
      y0 = cy - minCropH / 2;
      y1 = cy + minCropH / 2;
    }

    if (x0 < 0) {
      x1 = Math.min(refW, x1 - x0);
      x0 = 0;
    }
    if (y0 < 0) {
      y1 = Math.min(refH, y1 - y0);
      y0 = 0;
    }
    if (x1 > refW) {
      x0 = Math.max(0, x0 - (x1 - refW));
      x1 = refW;
    }
    if (y1 > refH) {
      y0 = Math.max(0, y0 - (y1 - refH));
      y1 = refH;
    }

    x0 = Math.max(0, Math.round(x0));
    y0 = Math.max(0, Math.round(y0));
    x1 = Math.min(refW, Math.round(x1));
    y1 = Math.min(refH, Math.round(y1));
    const w = Math.max(1, x1 - x0);
    const h = Math.max(1, y1 - y0);

    const outScale = Math.min(1, maxCropDim / Math.max(w, h));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(w * outScale));
    canvas.height = Math.max(1, Math.round(h * outScale));
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(
      img,
      x0 * scaleX,
      y0 * scaleY,
      w * scaleX,
      h * scaleY,
      0,
      0,
      canvas.width,
      canvas.height
    );
    const imageDataUrl = canvas.toDataURL('image/jpeg', 0.8);

    crops.push({
      x0,
      y0,
      w,
      h,
      imageDataUrl,
      targets: list.map((it) => ({
        idx: it.idx,
        t: it.t,
        cx: Math.round(it.box.cx),
        cy: Math.round(it.box.cy)
      }))
    });
  }

  return crops;
}

function getBoxIoU(a, b) {
  const ix0 = Math.max(a.minX, b.minX);
  const iy0 = Math.max(a.minY, b.minY);
  const ix1 = Math.min(a.maxX, b.maxX);
  const iy1 = Math.min(a.maxY, b.maxY);
  const inter = Math.max(0, ix1 - ix0) * Math.max(0, iy1 - iy0);
  if (inter <= 0) return 0;
  const union = a.w * a.h + b.w * b.h - inter;
  return union > 0 ? inter / union : 0;
}

function normLabelText(s) {
  return String(s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]/g, '');
}

export function computeDenseTileGrid(natW, natH) {
  const w = Math.max(1, Number(natW) || 1);
  const h = Math.max(1, Number(natH) || 1);
  const aspect = w / h;
  const maxNat = Math.max(w, h);
  let cols = 3;
  let rows = 3;

  if (aspect <= 1 / 2.2) {
    cols = 2;
    rows = Math.min(6, Math.max(4, Math.round(h / Math.max(1, w * 0.52))));
  } else if (aspect <= 1 / 1.35) {
    cols = maxNat >= 1900 ? 3 : 2;
    rows = 4;
  } else if (aspect >= 2.2) {
    cols = Math.min(6, Math.max(4, Math.round(w / Math.max(1, h * 0.52))));
    rows = 2;
  } else if (aspect >= 1.35) {
    cols = 4;
    rows = maxNat >= 1900 ? 3 : 2;
  }

  return { cols, rows };
}

function buildDenseScanTiles(img, refW, refH) {
  const natW = img.naturalWidth || refW;
  const natH = img.naturalHeight || refH;
  const { cols, rows } = computeDenseTileGrid(natW, natH);

  const overlap = 0.18;
  const stepX = refW / cols;
  const stepY = refH / rows;
  const scaleX = natW / Math.max(1, refW);
  const scaleY = natH / Math.max(1, refH);
  const maxTileDim = 1024;
  const maxDataUrlLen = 340000;

  const tiles = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      let x0 = c * stepX - (c > 0 ? stepX * overlap : 0);
      let x1 = (c + 1) * stepX + (c < cols - 1 ? stepX * overlap : 0);
      let y0 = r * stepY - (r > 0 ? stepY * overlap : 0);
      let y1 = (r + 1) * stepY + (r < rows - 1 ? stepY * overlap : 0);

      x0 = Math.max(0, Math.round(x0));
      y0 = Math.max(0, Math.round(y0));
      x1 = Math.min(refW, Math.round(x1));
      y1 = Math.min(refH, Math.round(y1));
      const w = Math.max(1, x1 - x0);
      const h = Math.max(1, y1 - y0);

      const srcX = Math.max(0, Math.min(natW - 1, x0 * scaleX));
      const srcY = Math.max(0, Math.min(natH - 1, y0 * scaleY));
      const srcW = Math.max(1, Math.min(natW - srcX, w * scaleX));
      const srcH = Math.max(1, Math.min(natH - srcY, h * scaleY));

      // Dimensionar el lienzo según píxeles NATIVOS del recorte (no refW/refH ya reducidos)
      const outScale = Math.min(1, maxTileDim / Math.max(1, srcW, srcH));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(srcW * outScale));
      canvas.height = Math.max(1, Math.round(srcH * outScale));
      const ctx = canvas.getContext('2d');
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, srcX, srcY, srcW, srcH, 0, 0, canvas.width, canvas.height);

      let imageDataUrl = canvas.toDataURL('image/jpeg', 0.84);
      if (imageDataUrl.length > maxDataUrlLen) {
        imageDataUrl = canvas.toDataURL('image/jpeg', 0.74);
      }
      if (imageDataUrl.length > maxDataUrlLen) {
        imageDataUrl = canvas.toDataURL('image/jpeg', 0.65);
      }

      tiles.push({ x0, y0, w, h, srcX, srcY, srcW, srcH, imageDataUrl });
    }
  }
  return tiles;
}

export function mergeTileDetections(detections, _ocrLabels, refW) {
  const sameTextDist = Math.max(36, refW * 0.038);
  const items = (detections || [])
    .filter((d) => d && d.t && Array.isArray(d.c) && d.c.length >= 3)
    .map((d) => ({
      t: String(d.t).trim(),
      c: d.c,
      type: d.type === 'poly' ? 'poly' : 'rect',
      manual: false,
      anchored: Boolean(d.anchored),
      edgeMargin: typeof d.edgeMargin === 'number' ? d.edgeMargin : 9999,
      box: getLabelBox(d.c),
      norm: normLabelText(d.t)
    }));

  // Priorizar cajas no cortadas, luego ancladas a OCR, luego más alejadas del borde y textos más largos
  items.sort((a, b) => {
    const aClipped = a.edgeMargin < 10 ? 1 : 0;
    const bClipped = b.edgeMargin < 10 ? 1 : 0;
    if (aClipped !== bClipped) return aClipped - bClipped;
    if (a.anchored !== b.anchored) return a.anchored ? -1 : 1;
    if (Math.abs(b.edgeMargin - a.edgeMargin) > 8) return b.edgeMargin - a.edgeMargin;
    return b.norm.length - a.norm.length;
  });

  const kept = [];
  for (const cand of items) {
    if (!cand.norm) continue;
    let isDup = false;
    for (const ex of kept) {
      const iou = getBoxIoU(cand.box, ex.box);
      const cont = getBoxContainment(cand.box, ex.box);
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
      // Subcadenas (ej. "Gaba" vs "Gabaón", "Dan" vs "Jordán") solo son duplicado si se solapan físicamente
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

  return kept.map(({ t, c, type, manual, anchored }) => ({ t, c, type, manual, anchored }));
}

function findCollidingUnanchoredIndices(labels, limit = 24) {
  const boxes = labels.map((it) => getLabelBox(it.c));
  const out = [];
  for (let i = 0; i < labels.length; i++) {
    if (labels[i].anchored) continue;
    const nt = normLabelText(labels[i].t);
    let collides = false;
    for (let j = 0; j < labels.length; j++) {
      if (i === j || normLabelText(labels[j].t) === nt) continue;
      if (getBoxContainment(boxes[i], boxes[j]) >= 0.4 || getBoxIoU(boxes[i], boxes[j]) >= 0.2) {
        collides = true;
        break;
      }
    }
    if (collides) {
      out.push(i);
      if (out.length >= limit) break;
    }
  }
  return out;
}

async function applyCropRefinements(img, labels, refineIndices, refW, refH, token) {
  if (!Array.isArray(refineIndices) || refineIndices.length === 0 || !labels.length) return;
  const crops = buildRefinementCrops(img, labels, refineIndices, refW, refH);
  if (crops.length === 0) return;

  const cropRes = await fetch('/api/scan-refine-crops', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {})
    },
    body: JSON.stringify({
      width: refW,
      height: refH,
      crops
    })
  });
  if (!cropRes.ok) return;

  const cropData = await cropRes.json();
  const refineSet = new Set(refineIndices);

  for (const upd of cropData.updates || []) {
    if (!upd || !Number.isInteger(upd.idx) || !labels[upd.idx] || !Array.isArray(upd.c)) {
      continue;
    }
    const target = labels[upd.idx];
    const targetNorm = normLabelText(target.t);
    const oldBox = getLabelBox(target.c);
    const newBox = getLabelBox(upd.c);
    const newArea = newBox.w * newBox.h;

    let blocksAnchored = false;
    for (let j = 0; j < labels.length; j++) {
      if (j === upd.idx || refineSet.has(j)) continue;
      if (normLabelText(labels[j].t) === targetNorm) continue;
      const anchorBox = getLabelBox(labels[j].c);
      const anchorArea = anchorBox.w * anchorBox.h;
      const ratio = Math.max(newArea, anchorArea) / Math.max(1, Math.min(newArea, anchorArea));
      if (ratio >= 2.5) continue;
      const newCont = getBoxContainment(newBox, anchorBox);
      const oldCont = getBoxContainment(oldBox, anchorBox);
      if (newCont >= 0.78 && oldCont < 0.78) {
        blocksAnchored = true;
        break;
      }
    }

    if (!blocksAnchored) {
      labels[upd.idx] = {
        ...target,
        c: upd.c,
        type: upd.type === 'poly' ? 'poly' : 'rect'
      };
    }
  }
}

async function runTiledVisionScan(
  img,
  refW,
  refH,
  token,
  onProgress,
  startPct = 20,
  endPct = 95,
  { contrast = true } = {}
) {
  const tiles = buildDenseScanTiles(img, refW, refH);
  const span = endPct - startPct;
  const ocrEndPct = startPct + Math.round(span * 0.3);
  const visionEndPct = endPct - Math.round(span * 0.08);

  // Paso B: OCR adaptativo local por cuadrante (reutilizando un solo worker de Tesseract)
  const tileOcrLists = tiles.map(() => []);
  let ocrWorker = null;
  try {
    onProgress?.(`Preparando lector de texto para ${tiles.length} zonas...`, startPct);
    ocrWorker = await createWorker('spa', 1);
    await ocrWorker.setParameters({
      tessedit_pageseg_mode: '11',
      preserve_interword_spaces: '1'
    });

    for (let i = 0; i < tiles.length; i++) {
      const tile = tiles[i];
      const pct = startPct + Math.round(((i + 1) / tiles.length) * (ocrEndPct - startPct));
      onProgress?.(`Leyendo texto base en zonas (${i + 1}/${tiles.length})...`, pct);
      try {
        const { canvas, width: cw, height: ch } = buildTileOcrCanvas(
          img,
          tile.srcX,
          tile.srcY,
          tile.srcW,
          tile.srcH,
          contrast
        );
        const scaleToTileX = tile.w / Math.max(1, cw);
        const scaleToTileY = tile.h / Math.max(1, ch);
        const res = await ocrWorker.recognize(canvas, {}, { blocks: true });
        tileOcrLists[i] = dedupeLabels(
          extractLabelsFromBlocks(res?.data?.blocks, 1).map((item) => ({
            ...item,
            c: item.c.map((p) => [
              Math.round(p[0] * scaleToTileX),
              Math.round(p[1] * scaleToTileY)
            ])
          }))
        );
      } catch (tileErr) {
        console.warn(`No se pudo ejecutar OCR en zona ${i + 1}:`, tileErr);
      }
    }
  } catch (err) {
    console.warn('OCR local por zonas no disponible; continuando solo con visión:', err);
  } finally {
    if (ocrWorker) {
      try {
        await ocrWorker.terminate();
      } catch {
        // ignorar errores de cierre
      }
    }
  }

  // Paso C: Visión Gemma 4 + fusión OCR por lotes de 3 zonas
  const batchSize = 3;
  const allDetections = [];
  for (let i = 0; i < tiles.length; i += batchSize) {
    const batch = tiles.slice(i, i + batchSize).map((tile, offset) => ({
      x0: tile.x0,
      y0: tile.y0,
      w: tile.w,
      h: tile.h,
      imageDataUrl: tile.imageDataUrl,
      ocrLabels: tileOcrLists[i + offset] || []
    }));
    const done = Math.min(tiles.length, i + batch.length);
    const pct = ocrEndPct + Math.round((done / tiles.length) * (visionEndPct - ocrEndPct));
    onProgress?.(
      `Escaneando zonas en alta nitidez (${done}/${tiles.length})...`,
      Math.min(visionEndPct, pct)
    );
    const res = await fetch('/api/scan-tiles', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {})
      },
      body: JSON.stringify({
        width: refW,
        height: refH,
        tiles: batch
      })
    });
    if (!res.ok) {
      throw new Error(`Error al analizar cuadrantes (HTTP ${res.status})`);
    }
    const data = await res.json();
    if (Array.isArray(data.detections)) {
      allDetections.push(...data.detections);
    }
  }

  // Paso D: Fusión global entre zonas (priorizando cajas completas y ancladas a OCR)
  const merged = mergeTileDetections(allDetections, [], refW);

  // Paso E: Refinamiento de colisiones no ancladas en Stage 2
  const collidingIndices = findCollidingUnanchoredIndices(merged, 24);
  if (collidingIndices.length > 0) {
    onProgress?.('Afinando etiquetas cercanas sin anclar...', Math.min(endPct, visionEndPct + 2));
    try {
      await applyCropRefinements(img, merged, collidingIndices, refW, refH, token);
    } catch (err) {
      console.warn('No se pudo afinar colisiones entre zonas, conservando resultado:', err);
    }
  }

  return merged.map(({ t, c, type, manual }) => ({ t, c, type, manual }));
}

/**
 * Pipeline compartido de escaneo:
 * - Modo detallado (mapas altos/grandes o densos): escaneo por cuadrantes en resolución nativa + OCR adaptativo por zona.
 * - Modo estándar: Tesseract.js (contraste adaptativo) + /api/scan-refine + /api/scan-refine-crops,
 *   con escalación automática a cuadrantes si la pasada general devuelve 0 cajas de visión.
 */
export async function runMapScanPipeline(
  img,
  { contrast = true, detailed = false, onProgress } = {}
) {
  onProgress?.('Preparando imagen de alta nitidez...', 10);
  const natW = img.naturalWidth || 1200;
  const natH = img.naturalHeight || 900;
  const maxRefDim = 1800;
  const maxDetailedRefDim = 3000;
  const detailedScale = Math.min(1, maxDetailedRefDim / Math.max(natW, natH));
  const detailedRefW = Math.max(1, Math.round(natW * detailedScale));
  const detailedRefH = Math.max(1, Math.round(natH * detailedScale));
  const comp = compressImage(img, maxRefDim, 680000, 0.82);
  const token = await getCurrentIdToken();

  // Modo detallado directo por cuadrantes en resolución nativa + OCR local por zona
  if (detailed) {
    const labels = await runTiledVisionScan(
      img,
      detailedRefW,
      detailedRefH,
      token,
      onProgress,
      18,
      95,
      { contrast }
    );
    return {
      width: detailedRefW,
      height: detailedRefH,
      dataUrl: comp.dataUrl,
      mimeType: comp.mimeType,
      labels,
      missingLabels: [],
      engine: 'gemma-4-tiles-ocr'
    };
  }

  const visionComp = compressImage(img, 1280, 520000, 0.8);
  const ocrBaseW = Math.min(natW, 2000);
  const ocrBaseH = Math.round(natH * (ocrBaseW / Math.max(1, natW)));
  const maxOcrTarget = 2600;
  const desiredUpscale = Math.max(ocrBaseW, ocrBaseH) <= 1400 ? 1.8 : 1.0;
  const upscale = Math.min(desiredUpscale, maxOcrTarget / Math.max(ocrBaseW, ocrBaseH));
  const ocrCanvas = buildOcrCanvas(img, ocrBaseW, ocrBaseH, upscale, contrast);
  const ocrToCompX = comp.width / Math.max(1, ocrCanvas.width);
  const ocrToCompY = comp.height / Math.max(1, ocrCanvas.height);

  onProgress?.('Iniciando lector de texto...', 18);
  const worker = await createWorker('spa', 1, {
    logger: (m) => {
      if (m.status === 'recognizing text') {
        onProgress?.(
          `Leyendo nombres base (${Math.round((m.progress || 0) * 100)}%)...`,
          22 + (m.progress || 0) * 34
        );
      }
    }
  });

  let rawLabels = [];
  try {
    await worker.setParameters({
      tessedit_pageseg_mode: '11',
      preserve_interword_spaces: '1'
    });
    const res = await worker.recognize(ocrCanvas, {}, { blocks: true });
    rawLabels = dedupeLabels(
      extractLabelsFromBlocks(res?.data?.blocks, 1).map((item) => ({
        ...item,
        c: item.c.map((p) => [Math.round(p[0] * ocrToCompX), Math.round(p[1] * ocrToCompY)])
      }))
    );
  } finally {
    await worker.terminate();
  }

  onProgress?.(
    'Detectando todos los nombres y coordenadas (incluidos ríos y textos curvos)...',
    64
  );

  let refined = {
    labels: rawLabels.map(({ t, c, type, manual }) => ({ t, c, type, manual })),
    refineIndices: [],
    missingLabels: [],
    engine: 'local',
    visionCount: 0
  };

  try {
    const apiRes = await fetch('/api/scan-refine', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {})
      },
      body: JSON.stringify({
        rawLabels,
        imageDataUrl: visionComp.dataUrl,
        width: comp.width,
        height: comp.height
      })
    });
    if (apiRes.ok) {
      refined = await apiRes.json();
    }
  } catch (err) {
    console.warn('No se pudo contactar refinador en línea, usando OCR directo:', err);
  }

  // Escalación automática: si la pasada general devolvió 0 cajas de visión,
  // reintentar por cuadrantes en alta nitidez (resuelve mapas densos o muy alargados).
  if ((refined.visionCount ?? 0) === 0 && detailedRefW > 0 && detailedRefH > 0) {
    onProgress?.(
      'Mapa muy denso detectado: escaneando por cuadrantes en alta nitidez...',
      74
    );
    try {
      const tiledLabels = await runTiledVisionScan(
        img,
        detailedRefW,
        detailedRefH,
        token,
        onProgress,
        74,
        96,
        { contrast }
      );
      if (tiledLabels.length > 0) {
        return {
          width: detailedRefW,
          height: detailedRefH,
          dataUrl: comp.dataUrl,
          mimeType: comp.mimeType,
          labels: tiledLabels,
          missingLabels: [],
          engine: 'gemma-4-tiles-ocr'
        };
      }
    } catch (err) {
      console.warn('No se pudo escalar a escaneo por cuadrantes:', err);
    }
  }

  const labels = Array.isArray(refined.labels) ? refined.labels : [];
  const refineIndices = Array.isArray(refined.refineIndices) ? refined.refineIndices : [];

  if (refineIndices.length > 0 && labels.length > 0) {
    onProgress?.('Afinando ubicación exacta por zonas...', 82);
    try {
      const crops = buildRefinementCrops(img, labels, refineIndices, comp.width, comp.height);
      if (crops.length > 0) {
        const cropRes = await fetch('/api/scan-refine-crops', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(token ? { Authorization: `Bearer ${token}` } : {})
          },
          body: JSON.stringify({
            width: comp.width,
            height: comp.height,
            crops
          })
        });
        if (cropRes.ok) {
          const cropData = await cropRes.json();
          const refineSet = new Set(refineIndices);

          for (const upd of cropData.updates || []) {
            if (!upd || !Number.isInteger(upd.idx) || !labels[upd.idx] || !Array.isArray(upd.c)) {
              continue;
            }
            const target = labels[upd.idx];
            const targetNorm = normLabelText(target.t);
            const oldBox = getLabelBox(target.c);
            const newBox = getLabelBox(upd.c);
            const newArea = newBox.w * newBox.h;

            let blocksAnchored = false;
            for (let j = 0; j < labels.length; j++) {
              if (j === upd.idx || refineSet.has(j)) continue;
              if (normLabelText(labels[j].t) === targetNorm) continue;
              const anchorBox = getLabelBox(labels[j].c);
              const anchorArea = anchorBox.w * anchorBox.h;
              const ratio = Math.max(newArea, anchorArea) / Math.max(1, Math.min(newArea, anchorArea));
              if (ratio >= 2.5) continue;
              const newCont = getBoxContainment(newBox, anchorBox);
              const oldCont = getBoxContainment(oldBox, anchorBox);
              if (newCont >= 0.78 && oldCont < 0.78) {
                blocksAnchored = true;
                break;
              }
            }

            if (!blocksAnchored) {
              labels[upd.idx] = {
                ...target,
                c: upd.c,
                type: upd.type === 'poly' ? 'poly' : 'rect'
              };
            }
          }
        }
      }
    } catch (err) {
      console.warn('No se pudo afinar por zonas, conservando resultado base:', err);
    }
  }

  return {
    width: comp.width,
    height: comp.height,
    dataUrl: comp.dataUrl,
    mimeType: comp.mimeType,
    labels,
    missingLabels: refined.missingLabels || [],
    engine: refined.engine || 'local'
  };
}

export function createScanner(container, { getUser, toast, onMapSaved }) {
  let scanned = null;
  let loadedImg = null;
  let loadedFile = null;
  let isScanning = false;

  container.innerHTML = `
    <div class="scanner-view">
      <div class="scanner-container">
        <div class="scanner-card">
          <h2>Escáner inteligente de mapas</h2>
          <p class="lead">
            Las imágenes se guardan únicamente en este dispositivo (0 MB en la nube). Al escanear se envía una copia temporal para detectar los nombres y sus coordenadas (incluidos ríos, mares, textos curvos y recuadros de zoom) y se descarta al instante.
          </p>

          <div class="scanner-grid">
            <div>
              <div class="dropzone" id="s-dropzone">
                <div style="font-size:1.8rem;margin-bottom:6px;color:var(--accent);">⬡</div>
                <div style="font-weight:700;font-size:0.95rem;" id="s-drop-title">Arrastra una imagen o haz clic para elegir</div>
                <div style="font-size:0.8rem;color:var(--ink-muted);margin-top:4px;">Recomendado: imagen nítida en español</div>
                <input type="file" id="s-file-input" accept="image/*" style="display:none;">
              </div>

              <div class="form-field" style="margin-top:16px;">
                <label for="s-title">Título del mapa</label>
                <input type="text" id="s-title" placeholder="Ej: Viajes misioneros de Pablo">
              </div>

              <div class="form-field">
                <label for="s-category">Categoría / Época</label>
                <select id="s-category">
                  <option value="General">General</option>
                  <option value="Patriarcas">Patriarcas</option>
                  <option value="Éxodo">Éxodo</option>
                  <option value="Conquista">Conquista</option>
                  <option value="Jueces">Jueces</option>
                  <option value="Monarquía">Monarquía</option>
                  <option value="Exilio">Exilio y regreso</option>
                  <option value="Nuevo Testamento">Nuevo Testamento</option>
                  <option value="Geografía">Geografía</option>
                </select>
              </div>

              <label style="display:flex;align-items:center;gap:8px;font-size:0.84rem;color:var(--ink-muted);margin-bottom:8px;">
                <input type="checkbox" id="s-contrast" checked>
                Reforzar contraste y suprimir líneas rojas antes de escanear
              </label>

              <label style="display:flex;align-items:center;gap:8px;font-size:0.84rem;color:var(--ink-muted);margin-bottom:14px;">
                <input type="checkbox" id="s-detailed">
                Modo mapa detallado (escanear por cuadrantes para letra pequeña)
              </label>

              <div style="display:flex;gap:10px;flex-wrap:wrap;">
                <button type="button" class="btn-primary" id="s-btn-scan" disabled>Escanear mapa</button>
                <button type="button" class="btn-sea" id="s-btn-save" style="display:none;">Guardar y abrir en Editor</button>
              </div>

              <div class="scan-progress" id="s-progress" style="display:none;">
                <div style="font-size:0.84rem;font-weight:600;" id="s-progress-text">Preparando...</div>
                <div class="progress-bar-track">
                  <div class="progress-bar-fill" id="s-progress-bar" style="width:5%;"></div>
                </div>
              </div>
            </div>

            <div>
              <div style="font-size:0.8rem;font-weight:700;color:var(--ink-muted);margin-bottom:4px;" id="s-preview-label">Vista previa</div>
              <div id="s-res-diag" style="font-size:0.78rem;margin-bottom:8px;line-height:1.4;display:none;"></div>
              <div class="scan-preview-wrap" id="s-preview-wrap" style="min-height:180px;width:100%;display:flex;align-items:center;justify-content:center;background:var(--bg);">
                <span style="font-size:0.84rem;color:var(--ink-soft);">Selecciona una imagen para verla aquí</span>
              </div>
              <div id="s-results-summary" style="margin-top:12px;font-size:0.86rem;color:var(--ink-muted);line-height:1.5;"></div>
            </div>
          </div>
        </div>
      </div>
    </div>
  `;

  const dropzone = container.querySelector('#s-dropzone');
  const dropTitle = container.querySelector('#s-drop-title');
  const fileInput = container.querySelector('#s-file-input');
  const titleInput = container.querySelector('#s-title');
  const catInput = container.querySelector('#s-category');
  const contrastChk = container.querySelector('#s-contrast');
  const detailedChk = container.querySelector('#s-detailed');
  const btnScan = container.querySelector('#s-btn-scan');
  const btnSave = container.querySelector('#s-btn-save');
  const progressWrap = container.querySelector('#s-progress');
  const progressText = container.querySelector('#s-progress-text');
  const progressBar = container.querySelector('#s-progress-bar');
  const previewWrap = container.querySelector('#s-preview-wrap');
  const previewLabel = container.querySelector('#s-preview-label');
  const resDiagEl = container.querySelector('#s-res-diag');
  const summaryEl = container.querySelector('#s-results-summary');

  function setProgress(text, pct) {
    progressWrap.style.display = 'block';
    progressText.textContent = text;
    progressBar.style.width = `${Math.max(4, Math.min(100, pct))}%`;
  }

  function renderPreview(dataUrl, width, height, labels = []) {
    previewWrap.innerHTML = `
      <img src="${dataUrl}" alt="Vista previa del mapa escaneado">
      <svg viewBox="0 0 ${width} ${height}">
        ${labels
          .map(
            (l) =>
              `<polygon points="${l.c.map((p) => p.join(',')).join(' ')}" fill="rgba(255,220,80,0.32)" stroke="#9e2a2b" stroke-width="2" vector-effect="non-scaling-stroke"><title>${escapeHtml(l.t)}</title></polygon>`
          )
          .join('')}
      </svg>
    `;
  }

  async function handleFile(file) {
    if (!file || !file.type.startsWith('image/')) {
      toast?.('Por favor selecciona una imagen válida', 'error');
      return;
    }
    scanned = null;
    loadedFile = null;
    btnSave.style.display = 'none';
    summaryEl.innerHTML = '';

    try {
      loadedImg = await fileToImage(file);
      loadedFile = file;
      const natW = loadedImg.naturalWidth;
      const natH = loadedImg.naturalHeight;
      const minDim = Math.min(natW, natH);
      const maxDim = Math.max(natW, natH);
      const aspect = maxDim / Math.max(1, minDim);
      const autoDetailed = aspect >= 1.45 || maxDim >= 1800;
      detailedChk.checked = autoDetailed;

      const comp = compressImage(loadedImg, 1800, 680000);
      dropTitle.textContent = file.name;
      if (!titleInput.value.trim()) {
        titleInput.value = file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
      }
      previewLabel.textContent = `Vista previa (${natW} × ${natH} px original)`;
      resDiagEl.style.display = 'block';
      if (minDim < 700) {
        resDiagEl.style.color = '#8c5f08';
        resDiagEl.textContent = `⚠️ Resolución baja (${natW} × ${natH} px): las letras muy pequeñas pueden salir borrosas; si tienes una imagen más grande, súbela para mejor precisión.`;
      } else if (autoDetailed) {
        resDiagEl.style.color = 'var(--sea)';
        resDiagEl.textContent = `✓ Buena nitidez (${natW} × ${natH} px) — Modo detallado por cuadrantes activado automáticamente.`;
      } else {
        resDiagEl.style.color = 'var(--ink-muted)';
        resDiagEl.textContent = `✓ Resolución adecuada (${natW} × ${natH} px).`;
      }
      renderPreview(comp.dataUrl, comp.width, comp.height, []);
      btnScan.disabled = false;
    } catch (err) {
      toast?.(err.message || 'Error al cargar imagen', 'error');
    }
  }

  dropzone.addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', () => handleFile(fileInput.files?.[0]));
  dropzone.addEventListener('dragover', (e) => {
    e.preventDefault();
    dropzone.classList.add('drag');
  });
  dropzone.addEventListener('dragleave', () => dropzone.classList.remove('drag'));
  dropzone.addEventListener('drop', (e) => {
    e.preventDefault();
    dropzone.classList.remove('drag');
    handleFile(e.dataTransfer?.files?.[0]);
  });

  btnScan.addEventListener('click', async () => {
    if (!loadedImg || isScanning) return;
    isScanning = true;
    btnScan.disabled = true;
    btnSave.style.display = 'none';

    try {
      const result = await runMapScanPipeline(loadedImg, {
        contrast: contrastChk.checked,
        detailed: detailedChk.checked,
        onProgress: setProgress
      });

      scanned = {
        title: titleInput.value.trim() || 'Mapa nuevo',
        category: catInput.value,
        ...result
      };

      setProgress(`¡Escaneo completado! ${scanned.labels.length} etiquetas ubicadas.`, 100);
      renderPreview(scanned.dataUrl, scanned.width, scanned.height, scanned.labels);
      const sampleChips = scanned.labels
        .slice(0, 24)
        .map((l) => `<span class="place-index-chip" style="cursor:default;">${escapeHtml(l.t)}</span>`)
        .join('');
      summaryEl.innerHTML = `
        <strong>${scanned.labels.length}</strong> etiquetas ubicadas automáticamente.
        ${
          scanned.missingLabels.length > 0
            ? `<br>Además se identificaron <strong>${scanned.missingLabels.length}</strong> nombres pendientes (<em>${escapeHtml(
                scanned.missingLabels.slice(0, 8).join(', ')
              )}${scanned.missingLabels.length > 8 ? '…' : ''}</em>) que aparecerán en la bandeja del Editor para ubicarlos con un clic.`
            : ''
        }
        ${sampleChips ? `<div class="place-index-list" style="margin-top:8px;">${sampleChips}${scanned.labels.length > 24 ? `<span style="font-size:0.75rem;color:var(--ink-soft);align-self:center;">+${scanned.labels.length - 24} más</span>` : ''}</div>` : ''}
      `;
      btnSave.style.display = 'inline-flex';
      toast?.(`Escaneo listo: ${scanned.labels.length} etiquetas`, 'ok');
    } catch (err) {
      setProgress(`Error: ${err.message || 'No se pudo escanear'}`, 100);
      toast?.(err.message || 'Error durante el escaneo', 'error');
    } finally {
      isScanning = false;
      btnScan.disabled = false;
    }
  });

  btnSave.addEventListener('click', async () => {
    if (!scanned || !loadedImg || !loadedFile) return;
    const user = getUser();
    btnSave.disabled = true;
    try {
      const baseSlug = crearSlug(titleInput.value.trim() || scanned.title).slice(0, 90);
      const id = `${baseSlug}-${Date.now().toString(36).slice(-4)}`;
      const refW = loadedImg.naturalWidth || scanned.width;
      const refH = loadedImg.naturalHeight || scanned.height;
      const sx = scanned.width ? refW / scanned.width : 1;
      const sy = scanned.height ? refH / scanned.height : 1;
      const scaledLabels = (scanned.labels || []).map((l) => ({
        t: String(l.t || '').trim(),
        c: (l.c || []).map((p) => [Math.round(p[0] * sx), Math.round(p[1] * sy)]),
        type: l.type === 'rect' ? 'rect' : 'poly',
        manual: Boolean(l.manual)
      }));

      await saveLocalMapImage(id, loadedFile, {
        fileName: loadedFile.name,
        mimeType: loadedFile.type || 'image/jpeg',
        width: refW,
        height: refH
      });
      clearMapImageCache(id);
      const saved = await saveMap(
        {
          id,
          slug: id,
          title: titleInput.value.trim() || scanned.title,
          category: catInput.value,
          imageSource: 'local',
          imageUrl: '',
          localFileName: loadedFile.name,
          refW,
          refH,
          data: scaledLabels,
          missingLabels: scanned.missingLabels
        },
        user,
        { isNew: true }
      );
      toast?.('Mapa guardado (imagen local, etiquetas sincronizadas)', 'ok');
      onMapSaved?.(saved.id);
    } catch (err) {
      toast?.(err.message || 'Error al guardar el mapa', 'error');
    } finally {
      btnSave.disabled = false;
    }
  });

  return {};
}
