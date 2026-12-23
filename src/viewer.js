import {
  buscarEnMapas,
  calcularCentroideYBounds,
  obtenerSugerencias
} from './search.js';
import { resolveMapImageUrl } from './firebase.js';
import { getSuggestedFileName, saveLocalMapImage } from './localImages.js';

function escapeHtml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function createViewer(
  container,
  { getMaps, onOpenInEditor, onOpenLocalImages, onLocalImagesChanged, toast }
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
    dragStart: { x: 0, y: 0 },
    pinchStartDist: null,
    pinchStartScale: 1
  };

  let imgEl = null;
  let svgEl = null;
  let labelsEl = null;
  let worldEl = null;
  let viewportEl = null;
  let currentToken = 0;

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
              <svg id="v-svg"></svg>
              <div class="labels-layer" id="v-labels"></div>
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
  const matchNav = container.querySelector('#v-match-nav');
  const matchCounter = container.querySelector('#v-match-counter');
  const btnPrev = container.querySelector('#v-prev-match');
  const btnNext = container.querySelector('#v-next-match');
  const btnFocus = container.querySelector('#v-btn-focus');
  const btnZoomIn = container.querySelector('#v-btn-zoom-in');
  const btnZoomOut = container.querySelector('#v-btn-zoom-out');
  const btnFit = container.querySelector('#v-btn-fit');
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

  function applyTransform() {
    worldEl.style.transform = `translate(${state.view.x}px, ${state.view.y}px) scale(${state.view.scale})`;
    zoomBadge.textContent = `${Math.round(state.view.scale * 100)}%`;
    const inv = Math.max(0.3, Math.min(2.5, 1 / state.view.scale));
    labelsEl.querySelectorAll('.viewer-tag').forEach((el) => {
      el.style.transform = `translate(-50%, -125%) scale(${inv})`;
    });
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

      renderOverlays();
      const matches = getActiveMatches();
      if (matches[matchIdx]) focusOnMatch(matches[matchIdx]);
      else fitToViewport();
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

  // Touch pan + pinch-to-zoom
  viewportEl.addEventListener(
    'touchstart',
    (e) => {
      if (e.touches.length === 1) {
        state.isDragging = true;
        state.dragStart = { x: e.touches[0].clientX, y: e.touches[0].clientY };
      } else if (e.touches.length === 2) {
        state.isDragging = false;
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
    state.isDragging = false;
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
