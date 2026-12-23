// Almacén local de imágenes en IndexedDB + emparejamiento inteligente + modal gestor
// Ninguna imagen de mapa se guarda en la nube (0 MB en servidores).

const DB_NAME = 'atlas-biblico-local-images';
const DB_VERSION = 1;
const STORE_NAME = 'images';

export const DEFAULT_LOCAL_FILENAMES = {
  'naciones-expulsadas': 'Naciones que habían de ser expulsadas.jpg',
  'ruta-del-exodo': 'Ruta del éxodo.jpg',
  'patriarcas-tierra-prometida': 'El mundo de los patriarcas (en la Tierra Prometida).jpg',
  'patriarcas-vista-general': 'El mundo de los patriarcas (vista general).jpg',
  'tierras-de-la-biblia': 'Las tierras de la Biblia y ciudades principales.jpg',
  'seccion-transversal': 'Sección transversal de la Tierra Prometida.jpg',
  'topografia-tierra-prometida': 'Topografía de la Tierra Prometida.jpg',
  'tribus-y-jueces': 'Tribus y jueces.jpg',
  'fronteras-salomon': 'Fronteras (en el tiempo de Salomón).jpg',
  'david-y-salomon-caminos': 'David y Salomón (caminos).jpg'
};

const objectUrlCache = new Map();
let dbPromise = null;

function openDb() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'mapId' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => {
      dbPromise = null;
      reject(req.error || new Error('No se pudo abrir almacenamiento local'));
    };
  });
  return dbPromise;
}

function txPromise(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Error en almacenamiento local'));
  });
}

function revokeUrl(mapId) {
  const prev = objectUrlCache.get(mapId);
  if (prev) {
    try {
      URL.revokeObjectURL(prev);
    } catch {
      // ignorar
    }
    objectUrlCache.delete(mapId);
  }
}

export function clearLocalImageUrlCache(mapId) {
  if (mapId) {
    revokeUrl(mapId);
    return;
  }
  for (const url of objectUrlCache.values()) {
    try {
      URL.revokeObjectURL(url);
    } catch {
      // ignorar
    }
  }
  objectUrlCache.clear();
}

export function getSuggestedFileName(mapObj) {
  if (!mapObj) return 'mapa.jpg';
  if (mapObj.localFileName) return String(mapObj.localFileName);
  if (DEFAULT_LOCAL_FILENAMES[mapObj.id]) return DEFAULT_LOCAL_FILENAMES[mapObj.id];
  return `${mapObj.title || mapObj.slug || 'mapa'}.jpg`;
}

export function formatBytes(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

export function dataUrlToBlob(dataUrl) {
  const str = String(dataUrl || '');
  const idx = str.indexOf(',');
  if (idx === -1) return new Blob([], { type: 'image/jpeg' });
  const header = str.slice(0, idx);
  const b64 = str.slice(idx + 1);
  const mimeMatch = header.match(/data:([^;]+)/);
  const mimeType = mimeMatch ? mimeMatch[1] : 'image/jpeg';
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: mimeType });
}

export async function saveLocalMapImage(mapId, blob, meta = {}) {
  const db = await openDb();
  const tx = db.transaction(STORE_NAME, 'readwrite');
  const store = tx.objectStore(STORE_NAME);
  const record = {
    mapId,
    blob,
    mimeType: meta.mimeType || blob.type || 'image/jpeg',
    fileName: String(meta.fileName || `${mapId}.jpg`).slice(0, 160),
    size: Number(blob.size || meta.size || 0),
    width: Number(meta.width) || 0,
    height: Number(meta.height) || 0,
    updatedAt: new Date().toISOString()
  };
  await txPromise(store.put(record));
  revokeUrl(mapId);
  const url = URL.createObjectURL(blob);
  objectUrlCache.set(mapId, url);
  return { ...record, url };
}

export async function getLocalMapImageRecord(mapId) {
  if (!mapId) return null;
  const db = await openDb();
  const tx = db.transaction(STORE_NAME, 'readonly');
  const store = tx.objectStore(STORE_NAME);
  return (await txPromise(store.get(mapId))) || null;
}

export async function getLocalMapImageUrl(mapId) {
  if (!mapId) return '';
  if (objectUrlCache.has(mapId)) return objectUrlCache.get(mapId);
  const record = await getLocalMapImageRecord(mapId);
  if (!record || !record.blob) return '';
  const url = URL.createObjectURL(record.blob);
  objectUrlCache.set(mapId, url);
  return url;
}

