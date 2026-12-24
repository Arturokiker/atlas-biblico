import {
  AUTHORIZED_OWNER_EMAIL,
  isAuthorizedUser,
  isEmbeddedWebview,
  migrateCloudImagesToLocal,
  seedInitialMapsIfEmpty,
  signInWithGoogle,
  signOutUser,
  subscribeToMaps,
  watchAuth
} from './firebase.js';
import { listLocalImageMeta, openLocalImagesModal } from './localImages.js';
import { createViewer } from './viewer.js';
import { createEditor } from './editor.js';
import { createScanner } from './scanner.js';
import { createStitcher } from './stitcher.js';

const appEl = document.getElementById('app');

let currentUser = null;
let maps = [];
let unsubMaps = null;
let activeTab = 'search';
let viewerApi = null;
let editorApi = null;
let scannerApi = null;
let stitcherApi = null;

function ensureToastHost() {
  let host = document.querySelector('.toast-container');
  if (!host) {
    host = document.createElement('div');
    host.className = 'toast-container';
    document.body.appendChild(host);
  }
  return host;
}

function toast(msg, type = 'info') {
  const host = ensureToastHost();
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = msg;
  host.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transition = 'opacity 0.25s ease';
    setTimeout(() => el.remove(), 260);
  }, 3200);
}

const COMPASS_SVG = `
  <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
    <circle cx="12" cy="12" r="10"/>
    <polygon points="16.24 7.76 14.12 14.12 7.76 16.24 9.88 9.88 16.24 7.76" fill="currentColor" fill-opacity="0.18"/>
  </svg>
`;

async function refreshLocalImagesBadge() {
  const btn = document.getElementById('btn-local-images');
  if (!btn) return;
  try {
    const { metaMap } = await listLocalImageMeta();
    const total = maps.length;
    const linked = maps.filter((m) => metaMap.has(m.id)).length;
    btn.textContent = `📁 Imágenes (${linked}/${total})`;
    btn.classList.toggle('warn', total > 0 && linked < total);
    btn.classList.toggle('ok', total > 0 && linked === total);
    btn.title =
      linked < total
        ? 'Faltan imágenes locales en este dispositivo — haz clic para vincular tu carpeta'
        : 'Todas las imágenes están guardadas solo en este dispositivo (0 MB en la nube)';
  } catch {
    btn.textContent = '📁 Imágenes';
  }
}

function openImagesManager() {
  openLocalImagesModal({
    getMaps: () => maps,
    toast,
    onImagesChanged: () => {
      refreshLocalImagesBadge();
      viewerApi?.reloadActiveMap();
      editorApi?.reloadActiveMap();
    }
  });
}

function renderLoading(message = 'Verificando sesión...') {
  appEl.innerHTML = `
    <div class="auth-screen">
      <div class="auth-card">
        <div class="auth-compass">${COMPASS_SVG}</div>
        <h1>Atlas Bíblico</h1>
        <div class="spinner" style="margin:20px auto 12px;"></div>
        <p class="auth-subtitle" style="margin-bottom:0;">${message}</p>
      </div>
    </div>
  `;
}

function renderLogin(errorMsg = '', showFallback = false) {
  const standaloneUrl = new URL(window.location.href);
  if (standaloneUrl.hostname === '127.0.0.1') standaloneUrl.hostname = 'localhost';
  const embedded = isEmbeddedWebview();

  appEl.innerHTML = `
    <div class="auth-screen">
      <div class="auth-card">
        <div class="auth-compass">${COMPASS_SVG}</div>
        <h1>Atlas Bíblico</h1>
        <p class="auth-subtitle">
          Acceso privado para buscar lugares en tus mapas bíblicos, ajustar etiquetas y escanear mapas nuevos.
        </p>
        <button type="button" class="btn-primary" id="btn-google-login">
          <svg width="18" height="18" viewBox="0 0 24 24">
            <path fill="#fff" d="M21.35 11.1h-9.17v2.73h6.51c-.33 3.81-3.5 5.44-6.5 5.44C8.36 19.27 5 16.25 5 12c0-4.1 3.2-7.27 7.2-7.27 3.09 0 4.9 1.97 4.9 1.97L19 4.72S16.56 2 12.1 2C6.42 2 2.03 6.8 2.03 12c0 5.05 4.13 10 10.22 10 5.35 0 9.25-3.67 9.25-9.09 0-1.15-.15-1.81-.15-1.81Z"/>
          </svg>
          Iniciar sesión con Google
        </button>
        ${errorMsg ? `<div class="auth-error" role="alert">${errorMsg}</div>` : ''}
        ${
          embedded || showFallback
            ? `<div><a class="auth-fallback-link" href="${standaloneUrl.toString()}" target="_blank" rel="noopener noreferrer">Abrir en navegador para iniciar sesión</a></div>`
            : ''
        }
      </div>
    </div>
  `;

  appEl.querySelector('#btn-google-login').addEventListener('click', async () => {
    const btn = appEl.querySelector('#btn-google-login');
    btn.disabled = true;
    const { error, needsExternalBrowser } = await signInWithGoogle();
    if (error) {
      btn.disabled = false;
      renderLogin(
        `No se pudo iniciar sesión (${error.code || error.message}). Si estás en una vista embebida, ábrela en tu navegador.`,
        needsExternalBrowser
      );
    }
  });
}

