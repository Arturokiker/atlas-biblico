import {
  buscarEnMapas,
  calcularCentroideYBounds,
  obtenerSugerencias
} from './search.js';
import { resolveMapImageUrl } from './firebase.js';
import { getSuggestedFileName, saveLocalMapImage } from './localImages.js';
import {
  REGION_PRESETS,
  autoAlignModernMap,
  autoAlignTwoMaps,
  buildRegionalModernGrid,
  clearOverlayAlignment,
  composeAffine,
  decomposeAffine,
  fitThreePointAffine,
  fitTwoPointSimilarity,
  inverseTransformPoint,
  loadSavedOverlayAlignment,
  normalizeTransform,
  pivotTransform,
  renderModernTilesToCanvas,
  saveOverlayAlignment,
  transformPoint
} from './overlay.js';

function escapeHtml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function createViewer(
  container,
  { getMaps, onOpenInEditor, onOpenLocalImages, onLocalImagesChanged, onRenameMap, toast }
) {
  let state = {
    query: '',
    exactTarget: null,
    broadQuery: '',
    activeSuggestionIdx: -1,
    mobileListCollapsed: false,
    searchResults: [],
    activeMapId: null,
    activeMatchIdx: 0,
    showAllLabels: false,
    view: { scale: 1, x: 0, y: 0 },
    natW: 1200,
    natH: 1573,
    isDragging: false,
    dragKind: null, // 'pan' | 'overlay' | 'curtain'
    dragStart: { x: 0, y: 0 },
    pointerDownPos: null,
    pinchStartDist: null,
    pinchStartScale: 1,
    overlay: {
      open: false,
      collapsed: false,
      fineOpen: false,
      source: 'modern', // 'modern' | 'atlas' | 'local'
      modernStyle: 'voyager', // 'voyager' | 'positron' | 'osm'
      modernRegion: 'auto', // 'auto' | preset key
      atlasMapId: '',
      showAtlasLabels: false,
      localUrl: '',
      localName: '',
      localW: 0,
      localH: 0,
      mode: 'opacity', // 'opacity' | 'curtain'
      opacity: 0.65,
      splitFrac: 0.5,
      blend: 'normal', // 'normal' | 'multiply' | 'difference'
      moveLayer: false,
      lockScale: true,
      a: 1,
      b: 0,
      c: 0,
      d: 1,
      tx: 0,
      ty: 0,
      mediaW: 0,
      mediaH: 0,
      grid: null,
      status: '',
      statusKind: 'info',
      ready: false
    },
    calib: {
      active: false,
      targetPts: 2,
      step: 0,
      basePts: [],
      srcPts: [],
      prevMode: 'opacity',
      prevOpacity: 0.65
    }
  };

  let imgEl = null;
  let svgEl = null;
  let labelsEl = null;
  let worldEl = null;
  let viewportEl = null;
  let currentToken = 0;
  let overlayLoadToken = 0;

  container.innerHTML = `
    <div class="view-panel">
      <aside class="viewer-sidebar">
        <div class="search-box-wrap">
          <div class="search-input-shell">
            <span class="search-input-icon">⌕</span>
            <input type="text" id="v-search-input" class="search-input" placeholder="Buscar lugar (ej: Jerusalén, Mar Muerto, Berseba)..." autocomplete="off">
            <button type="button" id="v-search-clear" class="search-clear" title="Limpiar búsqueda">×</button>
          </div>
          <div class="search-meta">
            <span id="v-search-status">Cargando mapas...</span>
            <span id="v-total-places"></span>
            <button type="button" id="v-mobile-list-toggle" class="mobile-list-toggle" aria-expanded="true">▲ Ocultar lista</button>
          </div>
          <div id="v-suggestions" class="suggestions-dropdown"></div>
        </div>
        <div id="v-sidebar-scroll" class="sidebar-scroll"></div>
      </aside>

      <section class="viewer-stage" id="v-stage">
        <div class="stage-toolbar">
          <div class="stage-title-group">
            <h2 class="stage-title" id="v-stage-title">Selecciona un mapa</h2>
            <button type="button" class="btn-icon" id="v-btn-rename-map" title="Cambiar nombre del mapa" style="width:28px;height:28px;font-size:0.82rem;flex-shrink:0;">✎</button>
          </div>
          <div class="stage-controls">
            <div class="match-nav" id="v-match-nav" style="display:none;">
              <button type="button" class="btn-icon" id="v-prev-match" title="Coincidencia anterior" style="width:24px;height:24px;">‹</button>
              <span id="v-match-counter">1 / 1</span>
              <button type="button" class="btn-icon" id="v-next-match" title="Siguiente coincidencia" style="width:24px;height:24px;">›</button>
            </div>
            <button type="button" class="btn-icon" id="v-btn-focus" title="Enfocar coincidencia">◎</button>
            <button type="button" class="btn-icon" id="v-btn-zoom-out" title="Alejar">−</button>
            <button type="button" class="btn-icon" id="v-btn-zoom-in" title="Acercar">+</button>
            <button type="button" class="btn-icon" id="v-btn-fit" title="Ajustar al área visible">⊡</button>
            <button type="button" class="btn-secondary btn-compare" id="v-btn-compare" style="padding:6px 10px;font-size:0.78rem;" title="Superponer mapa actual u otro mapa">◫ Comparar</button>
            <button type="button" class="btn-secondary" id="v-btn-labels" style="padding:6px 10px;font-size:0.78rem;">Ver etiquetas</button>
            <button type="button" class="btn-secondary" id="v-btn-edit-map" style="padding:6px 10px;font-size:0.78rem;">Editar mapa</button>
            <button type="button" class="btn-icon" id="v-btn-fullscreen" title="Pantalla completa">⛶</button>
          </div>
        </div>
        <div class="canvas-viewport" id="v-viewport">
          <div class="empty-stage" id="v-empty">
            <div style="font-size:2rem;opacity:0.6;">⌖</div>
            <div style="font-family:var(--font-serif);font-size:1.5rem;">Explora las tierras bíblicas</div>
            <div style="font-size:0.88rem;max-width:340px;opacity:0.8;">Escribe un nombre (admite sinónimos como <em>Mar Muerto</em> o <em>Horeb</em> y errores leves) o elige un mapa de la lista.</div>
          </div>
          <div class="canvas-world" id="v-world" style="display:none;">
            <div class="map-wrapper" id="v-wrapper">
              <img id="v-img" alt="Mapa bíblico">
              <div class="overlay-clip-layer" id="v-overlay-layer" style="display:none;">
                <div class="overlay-transform-layer" id="v-overlay-transform">
                  <img id="v-overlay-img" class="overlay-media" alt="" style="display:none;">
                  <canvas id="v-overlay-canvas" class="overlay-media" style="display:none;"></canvas>
                  <svg id="v-overlay-svg"></svg>
                  <div class="labels-layer" id="v-overlay-labels"></div>
                </div>
              </div>
              <svg id="v-svg"></svg>
              <svg id="v-calib-svg" class="calib-svg"></svg>
              <div class="labels-layer" id="v-labels"></div>
            </div>
          </div>

          <div class="compare-curtain-bar" id="v-curtain-bar" style="display:none;">
            <div class="compare-curtain-handle" id="v-curtain-handle" title="Arrastra para comparar">⇔</div>
          </div>

          <div class="calib-banner" id="v-calib-banner" style="display:none;">
            <span id="v-calib-text">Calibración</span>
            <button type="button" class="btn-secondary" id="v-calib-cancel" style="padding:4px 10px;font-size:0.76rem;">Cancelar</button>
          </div>

          <div class="compare-panel" id="v-compare-panel" style="display:none;">
            <div class="compare-head">
              <span class="compare-title">◫ Superponer y comparar</span>
              <div style="display:flex;gap:4px;">
                <button type="button" class="btn-icon compare-xs" id="v-cmp-collapse" title="Minimizar panel">▾</button>
                <button type="button" class="btn-icon compare-xs" id="v-cmp-close" title="Cerrar comparación">×</button>
              </div>
            </div>
            <div class="compare-body" id="v-cmp-body">
              <div class="seg-group" id="v-cmp-source-group">
                <button type="button" class="seg-btn active" data-src="modern">🗺 Actual</button>
                <button type="button" class="seg-btn" data-src="atlas">📜 Otro mapa</button>
                <button type="button" class="seg-btn" data-src="local">🖼 Local</button>
              </div>

              <div id="v-cmp-modern-opts" class="compare-subopts">
                <select id="v-cmp-modern-style">
                  <option value="voyager">Ciudades actuales (Voyager)</option>
                  <option value="positron">Mapa claro (ideal Multiplicar)</option>
                  <option value="osm">OpenStreetMap</option>
                </select>
                <select id="v-cmp-modern-region">
                  <option value="auto">Región automática (por nombres)</option>
                  ${Object.entries(REGION_PRESETS)
                    .map(([k, v]) => `<option value="${k}">${escapeHtml(v.label)}</option>`)
                    .join('')}
                </select>
                <div class="compare-attrib">Datos: © OpenStreetMap · CARTO</div>
              </div>

              <div id="v-cmp-atlas-opts" class="compare-subopts" style="display:none;">
                <select id="v-cmp-atlas-select"></select>
                <label class="stitch-check"><input type="checkbox" id="v-cmp-atlas-labels"> Mostrar etiquetas del 2.º mapa</label>
              </div>

              <div id="v-cmp-local-opts" class="compare-subopts" style="display:none;">
                <button type="button" class="btn-secondary" id="v-cmp-local-btn" style="width:100%;justify-content:center;">Elegir imagen local (temporal)</button>
                <input type="file" id="v-cmp-local-file" accept="image/*" style="display:none;">
                <div class="compare-attrib" id="v-cmp-local-name">No se sube a la nube</div>
              </div>

              <div class="compare-status" id="v-cmp-status"></div>

              <div class="seg-group" id="v-cmp-mode-group">
                <button type="button" class="seg-btn active" data-mode="opacity">Opacidad</button>
                <button type="button" class="seg-btn" data-mode="curtain">Cortina</button>
              </div>

              <div id="v-cmp-opacity-row" class="compare-slider-row">
                <input type="range" id="v-cmp-opacity" min="0" max="100" value="65">
                <span id="v-cmp-opacity-val" class="compare-val">65%</span>
                <div class="compare-quick">
                  <button type="button" data-op="0">0</button>
                  <button type="button" data-op="50">50</button>
                  <button type="button" data-op="100">100</button>
                </div>
              </div>

              <div class="compare-inline-row">
                <label for="v-cmp-blend">Mezcla</label>
                <select id="v-cmp-blend">
                  <option value="normal">Normal</option>
                  <option value="multiply">Multiplicar</option>
                  <option value="difference">Diferencia</option>
                </select>
              </div>

              <div class="compare-actions">
                <button type="button" class="btn-secondary compare-act-btn" id="v-cmp-auto" title="Auto-alinear por nombres bíblicos">✨ Auto</button>
                <button type="button" class="btn-secondary compare-act-btn" id="v-cmp-calib" title="Calibrar haciendo clic en 2 puntos (proporcional)">📍 2 pts</button>
                <button type="button" class="btn-secondary compare-act-btn" id="v-cmp-calib3" title="Calibrar con 3 puntos (ajusta ancho, alto e inclinación)">📐 3 pts</button>
                <button type="button" class="btn-secondary compare-act-btn" id="v-cmp-move" title="Arrastrar la capa superpuesta">✋ Mover</button>
                <button type="button" class="btn-secondary compare-act-btn" id="v-cmp-fine-toggle" title="Ajuste fino de escala X/Y, rotación y posición">⚙ Fino</button>
              </div>

              <div id="v-cmp-fine-box" class="compare-fine-box" style="display:none;">
                <label class="stitch-check" style="font-size:0.74rem;">
                  <input type="checkbox" id="v-cmp-lock-scale" checked>
                  🔒 Proporcional (Escala X e Y juntas)
                </label>
                <div class="compare-fine-row">
                  <span>Escala X</span>
                  <input type="range" id="v-cmp-scale-x" min="15" max="400" step="0.5" value="100">
                  <span id="v-cmp-scale-x-val" class="compare-val">100%</span>
                </div>
                <div class="compare-fine-row">
                  <span>Escala Y</span>
                  <input type="range" id="v-cmp-scale-y" min="15" max="400" step="0.5" value="100">
                  <span id="v-cmp-scale-y-val" class="compare-val">100%</span>
                </div>
                <div class="compare-fine-row">
                  <span>Rotación</span>
                  <input type="range" id="v-cmp-rot" min="-45" max="45" step="0.2" value="0">
                  <span id="v-cmp-rot-val" class="compare-val">0°</span>
                </div>
                <div class="compare-fine-xy">
                  <label>X <input type="number" id="v-cmp-tx" step="2" value="0"></label>
                  <label>Y <input type="number" id="v-cmp-ty" step="2" value="0"></label>
                  <button type="button" class="btn-secondary compare-act-btn" id="v-cmp-reset">Reset</button>
                </div>
              </div>
            </div>
          </div>

          <div class="zoom-badge" id="v-zoom-badge" style="display:none;">100%</div>
        </div>
      </section>
    </div>
  `;

  const sidebarEl = container.querySelector('.viewer-sidebar');
  const searchInput = container.querySelector('#v-search-input');
  const clearBtn = container.querySelector('#v-search-clear');
  const statusEl = container.querySelector('#v-search-status');
  const totalPlacesEl = container.querySelector('#v-total-places');
  const mobileToggleBtn = container.querySelector('#v-mobile-list-toggle');
  const suggestionsEl = container.querySelector('#v-suggestions');
  const sidebarScroll = container.querySelector('#v-sidebar-scroll');
  const stageEl = container.querySelector('#v-stage');
  const stageTitle = container.querySelector('#v-stage-title');
  const btnRenameMap = container.querySelector('#v-btn-rename-map');
  const matchNav = container.querySelector('#v-match-nav');
  const matchCounter = container.querySelector('#v-match-counter');
  const btnPrev = container.querySelector('#v-prev-match');
  const btnNext = container.querySelector('#v-next-match');
  const btnFocus = container.querySelector('#v-btn-focus');
  const btnZoomIn = container.querySelector('#v-btn-zoom-in');
  const btnZoomOut = container.querySelector('#v-btn-zoom-out');
  const btnFit = container.querySelector('#v-btn-fit');
  const btnCompare = container.querySelector('#v-btn-compare');
  const btnLabels = container.querySelector('#v-btn-labels');
  const btnEditMap = container.querySelector('#v-btn-edit-map');
  const btnFull = container.querySelector('#v-btn-fullscreen');
  const emptyEl = container.querySelector('#v-empty');
  const zoomBadge = container.querySelector('#v-zoom-badge');

  viewportEl = container.querySelector('#v-viewport');
  worldEl = container.querySelector('#v-world');
  imgEl = container.querySelector('#v-img');
  svgEl = container.querySelector('#v-svg');
  labelsEl = container.querySelector('#v-labels');

  const overlayLayerEl = container.querySelector('#v-overlay-layer');
  const overlayTransformEl = container.querySelector('#v-overlay-transform');
  const overlayImgEl = container.querySelector('#v-overlay-img');
  const overlayCanvasEl = container.querySelector('#v-overlay-canvas');
  const overlaySvgEl = container.querySelector('#v-overlay-svg');
  const overlayLabelsEl = container.querySelector('#v-overlay-labels');
  const calibSvgEl = container.querySelector('#v-calib-svg');
  const curtainBarEl = container.querySelector('#v-curtain-bar');
  const curtainHandleEl = container.querySelector('#v-curtain-handle');
  const calibBannerEl = container.querySelector('#v-calib-banner');
  const calibTextEl = container.querySelector('#v-calib-text');
  const calibCancelBtn = container.querySelector('#v-calib-cancel');
  const comparePanelEl = container.querySelector('#v-compare-panel');
  const cmpBodyEl = container.querySelector('#v-cmp-body');
  const cmpCollapseBtn = container.querySelector('#v-cmp-collapse');
  const cmpCloseBtn = container.querySelector('#v-cmp-close');
  const cmpSourceGroup = container.querySelector('#v-cmp-source-group');
  const cmpModernOpts = container.querySelector('#v-cmp-modern-opts');
  const cmpModernStyleSel = container.querySelector('#v-cmp-modern-style');
  const cmpModernRegionSel = container.querySelector('#v-cmp-modern-region');
  const cmpAtlasOpts = container.querySelector('#v-cmp-atlas-opts');
  const cmpAtlasSel = container.querySelector('#v-cmp-atlas-select');
  const cmpAtlasLabelsChk = container.querySelector('#v-cmp-atlas-labels');
  const cmpLocalOpts = container.querySelector('#v-cmp-local-opts');
  const cmpLocalBtn = container.querySelector('#v-cmp-local-btn');
  const cmpLocalFile = container.querySelector('#v-cmp-local-file');
  const cmpLocalName = container.querySelector('#v-cmp-local-name');
  const cmpStatusEl = container.querySelector('#v-cmp-status');
  const cmpModeGroup = container.querySelector('#v-cmp-mode-group');
  const cmpOpacityRow = container.querySelector('#v-cmp-opacity-row');
  const cmpOpacityInput = container.querySelector('#v-cmp-opacity');
  const cmpOpacityVal = container.querySelector('#v-cmp-opacity-val');
  const cmpBlendSel = container.querySelector('#v-cmp-blend');
  const cmpAutoBtn = container.querySelector('#v-cmp-auto');
  const cmpCalibBtn = container.querySelector('#v-cmp-calib');
  const cmpCalib3Btn = container.querySelector('#v-cmp-calib3');
  const cmpMoveBtn = container.querySelector('#v-cmp-move');
  const cmpFineToggleBtn = container.querySelector('#v-cmp-fine-toggle');
  const cmpFineBox = container.querySelector('#v-cmp-fine-box');
  const cmpLockScaleChk = container.querySelector('#v-cmp-lock-scale');
  const cmpScaleXInput = container.querySelector('#v-cmp-scale-x');
  const cmpScaleXVal = container.querySelector('#v-cmp-scale-x-val');
  const cmpScaleYInput = container.querySelector('#v-cmp-scale-y');
  const cmpScaleYVal = container.querySelector('#v-cmp-scale-y-val');
  const cmpRotInput = container.querySelector('#v-cmp-rot');
  const cmpRotVal = container.querySelector('#v-cmp-rot-val');
  const cmpTxInput = container.querySelector('#v-cmp-tx');
  const cmpTyInput = container.querySelector('#v-cmp-ty');
  const cmpResetBtn = container.querySelector('#v-cmp-reset');

  function setMobileListCollapsed(collapsed, { refit = false } = {}) {
    state.mobileListCollapsed = Boolean(collapsed);
    sidebarEl?.classList.toggle('list-collapsed', state.mobileListCollapsed);
    if (mobileToggleBtn) {
      mobileToggleBtn.textContent = state.mobileListCollapsed ? '▼ Ver lista' : '▲ Ocultar lista';
      mobileToggleBtn.setAttribute('aria-expanded', String(!state.mobileListCollapsed));
    }
    if (refit && worldEl.style.display !== 'none') {
      requestAnimationFrame(() => {
        const matches = getActiveMatches();
        if (matches[state.activeMatchIdx]) focusOnMatch(matches[state.activeMatchIdx]);
        else fitToViewport();
      });
    }
  }

  function getActiveMap() {
    const maps = getMaps();
    return maps.find((m) => m.id === state.activeMapId) || null;
  }

  function getActiveMatches() {
    if (!state.exactTarget && (!state.query || state.query.trim().length < 2)) return [];
    const found = state.searchResults.find((r) => r.map.id === state.activeMapId);
    return found ? found.matches : [];
  }

  function getOverlayKey() {
    const ov = state.overlay;
    if (ov.source === 'modern') return `modern::${ov.modernRegion || 'auto'}`;
    if (ov.source === 'atlas') return `atlas::${ov.atlasMapId || 'none'}`;
    return `local::${ov.localName || 'temp'}`;
  }

  function setCmpStatus(msg, kind = 'info') {
    state.overlay.status = msg;
    state.overlay.statusKind = kind;
    if (!cmpStatusEl) return;
    cmpStatusEl.textContent = msg || '';
    cmpStatusEl.style.display = msg ? 'block' : 'none';
    cmpStatusEl.classList.toggle('ok', kind === 'ok');
    cmpStatusEl.classList.toggle('warn', kind === 'warn');
  }

  function getOverlayMatrix() {
    return {
      a: state.overlay.a,
      b: state.overlay.b,
      c: state.overlay.c,
      d: state.overlay.d,
      tx: state.overlay.tx,
      ty: state.overlay.ty
    };
  }

  function setOverlayMatrix(m) {
    const n = normalizeTransform(m);
    state.overlay.a = n.a;
    state.overlay.b = n.b;
    state.overlay.c = n.c;
    state.overlay.d = n.d;
    state.overlay.tx = n.tx;
    state.overlay.ty = n.ty;
  }

  function syncFineInputs() {
    const dec = decomposeAffine(getOverlayMatrix());
    cmpScaleXInput.value = String(Math.round(Math.max(15, Math.min(400, dec.scaleX * 100)) * 2) / 2);
    cmpScaleXVal.textContent = `${Math.round(dec.scaleX * 100)}%`;
    cmpScaleYInput.value = String(Math.round(Math.max(15, Math.min(400, dec.scaleY * 100)) * 2) / 2);
    cmpScaleYVal.textContent = `${Math.round(dec.scaleY * 100)}%`;
    cmpRotInput.value = String(Math.round(Math.max(-45, Math.min(45, dec.rotDeg)) * 5) / 5);
    cmpRotVal.textContent = `${dec.rotDeg.toFixed(1).replace(/\.0$/, '')}°`;
    cmpTxInput.value = String(Math.round(dec.tx));
    cmpTyInput.value = String(Math.round(dec.ty));
  }

  function saveCurrentAlignment() {
    const map = getActiveMap();
    if (!map || !state.overlay.ready) return;
    const ov = state.overlay;
    const dec = decomposeAffine(getOverlayMatrix());
    const payload = {
      a: ov.a,
      b: ov.b,
      c: ov.c,
      d: ov.d,
      tx: ov.tx,
      ty: ov.ty,
      scale: (dec.scaleX + dec.scaleY) / 2,
      rotDeg: dec.rotDeg
    };
    if (ov.source === 'modern' && ov.grid) payload.grid = ov.grid;
    saveOverlayAlignment(map.id, getOverlayKey(), payload);
  }

  function renderCalibMarkers() {
    calibSvgEl.setAttribute('viewBox', `0 0 ${state.natW} ${state.natH}`);
    if (!state.calib.active) {
      calibSvgEl.innerHTML = '';
      calibBannerEl.style.display = 'none';
      viewportEl.classList.remove('calib-active');
      return;
    }

    viewportEl.classList.add('calib-active');
    calibBannerEl.style.display = 'flex';
    const nPts = state.calib.targetPts || 2;
    const totalSteps = nPts * 2;
    const s = state.calib.step;
    if (s < nPts) {
      calibTextEl.textContent = `Paso ${s + 1}/${totalSteps}: Haz clic en el punto ${s + 1} en el mapa BASE`;
    } else {
      const idx = s - nPts + 1;
      calibTextEl.textContent = `Paso ${s + 1}/${totalSteps}: Haz clic en ese MISMO punto ${idx} en la capa SUPERPUESTA`;
    }

    const inv = Math.max(0.45, Math.min(2.6, 1 / state.view.scale));
    const r = 10 * inv;
    const fs = 12 * inv;
    const sw = 2 * inv;
    const parts = [];

    state.calib.basePts.forEach((pt, idx) => {
      parts.push(
        `<g><circle cx="${pt.x}" cy="${pt.y}" r="${r}" fill="#9e2a2b" stroke="#fff" stroke-width="${sw}"/>` +
          `<text x="${pt.x}" y="${pt.y + fs * 0.35}" text-anchor="middle" fill="#fff" font-size="${fs}" font-weight="700">${idx + 1}</text></g>`
      );
    });

    const curT = getOverlayMatrix();
    state.calib.srcPts.forEach((pt, idx) => {
      const bp = transformPoint(pt.x, pt.y, curT);
      parts.push(
        `<g><circle cx="${bp.x}" cy="${bp.y}" r="${r}" fill="#1f5e78" stroke="#fff" stroke-width="${sw}"/>` +
          `<text x="${bp.x}" y="${bp.y + fs * 0.35}" text-anchor="middle" fill="#fff" font-size="${fs}" font-weight="700">${idx + 1}'</text></g>`
      );
    });

    calibSvgEl.innerHTML = parts.join('');
  }

  function renderAtlasOverlayLabels() {
    overlaySvgEl.innerHTML = '';
    overlayLabelsEl.innerHTML = '';
    const ov = state.overlay;
    if (!ov.open || ov.source !== 'atlas' || !ov.showAtlasLabels || !ov.ready) return;
    const ovMap = getMaps().find((m) => m.id === ov.atlasMapId);
    if (!ovMap) return;
    const sx = ovMap.refW ? ov.mediaW / ovMap.refW : 1;
    const sy = ovMap.refH ? ov.mediaH / ovMap.refH : 1;
    overlaySvgEl.setAttribute('viewBox', `0 0 ${ov.mediaW} ${ov.mediaH}`);

    const frag = document.createDocumentFragment();
    for (const item of (ovMap.data || []).slice(0, 500)) {
      const pts = (item.c || []).map((p) => [p[0] * sx, p[1] * sy]);
      if (pts.length < 3) continue;
      const poly = document.createElementNS('http://www.w3.org/2000/svg', 'polygon');
      poly.setAttribute('points', pts.map((p) => p.join(',')).join(' '));
      poly.classList.add('viewer-poly-overlay');
      overlaySvgEl.appendChild(poly);

      const b = calcularCentroideYBounds(pts);
      const tag = document.createElement('div');
      tag.className = 'viewer-tag overlay-tag';
      tag.textContent = item.t;
      tag.style.left = `${b.cx}px`;
      tag.style.top = `${b.minY}px`;
      frag.appendChild(tag);
    }
    overlayLabelsEl.appendChild(frag);
  }

  function updateOverlayVisuals() {
    const ov = state.overlay;
    const active = ov.open && ov.ready;
    btnCompare.classList.toggle('active', ov.open);
    comparePanelEl.style.display = ov.open ? 'flex' : 'none';
    cmpBodyEl.style.display = ov.collapsed ? 'none' : 'flex';
    cmpCollapseBtn.textContent = ov.collapsed ? '▴' : '▾';
    cmpFineBox.style.display = ov.fineOpen ? 'flex' : 'none';
    cmpFineToggleBtn.classList.toggle('active', ov.fineOpen);
    cmpMoveBtn.classList.toggle('active', ov.moveLayer);
    cmpCalibBtn.classList.toggle('active', state.calib.active && state.calib.targetPts === 2);
    cmpCalib3Btn?.classList.toggle('active', state.calib.active && state.calib.targetPts === 3);
    viewportEl.classList.toggle('move-overlay-active', ov.open && ov.moveLayer && !state.calib.active);

    const nPts = state.calib.targetPts || 2;
    const hideDuringBaseCalib = state.calib.active && state.calib.step < nPts;
    overlayLayerEl.style.display = active && !hideDuringBaseCalib ? 'block' : 'none';

    const showCurtain = active && !state.calib.active && ov.mode === 'curtain';
    curtainBarEl.style.display = showCurtain ? 'block' : 'none';
    cmpOpacityRow.style.display = ov.mode === 'opacity' ? 'flex' : 'none';

    if (!active) {
      renderCalibMarkers();
      return;
    }

    const effOpacity = state.calib.active
      ? state.calib.step < nPts
        ? 0
        : 1
      : ov.mode === 'curtain'
        ? 1
        : ov.opacity;
    overlayLayerEl.style.opacity = String(effOpacity);
    overlayLayerEl.style.mixBlendMode = ov.blend || 'normal';
    overlayTransformEl.style.transform = `matrix(${ov.a}, ${ov.b}, ${ov.c}, ${ov.d}, ${ov.tx}, ${ov.ty})`;

    if (showCurtain) {
      const vw = viewportEl.clientWidth || 1;
      const screenSplitX = ov.splitFrac * vw;
      curtainBarEl.style.left = `${screenSplitX}px`;
      const mapSplitX = (screenSplitX - state.view.x) / Math.max(0.0001, state.view.scale);
      const rightInset = Math.max(0, Math.min(state.natW, state.natW - mapSplitX));
      overlayLayerEl.style.clipPath = `inset(0px ${rightInset}px 0px 0px)`;
    } else {
      overlayLayerEl.style.clipPath = '';
    }

    const detScale = Math.sqrt(Math.max(0.01, Math.abs(ov.a * ov.d - ov.b * ov.c)));
    const effTagInv = Math.max(0.3, Math.min(2.6, 1 / (state.view.scale * Math.max(0.1, detScale))));
    overlayLabelsEl.querySelectorAll('.viewer-tag').forEach((el) => {
      el.style.transform = `translate(-50%, -125%) scale(${effTagInv})`;
    });
    renderCalibMarkers();
  }

  function applyTransform() {
    worldEl.style.transform = `translate(${state.view.x}px, ${state.view.y}px) scale(${state.view.scale})`;
    zoomBadge.textContent = `${Math.round(state.view.scale * 100)}%`;
    const inv = Math.max(0.3, Math.min(2.5, 1 / state.view.scale));
    labelsEl.querySelectorAll('.viewer-tag').forEach((el) => {
      el.style.transform = `translate(-50%, -125%) scale(${inv})`;
    });
    updateOverlayVisuals();
  }

  function cancelCalibration() {
    if (!state.calib.active) return;
    state.calib.active = false;
    state.calib.step = 0;
    state.calib.basePts = [];
    state.calib.srcPts = [];
    state.overlay.mode = state.calib.prevMode;
    state.overlay.opacity = state.calib.prevOpacity;
    updateOverlayVisuals();
  }

  function startCalibration(targetPts = 2) {
    if (!state.overlay.open || !state.overlay.ready) {
      toast?.('Primero carga la capa que deseas superponer', 'info');
      return;
    }
    state.overlay.moveLayer = false;
    state.calib = {
      active: true,
      targetPts: targetPts === 3 ? 3 : 2,
      step: 0,
      basePts: [],
      srcPts: [],
      prevMode: state.overlay.mode,
      prevOpacity: state.overlay.opacity
    };
    updateOverlayVisuals();
  }

  function screenToBasePoint(clientX, clientY) {
    const rect = viewportEl.getBoundingClientRect();
    const sx = clientX - rect.left;
    const sy = clientY - rect.top;
    return {
      x: (sx - state.view.x) / Math.max(0.0001, state.view.scale),
      y: (sy - state.view.y) / Math.max(0.0001, state.view.scale)
    };
  }

  function handleCalibrationClick(clientX, clientY) {
    const bp = screenToBasePoint(clientX, clientY);
    const nPts = state.calib.targetPts || 2;
    if (state.calib.step < nPts) {
      state.calib.basePts.push(bp);
      state.calib.step += 1;
      updateOverlayVisuals();
      return;
    }

    const srcPt = inverseTransformPoint(bp.x, bp.y, getOverlayMatrix());
    state.calib.srcPts.push(srcPt);
    state.calib.step += 1;

    if (state.calib.step >= nPts * 2) {
      const fit =
        nPts === 3
          ? fitThreePointAffine(
              state.calib.srcPts[0],
              state.calib.srcPts[1],
              state.calib.srcPts[2],
              state.calib.basePts[0],
              state.calib.basePts[1],
              state.calib.basePts[2]
            )
          : fitTwoPointSimilarity(
              state.calib.srcPts[0],
              state.calib.srcPts[1],
              state.calib.basePts[0],
              state.calib.basePts[1]
            );
      state.calib.active = false;
      state.calib.step = 0;
      state.overlay.mode = state.calib.prevMode;
      state.overlay.opacity = state.calib.prevOpacity;
      if (fit) {
        setOverlayMatrix(fit);
        syncFineInputs();
        saveCurrentAlignment();
        setCmpStatus(
          `✓ Calibración de ${nPts} puntos (${nPts === 3 ? 'afín' : 'proporcional'}) aplicada y guardada.`,
          'ok'
        );
        toast?.('Capas calibradas con éxito', 'ok');
      } else {
        toast?.(
          nPts === 3
            ? 'Los 3 puntos están casi en línea; elige 3 lugares formando un triángulo amplio'
            : 'Puntos demasiado cercanos; intenta elegir 2 lugares más separados',
          'error'
        );
      }
      state.calib.basePts = [];
      state.calib.srcPts = [];
    }
    updateOverlayVisuals();
  }

  function populateAtlasSelect() {
    const maps = getMaps();
    const others = maps.filter((m) => m.id !== state.activeMapId);
    if (!others.some((m) => m.id === state.overlay.atlasMapId)) {
      state.overlay.atlasMapId = others[0]?.id || '';
    }
    cmpAtlasSel.innerHTML = others.length
      ? others
          .map(
            (m) =>
              `<option value="${escapeHtml(m.id)}" ${m.id === state.overlay.atlasMapId ? 'selected' : ''}>${escapeHtml(m.title)}</option>`
          )
          .join('')
      : '<option value="">(No hay otros mapas)</option>';
  }

  function centerFitLocalOverlay(w, h) {
    const scale = Math.min(state.natW / Math.max(1, w), state.natH / Math.max(1, h));
    setOverlayMatrix(
      composeAffine({
        scaleX: scale,
        scaleY: scale,
        rotDeg: 0,
        tx: (state.natW - w * scale) / 2,
        ty: (state.natH - h * scale) / 2
      })
    );
  }

  async function loadOverlaySource({ forceAuto = false, keepSaved = true, tilesOnly = false } = {}) {
    const map = getActiveMap();
    if (!map || !state.overlay.open) return;
    const myTok = ++overlayLoadToken;
    const ov = state.overlay;

    cmpModernOpts.style.display = ov.source === 'modern' ? 'flex' : 'none';
    cmpAtlasOpts.style.display = ov.source === 'atlas' ? 'flex' : 'none';
    cmpLocalOpts.style.display = ov.source === 'local' ? 'flex' : 'none';

    if (ov.source === 'modern') {
      overlayImgEl.style.display = 'none';
      overlayCanvasEl.style.display = 'block';
      overlaySvgEl.innerHTML = '';
      overlayLabelsEl.innerHTML = '';

      let grid = ov.grid;
      let transform = getOverlayMatrix();
      let statusMsg = ov.status;
      let statusKind = ov.statusKind;

      if (!tilesOnly || !grid) {
        const saved = keepSaved && !forceAuto ? loadSavedOverlayAlignment(map.id, getOverlayKey()) : null;
        if (saved && saved.grid) {
          grid = saved.grid;
          transform = normalizeTransform(saved);
          statusMsg = '✓ Alineación guardada restaurada.';
          statusKind = 'ok';
        } else if (ov.modernRegion === 'auto') {
          const auto = autoAlignModernMap(map, state.natW, state.natH);
          if (auto.ok) {
            grid = auto.grid;
            transform = auto.transform;
            const modeTag = auto.kind === 'affine' ? 'afín' : 'proporcional';
            statusMsg = `✓ Auto-alineado (${modeTag}, ${auto.inlierCount} lugares, ±${Math.round(auto.rmsError)} px): ${auto.matchedNames.slice(0, 4).join(', ')}${auto.matchedNames.length > 4 ? '…' : ''}.`;
            statusKind = 'ok';
          } else {
            const preset = buildRegionalModernGrid('tierra-prometida', state.natW, state.natH);
            grid = preset.grid;
            transform = preset.transform;
            statusMsg = `⚠ ${auto.reason}`;
            statusKind = 'warn';
          }
        } else {
          const preset = buildRegionalModernGrid(ov.modernRegion, state.natW, state.natH);
          grid = preset.grid;
          transform = preset.transform;
          statusMsg = `Región: ${REGION_PRESETS[ov.modernRegion]?.label || ov.modernRegion}. Usa 📍 2 pts o 📐 3 pts para afinar.`;
          statusKind = 'info';
        }
      }

      ov.grid = grid;
      ov.mediaW = grid.canvasW;
      ov.mediaH = grid.canvasH;
      setOverlayMatrix(transform);
      ov.ready = true;
      syncFineInputs();
      setCmpStatus(`${statusMsg ? `${statusMsg} ` : ''}Cargando mapa moderno...`, statusKind);
      updateOverlayVisuals();

      const res = await renderModernTilesToCanvas(
        overlayCanvasEl,
        grid,
        ov.modernStyle,
        () => myTok !== overlayLoadToken
      );
      if (myTok !== overlayLoadToken) return;
      if (res.loaded === 0) {
        setCmpStatus('⚠ No se pudieron descargar las baldosas del mapa moderno.', 'warn');
      } else {
        setCmpStatus(statusMsg || `Mapa moderno listo (${res.loaded} cuadrantes).`, statusKind);
      }
      updateOverlayVisuals();
      return;
    }

    if (ov.source === 'atlas') {
      overlayCanvasEl.style.display = 'none';
      populateAtlasSelect();
      const ovMap = getMaps().find((m) => m.id === ov.atlasMapId);
      if (!ovMap) {
        ov.ready = false;
        overlayImgEl.style.display = 'none';
        setCmpStatus('No hay otro mapa disponible para superponer.', 'warn');
        updateOverlayVisuals();
        return;
      }

      setCmpStatus('Cargando 2.º mapa local...', 'info');
      const url = await resolveMapImageUrl(ovMap);
      if (myTok !== overlayLoadToken) return;
      if (!url) {
        ov.ready = false;
        overlayImgEl.style.display = 'none';
        setCmpStatus(`⚠ Falta vincular la imagen local de "${ovMap.title}".`, 'warn');
        updateOverlayVisuals();
        return;
      }

      await new Promise((resolve) => {
        overlayImgEl.onload = () => resolve();
        overlayImgEl.onerror = () => resolve();
        overlayImgEl.src = url;
      });
      if (myTok !== overlayLoadToken) return;

      const overW = overlayImgEl.naturalWidth || ovMap.refW || 1200;
      const overH = overlayImgEl.naturalHeight || ovMap.refH || 1573;
      overlayImgEl.style.width = `${overW}px`;
      overlayImgEl.style.height = `${overH}px`;
      overlayImgEl.style.display = 'block';
      ov.mediaW = overW;
      ov.mediaH = overH;
      ov.ready = true;

      const saved = keepSaved && !forceAuto ? loadSavedOverlayAlignment(map.id, getOverlayKey()) : null;
      if (saved) {
        setOverlayMatrix(saved);
        setCmpStatus('✓ Alineación guardada restaurada.', 'ok');
      } else {
        const auto = autoAlignTwoMaps(map, ovMap, state.natW, state.natH, overW, overH);
        if (auto.ok) {
          setOverlayMatrix(auto.transform);
          const modeTag = auto.kind === 'affine' ? 'afín' : 'proporcional';
          setCmpStatus(
            `✓ Auto-alineado (${modeTag}, ${auto.inlierCount} lugares, ±${Math.round(auto.rmsError)} px): ${auto.matchedNames.slice(0, 4).join(', ')}${auto.matchedNames.length > 4 ? '…' : ''}.`,
            'ok'
          );
        } else {
          centerFitLocalOverlay(overW, overH);
          setCmpStatus(`⚠ ${auto.reason} Usa 📍 2 pts, 📐 3 pts o ✋ Mover.`, 'warn');
        }
      }
      syncFineInputs();
      renderAtlasOverlayLabels();
      updateOverlayVisuals();
      return;
    }

    // source === 'local'
    overlayCanvasEl.style.display = 'none';
    overlaySvgEl.innerHTML = '';
    overlayLabelsEl.innerHTML = '';
    if (!ov.localUrl) {
      ov.ready = false;
      overlayImgEl.style.display = 'none';
      setCmpStatus('Elige una imagen local (ej. captura de Google Maps) para superponerla.', 'info');
      updateOverlayVisuals();
      return;
    }

    overlayImgEl.src = ov.localUrl;
    overlayImgEl.style.width = `${ov.localW}px`;
    overlayImgEl.style.height = `${ov.localH}px`;
    overlayImgEl.style.display = 'block';
    ov.mediaW = ov.localW;
    ov.mediaH = ov.localH;
    ov.ready = true;
    const saved = keepSaved && !forceAuto ? loadSavedOverlayAlignment(map.id, getOverlayKey()) : null;
    if (saved) {
      setOverlayMatrix(saved);
      setCmpStatus('✓ Alineación guardada restaurada.', 'ok');
    } else {
      centerFitLocalOverlay(ov.localW, ov.localH);
      setCmpStatus('Usa 📍 2 pts o 📐 3 pts para calzar esta imagen exactamente sobre el mapa base.', 'info');
    }
    syncFineInputs();
    updateOverlayVisuals();
  }

  function fitToViewport() {
    const vw = viewportEl.clientWidth;
    const vh = viewportEl.clientHeight;
    if (!vw || !vh || !state.natW || !state.natH) return;
    const pad = 28;
    const scale = Math.min((vw - pad) / state.natW, (vh - pad) / state.natH, 1.5);
    state.view.scale = Math.max(0.1, scale);
    state.view.x = (vw - state.natW * state.view.scale) / 2;
    state.view.y = (vh - state.natH * state.view.scale) / 2;
    applyTransform();
  }

  function focusOnMatch(match) {
    if (!match || !match.c || match.c.length === 0) {
      fitToViewport();
      return;
    }
    const vw = viewportEl.clientWidth;
    const vh = viewportEl.clientHeight;
    if (!vw || !vh) return;
    const map = getActiveMap();
    const sx = map && map.refW ? state.natW / map.refW : 1;
    const sy = map && map.refH ? state.natH / map.refH : 1;
    const scaledPts = match.c.map((p) => [p[0] * sx, p[1] * sy]);
    const b = calcularCentroideYBounds(scaledPts);
    const desiredW = Math.max(b.w * 3.8, state.natW * 0.28);
    const desiredH = Math.max(b.h * 3.8, state.natH * 0.24);
    const targetScale = Math.min(Math.max(Math.min(vw / desiredW, vh / desiredH), 0.75), 3.6);
    state.view.scale = targetScale;
    state.view.x = vw / 2 - b.cx * targetScale;
    state.view.y = vh / 2 - b.cy * targetScale;
    applyTransform();
  }

  function renderOverlays() {
    svgEl.innerHTML = '';
    labelsEl.innerHTML = '';
    const map = getActiveMap();
    if (!map) return;

    const sx = map.refW ? state.natW / map.refW : 1;
    const sy = map.refH ? state.natH / map.refH : 1;
    svgEl.setAttribute('viewBox', `0 0 ${state.natW} ${state.natH}`);

    const matches = getActiveMatches();
    const matchedIdxSet = new Set(matches.map((m) => m.index));

    // Opcional: mostrar todas las etiquetas
    if (state.showAllLabels) {
      (map.data || []).forEach((item, idx) => {
        if (matchedIdxSet.has(idx)) return;
        const pts = (item.c || []).map((p) => [p[0] * sx, p[1] * sy]);
        if (pts.length < 3) return;
        const poly = document.createElementNS('http://www.w3.org/2000/svg', 'polygon');
        poly.setAttribute('points', pts.map((p) => p.join(',')).join(' '));
        poly.classList.add('viewer-poly-all');
        svgEl.appendChild(poly);

        const b = calcularCentroideYBounds(pts);
        const tag = document.createElement('div');
        tag.className = 'viewer-tag ambient';
        tag.textContent = item.t;
        tag.style.left = `${b.cx}px`;
        tag.style.top = `${b.minY}px`;
        labelsEl.appendChild(tag);
      });
    }

    // Coincidencias activas
    matches.forEach((m, i) => {
      const pts = (m.c || []).map((p) => [p[0] * sx, p[1] * sy]);
      if (pts.length < 3) return;
      const isActive = i === state.activeMatchIdx;
      const poly = document.createElementNS('http://www.w3.org/2000/svg', 'polygon');
      poly.setAttribute('points', pts.map((p) => p.join(',')).join(' '));
      poly.classList.add(isActive ? 'viewer-poly-hit' : 'viewer-poly-secondary');
      svgEl.appendChild(poly);

      const b = calcularCentroideYBounds(pts);
      const tag = document.createElement('div');
      tag.className = `viewer-tag${isActive ? '' : ' secondary'}`;
      tag.textContent = m.matchedVia ? `${m.t} (${m.matchedVia})` : m.t;
      tag.style.left = `${b.cx}px`;
      tag.style.top = `${b.minY}px`;
      labelsEl.appendChild(tag);
    });

    if (matches.length > 0) {
      matchNav.style.display = 'inline-flex';
      matchCounter.textContent = `${state.activeMatchIdx + 1} / ${matches.length}`;
      btnPrev.disabled = matches.length <= 1;
      btnNext.disabled = matches.length <= 1;
    } else {
      matchNav.style.display = 'none';
    }

    btnLabels.textContent = state.showAllLabels ? 'Ocultar etiquetas' : 'Ver etiquetas';
    applyTransform();
  }

  async function selectMap(mapId, matchIdx = 0, shouldFocus = true) {
    const map = getMaps().find((m) => m.id === mapId);
    if (!map) return;
    const isSameMap = state.activeMapId === mapId && imgEl.dataset.loadedMapId === mapId;
    state.activeMapId = mapId;
    state.activeMatchIdx = matchIdx;
    stageTitle.textContent = map.title;
    renderSidebar();

    if (isSameMap) {
      renderOverlays();
      const matches = getActiveMatches();
      if (shouldFocus && matches[matchIdx]) focusOnMatch(matches[matchIdx]);
      else if (shouldFocus) fitToViewport();
      return;
    }

    const myToken = ++currentToken;
    emptyEl.style.display = 'flex';
    emptyEl.innerHTML = '<div class="spinner"></div><div>Cargando mapa...</div>';
    worldEl.style.display = 'none';
    zoomBadge.style.display = 'none';

    try {
      const url = await resolveMapImageUrl(map);
      if (myToken !== currentToken) return;
      if (!url) {
        delete imgEl.dataset.loadedMapId;
        imgEl.removeAttribute('src');
        const suggested = getSuggestedFileName(map);
        emptyEl.innerHTML = `
          <div class="missing-local-card">
            <div style="font-size:1.7rem;opacity:0.85;">📁</div>
            <h3>Imagen local pendiente</h3>
            <p>
              <strong>${escapeHtml(map.title)}</strong> tiene <strong>${map.data?.length || 0}</strong> lugares indexados en tu cuenta, pero la imagen se guarda solo en tu dispositivo.
            </p>
            <div class="missing-local-hint">Archivo sugerido: <em>${escapeHtml(suggested)}</em></div>
            <div class="missing-local-actions">
              <button type="button" class="btn-primary" id="v-btn-link-folder">📁 Cargar carpeta con mis mapas</button>
              <button type="button" class="btn-secondary" id="v-btn-link-one">🖼 Elegir imagen de este mapa</button>
              <input type="file" id="v-input-link-one" accept="image/*" style="display:none;">
            </div>
          </div>
        `;
        emptyEl.querySelector('#v-btn-link-folder')?.addEventListener('click', () => {
          onOpenLocalImages?.();
        });
        const oneInput = emptyEl.querySelector('#v-input-link-one');
        emptyEl.querySelector('#v-btn-link-one')?.addEventListener('click', () => {
          oneInput.value = '';
          oneInput.click();
        });
        oneInput?.addEventListener('change', async () => {
          const file = oneInput.files?.[0];
          if (!file) return;
          try {
            await saveLocalMapImage(map.id, file, {
              fileName: file.name,
              mimeType: file.type || 'image/jpeg'
            });
            onLocalImagesChanged?.();
            toast?.('Imagen vinculada en este dispositivo', 'ok');
            selectMap(map.id, state.activeMatchIdx, true);
          } catch (err) {
            toast?.(err.message || 'No se pudo guardar la imagen', 'error');
          }
        });
        return;
      }

      await new Promise((resolve, reject) => {
        imgEl.onload = () => resolve();
        imgEl.onerror = () => reject(new Error('No se pudo cargar la imagen del mapa'));
        imgEl.src = url;
      });
      if (myToken !== currentToken) return;

      imgEl.dataset.loadedMapId = mapId;
      state.natW = imgEl.naturalWidth || map.refW || 1200;
      state.natH = imgEl.naturalHeight || map.refH || 1573;
      imgEl.style.width = `${state.natW}px`;
      imgEl.style.height = `${state.natH}px`;

      emptyEl.style.display = 'none';
      worldEl.style.display = 'block';
      zoomBadge.style.display = 'block';

      if (state.calib.active) cancelCalibration();
      renderOverlays();
      const matches = getActiveMatches();
      if (matches[matchIdx]) focusOnMatch(matches[matchIdx]);
      else fitToViewport();

      if (state.overlay.open) {
        loadOverlaySource({ keepSaved: true });
      }
    } catch (err) {
      if (myToken !== currentToken) return;
      emptyEl.innerHTML = `<div style="color:#f5a3a3;">${escapeHtml(err.message || 'Error al cargar mapa')}</div>`;
      toast?.('Error al cargar la imagen del mapa', 'error');
    }
  }

  function renderSuggestions() {
    const q = state.query.trim();
    state.activeSuggestionIdx = -1;
    if (q.length < 1) {
      suggestionsEl.classList.remove('open');
      suggestionsEl.innerHTML = '';
      return;
    }
    const maps = getMaps();
    const items = obtenerSugerencias(maps, q, 8);
    if (items.length === 0) {
      suggestionsEl.classList.remove('open');
      suggestionsEl.innerHTML = '';
      return;
    }

    const broadCount = q.length >= 2 ? buscarEnMapas(maps, q, { exact: false }).length : 0;
    const showAllFooter =
      broadCount > 0 && (items.length > 1 || (items[0] && broadCount > items[0].mapCount));

    suggestionsEl.innerHTML =
      items
        .map(
          (s) => `
      <button type="button" class="suggestion-item" data-text="${escapeHtml(s.text)}">
        <span>${escapeHtml(s.text)}</span>
        <span style="display:flex;gap:4px;align-items:center;">
          ${s.kind === 'exacto' ? `<span class="suggestion-badge exact">exacto</span>` : ''}
          ${s.kind === 'sinonimo' ? `<span class="suggestion-badge syn">sinónimo</span>` : ''}
          ${s.kind === 'aproximado' ? `<span class="suggestion-badge syn">parecido</span>` : ''}
          <span class="suggestion-badge">${s.mapCount} ${s.mapCount === 1 ? 'mapa' : 'mapas'}</span>
        </span>
      </button>`
        )
        .join('') +
      (showAllFooter
        ? `
      <button type="button" class="suggestion-item suggestion-all" data-all="1">
        <span>⌕ Ver todas las coincidencias con <strong>"${escapeHtml(q)}"</strong></span>
        <span class="suggestion-badge">${broadCount} ${broadCount === 1 ? 'mapa' : 'mapas'}</span>
      </button>`
        : '');

    suggestionsEl.classList.add('open');
    suggestionsEl.querySelectorAll('.suggestion-item').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (btn.dataset.all === '1') {
          state.exactTarget = null;
          state.broadQuery = '';
          state.activeSuggestionIdx = -1;
          suggestionsEl.classList.remove('open');
          if (window.innerWidth <= 900) setMobileListCollapsed(false);
          runSearch(true);
          return;
        }
        const typed = state.query.trim();
        state.exactTarget = btn.dataset.text;
        state.broadQuery = typed.length >= 2 ? typed : btn.dataset.text;
        state.query = btn.dataset.text;
        state.activeSuggestionIdx = -1;
        searchInput.value = btn.dataset.text;
        suggestionsEl.classList.remove('open');
        if (window.innerWidth <= 900) setMobileListCollapsed(true, { refit: true });
        runSearch(true);
      });
    });
  }

  function renderSidebar() {
    const maps = getMaps();
    const totalLabels = maps.reduce((acc, m) => acc + (m.data?.length || 0), 0);
    totalPlacesEl.textContent = `${totalLabels} lugares`;

    if (state.exactTarget || state.query.trim().length >= 2) {
      const totalHits = state.searchResults.reduce((acc, r) => acc + r.matches.length, 0);
      statusEl.textContent =
        state.searchResults.length > 0
          ? `${totalHits} coincidencia${totalHits === 1 ? '' : 's'} en ${state.searchResults.length} mapa${state.searchResults.length === 1 ? '' : 's'}`
          : 'Sin resultados para esta búsqueda';

      let modeBarHtml = '';
      if (state.exactTarget) {
        const broadTerm = (state.broadQuery || state.exactTarget).trim();
        const broadRes =
          broadTerm.length >= 2 ? buscarEnMapas(maps, broadTerm, { exact: false }) : [];
        const broadHits = broadRes.reduce((acc, r) => acc + r.matches.length, 0);
        const canExpand = broadRes.length > state.searchResults.length || broadHits > totalHits;
        modeBarHtml = `
          <div class="search-mode-bar">
            <span>Lugar exacto: <strong>${escapeHtml(state.exactTarget)}</strong></span>
            ${
              canExpand
                ? `<button type="button" class="search-mode-btn" id="v-btn-show-broad">Ver todas con "${escapeHtml(broadTerm)}" (${broadRes.length} ${broadRes.length === 1 ? 'mapa' : 'mapas'})</button>`
                : ''
            }
          </div>`;
      } else {
        const qTrim = state.query.trim();
        const exactRes = buscarEnMapas(maps, qTrim, { exact: true });
        const exactHits = exactRes.reduce((acc, r) => acc + r.matches.length, 0);
        const canNarrow =
          exactRes.length > 0 && (exactRes.length < state.searchResults.length || exactHits < totalHits);
        const exactLabel = exactRes[0]?.matches?.[0]?.t || qTrim;
        modeBarHtml = `
          <div class="search-mode-bar">
            <span>Todas las coincidencias con <strong>"${escapeHtml(qTrim)}"</strong></span>
            ${
              canNarrow
                ? `<button type="button" class="search-mode-btn" id="v-btn-show-exact">Solo "${escapeHtml(exactLabel)}" exacto (${exactRes.length} ${exactRes.length === 1 ? 'mapa' : 'mapas'})</button>`
                : ''
            }
          </div>`;
      }

      if (state.searchResults.length === 0) {
        sidebarScroll.innerHTML = `
          ${modeBarHtml}
          <div style="text-align:center;padding:28px 14px;color:var(--ink-muted);font-size:0.88rem;">
            No se encontraron lugares para <strong>"${escapeHtml(state.exactTarget || state.query)}"</strong>.<br><br>
            Prueba con otra ortografía o abre el <em>Editor</em> / <em>Escáner</em> para añadirlo.
          </div>
        `;
      } else {
        sidebarScroll.innerHTML = `
          ${modeBarHtml}
          <div class="sidebar-section-label">Mapas coincidentes</div>
          ${state.searchResults
            .map(
              (r) => `
            <div class="result-card ${r.map.id === state.activeMapId ? 'active' : ''}" data-map-id="${escapeHtml(r.map.id)}">
              <div class="map-card-top">
                <div class="map-card-title">${escapeHtml(r.map.title)}</div>
                <span class="map-cat-pill">${escapeHtml(r.map.category)}</span>
              </div>
              <div class="map-card-sub">${r.matches.length} coincidencia${r.matches.length === 1 ? '' : 's'}</div>
              <div class="match-chips">
                ${r.matches
                  .slice(0, 6)
                  .map(
                    (m, idx) => `
                  <button type="button" class="match-chip ${r.map.id === state.activeMapId && idx === state.activeMatchIdx ? 'active' : ''}"
                    data-map-id="${escapeHtml(r.map.id)}" data-match-idx="${idx}">
                    ${escapeHtml(m.t)}
                  </button>`
                  )
                  .join('')}
                ${r.matches.length > 6 ? `<span class="map-card-sub">+${r.matches.length - 6} más</span>` : ''}
              </div>
            </div>`
            )
            .join('')}
        `;
      }

      sidebarScroll.querySelector('#v-btn-show-broad')?.addEventListener('click', () => {
        const broadTerm = (state.broadQuery || state.exactTarget || state.query).trim();
        state.exactTarget = null;
        state.broadQuery = '';
        state.query = broadTerm;
        searchInput.value = broadTerm;
        suggestionsEl.classList.remove('open');
        runSearch(true);
      });

      sidebarScroll.querySelector('#v-btn-show-exact')?.addEventListener('click', () => {
        const qTrim = state.query.trim();
        const exactRes = buscarEnMapas(getMaps(), qTrim, { exact: true });
        const exactLabel = exactRes[0]?.matches?.[0]?.t || qTrim;
        state.broadQuery = qTrim;
        state.exactTarget = exactLabel;
        state.query = exactLabel;
        searchInput.value = exactLabel;
        suggestionsEl.classList.remove('open');
        runSearch(true);
      });

      sidebarScroll.querySelectorAll('.result-card').forEach((card) => {
        card.addEventListener('click', (e) => {
          if (e.target.closest('.match-chip')) return;
          if (window.innerWidth <= 900) setMobileListCollapsed(true, { refit: true });
          selectMap(card.dataset.mapId, 0, true);
        });
      });
      sidebarScroll.querySelectorAll('.match-chip').forEach((chip) => {
        chip.addEventListener('click', (e) => {
          e.stopPropagation();
          if (window.innerWidth <= 900) setMobileListCollapsed(true, { refit: true });
          selectMap(chip.dataset.mapId, Number(chip.dataset.matchIdx), true);
        });
      });
      return;
    }

    // Modo catálogo e índice navegable
    statusEl.textContent = `${maps.length} mapas disponibles`;
    const activeMap = getActiveMap();
    const sortedPlaces = activeMap
      ? [...(activeMap.data || [])]
          .map((item, idx) => ({ t: item.t, idx }))
          .sort((a, b) => a.t.localeCompare(b.t, 'es'))
      : [];

    sidebarScroll.innerHTML = `
      <div class="sidebar-section-label">Catálogo de mapas</div>
      ${maps
        .map(
          (m) => `
        <button type="button" class="map-list-item ${m.id === state.activeMapId ? 'active' : ''}" data-map-id="${escapeHtml(m.id)}">
          <div class="map-card-top">
            <div class="map-card-title">${escapeHtml(m.title)}</div>
            <span class="map-cat-pill">${escapeHtml(m.category)}</span>
          </div>
          <div class="map-card-sub">${m.data?.length || 0} lugares etiquetados</div>
        </button>`
        )
        .join('')}
      ${
        activeMap && sortedPlaces.length > 0
          ? `
        <div class="sidebar-section-label" style="margin-top:16px;">Índice de lugares en este mapa (${sortedPlaces.length})</div>
        <div class="place-index-list">
          ${sortedPlaces
            .map(
              (p) => `<button type="button" class="place-index-chip" data-label-idx="${p.idx}">${escapeHtml(p.t)}</button>`
            )
            .join('')}
        </div>`
          : ''
      }
    `;

    sidebarScroll.querySelectorAll('.map-list-item').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (window.innerWidth <= 900) setMobileListCollapsed(true, { refit: true });
        selectMap(btn.dataset.mapId, 0, true);
      });
    });
    sidebarScroll.querySelectorAll('.place-index-chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        const idx = Number(chip.dataset.labelIdx);
        const item = activeMap.data[idx];
        if (!item) return;
        state.exactTarget = item.t;
        state.broadQuery = item.t;
        state.query = item.t;
        searchInput.value = item.t;
        clearBtn.classList.add('visible');
        if (window.innerWidth <= 900) setMobileListCollapsed(true, { refit: true });
        runSearch(false, activeMap.id, item.t);
      });
    });
  }

  function runSearch(autoSelectFirst = true, preferredMapId = null, exactText = null) {
    const q = state.query.trim();
    clearBtn.classList.toggle('visible', q.length > 0 || Boolean(state.exactTarget));
    if (!state.exactTarget && q.length < 2) {
      state.searchResults = [];
      state.activeMatchIdx = 0;
      renderSidebar();
      renderOverlays();
      return;
    }

    state.searchResults = buscarEnMapas(getMaps(), state.exactTarget || q, {
      exact: Boolean(state.exactTarget)
    });
    renderSidebar();

    if (state.searchResults.length === 0) {
      renderOverlays();
      return;
    }

    if (preferredMapId) {
      const target = state.searchResults.find((r) => r.map.id === preferredMapId);
      if (target) {
        const idx = exactText
          ? Math.max(0, target.matches.findIndex((m) => m.t === exactText))
          : 0;
        selectMap(target.map.id, idx, true);
        return;
      }
    }

    if (autoSelectFirst) {
      const stay = state.searchResults.find((r) => r.map.id === state.activeMapId);
      if (stay) {
        selectMap(stay.map.id, 0, true);
      } else {
        selectMap(state.searchResults[0].map.id, 0, true);
      }
    } else {
      renderOverlays();
    }
  }

  // Eventos de búsqueda
  mobileToggleBtn?.addEventListener('click', () => {
    setMobileListCollapsed(!state.mobileListCollapsed, { refit: true });
  });

  searchInput.addEventListener('focus', () => {
    if (window.innerWidth <= 900 && state.mobileListCollapsed) {
      setMobileListCollapsed(false);
    }
  });

  let searchTimer = null;
  searchInput.addEventListener('input', () => {
    state.query = searchInput.value;
    state.exactTarget = null;
    state.broadQuery = '';
    state.activeSuggestionIdx = -1;
    if (window.innerWidth <= 900 && state.mobileListCollapsed) {
      setMobileListCollapsed(false);
    }
    clearBtn.classList.toggle('visible', state.query.length > 0);
    renderSuggestions();
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => runSearch(true), 220);
  });

  searchInput.addEventListener('keydown', (e) => {
    const optionEls = [...suggestionsEl.querySelectorAll('.suggestion-item')];
    const isOpen = suggestionsEl.classList.contains('open') && optionEls.length > 0;

    if (e.key === 'ArrowDown' && isOpen) {
      e.preventDefault();
      state.activeSuggestionIdx = (state.activeSuggestionIdx + 1) % optionEls.length;
      optionEls.forEach((el, i) => el.classList.toggle('active', i === state.activeSuggestionIdx));
      optionEls[state.activeSuggestionIdx]?.scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'ArrowUp' && isOpen) {
      e.preventDefault();
      state.activeSuggestionIdx =
        state.activeSuggestionIdx <= 0 ? optionEls.length - 1 : state.activeSuggestionIdx - 1;
      optionEls.forEach((el, i) => el.classList.toggle('active', i === state.activeSuggestionIdx));
      optionEls[state.activeSuggestionIdx]?.scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'Enter') {
      if (isOpen && state.activeSuggestionIdx >= 0 && optionEls[state.activeSuggestionIdx]) {
        e.preventDefault();
        optionEls[state.activeSuggestionIdx].click();
        return;
      }
      state.exactTarget = null;
      state.broadQuery = '';
      state.activeSuggestionIdx = -1;
      suggestionsEl.classList.remove('open');
      runSearch(true);
    } else if (e.key === 'Escape') {
      state.activeSuggestionIdx = -1;
      suggestionsEl.classList.remove('open');
    }
  });

  document.addEventListener('click', (e) => {
    if (!e.target.closest('.search-box-wrap')) suggestionsEl.classList.remove('open');
  });

  clearBtn.addEventListener('click', () => {
    searchInput.value = '';
    state.query = '';
    state.exactTarget = null;
    state.broadQuery = '';
    state.activeSuggestionIdx = -1;
    suggestionsEl.classList.remove('open');
    clearBtn.classList.remove('visible');
    runSearch(false);
  });

  // Botones de control del mapa
  btnPrev.addEventListener('click', () => {
    const matches = getActiveMatches();
    if (matches.length <= 1) return;
    state.activeMatchIdx = (state.activeMatchIdx - 1 + matches.length) % matches.length;
    renderSidebar();
    renderOverlays();
    focusOnMatch(matches[state.activeMatchIdx]);
  });

  btnNext.addEventListener('click', () => {
    const matches = getActiveMatches();
    if (matches.length <= 1) return;
    state.activeMatchIdx = (state.activeMatchIdx + 1) % matches.length;
    renderSidebar();
    renderOverlays();
    focusOnMatch(matches[state.activeMatchIdx]);
  });

  btnFocus.addEventListener('click', () => {
    const matches = getActiveMatches();
    if (matches[state.activeMatchIdx]) focusOnMatch(matches[state.activeMatchIdx]);
    else fitToViewport();
  });

  function zoomAtCenter(factor) {
    const vw = viewportEl.clientWidth;
    const vh = viewportEl.clientHeight;
    const cx = vw / 2;
    const cy = vh / 2;
    const newScale = Math.min(Math.max(0.1, state.view.scale * factor), 10);
    state.view.x -= (cx - state.view.x) * (newScale / state.view.scale - 1);
    state.view.y -= (cy - state.view.y) * (newScale / state.view.scale - 1);
    state.view.scale = newScale;
    applyTransform();
  }

  btnZoomIn.addEventListener('click', () => zoomAtCenter(1.3));
  btnZoomOut.addEventListener('click', () => zoomAtCenter(1 / 1.3));
  btnFit.addEventListener('click', () => fitToViewport());

  btnLabels.addEventListener('click', () => {
    state.showAllLabels = !state.showAllLabels;
    renderOverlays();
  });

  // ===== EVENTOS DE SUPERPOSICIÓN / COMPARACIÓN =====
  const stopPanelBubble = (el) => {
    ['mousedown', 'wheel', 'touchstart', 'touchmove'].forEach((evt) => {
      el?.addEventListener(evt, (e) => e.stopPropagation(), { passive: true });
    });
  };
  stopPanelBubble(comparePanelEl);
  stopPanelBubble(calibBannerEl);

  btnCompare.addEventListener('click', () => {
    const map = getActiveMap();
    if (!map) {
      toast?.('Primero selecciona un mapa para comparar', 'info');
      return;
    }
    state.overlay.open = !state.overlay.open;
    if (!state.overlay.open) {
      cancelCalibration();
      state.overlay.moveLayer = false;
      updateOverlayVisuals();
      return;
    }
    populateAtlasSelect();
    updateOverlayVisuals();
    loadOverlaySource({ keepSaved: true });
  });

  cmpCollapseBtn.addEventListener('click', () => {
    state.overlay.collapsed = !state.overlay.collapsed;
    updateOverlayVisuals();
  });

  cmpCloseBtn.addEventListener('click', () => {
    cancelCalibration();
    state.overlay.open = false;
    state.overlay.moveLayer = false;
    updateOverlayVisuals();
  });

  cmpSourceGroup.querySelectorAll('.seg-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      cancelCalibration();
      state.overlay.source = btn.dataset.src;
      cmpSourceGroup.querySelectorAll('.seg-btn').forEach((b) =>
        b.classList.toggle('active', b.dataset.src === state.overlay.source)
      );
      loadOverlaySource({ keepSaved: true });
    });
  });

  cmpModernStyleSel.addEventListener('change', () => {
    state.overlay.modernStyle = cmpModernStyleSel.value;
    loadOverlaySource({ tilesOnly: true, keepSaved: true });
  });

  cmpModernRegionSel.addEventListener('change', () => {
    cancelCalibration();
    state.overlay.modernRegion = cmpModernRegionSel.value;
    loadOverlaySource({ forceAuto: true, keepSaved: false });
  });

  cmpAtlasSel.addEventListener('change', () => {
    cancelCalibration();
    state.overlay.atlasMapId = cmpAtlasSel.value;
    loadOverlaySource({ keepSaved: true });
  });

  cmpAtlasLabelsChk.addEventListener('change', () => {
    state.overlay.showAtlasLabels = cmpAtlasLabelsChk.checked;
    renderAtlasOverlayLabels();
    updateOverlayVisuals();
  });

  cmpLocalBtn.addEventListener('click', () => {
    cmpLocalFile.value = '';
    cmpLocalFile.click();
  });

  cmpLocalFile.addEventListener('change', async () => {
    const file = cmpLocalFile.files?.[0];
    if (!file || !file.type.startsWith('image/')) return;
    if (state.overlay.localUrl) {
      try {
        URL.revokeObjectURL(state.overlay.localUrl);
      } catch {
        // ignorar
      }
    }
    const url = URL.createObjectURL(file);
    const probe = new Image();
    await new Promise((resolve) => {
      probe.onload = () => resolve();
      probe.onerror = () => resolve();
      probe.src = url;
    });
    if (!probe.naturalWidth) {
      URL.revokeObjectURL(url);
      toast?.('No se pudo leer la imagen seleccionada', 'error');
      return;
    }
    state.overlay.localUrl = url;
    state.overlay.localName = file.name;
    state.overlay.localW = probe.naturalWidth;
    state.overlay.localH = probe.naturalHeight;
    cmpLocalName.textContent = `${file.name} (${probe.naturalWidth} × ${probe.naturalHeight} px · solo local)`;
    loadOverlaySource({ keepSaved: true });
  });

  cmpModeGroup.querySelectorAll('.seg-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      cancelCalibration();
      state.overlay.mode = btn.dataset.mode;
      cmpModeGroup.querySelectorAll('.seg-btn').forEach((b) =>
        b.classList.toggle('active', b.dataset.mode === state.overlay.mode)
      );
      updateOverlayVisuals();
    });
  });

  const setOpacityPct = (pct) => {
    const clamped = Math.max(0, Math.min(100, Number(pct) || 0));
    state.overlay.opacity = clamped / 100;
    cmpOpacityInput.value = String(clamped);
    cmpOpacityVal.textContent = `${Math.round(clamped)}%`;
    updateOverlayVisuals();
  };
  cmpOpacityInput.addEventListener('input', () => setOpacityPct(cmpOpacityInput.value));
  cmpOpacityRow.querySelectorAll('[data-op]').forEach((btn) => {
    btn.addEventListener('click', () => setOpacityPct(btn.dataset.op));
  });

  cmpBlendSel.addEventListener('change', () => {
    state.overlay.blend = cmpBlendSel.value;
    updateOverlayVisuals();
  });

  cmpAutoBtn.addEventListener('click', () => {
    const map = getActiveMap();
    if (!map) return;
    cancelCalibration();
    clearOverlayAlignment(map.id, getOverlayKey());
    if (state.overlay.source === 'modern' && state.overlay.modernRegion !== 'auto') {
      state.overlay.modernRegion = 'auto';
      cmpModernRegionSel.value = 'auto';
    }
    loadOverlaySource({ forceAuto: true, keepSaved: false });
  });

  cmpCalibBtn.addEventListener('click', () => {
    if (state.calib.active && state.calib.targetPts === 2) cancelCalibration();
    else startCalibration(2);
  });

  cmpCalib3Btn?.addEventListener('click', () => {
    if (state.calib.active && state.calib.targetPts === 3) cancelCalibration();
    else startCalibration(3);
  });

  calibCancelBtn.addEventListener('click', () => cancelCalibration());

  cmpMoveBtn.addEventListener('click', () => {
    if (state.calib.active) cancelCalibration();
    state.overlay.moveLayer = !state.overlay.moveLayer;
    updateOverlayVisuals();
    if (state.overlay.moveLayer) {
      toast?.('Arrastra en el mapa para mover la capa superpuesta', 'info');
    }
  });

  cmpFineToggleBtn.addEventListener('click', () => {
    state.overlay.fineOpen = !state.overlay.fineOpen;
    updateOverlayVisuals();
  });

  cmpLockScaleChk?.addEventListener('change', () => {
    state.overlay.lockScale = cmpLockScaleChk.checked;
  });

  const getBaseCenterPivot = () => {
    const vw = viewportEl.clientWidth || state.natW;
    const vh = viewportEl.clientHeight || state.natH;
    return {
      x: (vw / 2 - state.view.x) / Math.max(0.0001, state.view.scale),
      y: (vh / 2 - state.view.y) / Math.max(0.0001, state.view.scale)
    };
  };

  cmpScaleXInput.addEventListener('input', () => {
    if (!state.overlay.ready) return;
    const cur = getOverlayMatrix();
    const dec = decomposeAffine(cur);
    const nextScaleX = Math.max(0.15, Math.min(4, Number(cmpScaleXInput.value) / 100));
    const ratio = nextScaleX / Math.max(0.01, dec.scaleX);
    const nextScaleY = state.overlay.lockScale
      ? Math.max(0.15, Math.min(4, dec.scaleY * ratio))
      : dec.scaleY;
    const piv = getBaseCenterPivot();
    const t = pivotTransform(cur, piv.x, piv.y, nextScaleX, dec.rotDeg, nextScaleY);
    setOverlayMatrix(t);
    syncFineInputs();
    saveCurrentAlignment();
    updateOverlayVisuals();
  });

  cmpScaleYInput.addEventListener('input', () => {
    if (!state.overlay.ready) return;
    const cur = getOverlayMatrix();
    const dec = decomposeAffine(cur);
    const nextScaleY = Math.max(0.15, Math.min(4, Number(cmpScaleYInput.value) / 100));
    const ratio = nextScaleY / Math.max(0.01, dec.scaleY);
    const nextScaleX = state.overlay.lockScale
      ? Math.max(0.15, Math.min(4, dec.scaleX * ratio))
      : dec.scaleX;
    const piv = getBaseCenterPivot();
    const t = pivotTransform(cur, piv.x, piv.y, nextScaleX, dec.rotDeg, nextScaleY);
    setOverlayMatrix(t);
    syncFineInputs();
    saveCurrentAlignment();
    updateOverlayVisuals();
  });

  cmpRotInput.addEventListener('input', () => {
    if (!state.overlay.ready) return;
    const cur = getOverlayMatrix();
    const dec = decomposeAffine(cur);
    const nextRot = Number(cmpRotInput.value) || 0;
    const piv = getBaseCenterPivot();
    const t = pivotTransform(cur, piv.x, piv.y, dec.scaleX, nextRot, dec.scaleY);
    setOverlayMatrix(t);
    syncFineInputs();
    saveCurrentAlignment();
    updateOverlayVisuals();
  });

  cmpTxInput.addEventListener('input', () => {
    state.overlay.tx = Number(cmpTxInput.value) || 0;
    saveCurrentAlignment();
    updateOverlayVisuals();
  });

  cmpTyInput.addEventListener('input', () => {
    state.overlay.ty = Number(cmpTyInput.value) || 0;
    saveCurrentAlignment();
    updateOverlayVisuals();
  });

  cmpResetBtn.addEventListener('click', () => {
    const map = getActiveMap();
    if (!map) return;
    clearOverlayAlignment(map.id, getOverlayKey());
    loadOverlaySource({ forceAuto: true, keepSaved: false });
    toast?.('Alineación restablecida', 'info');
  });

  // Cortina arrastrable (ratón + tacto)
  curtainBarEl.addEventListener('mousedown', (e) => {
    e.stopPropagation();
    e.preventDefault();
    state.isDragging = true;
    state.dragKind = 'curtain';
  });
  curtainBarEl.addEventListener(
    'touchstart',
    (e) => {
      e.stopPropagation();
      if (e.touches.length === 1) {
        state.isDragging = true;
        state.dragKind = 'curtain';
      }
    },
    { passive: true }
  );

  btnRenameMap?.addEventListener('click', () => {
    const map = getActiveMap();
    if (!map) return;
    onRenameMap?.(map, {
      onSaved: (saved) => {
        stageTitle.textContent = saved.title;
        renderSidebar();
      }
    });
  });

  btnEditMap.addEventListener('click', () => {
    const map = getActiveMap();
    if (map && onOpenInEditor) onOpenInEditor(map.id);
  });

  btnFull.addEventListener('click', () => {
    if (!document.fullscreenElement) stageEl.requestFullscreen?.().catch(() => {});
    else document.exitFullscreen?.().catch(() => {});
  });

  // Pan & Zoom con ratón y tacto
  viewportEl.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      const rect = viewportEl.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;
      const factor = e.deltaY < 0 ? 1.14 : 1 / 1.14;
      const newScale = Math.min(Math.max(0.1, state.view.scale * factor), 12);
      state.view.x -= (mx - state.view.x) * (newScale / state.view.scale - 1);
      state.view.y -= (my - state.view.y) * (newScale / state.view.scale - 1);
      state.view.scale = newScale;
      applyTransform();
    },
    { passive: false }
  );

  viewportEl.addEventListener('mousedown', (e) => {
    if (e.button !== 0 && e.button !== 1) return;
    state.isDragging = true;
    state.pointerDownPos = { x: e.clientX, y: e.clientY };
    state.dragStart = { x: e.clientX, y: e.clientY };
    if (state.overlay.open && state.overlay.moveLayer && !state.calib.active) {
      state.dragKind = 'overlay';
    } else {
      state.dragKind = 'pan';
      viewportEl.classList.add('dragging');
    }
  });

  window.addEventListener('mousemove', (e) => {
    if (!state.isDragging) return;
    if (state.dragKind === 'curtain') {
      const rect = viewportEl.getBoundingClientRect();
      const frac = (e.clientX - rect.left) / Math.max(1, rect.width);
      state.overlay.splitFrac = Math.max(0.02, Math.min(0.98, frac));
      updateOverlayVisuals();
      return;
    }
    const dx = e.clientX - state.dragStart.x;
    const dy = e.clientY - state.dragStart.y;
    state.dragStart = { x: e.clientX, y: e.clientY };
    if (state.dragKind === 'overlay') {
      state.overlay.tx += dx / Math.max(0.0001, state.view.scale);
      state.overlay.ty += dy / Math.max(0.0001, state.view.scale);
      syncFineInputs();
      updateOverlayVisuals();
      return;
    }
    state.view.x += dx;
    state.view.y += dy;
    applyTransform();
  });

  window.addEventListener('mouseup', (e) => {
    if (state.isDragging && state.dragKind === 'overlay') {
      saveCurrentAlignment();
    } else if (state.isDragging && state.dragKind === 'pan' && state.calib.active && state.pointerDownPos) {
      const moved = Math.hypot(e.clientX - state.pointerDownPos.x, e.clientY - state.pointerDownPos.y);
      if (moved < 6) handleCalibrationClick(e.clientX, e.clientY);
    }
    state.isDragging = false;
    state.dragKind = null;
    state.pointerDownPos = null;
    viewportEl.classList.remove('dragging');
  });

  // Touch pan + pinch-to-zoom + cortina / mover capa
  viewportEl.addEventListener(
    'touchstart',
    (e) => {
      if (e.touches.length === 1) {
        state.isDragging = true;
        state.dragStart = { x: e.touches[0].clientX, y: e.touches[0].clientY };
        state.pointerDownPos = { x: e.touches[0].clientX, y: e.touches[0].clientY };
        state.dragKind =
          state.overlay.open && state.overlay.moveLayer && !state.calib.active ? 'overlay' : 'pan';
      } else if (e.touches.length === 2) {
        state.isDragging = false;
        state.dragKind = null;
        const dx = e.touches[0].clientX - e.touches[1].clientX;
        const dy = e.touches[0].clientY - e.touches[1].clientY;
        state.pinchStartDist = Math.hypot(dx, dy);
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
        if (state.dragKind === 'curtain') {
          const rect = viewportEl.getBoundingClientRect();
          const frac = (e.touches[0].clientX - rect.left) / Math.max(1, rect.width);
          state.overlay.splitFrac = Math.max(0.02, Math.min(0.98, frac));
          updateOverlayVisuals();
          return;
        }
        const dx = e.touches[0].clientX - state.dragStart.x;
        const dy = e.touches[0].clientY - state.dragStart.y;
        state.dragStart = { x: e.touches[0].clientX, y: e.touches[0].clientY };
        if (state.dragKind === 'overlay') {
          state.overlay.tx += dx / Math.max(0.0001, state.view.scale);
          state.overlay.ty += dy / Math.max(0.0001, state.view.scale);
          syncFineInputs();
          updateOverlayVisuals();
          return;
        }
        state.view.x += dx;
        state.view.y += dy;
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
        const newScale = Math.min(Math.max(0.1, state.pinchStartScale * (dist / state.pinchStartDist)), 12);
        state.view.x -= (mx - state.view.x) * (newScale / state.view.scale - 1);
        state.view.y -= (my - state.view.y) * (newScale / state.view.scale - 1);
        state.view.scale = newScale;
        applyTransform();
      }
    },
    { passive: false }
  );

  viewportEl.addEventListener('touchend', () => {
    if (state.isDragging && state.dragKind === 'overlay') {
      saveCurrentAlignment();
    }
    state.isDragging = false;
    state.dragKind = null;
    state.pointerDownPos = null;
    state.pinchStartDist = null;
  });

  window.addEventListener('resize', () => {
    if (container.style.display !== 'none' && getActiveMap()) {
      applyTransform();
    }
  });

  return {
    refreshMaps() {
      const maps = getMaps();
      if (maps.length > 0 && (!state.activeMapId || !maps.some((m) => m.id === state.activeMapId))) {
        state.activeMapId = maps[0].id;
      }
      if (state.exactTarget || state.query.trim().length >= 2) {
        state.searchResults = buscarEnMapas(maps, state.exactTarget || state.query.trim(), {
          exact: Boolean(state.exactTarget)
        });
      }
      populateAtlasSelect();
      renderSidebar();
      if (state.activeMapId) {
        selectMap(state.activeMapId, state.activeMatchIdx, false);
      }
    },
    focusMap(mapId) {
      selectMap(mapId, 0, true);
    },
    reloadActiveMap() {
      if (!state.activeMapId) return;
      delete imgEl.dataset.loadedMapId;
      selectMap(state.activeMapId, state.activeMatchIdx, false);
    }
  };
}