export async function hasLocalMapImage(mapId) {
  if (!mapId) return false;
  const db = await openDb();
  const tx = db.transaction(STORE_NAME, 'readonly');
  const store = tx.objectStore(STORE_NAME);
  const key = await txPromise(store.getKey(mapId));
  return key !== undefined;
}

export async function deleteLocalMapImage(mapId) {
  if (!mapId) return;
  revokeUrl(mapId);
  const db = await openDb();
  const tx = db.transaction(STORE_NAME, 'readwrite');
  const store = tx.objectStore(STORE_NAME);
  await txPromise(store.delete(mapId));
}

export async function listLocalImageMeta() {
  const db = await openDb();
  const tx = db.transaction(STORE_NAME, 'readonly');
  const store = tx.objectStore(STORE_NAME);
  const rows = (await txPromise(store.getAll())) || [];
  const metaMap = new Map();
  let totalBytes = 0;
  for (const r of rows) {
    const size = Number(r.size || r.blob?.size || 0);
    totalBytes += size;
    metaMap.set(r.mapId, {
      fileName: r.fileName || `${r.mapId}.jpg`,
      size,
      mimeType: r.mimeType || r.blob?.type || 'image/jpeg',
      width: Number(r.width) || 0,
      height: Number(r.height) || 0,
      updatedAt: r.updatedAt || ''
    });
  }
  return { metaMap, totalBytes };
}