function renderUnauthorized(email) {
  appEl.innerHTML = `
    <div class="auth-screen">
      <div class="auth-card">
        <div class="auth-compass">${COMPASS_SVG}</div>
        <h1>Acceso restringido</h1>
        <p class="auth-subtitle">
          La cuenta <strong>${email || 'actual'}</strong> no está autorizada para acceder a este atlas privado.
          Inicia sesión con la cuenta propietaria (<strong>${AUTHORIZED_OWNER_EMAIL}</strong>).
        </p>
        <button type="button" class="btn-secondary" id="btn-signout-unauth">Cerrar sesión</button>
      </div>
    </div>
  `;
  appEl.querySelector('#btn-signout-unauth').addEventListener('click', () => signOutUser());
}

function setActiveTab(tab) {
  activeTab = tab;
  document.querySelectorAll('.nav-tab').forEach((b) => {
    b.classList.toggle('active', b.dataset.tab === tab);
  });
  const vSearch = document.getElementById('tab-search');
  const vEditor = document.getElementById('tab-editor');
  const vScanner = document.getElementById('tab-scanner');
  const vStitch = document.getElementById('tab-stitch');
  if (vSearch) vSearch.style.display = tab === 'search' ? 'flex' : 'none';
  if (vEditor) vEditor.style.display = tab === 'editor' ? 'flex' : 'none';
  if (vScanner) vScanner.style.display = tab === 'scanner' ? 'flex' : 'none';
  if (vStitch) vStitch.style.display = tab === 'stitch' ? 'flex' : 'none';
  if (tab === 'search') viewerApi?.refreshMaps();
  if (tab === 'editor') editorApi?.refreshMaps();
  if (tab === 'stitch') stitcherApi?.refreshMaps();
}

