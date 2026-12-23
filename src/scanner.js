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

function buildOcrCanvas(img, targetW, targetH, upscale = 1, contrast = false) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(targetW * upscale);
  canvas.height = Math.round(targetH * upscale);
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

  // Preprocesamiento suave para mapas: suprime líneas rojas de ruta y realza tinta oscura/azul
  const id = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const d = id.data;
  for (let i = 0; i < d.length; i += 4) {
    const r = d[i];
    const g = d[i + 1];
    const b = d[i + 2];
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    const isStrongRedLine = r > 155 && r - g > 65 && r - b > 65;
    if (contrast) {
      const base = isStrongRedLine ? 235 : lum;
      const enhanced = Math.min(255, Math.max(0, (base - 135) * 1.65 + 135));
      d[i] = d[i + 1] = d[i + 2] = enhanced;
    } else if (isStrongRedLine) {
      d[i] = d[i + 1] = d[i + 2] = 225;
    } else {
      d[i] = d[i + 1] = d[i + 2] = lum;
    }
  }
  ctx.putImageData(id, 0, 0);
  return canvas;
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

/**
 * Pipeline compartido de escaneo: Tesseract.js (OCR preciso en español) +
 * Gemma 4 Vision Grounding en /api/scan-refine (detecta textos curvos, azules, pequeños y recuadros de zoom) +
 * Refinamiento de recortes ampliados en /api/scan-refine-crops para etiquetas no ancladas a OCR.
 */
export async function runMapScanPipeline(img, { contrast = true, onProgress } = {}) {
  onProgress?.('Preparando imagen de alta nitidez...', 10);
  const comp = compressImage(img, 1400, 680000, 0.82);
  const visionComp = compressImage(img, 1280, 520000, 0.8);
  const upscale = Math.max(comp.width, comp.height) <= 1400 ? 2 : 1;
  const ocrCanvas = buildOcrCanvas(img, comp.width, comp.height, upscale, contrast);

  onProgress?.('Iniciando lector de texto...', 18);
  const worker = await createWorker('spa', 1, {
    logger: (m) => {
      if (m.status === 'recognizing text') {
        onProgress?.(
          `Leyendo nombres base (${Math.round((m.progress || 0) * 100)}%)...`,
          22 + (m.progress || 0) * 38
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
    rawLabels = dedupeLabels(extractLabelsFromBlocks(res?.data?.blocks, 1 / upscale));
  } finally {
    await worker.terminate();
  }

  onProgress?.(
    'Detectando todos los nombres y coordenadas (incluidos ríos y textos curvos)...',
    68
  );

  const token = await getCurrentIdToken();
  let refined = {
    labels: rawLabels.map(({ t, c, type, manual }) => ({ t, c, type, manual })),
    refineIndices: [],
    missingLabels: [],
    engine: 'local'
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
          const normKey = (s) =>
            String(s || '')
              .toLowerCase()
              .normalize('NFD')
              .replace(/[\u0300-\u036f]/g, '')
              .replace(/[^a-z0-9]/g, '');

          for (const upd of cropData.updates || []) {
            if (!upd || !Number.isInteger(upd.idx) || !labels[upd.idx] || !Array.isArray(upd.c)) {
              continue;
            }
            const target = labels[upd.idx];
            const targetNorm = normKey(target.t);
            const oldBox = getLabelBox(target.c);
            const newBox = getLabelBox(upd.c);
            const newArea = newBox.w * newBox.h;

            let blocksAnchored = false;
            for (let j = 0; j < labels.length; j++) {
              if (j === upd.idx || refineSet.has(j)) continue;
              if (normKey(labels[j].t) === targetNorm) continue;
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

              <label style="display:flex;align-items:center;gap:8px;font-size:0.84rem;color:var(--ink-muted);margin-bottom:14px;">
                <input type="checkbox" id="s-contrast" checked>
                Reforzar contraste y suprimir líneas rojas antes de escanear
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
              <div style="font-size:0.8rem;font-weight:700;color:var(--ink-muted);margin-bottom:8px;" id="s-preview-label">Vista previa</div>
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
  const btnScan = container.querySelector('#s-btn-scan');
  const btnSave = container.querySelector('#s-btn-save');
  const progressWrap = container.querySelector('#s-progress');
  const progressText = container.querySelector('#s-progress-text');
  const progressBar = container.querySelector('#s-progress-bar');
  const previewWrap = container.querySelector('#s-preview-wrap');
  const previewLabel = container.querySelector('#s-preview-label');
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
      const comp = compressImage(loadedImg, 1400, 680000);
      dropTitle.textContent = file.name;
      if (!titleInput.value.trim()) {
        titleInput.value = file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
      }
      previewLabel.textContent = `Vista previa (${loadedImg.naturalWidth} × ${loadedImg.naturalHeight} px original)`;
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