function normalizeFileName(name) {
  return String(name || '')
    .replace(/\.[^.]+$/, '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function tokenizeName(norm) {
  return new Set(
    String(norm || '')
      .split(' ')
      .filter((tok) => tok.length >= 3)
  );
}

function diceSimilarity(setA, setB) {
  if (setA.size === 0 || setB.size === 0) return 0;
  let inter = 0;
  for (const t of setA) {
    if (setB.has(t)) inter++;
  }
  return (2 * inter) / (setA.size + setB.size);
}

function isImageFile(file) {
  if (!file) return false;
  if (file.type && file.type.startsWith('image/')) return true;
  return /\.(jpe?g|png|webp)$/i.test(file.name || '');
}

export function matchFilesToMaps(fileList, maps) {
  const files = [...(fileList || [])].filter(isImageFile);
  const mapList = [...(maps || [])];
  const usedFiles = new Set();
  const usedMaps = new Set();
  const matched = [];

  const fileInfos = files.map((file, idx) => {
    const norm = normalizeFileName(file.name);
    return { idx, file, norm, tokens: tokenizeName(norm) };
  });

  const mapInfos = mapList.map((map) => {
    const suggestedNorm = normalizeFileName(getSuggestedFileName(map));
    const localNorm = normalizeFileName(map.localFileName || '');
    const slugNorm = normalizeFileName(map.slug || map.id);
    const idNorm = normalizeFileName(map.id);
    const titleNorm = normalizeFileName(map.title);
    return {
      map,
      suggestedNorm,
      localNorm,
      slugNorm,
      idNorm,
      titleNorm,
      tokens: tokenizeName(`${suggestedNorm} ${titleNorm}`)
    };
  });

  const assignExact = (getTargets) => {
    for (const fi of fileInfos) {
      if (usedFiles.has(fi.idx) || !fi.norm) continue;
      for (const mi of mapInfos) {
        if (usedMaps.has(mi.map.id)) continue;
        const targets = getTargets(mi).filter(Boolean);
        if (targets.includes(fi.norm)) {
          usedFiles.add(fi.idx);
          usedMaps.add(mi.map.id);
          matched.push({ map: mi.map, file: fi.file });
          break;
        }
      }
    }
  };

  // Prioridad 1: nombre original sugerido / guardado
  assignExact((mi) => [mi.suggestedNorm, mi.localNorm]);
  // Prioridad 2: slug / id
  assignExact((mi) => [mi.slugNorm, mi.idNorm]);
  // Prioridad 3: título completo
  assignExact((mi) => [mi.titleNorm]);

  // Prioridad 4: similitud por tokens (Dice >= 0.72)
  const candidates = [];
  for (const fi of fileInfos) {
    if (usedFiles.has(fi.idx)) continue;
    for (const mi of mapInfos) {
      if (usedMaps.has(mi.map.id)) continue;
      const score = Math.max(
        diceSimilarity(fi.tokens, tokenizeName(mi.suggestedNorm)),
        diceSimilarity(fi.tokens, tokenizeName(mi.titleNorm)),
        diceSimilarity(fi.tokens, mi.tokens)
      );
      if (score >= 0.72) {
        candidates.push({ fIdx: fi.idx, map: mi.map, file: fi.file, score });
      }
    }
  }
  candidates.sort((a, b) => b.score - a.score);
  for (const c of candidates) {
    if (usedFiles.has(c.fIdx) || usedMaps.has(c.map.id)) continue;
    usedFiles.add(c.fIdx);
    usedMaps.add(c.map.id);
    matched.push({ map: c.map, file: c.file });
  }

  const unmatched = fileInfos
    .filter((fi) => !usedFiles.has(fi.idx))
    .map((fi) => fi.file.name);

  return { matched, unmatched };
}

export async function importFilesToLocalStore(fileList, maps) {
  const { matched, unmatched } = matchFilesToMaps(fileList, maps);
  const saved = [];
  for (const pair of matched) {
    await saveLocalMapImage(pair.map.id, pair.file, {
      fileName: pair.file.name,
      mimeType: pair.file.type || 'image/jpeg'
    });
    saved.push({
      mapId: pair.map.id,
      title: pair.map.title,
      fileName: pair.file.name
    });
  }
  return { matched: saved, unmatched };
}

function escapeHtml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function openLocalImagesModal({ getMaps, toast, onImagesChanged }) {
  document.getElementById('local-images-modal')?.remove();

  const backdrop = document.createElement('div');
  backdrop.id = 'local-images-modal';
  backdrop.className = 'local-modal-backdrop';
  backdrop.innerHTML = `
    <div class="local-modal" role="dialog" aria-modal="true" aria-labelledby="local-modal-title">
      <div class="local-modal-head">
        <div>
          <h2 id="local-modal-title">Imágenes en este dispositivo</h2>
          <p class="local-modal-sub">
            Tus imágenes nunca se guardan en GitHub ni en Firestore: permanecen únicamente en este navegador. En la nube solo se sincronizan los nombres y coordenadas.
          </p>
        </div>
        <button type="button" class="btn-icon" id="lm-close" title="Cerrar">×</button>
      </div>

      <div class="local-modal-summary" id="lm-summary">Calculando estado...</div>

      <div class="local-modal-actions">
        <button type="button" class="btn-primary" id="lm-pick-folder">📁 Seleccionar carpeta</button>
        <button type="button" class="btn-secondary" id="lm-pick-files">🖼 Seleccionar varios archivos</button>
        <input type="file" id="lm-input-folder" webkitdirectory multiple accept="image/*" style="display:none;">
        <input type="file" id="lm-input-files" multiple accept="image/*" style="display:none;">
        <input type="file" id="lm-input-single" accept="image/*" style="display:none;">
      </div>

      <div class="local-dropzone" id="lm-dropzone">
        Arrastra aquí tus imágenes de mapas (JPG, PNG o WebP) para vincularlas automáticamente por nombre
      </div>

      <div class="local-map-list" id="lm-list"></div>
    </div>
  `;

  document.body.appendChild(backdrop);

  const summaryEl = backdrop.querySelector('#lm-summary');
  const listEl = backdrop.querySelector('#lm-list');
  const inputFolder = backdrop.querySelector('#lm-input-folder');
  const inputFiles = backdrop.querySelector('#lm-input-files');
  const inputSingle = backdrop.querySelector('#lm-input-single');
  const dropzone = backdrop.querySelector('#lm-dropzone');
  let targetMapId = null;

  async function renderList() {
    const maps = getMaps() || [];
    const { metaMap, totalBytes } = await listLocalImageMeta();
    const linkedCount = maps.filter((m) => metaMap.has(m.id)).length;
    summaryEl.innerHTML = `
      <span class="local-pill cloud">0 MB de imágenes en la nube</span>
      <span class="local-pill local">${formatBytes(totalBytes)} solo en este dispositivo</span>
      <span class="local-pill ${linkedCount === maps.length && maps.length > 0 ? 'ok' : 'warn'}">
        ${linkedCount} / ${maps.length} mapas vinculados
      </span>
    `;

    if (maps.length === 0) {
      listEl.innerHTML = '<div class="local-empty">Aún no hay mapas registrados.</div>';
      return;
    }

    listEl.innerHTML = maps
      .map((m) => {
        const meta = metaMap.get(m.id);
        const suggested = getSuggestedFileName(m);
        return `
          <div class="local-map-row ${meta ? 'linked' : 'missing'}">
            <div class="local-map-info">
              <div class="local-map-title">${escapeHtml(m.title)}</div>
              <div class="local-map-meta">
                ${
                  meta
                    ? `<span class="local-status-ok">✓ En este equipo (${formatBytes(meta.size)})</span> · ${escapeHtml(meta.fileName)}`
                    : `<span class="local-status-missing">Pendiente</span> · archivo sugerido: <em>${escapeHtml(suggested)}</em>`
                }
              </div>
            </div>
            <div class="local-map-btns">
              ${
                meta
                  ? `<button type="button" class="btn-icon" data-download-id="${escapeHtml(m.id)}" title="Descargar copia local a tu equipo">↓</button>`
                  : ''
              }
              <button type="button" class="btn-secondary" style="padding:5px 10px;font-size:0.78rem;" data-pick-id="${escapeHtml(m.id)}">
                ${meta ? 'Cambiar' : 'Elegir'}
              </button>
            </div>
          </div>
        `;
      })
      .join('');

    listEl.querySelectorAll('[data-pick-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        targetMapId = btn.dataset.pickId;
        inputSingle.value = '';
        inputSingle.click();
      });
    });

    listEl.querySelectorAll('[data-download-id]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const mapId = btn.dataset.downloadId;
        const rec = await getLocalMapImageRecord(mapId);
        if (!rec || !rec.blob) return;
        const mapObj = (getMaps() || []).find((m) => m.id === mapId);
        const url = URL.createObjectURL(rec.blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = rec.fileName || getSuggestedFileName(mapObj);
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        toast?.('Copia local descargada', 'ok');
      });
    });
  }

  async function handleBatchFiles(files) {
    if (!files || files.length === 0) return;
    try {
      const { matched, unmatched } = await importFilesToLocalStore(files, getMaps() || []);
      await renderList();
      onImagesChanged?.();
      if (matched.length > 0) {
        const extra = unmatched.length > 0 ? ` (${unmatched.length} sin coincidencia)` : '';
        toast?.(`${matched.length} imagen(es) vinculada(s) en este dispositivo${extra}`, 'ok');
      } else {
        toast?.(
          'No coincidieron nombres de archivo; usa "Elegir" junto a cada mapa para vincularlos',
          'error'
        );
      }
    } catch (err) {
      toast?.(err.message || 'No se pudieron vincular las imágenes', 'error');
    }
  }

  const closeModal = () => {
    document.removeEventListener('keydown', onKeyDown);
    backdrop.remove();
  };

  const onKeyDown = (e) => {
    if (e.key === 'Escape') closeModal();
  };

  document.addEventListener('keydown', onKeyDown);
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) closeModal();
  });
  backdrop.querySelector('#lm-close').addEventListener('click', closeModal);
  backdrop.querySelector('#lm-pick-folder').addEventListener('click', () => {
    inputFolder.value = '';
    inputFolder.click();
  });
  backdrop.querySelector('#lm-pick-files').addEventListener('click', () => {
    inputFiles.value = '';
    inputFiles.click();
  });

  inputFolder.addEventListener('change', () => handleBatchFiles(inputFolder.files));
  inputFiles.addEventListener('change', () => handleBatchFiles(inputFiles.files));
  inputSingle.addEventListener('change', async () => {
    const file = inputSingle.files?.[0];
    if (!file || !targetMapId) return;
    try {
      await saveLocalMapImage(targetMapId, file, {
        fileName: file.name,
        mimeType: file.type || 'image/jpeg'
      });
      await renderList();
      onImagesChanged?.();
      toast?.('Imagen guardada en este dispositivo', 'ok');
    } catch (err) {
      toast?.(err.message || 'No se pudo guardar la imagen', 'error');
    } finally {
      targetMapId = null;
    }
  });

  dropzone.addEventListener('dragover', (e) => {
    e.preventDefault();
    dropzone.classList.add('drag');
  });
  dropzone.addEventListener('dragleave', () => dropzone.classList.remove('drag'));
  dropzone.addEventListener('drop', (e) => {
    e.preventDefault();
    dropzone.classList.remove('drag');
    handleBatchFiles(e.dataTransfer?.files);
  });

  renderList();
  return { close: closeModal, refresh: renderList };
}