function renderAppShell(user) {
  const safeName = (user.displayName || user.email || '').replace(/</g, '&lt;');
  const photo = user.photoURL
    ? `<img class="user-avatar" src="${user.photoURL}" alt="" referrerpolicy="no-referrer">`
    : '';

  appEl.innerHTML = `
    <div class="app-shell">
      <header class="topbar">
        <div class="brand">
          <div class="brand-mark">${COMPASS_SVG}</div>
          <h1 class="brand-title">Atlas Bíblico</h1>
        </div>
        <nav class="nav-tabs" role="tablist">
          <button type="button" class="nav-tab active" data-tab="search">⌕ Buscador</button>
          <button type="button" class="nav-tab" data-tab="editor">⬠ Editor</button>
          <button type="button" class="nav-tab" data-tab="scanner">⬡ Escáner</button>
          <button type="button" class="nav-tab" data-tab="stitch">⊞ Unir</button>
        </nav>
        <div class="user-area">
          <button type="button" class="topbar-local-btn" id="btn-local-images" title="Gestionar imágenes locales en este dispositivo">📁 Imágenes</button>
          <div class="user-pill">
            ${photo}
            <span class="user-email-text">${safeName}</span>
          </div>
          <button type="button" class="btn-secondary" id="btn-logout" style="padding:6px 11px;font-size:0.78rem;">Salir</button>
        </div>
      </header>
      <main class="main-area">
        <div id="tab-search" style="display:flex;flex:1;min-height:0;overflow:hidden;"></div>
        <div id="tab-editor" style="display:none;flex:1;min-height:0;overflow:hidden;"></div>
        <div id="tab-scanner" style="display:none;flex:1;min-height:0;overflow:hidden;"></div>
        <div id="tab-stitch" style="display:none;flex:1;min-height:0;overflow:hidden;"></div>
      </main>
    </div>
  `;

  appEl.querySelectorAll('.nav-tab').forEach((btn) => {
    btn.addEventListener('click', () => setActiveTab(btn.dataset.tab));
  });
  appEl.querySelector('#btn-local-images').addEventListener('click', openImagesManager);
  appEl.querySelector('#btn-logout').addEventListener('click', () => signOutUser());

  viewerApi = createViewer(document.getElementById('tab-search'), {
    getMaps: () => maps,
    toast,
    onOpenInEditor: (mapId) => {
      setActiveTab('editor');
      editorApi?.openMap(mapId);
    },
    onOpenLocalImages: openImagesManager,
    onLocalImagesChanged: () => {
      refreshLocalImagesBadge();
      editorApi?.reloadActiveMap();
      stitcherApi?.refreshMaps({ clearCache: true });
    }
  });

  editorApi = createEditor(document.getElementById('tab-editor'), {
    getMaps: () => maps,
    getUser: () => currentUser,
    toast,
    onMapsChanged: () => {
      refreshLocalImagesBadge();
      viewerApi?.refreshMaps();
      stitcherApi?.refreshMaps();
    },
    onOpenLocalImages: openImagesManager,
    onLocalImagesChanged: () => {
      refreshLocalImagesBadge();
      viewerApi?.reloadActiveMap();
      stitcherApi?.refreshMaps({ clearCache: true });
    }
  });

  scannerApi = createScanner(document.getElementById('tab-scanner'), {
    getUser: () => currentUser,
    toast,
    onMapSaved: (mapId) => {
      refreshLocalImagesBadge();
      setActiveTab('editor');
      setTimeout(() => editorApi?.openMap(mapId), 350);
    }
  });

  stitcherApi = createStitcher(document.getElementById('tab-stitch'), {
    getMaps: () => maps,
    getUser: () => currentUser,
    toast,
    onOpenLocalImages: openImagesManager,
    onMapSaved: (mapId) => {
      refreshLocalImagesBadge();
      setActiveTab('editor');
      setTimeout(() => editorApi?.openMap(mapId), 350);
    }
  });

  setActiveTab(activeTab);
  refreshLocalImagesBadge();
}

renderLoading();

watchAuth(async (user) => {
  if (unsubMaps) {
    unsubMaps();
    unsubMaps = null;
  }
  currentUser = user;
  viewerApi = null;
  editorApi = null;
  scannerApi = null;
  stitcherApi = null;

  if (!user) {
    maps = [];
    renderLogin();
    return;
  }

  if (!isAuthorizedUser(user)) {
    maps = [];
    renderUnauthorized(user.email);
    return;
  }

  renderLoading('Preparando tu biblioteca de mapas...');
  try {
    await seedInitialMapsIfEmpty(user);
  } catch (err) {
    console.error('Error seeding maps:', err);
    toast('No se pudieron cargar los mapas iniciales', 'error');
  }

  let migResult = { migratedImages: 0, cleanedMapDocs: 0 };
  try {
    migResult = await migrateCloudImagesToLocal(user);
  } catch (err) {
    console.warn('Error en migración a imágenes locales:', err);
  }

  renderAppShell(user);

  if (migResult.migratedImages > 0) {
    toast(
      `Migración lista: ${migResult.migratedImages} imagen(es) guardada(s) en tu dispositivo y eliminada(s) de la nube`,
      'ok'
    );
  }

  unsubMaps = subscribeToMaps(
    user,
    (nextMaps) => {
      maps = nextMaps;
      refreshLocalImagesBadge();
      viewerApi?.refreshMaps();
      editorApi?.refreshMaps();
      stitcherApi?.refreshMaps();
    },
    (err) => {
      console.error('Firestore subscription error:', err);
      toast('Error de sincronización con tus datos', 'error');
    }
  );
});
