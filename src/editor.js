import { calcularCentroideYBounds, normalizar } from './search.js';
import { deleteMapRecord, resolveMapImageUrl, saveMap } from './firebase.js';
import { getSuggestedFileName, saveLocalMapImage } from './localImages.js';
import { runMapScanPipeline } from './scanner.js';

function escapeHtml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function deepClone(x) {
  return JSON.parse(JSON.stringify(x));
}

export function createEditor(
  container,
  { getMaps, getUser, toast, onMapsChanged, onOpenLocalImages, onLocalImagesChanged, onRenameMap }
) {
  let workingMap = null; // copia editable del mapa activo
  let isDirty = false;
  let selectedIdx = -1;
  let tool = 'select'; // select | hand | rect | poly | moveall
  let showLabels = true;
  let view = { scale: 1, x: 20, y: 20 };
  let natW = 1200;
  let natH = 1573;
  let history = [];
  let redoStack = [];
  let labelFilter = '';
  let armedMissingName = null;

  let isPanning = false;
  let panStart = { x: 0, y: 0 };
  let isDrawing = false;
  let rectStart = null;
  let rectEl = null;
  let polyPts = [];
  let polyTempEl = null;
  let drag = null; // { type: shape|vertex|resize|rotate|moveall, ... }
  let spaceHeld = false;

  container.innerHTML = `
    <div class="editor-layout">
      <div class="editor-main">
        <div class="editor-toolbar">
          <select id="e-sel-map" title="Seleccionar mapa"></select>
          <button type="button" class="btn-icon" id="e-btn-rename-map" title="Cambiar nombre o categoría del mapa">✎</button>
          <button type="button" class="btn-icon" id="e-btn-undo" title="Deshacer (Ctrl+Z)" disabled>↩</button>
          <button type="button" class="btn-icon" id="e-btn-redo" title="Rehacer (Ctrl+Y)" disabled>↪</button>
          <div class="toolbar-sep"></div>
          <button type="button" class="btn-icon active" id="e-tool-select" title="Seleccionar / Editar">⌖</button>
          <button type="button" class="btn-icon" id="e-tool-hand" title="Mover mapa (Espacio)">✋</button>
          <button type="button" class="btn-icon" id="e-tool-rect" title="Dibujar rectángulo">▭</button>
          <button type="button" class="btn-icon" id="e-tool-poly" title="Dibujar polígono (Enter para cerrar)">⬠</button>
          <button type="button" class="btn-icon" id="e-tool-moveall" title="Mover toda la capa">✥</button>
          <div class="toolbar-sep"></div>
          <button type="button" class="btn-secondary" id="e-btn-convert" style="padding:6px 9px;font-size:0.78rem;" disabled>⇄ Tipo</button>
          <button type="button" class="btn-icon" id="e-btn-rename" title="Renombrar etiqueta" disabled>✎</button>
          <button type="button" class="btn-icon" id="e-btn-delete" title="Eliminar etiqueta (Supr)" disabled>🗑</button>
          <div class="scale-inline" title="Escala global de todas las cajas">
            <span>Escala</span>
            <input type="range" id="e-scale-slider" min="0.5" max="1.8" step="0.01" value="1">
            <span id="e-scale-val">1.00×</span>
            <button type="button" class="btn-secondary" id="e-btn-apply-scale" style="padding:3px 7px;font-size:0.72rem;">Aplicar</button>
          </div>
          <label style="font-size:0.8rem;display:inline-flex;align-items:center;gap:4px;margin-left:4px;">
            <input type="checkbox" id="e-chk-labels" checked> Nombres
          </label>
          <div style="margin-left:auto;display:flex;gap:6px;align-items:center;">
            <button type="button" class="btn-sea" id="e-btn-rescan" style="padding:6px 10px;font-size:0.78rem;" title="Volver a escanear este mapa automáticamente">↻ Re-escanear</button>
            <button type="button" class="btn-secondary" id="e-btn-export" title="Descargar datos.js" style="padding:6px 10px;font-size:0.78rem;">Exportar</button>
            <button type="button" class="btn-secondary" id="e-btn-import" title="Importar datos.js" style="padding:6px 10px;font-size:0.78rem;">Importar</button>
            <input type="file" id="e-import-file" accept=".js,.json" style="display:none;">
            <button type="button" class="btn-danger" id="e-btn-delete-map" title="Eliminar este mapa">Borrar mapa</button>
            <button type="button" class="btn-primary" id="e-btn-save" style="padding:8px 16px;font-size:0.84rem;">Guardar cambios</button>
          </div>
        </div>

        <div class="canvas-viewport" id="e-viewport">
          <div class="canvas-world" id="e-world">
            <div class="map-wrapper" id="e-wrapper">
              <img id="e-img" alt="Mapa en edición">
              <svg id="e-svg">
                <g id="e-layer-shapes"></g>
                <g id="e-layer-temp"></g>
                <g id="e-layer-ui"></g>
              </svg>
              <div class="labels-layer" id="e-labels"></div>
            </div>
          </div>
          <div class="editor-missing-overlay" id="e-missing-overlay"></div>
          <div class="zoom-badge" id="e-zoom-badge">100%</div>
        </div>
      </div>

      <aside class="editor-sidebar">
        <div class="editor-side-head">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
            <strong style="font-size:0.86rem;">Etiquetas (<span id="e-count">0</span>)</strong>
            <span id="e-dirty-badge" style="font-size:0.72rem;color:var(--accent);font-weight:700;display:none;">Sin guardar</span>
          </div>
          <input type="text" id="e-label-filter" placeholder="Filtrar etiquetas...">
        </div>
        <div class="editor-labels-list" id="e-labels-list"></div>
        <div class="missing-tray" id="e-missing-tray" style="display:none;">
          <h4>Sin ubicar — haz clic para colocar</h4>
          <div id="e-missing-chips"></div>
        </div>
      </aside>
    </div>
  `;

  const selMap = container.querySelector('#e-sel-map');
  const btnRenameMap = container.querySelector('#e-btn-rename-map');
  const btnUndo = container.querySelector('#e-btn-undo');
  const btnRedo = container.querySelector('#e-btn-redo');
  const toolBtns = {
    select: container.querySelector('#e-tool-select'),
    hand: container.querySelector('#e-tool-hand'),
    rect: container.querySelector('#e-tool-rect'),
    poly: container.querySelector('#e-tool-poly'),
    moveall: container.querySelector('#e-tool-moveall')
  };
  const btnConvert = container.querySelector('#e-btn-convert');
  const btnRename = container.querySelector('#e-btn-rename');
  const btnDelete = container.querySelector('#e-btn-delete');
  const scaleSlider = container.querySelector('#e-scale-slider');
  const scaleVal = container.querySelector('#e-scale-val');
  const btnApplyScale = container.querySelector('#e-btn-apply-scale');
  const chkLabels = container.querySelector('#e-chk-labels');
  const btnRescan = container.querySelector('#e-btn-rescan');
  const btnExport = container.querySelector('#e-btn-export');
  const btnImport = container.querySelector('#e-btn-import');
  const importFile = container.querySelector('#e-import-file');
  const btnDeleteMap = container.querySelector('#e-btn-delete-map');
  const btnSave = container.querySelector('#e-btn-save');
  const viewport = container.querySelector('#e-viewport');
  const world = container.querySelector('#e-world');
  const img = container.querySelector('#e-img');
  const svg = container.querySelector('#e-svg');
  const layerShapes = container.querySelector('#e-layer-shapes');
  const layerTemp = container.querySelector('#e-layer-temp');
  const layerUI = container.querySelector('#e-layer-ui');
  const labelsLayer = container.querySelector('#e-labels');
  const missingOverlay = container.querySelector('#e-missing-overlay');
  const zoomBadge = container.querySelector('#e-zoom-badge');
  const countEl = container.querySelector('#e-count');
  const dirtyBadge = container.querySelector('#e-dirty-badge');
  const labelFilterInput = container.querySelector('#e-label-filter');
  const labelsList = container.querySelector('#e-labels-list');
  const missingTray = container.querySelector('#e-missing-tray');
  const missingChips = container.querySelector('#e-missing-chips');

  function markDirty(val = true) {
    isDirty = val;
    dirtyBadge.style.display = val ? 'inline' : 'none';
  }

  function pushHistory() {
    if (!workingMap) return;
    history.push(deepClone(workingMap.data));
    if (history.length > 50) history.shift();
    redoStack = [];
    updateHistoryButtons();
  }

  function updateHistoryButtons() {
    btnUndo.disabled = history.length === 0;
    btnRedo.disabled = redoStack.length === 0;
  }

  function setTool(nextTool) {
    tool = nextTool;
    Object.entries(toolBtns).forEach(([k, b]) => b.classList.toggle('active', k === nextTool));
    cancelDrawing();
    if (nextTool === 'hand') viewport.style.cursor = 'grab';
    else if (nextTool === 'moveall') viewport.style.cursor = 'move';
    else if (nextTool === 'rect' || nextTool === 'poly') viewport.style.cursor = 'crosshair';
    else viewport.style.cursor = 'default';
  }

  function updateView() {
    world.style.transform = `translate(${view.x}px, ${view.y}px) scale(${view.scale})`;
    zoomBadge.textContent = `${Math.round(view.scale * 100)}%`;
    const inv = Math.max(0.35, Math.min(1.65, 1 / view.scale));
    labelsLayer.querySelectorAll('.editor-tag').forEach((el) => {
      el.style.transform = `translate(-50%, -100%) scale(${inv})`;
    });
  }

  function fitView() {
    const vw = viewport.clientWidth;
    const vh = viewport.clientHeight;
    if (!vw || !vh || !natW || !natH) return;
    const scale = Math.min((vw - 36) / natW, (vh - 36) / natH, 1.5);
    view.scale = Math.max(0.1, scale);
    view.x = (vw - natW * view.scale) / 2;
    view.y = (vh - natH * view.scale) / 2;
    updateView();
  }

  function getWorldPos(e) {
    const rect = viewport.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    return {
      x: Math.round((sx - view.x) / view.scale),
      y: Math.round((sy - view.y) / view.scale)
    };
  }

  function focusShape(idx) {
    if (!workingMap || !workingMap.data[idx]) return;
    const b = calcularCentroideYBounds(workingMap.data[idx].c);
    const vw = viewport.clientWidth;
    const vh = viewport.clientHeight;
    const scale = Math.min(Math.max(Math.min(vw / Math.max(b.w * 4, 240), vh / Math.max(b.h * 4, 180)), 0.8), 3.5);
    view.scale = scale;
    view.x = vw / 2 - b.cx * scale;
    view.y = vh / 2 - b.cy * scale;
    selectedIdx = idx;
    render();
  }

  function cancelDrawing() {
    isDrawing = false;
    if (rectEl) rectEl.remove();
    rectEl = null;
    if (polyTempEl) polyTempEl.remove();
    polyTempEl = null;
    polyPts = [];
  }

  function renderMissingTray() {
    const list = workingMap?.missingLabels || [];
    if (list.length === 0) {
      missingTray.style.display = 'none';
      return;
    }
    missingTray.style.display = 'block';
    missingChips.innerHTML = list
      .map(
        (name) =>
          `<button type="button" class="missing-chip ${armedMissingName === name ? 'armed' : ''}" data-name="${escapeHtml(name)}">${escapeHtml(name)}</button>`
      )
      .join('');
    missingChips.querySelectorAll('.missing-chip').forEach((btn) => {
      btn.addEventListener('click', () => {
        const name = btn.dataset.name;
        armedMissingName = armedMissingName === name ? null : name;
        viewport.style.cursor = armedMissingName ? 'copy' : 'default';
        renderMissingTray();
        if (armedMissingName) toast?.(`Haz clic en el mapa para ubicar "${armedMissingName}"`);
      });
    });
  }

  function renderLabelsSidebar() {
    if (!workingMap) {
      countEl.textContent = '0';
      labelsList.innerHTML = '';
      return;
    }
    const items = workingMap.data || [];
    countEl.textContent = String(items.length);
    const q = normalizar(labelFilter);

    const rows = items
      .map((item, idx) => ({ item, idx }))
      .filter(({ item }) => !q || normalizar(item.t).includes(q));

    labelsList.innerHTML = rows
      .map(
        ({ item, idx }) => `
      <div class="editor-label-row ${idx === selectedIdx ? 'selected' : ''}" data-idx="${idx}">
        <span class="editor-label-name" title="${escapeHtml(item.t)}">${escapeHtml(item.t)}</span>
        <span style="font-size:0.7rem;color:var(--ink-soft);">${item.type === 'rect' ? '▭' : '⬠'}</span>
      </div>`
      )
      .join('');

    labelsList.querySelectorAll('.editor-label-row').forEach((row) => {
      row.addEventListener('click', () => focusShape(Number(row.dataset.idx)));
    });
  }

  function drawHandles(shape, idx) {
    const pts = shape.c;
    const b = calcularCentroideYBounds(pts);

    if (shape.type === 'rect') {
      const midX = (b.minX + b.maxX) / 2;
      const midY = (b.minY + b.maxY) / 2;
      const handles = [
        { x: b.minX, y: b.minY, d: 'nw' },
        { x: midX, y: b.minY, d: 'n' },
        { x: b.maxX, y: b.minY, d: 'ne' },
        { x: b.minX, y: midY, d: 'w' },
        { x: b.maxX, y: midY, d: 'e' },
        { x: b.minX, y: b.maxY, d: 'sw' },
        { x: midX, y: b.maxY, d: 's' },
        { x: b.maxX, y: b.maxY, d: 'se' }
      ];
      handles.forEach((h) => {
        const r = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
        r.setAttribute('x', h.x - 5);
        r.setAttribute('y', h.y - 5);
        r.setAttribute('width', 10);
        r.setAttribute('height', 10);
        r.classList.add('editor-handle-resize');
        r.style.cursor = `${h.d}-resize`;
        r.addEventListener('mousedown', (e) => {
          e.stopPropagation();
          e.preventDefault();
          pushHistory();
          drag = { type: 'resize', idx, dir: h.d, bounds: { ...b }, start: getWorldPos(e) };
        });
        layerUI.appendChild(r);
      });
    } else {
      pts.forEach((p, vIdx) => {
        const c = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
        c.setAttribute('cx', p[0]);
        c.setAttribute('cy', p[1]);
        c.classList.add('editor-handle-vertex');
        c.addEventListener('mousedown', (e) => {
          e.stopPropagation();
          e.preventDefault();
          pushHistory();
          drag = { type: 'vertex', idx, vIdx };
        });
        layerUI.appendChild(c);

        const next = pts[(vIdx + 1) % pts.length];
        const mc = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
        mc.setAttribute('cx', (p[0] + next[0]) / 2);
        mc.setAttribute('cy', (p[1] + next[1]) / 2);
        mc.classList.add('editor-handle-mid');
        mc.addEventListener('mousedown', (e) => {
          e.stopPropagation();
          e.preventDefault();
          pushHistory();
          pts.splice(vIdx + 1, 0, [Math.round((p[0] + next[0]) / 2), Math.round((p[1] + next[1]) / 2)]);
          shape.manual = true;
          markDirty();
          render();
        });
        layerUI.appendChild(mc);
      });
    }

    // Handle de rotación
    const midX = (b.minX + b.maxX) / 2;
    const rotY = b.minY - 32 / Math.max(0.5, view.scale);
    const link = document.createElementNS('http://www.w3.org/2000/svg', 'line');
    link.setAttribute('x1', midX);
    link.setAttribute('y1', b.minY);
    link.setAttribute('x2', midX);
    link.setAttribute('y2', rotY);
    link.setAttribute('stroke', '#1f5e78');
    link.setAttribute('stroke-width', '1.5');
    link.setAttribute('stroke-dasharray', '4');
    link.setAttribute('vector-effect', 'non-scaling-stroke');
    layerUI.appendChild(link);

    const rot = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
    rot.setAttribute('cx', midX);
    rot.setAttribute('cy', rotY);
    rot.classList.add('editor-handle-rotate');
    rot.addEventListener('mousedown', (e) => {
      e.stopPropagation();
      e.preventDefault();
      pushHistory();
      drag = {
        type: 'rotate',
        idx,
        center: { x: midX, y: (b.minY + b.maxY) / 2 },
        origPts: deepClone(pts),
        start: getWorldPos(e)
      };
    });
    layerUI.appendChild(rot);
  }

  function render() {
    layerShapes.innerHTML = '';
    layerUI.innerHTML = '';
    labelsLayer.innerHTML = '';

    const hasSel = selectedIdx !== -1 && workingMap?.data?.[selectedIdx];
    btnConvert.disabled = !hasSel;
    btnRename.disabled = !hasSel;
    btnDelete.disabled = !hasSel;
    if (hasSel) {
      btnConvert.textContent = workingMap.data[selectedIdx].type === 'rect' ? '⇄ A Polígono' : '⇄ A Rectángulo';
    } else {
      btnConvert.textContent = '⇄ Tipo';
    }

    if (!workingMap) {
      renderLabelsSidebar();
      renderMissingTray();
      return;
    }

    svg.setAttribute('viewBox', `0 0 ${natW} ${natH}`);
    (workingMap.data || []).forEach((shape, i) => {
      const poly = document.createElementNS('http://www.w3.org/2000/svg', 'polygon');
      poly.setAttribute('points', shape.c.map((p) => p.join(',')).join(' '));
      poly.setAttribute('data-idx', String(i));
      poly.classList.add('editor-poly');
      if (shape.manual) poly.classList.add('manual');
      if (i === selectedIdx) poly.classList.add('selected');
      layerShapes.appendChild(poly);

      if (showLabels || i === selectedIdx) {
        const b = calcularCentroideYBounds(shape.c);
        const tag = document.createElement('div');
        tag.className = 'editor-tag';
        if (shape.manual) tag.classList.add('manual');
        if (i === selectedIdx) tag.classList.add('selected');
        tag.textContent = shape.t;
        tag.style.left = `${b.cx}px`;
        tag.style.top = `${b.minY}px`;
        labelsLayer.appendChild(tag);
      }
    });

    if (hasSel && tool !== 'hand' && tool !== 'moveall') {
      drawHandles(workingMap.data[selectedIdx], selectedIdx);
    }

    renderLabelsSidebar();
    renderMissingTray();
    updateView();
  }

  async function loadMap(mapId) {
    const src = getMaps().find((m) => m.id === mapId);
    if (!src) return;
    if (isDirty && workingMap && workingMap.id !== mapId) {
      if (!confirm('Tienes cambios sin guardar. ¿Descartarlos y cambiar de mapa?')) {
        selMap.value = workingMap.id;
        return;
      }
    }

    workingMap = deepClone(src);
    selMap.value = src.id;
    selectedIdx = -1;
    history = [];
    redoStack = [];
    updateHistoryButtons();
    markDirty(false);
    armedMissingName = null;
    scaleSlider.value = '1';
    scaleVal.textContent = '1.00×';
    layerShapes.removeAttribute('transform');
    labelsLayer.style.transform = '';
    cancelDrawing();

    const url = await resolveMapImageUrl(src);
    if (!url) {
      img.removeAttribute('src');
      natW = workingMap.refW || 1200;
      natH = workingMap.refH || 1573;
      const suggested = getSuggestedFileName(src);
      missingOverlay.innerHTML = `
        <div class="missing-local-card">
          <div style="font-size:1.7rem;opacity:0.85;">📁</div>
          <h3>Imagen local pendiente</h3>
          <p>
            <strong>${escapeHtml(src.title)}</strong> conserva sus <strong>${workingMap.data?.length || 0}</strong> etiquetas, pero la imagen se guarda solo en tu dispositivo.
          </p>
          <div class="missing-local-hint">Archivo sugerido: <em>${escapeHtml(suggested)}</em></div>
          <div class="missing-local-actions">
            <button type="button" class="btn-primary" id="e-btn-link-one">🖼 Elegir imagen de este mapa</button>
            <button type="button" class="btn-secondary" id="e-btn-open-mgr">📁 Abrir gestor de imágenes</button>
            <input type="file" id="e-input-link-one" accept="image/*" style="display:none;">
          </div>
        </div>
      `;
      missingOverlay.classList.add('open');
      const oneInput = missingOverlay.querySelector('#e-input-link-one');
      missingOverlay.querySelector('#e-btn-link-one')?.addEventListener('click', () => {
        oneInput.value = '';
        oneInput.click();
      });
      missingOverlay.querySelector('#e-btn-open-mgr')?.addEventListener('click', () => {
        onOpenLocalImages?.();
      });
      oneInput?.addEventListener('change', async () => {
        const file = oneInput.files?.[0];
        if (!file) return;
        try {
          await saveLocalMapImage(src.id, file, {
            fileName: file.name,
            mimeType: file.type || 'image/jpeg'
          });
          onLocalImagesChanged?.();
          toast?.('Imagen vinculada en este dispositivo', 'ok');
          loadMap(src.id);
        } catch (err) {
          toast?.(err.message || 'No se pudo guardar la imagen', 'error');
        }
      });
      render();
      return;
    }

    missingOverlay.classList.remove('open');
    missingOverlay.innerHTML = '';

    await new Promise((resolve) => {
      img.onload = () => resolve();
      img.onerror = () => resolve();
      img.src = url;
    });

    natW = img.naturalWidth || src.refW || 1200;
    natH = img.naturalHeight || src.refH || 1573;
    img.style.width = `${natW}px`;
    img.style.height = `${natH}px`;

    // Ajustar coordenadas automáticamente si refW/refH difiere
    if (
      (workingMap.refW && workingMap.refW !== natW) ||
      (workingMap.refH && workingMap.refH !== natH)
    ) {
      const fx = workingMap.refW ? natW / workingMap.refW : 1;
      const fy = workingMap.refH ? natH / workingMap.refH : fx;
      workingMap.data.forEach((s) => {
        s.c = s.c.map((p) => [Math.round(p[0] * fx), Math.round(p[1] * fy)]);
      });
      workingMap.refW = natW;
      workingMap.refH = natH;
    }

    render();
    fitView();
  }

  function refreshSelect() {
    const maps = getMaps();
    const prev = selMap.value || workingMap?.id;
    selMap.innerHTML = maps
      .map((m) => `<option value="${escapeHtml(m.id)}">${escapeHtml(m.title)}</option>`)
      .join('');
    if (prev && maps.some((m) => m.id === prev)) {
      selMap.value = prev;
    } else if (maps.length > 0 && !workingMap) {
      loadMap(maps[0].id);
    }
  }

  function renameSelected() {
    if (selectedIdx === -1 || !workingMap) return;
    const old = workingMap.data[selectedIdx].t;
    const next = prompt('Nuevo nombre:', old);
    if (next && next.trim()) {
      pushHistory();
      workingMap.data[selectedIdx].t = next.trim();
      workingMap.data[selectedIdx].manual = true;
      markDirty();
      render();
    }
  }

  function deleteSelected() {
    if (selectedIdx === -1 || !workingMap) return;
    if (!confirm(`¿Eliminar "${workingMap.data[selectedIdx].t}"?`)) return;
    pushHistory();
    workingMap.data.splice(selectedIdx, 1);
    selectedIdx = -1;
    markDirty();
    render();
  }

  function finishPoly() {
    if (!isDrawing || polyPts.length < 3) {
      cancelDrawing();
      return;
    }
    const name = prompt('Nombre del lugar:');
    if (name && name.trim()) {
      pushHistory();
      workingMap.data.push({
        t: name.trim(),
        c: polyPts.map((p) => [Math.round(p[0]), Math.round(p[1])]),
        type: 'poly',
        manual: true
      });
      selectedIdx = workingMap.data.length - 1;
      markDirty();
    }
    cancelDrawing();
    render();
  }

  // Eventos de barra de herramientas
  selMap.addEventListener('change', () => loadMap(selMap.value));
  btnRenameMap?.addEventListener('click', () => {
    if (!workingMap) return;
    onRenameMap?.(workingMap, {
      onSaved: (saved) => {
        workingMap.title = saved.title;
        workingMap.category = saved.category;
        refreshSelect();
        selMap.value = workingMap.id;
        onMapsChanged?.();
      }
    });
  });
  Object.entries(toolBtns).forEach(([k, b]) => b.addEventListener('click', () => setTool(k)));

  btnUndo.addEventListener('click', () => {
    if (!history.length || !workingMap) return;
    redoStack.push(deepClone(workingMap.data));
    workingMap.data = history.pop();
    selectedIdx = -1;
    updateHistoryButtons();
    markDirty();
    render();
  });

  btnRedo.addEventListener('click', () => {
    if (!redoStack.length || !workingMap) return;
    history.push(deepClone(workingMap.data));
    workingMap.data = redoStack.pop();
    selectedIdx = -1;
    updateHistoryButtons();
    markDirty();
    render();
  });

  btnConvert.addEventListener('click', () => {
    if (selectedIdx === -1 || !workingMap) return;
    pushHistory();
    const s = workingMap.data[selectedIdx];
    if (s.type === 'rect') {
      s.type = 'poly';
    } else {
      const b = calcularCentroideYBounds(s.c);
      s.c = [
        [b.minX, b.minY],
        [b.maxX, b.minY],
        [b.maxX, b.maxY],
        [b.minX, b.maxY]
      ];
      s.type = 'rect';
    }
    markDirty();
    render();
  });

  btnRename.addEventListener('click', renameSelected);
  btnDelete.addEventListener('click', deleteSelected);

  scaleSlider.addEventListener('input', () => {
    const s = Number(scaleSlider.value);
    scaleVal.textContent = `${s.toFixed(2)}×`;
    layerShapes.setAttribute('transform', `scale(${s})`);
    labelsLayer.style.transformOrigin = '0 0';
    labelsLayer.style.transform = `scale(${s})`;
  });

  btnApplyScale.addEventListener('click', () => {
    const s = Number(scaleSlider.value);
    if (!workingMap || s === 1) return;
    pushHistory();
    workingMap.data.forEach((sh) => {
      sh.c = sh.c.map((p) => [Math.round(p[0] * s), Math.round(p[1] * s)]);
    });
    scaleSlider.value = '1';
    scaleVal.textContent = '1.00×';
    layerShapes.removeAttribute('transform');
    labelsLayer.style.transform = '';
    markDirty();
    render();
    toast?.(`Escala ${s.toFixed(2)}× aplicada`, 'ok');
  });

  chkLabels.addEventListener('change', () => {
    showLabels = chkLabels.checked;
    render();
  });

  labelFilterInput.addEventListener('input', () => {
    labelFilter = labelFilterInput.value;
    renderLabelsSidebar();
  });

  btnSave.addEventListener('click', async () => {
    if (!workingMap) return;
    btnSave.disabled = true;
    try {
      await saveMap(workingMap, getUser(), { isNew: false });
      markDirty(false);
      toast?.('Cambios guardados en la nube', 'ok');
      onMapsChanged?.();
    } catch (err) {
      toast?.(err.message || 'No se pudo guardar', 'error');
    } finally {
      btnSave.disabled = false;
    }
  });

  btnDeleteMap.addEventListener('click', async () => {
    if (!workingMap) return;
    if (!confirm(`¿Eliminar definitivamente el mapa "${workingMap.title}"?`)) return;
    try {
      await deleteMapRecord(workingMap);
      workingMap = null;
      markDirty(false);
      toast?.('Mapa eliminado', 'ok');
    } catch (err) {
      toast?.(err.message || 'No se pudo eliminar', 'error');
    }
  });

  btnRescan.addEventListener('click', async () => {
    if (!workingMap || !img.complete || !img.naturalWidth) {
      toast?.('Espera a que la imagen del mapa termine de cargar', 'error');
      return;
    }
    const aspect = Math.max(natW / Math.max(1, natH), natH / Math.max(1, natW));
    const isDetailed = aspect >= 1.45 || Math.max(natW, natH) >= 1800;
    const minDim = Math.min(natW, natH);
    const resWarn =
      minDim < 700
        ? `\n\n⚠️ Nota: la resolución es baja (${natW} × ${natH} px); si tienes una versión más nítida, súbela para mejor precisión.`
        : '';
    if (
      !confirm(
        `¿Re-escanear "${workingMap.title}" automáticamente?\nResolución de esta imagen: ${natW} × ${natH} px${isDetailed ? ' (se usará escaneo detallado por cuadrantes)' : ''}.${resWarn}\n\nLa imagen se procesa de forma temporal sin guardarse en ningún servidor. Se reemplazarán las etiquetas actuales (puedes deshacer con Ctrl+Z antes de guardar).`
      )
    ) {
      return;
    }

    const origText = btnRescan.textContent;
    btnRescan.disabled = true;
    btnRescan.textContent = isDetailed ? 'Escaneando zonas...' : 'Escaneando...';
    try {
      const result = await runMapScanPipeline(img, {
        contrast: true,
        detailed: isDetailed,
        onProgress: (msg, pct) => {
          btnRescan.title = msg;
          btnRescan.textContent =
            msg.includes('cuadrantes') || msg.includes('zonas')
              ? 'Escaneando zonas...'
              : pct >= 60
                ? 'Analizando mapa...'
                : 'Escaneando...';
        }
      });
      const sx = result.width ? natW / result.width : 1;
      const sy = result.height ? natH / result.height : 1;
      const scaledLabels = (result.labels || []).map((l) => ({
        t: String(l.t || '').trim(),
        c: (l.c || []).map((p) => [Math.round(p[0] * sx), Math.round(p[1] * sy)]),
        type: l.type === 'rect' ? 'rect' : 'poly',
        manual: Boolean(l.manual)
      }));

      pushHistory();
      workingMap.data = scaledLabels;
      workingMap.missingLabels = result.missingLabels || [];
      workingMap.refW = natW;
      workingMap.refH = natH;
      selectedIdx = -1;
      markDirty(true);
      render();
      toast?.(`Escaneo completo: ${scaledLabels.length} etiquetas detectadas (pulsa Guardar cambios)`, 'ok');
    } catch (err) {
      toast?.(err.message || 'No se pudo re-escanear el mapa', 'error');
    } finally {
      btnRescan.disabled = false;
      btnRescan.textContent = origText;
      btnRescan.title = 'Volver a escanear este mapa automáticamente';
    }
  });

  btnExport.addEventListener('click', () => {
    const payload = getMaps().map((m) => ({
      img: m.title,
      refW: m.refW,
      refH: m.refH,
      data: m.data
    }));
    const blob = new Blob([`const DATOS_MAPAS = ${JSON.stringify(payload)};`], {
      type: 'text/javascript'
    });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'datos.js';
    a.click();
    URL.revokeObjectURL(a.href);
    toast?.('Archivo datos.js exportado', 'ok');
  });

  btnImport.addEventListener('click', () => importFile.click());
  importFile.addEventListener('change', () => {
    const f = importFile.files?.[0];
    if (!f || !workingMap) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const text = String(reader.result || '');
        const start = text.indexOf('[');
        const end = text.lastIndexOf(']');
        const parsed = JSON.parse(text.slice(start, end + 1));
        let match = parsed.find((m) =>
          normalizar(m.img || '').includes(normalizar(workingMap.title).slice(0, 10))
        );
        if (!match && Array.isArray(parsed) && parsed.length === 1) {
          match = parsed[0];
        }
        if (!match || !Array.isArray(match.data)) {
          toast?.('No se encontró este mapa dentro del archivo importado', 'error');
          return;
        }
        const mRefW = Number(match.refW) || 0;
        const mRefH = Number(match.refH) || 0;
        const shouldScale =
          mRefW > 0 && mRefH > 0 && natW > 0 && natH > 0 && (mRefW !== natW || mRefH !== natH);
        const fx = shouldScale ? natW / mRefW : 1;
        const fy = shouldScale ? natH / mRefH : 1;
        pushHistory();
        workingMap.data = match.data.map((it) => ({
          t: String(it.t || '').trim(),
          c: (it.c || []).map((p) => [Math.round(p[0] * fx), Math.round(p[1] * fy)]),
          type: it.type === 'rect' ? 'rect' : 'poly',
          manual: Boolean(it.manual)
        }));
        if (shouldScale) {
          workingMap.refW = natW;
          workingMap.refH = natH;
        }
        markDirty();
        render();
        toast?.(`Importadas ${workingMap.data.length} etiquetas (pulsa Guardar)`, 'ok');
      } catch {
        toast?.('Archivo inválido o dañado', 'error');
      }
      importFile.value = '';
    };
    reader.readAsText(f);
  });

  // Eventos del lienzo
  viewport.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      const rect = viewport.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;
      const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
      const newScale = Math.min(Math.max(0.1, view.scale * factor), 15);
      view.x -= (mx - view.x) * (newScale / view.scale - 1);
      view.y -= (my - view.y) * (newScale / view.scale - 1);
      view.scale = newScale;
      updateView();
    },
    { passive: false }
  );

  viewport.addEventListener('mousedown', (e) => {
    if (!workingMap) return;

    // Colocar etiqueta pendiente desde la bandeja
    if (armedMissingName && e.button === 0) {
      const pos = getWorldPos(e);
      pushHistory();
      const halfW = Math.max(32, Math.round(armedMissingName.length * 4.8));
      const halfH = 14;
      workingMap.data.push({
        t: armedMissingName,
        c: [
          [pos.x - halfW, pos.y - halfH],
          [pos.x + halfW, pos.y - halfH],
          [pos.x + halfW, pos.y + halfH],
          [pos.x - halfW, pos.y + halfH]
        ],
        type: 'rect',
        manual: true
      });
      workingMap.missingLabels = (workingMap.missingLabels || []).filter((x) => x !== armedMissingName);
      selectedIdx = workingMap.data.length - 1;
      armedMissingName = null;
      viewport.style.cursor = 'default';
      markDirty();
      render();
      return;
    }

    if (e.button === 1 || tool === 'hand' || spaceHeld) {
      e.preventDefault();
      isPanning = true;
      panStart = { x: e.clientX, y: e.clientY };
      viewport.style.cursor = 'grabbing';
      return;
    }

    if (tool === 'moveall') {
      pushHistory();
      drag = { type: 'moveall', start: getWorldPos(e), snapshot: deepClone(workingMap.data) };
      return;
    }

    const pos = getWorldPos(e);

    if (tool === 'rect') {
      isDrawing = true;
      rectStart = pos;
      rectEl = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
      rectEl.setAttribute('x', pos.x);
      rectEl.setAttribute('y', pos.y);
      rectEl.setAttribute('fill', 'rgba(255,230,80,0.3)');
      rectEl.setAttribute('stroke', '#ffca28');
      rectEl.setAttribute('stroke-width', '2');
      rectEl.setAttribute('vector-effect', 'non-scaling-stroke');
      layerTemp.appendChild(rectEl);
      return;
    }

    if (tool === 'poly') {
      if (!isDrawing) {
        isDrawing = true;
        polyPts = [[pos.x, pos.y]];
        polyTempEl = document.createElementNS('http://www.w3.org/2000/svg', 'polyline');
        polyTempEl.setAttribute('fill', 'none');
        polyTempEl.setAttribute('stroke', '#ffca28');
        polyTempEl.setAttribute('stroke-width', '2');
        polyTempEl.setAttribute('stroke-dasharray', '5');
        polyTempEl.setAttribute('vector-effect', 'non-scaling-stroke');
        layerTemp.appendChild(polyTempEl);
      } else {
        polyPts.push([pos.x, pos.y]);
      }
      return;
    }

    // Selección cíclica "rayos X"
    if (tool === 'select') {
      const stack = document.elementsFromPoint(e.clientX, e.clientY);
      const polys = stack.filter((el) => el.classList?.contains('editor-poly'));
      if (polys.length === 0) {
        selectedIdx = -1;
        render();
        return;
      }
      const indices = polys.map((el) => Number(el.getAttribute('data-idx')));
      if (selectedIdx === -1 || !indices.includes(selectedIdx)) {
        selectedIdx = indices[0];
      } else {
        const nextPos = (indices.indexOf(selectedIdx) + 1) % indices.length;
        selectedIdx = indices[nextPos];
      }
      render();
      pushHistory();
      drag = {
        type: 'shape',
        idx: selectedIdx,
        start: pos,
        origPts: deepClone(workingMap.data[selectedIdx].c)
      };
    }
  });

  viewport.addEventListener('dblclick', (e) => {
    if (tool === 'poly' && isDrawing) {
      e.preventDefault();
      finishPoly();
      return;
    }
    if (selectedIdx !== -1) renameSelected();
  });

  viewport.addEventListener('contextmenu', (e) => {
    if (tool === 'poly' && isDrawing) {
      e.preventDefault();
      finishPoly();
    }
  });

  window.addEventListener('mousemove', (e) => {
    if (isPanning) {
      view.x += e.clientX - panStart.x;
      view.y += e.clientY - panStart.y;
      panStart = { x: e.clientX, y: e.clientY };
      updateView();
      return;
    }
    if (!workingMap) return;
    const pos = getWorldPos(e);

    if (drag?.type === 'moveall') {
      const dx = pos.x - drag.start.x;
      const dy = pos.y - drag.start.y;
      workingMap.data.forEach((s, i) => {
        s.c = drag.snapshot[i].c.map((p) => [p[0] + dx, p[1] + dy]);
        s.manual = true;
      });
      markDirty();
      render();
      return;
    }
    if (drag?.type === 'shape') {
      const dx = pos.x - drag.start.x;
      const dy = pos.y - drag.start.y;
      workingMap.data[drag.idx].c = drag.origPts.map((p) => [p[0] + dx, p[1] + dy]);
      workingMap.data[drag.idx].manual = true;
      markDirty();
      render();
      return;
    }
    if (drag?.type === 'vertex') {
      workingMap.data[drag.idx].c[drag.vIdx] = [pos.x, pos.y];
      workingMap.data[drag.idx].manual = true;
      markDirty();
      render();
      return;
    }
    if (drag?.type === 'resize') {
      const dx = pos.x - drag.start.x;
      const dy = pos.y - drag.start.y;
      let { minX, maxX, minY, maxY } = drag.bounds;
      if (drag.dir.includes('e')) maxX += dx;
      if (drag.dir.includes('w')) minX += dx;
      if (drag.dir.includes('s')) maxY += dy;
      if (drag.dir.includes('n')) minY += dy;
      workingMap.data[drag.idx].c = [
        [Math.min(minX, maxX), Math.min(minY, maxY)],
        [Math.max(minX, maxX), Math.min(minY, maxY)],
        [Math.max(minX, maxX), Math.max(minY, maxY)],
        [Math.min(minX, maxX), Math.max(minY, maxY)]
      ];
      workingMap.data[drag.idx].manual = true;
      markDirty();
      render();
      return;
    }
    if (drag?.type === 'rotate') {
      const aNow = Math.atan2(pos.y - drag.center.y, pos.x - drag.center.x);
      const a0 = Math.atan2(drag.start.y - drag.center.y, drag.start.x - drag.center.x);
      const diff = aNow - a0;
      const cos = Math.cos(diff);
      const sin = Math.sin(diff);
      workingMap.data[drag.idx].c = drag.origPts.map((p) => {
        const dx = p[0] - drag.center.x;
        const dy = p[1] - drag.center.y;
        return [
          Math.round(drag.center.x + dx * cos - dy * sin),
          Math.round(drag.center.y + dx * sin + dy * cos)
        ];
      });
      workingMap.data[drag.idx].manual = true;
      markDirty();
      render();
      return;
    }

    if (tool === 'rect' && isDrawing && rectEl) {
      const w = pos.x - rectStart.x;
      const h = pos.y - rectStart.y;
      rectEl.setAttribute('x', w < 0 ? pos.x : rectStart.x);
      rectEl.setAttribute('y', h < 0 ? pos.y : rectStart.y);
      rectEl.setAttribute('width', Math.abs(w));
      rectEl.setAttribute('height', Math.abs(h));
    }
    if (tool === 'poly' && isDrawing && polyTempEl) {
      polyTempEl.setAttribute('points', [...polyPts.map((p) => p.join(',')), `${pos.x},${pos.y}`].join(' '));
    }
  });

  window.addEventListener('mouseup', () => {
    if (isPanning) {
      isPanning = false;
      viewport.style.cursor = tool === 'hand' ? 'grab' : 'default';
    }
    if (drag) {
      drag = null;
      return;
    }
    if (tool === 'rect' && isDrawing && rectEl) {
      isDrawing = false;
      const x = parseFloat(rectEl.getAttribute('x'));
      const y = parseFloat(rectEl.getAttribute('y'));
      const w = parseFloat(rectEl.getAttribute('width') || '0');
      const h = parseFloat(rectEl.getAttribute('height') || '0');
      rectEl.remove();
      rectEl = null;
      if (w < 6 || h < 6) return;
      const name = prompt('Nombre del lugar:');
      if (name && name.trim()) {
        pushHistory();
        workingMap.data.push({
          t: name.trim(),
          c: [
            [Math.round(x), Math.round(y)],
            [Math.round(x + w), Math.round(y)],
            [Math.round(x + w), Math.round(y + h)],
            [Math.round(x), Math.round(y + h)]
          ],
          type: 'rect',
          manual: true
        });
        selectedIdx = workingMap.data.length - 1;
        markDirty();
        render();
      }
    }
  });

  window.addEventListener('keydown', (e) => {
    if (container.style.display === 'none') return;
    if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) return;
    if (e.code === 'Space') {
      spaceHeld = true;
      viewport.style.cursor = 'grab';
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      btnUndo.click();
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
      e.preventDefault();
      btnRedo.click();
    } else if (e.key === 'Delete' && selectedIdx !== -1) {
      deleteSelected();
    } else if (e.key === 'Enter' && isDrawing && tool === 'poly') {
      finishPoly();
    } else if (e.key === 'Escape') {
      cancelDrawing();
      armedMissingName = null;
      renderMissingTray();
    }
  });

  window.addEventListener('keyup', (e) => {
    if (e.code === 'Space') {
      spaceHeld = false;
      viewport.style.cursor = tool === 'hand' ? 'grab' : 'default';
    }
  });

  return {
    refreshMaps() {
      refreshSelect();
    },
    openMap(mapId) {
      refreshSelect();
      loadMap(mapId);
    },
    reloadActiveMap() {
      if (workingMap?.id) loadMap(workingMap.id);
    }
  };
}
