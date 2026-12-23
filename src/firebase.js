import { initializeApp } from 'firebase/app';
import {
  GoogleAuthProvider,
  getAuth,
  onAuthStateChanged,
  signInWithPopup,
  signOut
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  getFirestore,
  onSnapshot,
  query,
  setDoc,
  where
} from 'firebase/firestore';
import {
  clearLocalImageUrlCache,
  dataUrlToBlob,
  deleteLocalMapImage,
  getLocalMapImageUrl,
  getSuggestedFileName,
  hasLocalMapImage,
  saveLocalMapImage
} from './localImages.js';
import firebaseConfig from '../firebase-applet-config.json';

export const AUTHORIZED_OWNER_EMAIL = 'arenreve@gmail.com';

// Normalizar 127.0.0.1 -> localhost para que Firebase Auth autorice el dominio
if (typeof window !== 'undefined' && window.location.hostname === '127.0.0.1') {
  const normalizedUrl = new URL(window.location.href);
  normalizedUrl.hostname = 'localhost';
  window.location.replace(normalizedUrl.toString());
}

const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);

export const OperationType = {
  CREATE: 'create',
  UPDATE: 'update',
  DELETE: 'delete',
  LIST: 'list',
  GET: 'get',
  WRITE: 'write'
};

export function handleFirestoreError(error, operationType, path) {
  const u = auth.currentUser;
  const errInfo = {
    error: error instanceof Error ? error.message : String(error),
    operationType,
    path,
    authInfo: {
      userId: u?.uid ?? null,
      email: u?.email ?? null,
      emailVerified: u?.emailVerified ?? null,
      isAnonymous: u?.isAnonymous ?? null,
      tenantId: u?.tenantId ?? null,
      providerInfo:
        u?.providerData?.map((p) => ({
          providerId: p.providerId,
          email: p.email
        })) || []
    }
  };
  console.error('Firestore Error:', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export function isAuthorizedUser(user) {
  return Boolean(
    user &&
      user.email &&
      user.email.toLowerCase() === AUTHORIZED_OWNER_EMAIL &&
      user.emailVerified
  );
}

export function isEmbeddedWebview() {
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

export async function signInWithGoogle() {
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  try {
    const result = await signInWithPopup(auth, provider);
    return { user: result.user, error: null, needsExternalBrowser: false };
  } catch (err) {
    const code = err?.code || '';
    const needsExternalBrowser =
      isEmbeddedWebview() ||
      code === 'auth/popup-blocked' ||
      code === 'auth/popup-closed-by-user' ||
      code === 'auth/cancelled-popup-request' ||
      code === 'auth/unauthorized-domain';
    return { user: null, error: err, code, needsExternalBrowser };
  }
}

export function signOutUser() {
  return signOut(auth);
}

export function watchAuth(callback) {
  return onAuthStateChanged(auth, callback);
}

export async function getCurrentIdToken() {
  const user = auth.currentUser;
  if (!user) return null;
  return user.getIdToken();
}

function hydrateMapDoc(snap) {
  const raw = snap.data();
  let data = [];
  try {
    const parsed = JSON.parse(raw.labelsJson || '[]');
    if (Array.isArray(parsed)) data = parsed;
  } catch {
    data = [];
  }
  return {
    id: snap.id,
    slug: raw.slug || snap.id,
    title: raw.title || snap.id,
    category: raw.category || 'General',
    imageSource: raw.imageSource || 'local',
    imageUrl: raw.imageUrl || '',
    localFileName: raw.localFileName || '',
    refW: Number(raw.refW) || 1200,
    refH: Number(raw.refH) || 1573,
    labelCount: data.length,
    data,
    missingLabels: Array.isArray(raw.missingLabels) ? raw.missingLabels : [],
    ownerId: raw.ownerId,
    createdAt: raw.createdAt,
    updatedAt: raw.updatedAt
  };
}

export function subscribeToMaps(user, onData, onError) {
  const q = query(collection(db, 'maps'), where('ownerId', '==', user.uid));
  return onSnapshot(
    q,
    (snapshot) => {
      const list = snapshot.docs.map(hydrateMapDoc);
      list.sort((a, b) => a.title.localeCompare(b.title, 'es'));
      onData(list);
    },
    (err) => {
      if (onError) onError(err);
      else handleFirestoreError(err, OperationType.LIST, 'maps');
    }
  );
}

export async function seedInitialMapsIfEmpty(user) {
  const q = query(collection(db, 'maps'), where('ownerId', '==', user.uid));
  let existing;
  try {
    existing = await getDocs(q);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'maps');
  }
  if (!existing.empty) return false;

  const res = await fetch('/data/seed-maps.json');
  if (!res.ok) throw new Error('No se pudo cargar /data/seed-maps.json');
  const seedMaps = await res.json();
  const now = new Date().toISOString();

  for (const m of seedMaps) {
    const cleanData = (m.data || []).map((item) => ({
      t: String(item.t || '').trim(),
      c: Array.isArray(item.c)
        ? item.c.map((p) => [Math.round(p[0]), Math.round(p[1])])
        : [],
      type: item.type === 'rect' ? 'rect' : 'poly',
      manual: Boolean(item.manual)
    }));
    const payload = {
      id: m.id,
      slug: m.slug || m.id,
      title: String(m.title || m.id).slice(0, 160),
      category: String(m.category || 'General').slice(0, 60),
      imageSource: 'local',
      imageUrl: '',
      localFileName: String(m.localFileName || getSuggestedFileName(m)).slice(0, 160),
      refW: Math.max(1, Math.round(Number(m.refW) || 1200)),
      refH: Math.max(1, Math.round(Number(m.refH) || 1573)),
      labelCount: cleanData.length,
      labelsJson: JSON.stringify(cleanData),
      missingLabels: Array.isArray(m.missingLabels)
        ? m.missingLabels.slice(0, 150).map((s) => String(s).slice(0, 120))
        : [],
      ownerId: user.uid,
      createdAt: now,
      updatedAt: now
    };
    const path = `maps/${m.id}`;
    try {
      await setDoc(doc(db, 'maps', m.id), payload);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, path);
    }
  }
  return true;
}

export async function saveMap(mapObj, user, { isNew = false } = {}) {
  const now = new Date().toISOString();
  const cleanData = (mapObj.data || []).map((item) => ({
    t: String(item.t || '').trim().slice(0, 160),
    c: Array.isArray(item.c)
      ? item.c.map((p) => [Math.round(Number(p[0]) || 0), Math.round(Number(p[1]) || 0)])
      : [],
    type: item.type === 'rect' ? 'rect' : 'poly',
    manual: Boolean(item.manual)
  }));
  const labelsJson = JSON.stringify(cleanData);
  if (labelsJson.length > 450000) {
    throw new Error('Demasiadas etiquetas en este mapa (límite excedido).');
  }

  const payload = {
    id: mapObj.id,
    slug: mapObj.slug || mapObj.id,
    title: String(mapObj.title || mapObj.id).trim().slice(0, 160),
    category: String(mapObj.category || 'General').trim().slice(0, 60),
    imageSource: 'local',
    imageUrl: '',
    localFileName: String(mapObj.localFileName || getSuggestedFileName(mapObj)).trim().slice(0, 160),
    refW: Math.max(1, Math.round(Number(mapObj.refW) || 1200)),
    refH: Math.max(1, Math.round(Number(mapObj.refH) || 1573)),
    labelCount: cleanData.length,
    labelsJson,
    missingLabels: Array.isArray(mapObj.missingLabels)
      ? mapObj.missingLabels.slice(0, 150).map((s) => String(s).slice(0, 120))
      : [],
    ownerId: isNew ? user.uid : mapObj.ownerId || user.uid,
    createdAt: isNew ? now : mapObj.createdAt || now,
    updatedAt: now
  };

  const path = `maps/${mapObj.id}`;
  try {
    await setDoc(doc(db, 'maps', mapObj.id), payload);
    return { ...mapObj, ...payload, data: cleanData };
  } catch (err) {
    handleFirestoreError(err, isNew ? OperationType.CREATE : OperationType.UPDATE, path);
  }
}

export async function deleteMapRecord(mapObj) {
  const path = `maps/${mapObj.id}`;
  try {
    await deleteDoc(doc(db, 'maps', mapObj.id));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
  try {
    await deleteLocalMapImage(mapObj.id);
  } catch (err) {
    console.warn('No se pudo eliminar la imagen local:', mapObj.id, err);
  }
  if (mapObj.imageSource === 'firestore') {
    const imgPath = `map_images/${mapObj.id}`;
    try {
      await deleteDoc(doc(db, 'map_images', mapObj.id));
    } catch (err) {
      console.warn('No se pudo eliminar imagen heredada:', imgPath, err);
    }
  }
}

export async function migrateCloudImagesToLocal(user) {
  let migratedImages = 0;
  let cleanedMapDocs = 0;

  try {
    const qImages = query(collection(db, 'map_images'), where('ownerId', '==', user.uid));
    const snapImages = await getDocs(qImages);
    for (const d of snapImages.docs) {
      const raw = d.data() || {};
      if (!raw.dataUrl) continue;
      const blob = dataUrlToBlob(raw.dataUrl);
      const ext =
        raw.mimeType === 'image/png' ? 'png' : raw.mimeType === 'image/webp' ? 'webp' : 'jpg';
      await saveLocalMapImage(d.id, blob, {
        mimeType: raw.mimeType || 'image/jpeg',
        width: Number(raw.width) || 0,
        height: Number(raw.height) || 0,
        fileName: `${d.id}.${ext}`
      });
      const verified = await hasLocalMapImage(d.id);
      if (verified) {
        await deleteDoc(doc(db, 'map_images', d.id));
        migratedImages++;
      }
    }
  } catch (err) {
    console.warn('Migración de imágenes heredadas omitida o parcial:', err);
  }

  try {
    const qMaps = query(collection(db, 'maps'), where('ownerId', '==', user.uid));
    const snapMaps = await getDocs(qMaps);
    const now = new Date().toISOString();
    for (const d of snapMaps.docs) {
      const raw = d.data() || {};
      const needsUpdate = raw.imageSource !== 'local' || raw.imageUrl !== '';
      if (!needsUpdate) continue;
      const payload = {
        id: raw.id || d.id,
        slug: raw.slug || d.id,
        title: String(raw.title || d.id).slice(0, 160),
        category: String(raw.category || 'General').slice(0, 60),
        imageSource: 'local',
        imageUrl: '',
        localFileName: String(raw.localFileName || getSuggestedFileName({ id: d.id, ...raw })).slice(
          0,
          160
        ),
        refW: Math.max(1, Math.round(Number(raw.refW) || 1200)),
        refH: Math.max(1, Math.round(Number(raw.refH) || 1573)),
        labelCount: Number.isInteger(raw.labelCount) ? raw.labelCount : 0,
        labelsJson: typeof raw.labelsJson === 'string' && raw.labelsJson.length >= 2 ? raw.labelsJson : '[]',
        ownerId: raw.ownerId || user.uid,
        createdAt: raw.createdAt || now,
        updatedAt: now
      };
      if (Array.isArray(raw.missingLabels)) {
        payload.missingLabels = raw.missingLabels.slice(0, 150);
      }
      await setDoc(doc(db, 'maps', d.id), payload);
      cleanedMapDocs++;
    }
  } catch (err) {
    console.warn('Actualización de metadatos de mapas a modo local omitida o parcial:', err);
  }

  return { migratedImages, cleanedMapDocs };
}

export async function resolveMapImageUrl(mapObj) {
  if (!mapObj?.id) return '';
  try {
    return await getLocalMapImageUrl(mapObj.id);
  } catch (err) {
    console.warn('No se pudo leer la imagen local del mapa:', mapObj.id, err);
    return '';
  }
}

export function clearMapImageCache(mapId) {
  clearLocalImageUrlCache(mapId);
}
