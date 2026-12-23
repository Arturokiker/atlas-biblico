// Cloudflare Worker para Atlas Bíblico
// - Sirve frontend y metadatos semilla desde env.ASSETS o caché edge de GitHub (cero imágenes de mapas alojadas)
// - /api/health
// - /api/scan-refine y /api/scan-refine-crops (procesamiento temporal en memoria con Gemma 4 Vision Grounding + OCR)

const FIREBASE_PROJECT_ID = 'straight-provider-wpd8p';
const FIREBASE_ISSUER = `https://securetoken.google.com/${FIREBASE_PROJECT_ID}`;
const AUTHORIZED_EMAIL = 'arenreve@gmail.com';
const GOOGLE_JWK_URL =
  'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
const GITHUB_RAW_BASE =
  'https://raw.githubusercontent.com/Arturokiker/atlas-biblico/main/';

let cachedJwks = null;
let cachedJwksExpires = 0;

function jsonResponse(body, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...extraHeaders
    }
  });
}

function base64UrlToUint8Array(b64u) {
  const b64 = b64u.replace(/-/g, '+').replace(/_/g, '/');
  const pad = b64.length % 4 ? '='.repeat(4 - (b64.length % 4)) : '';
  const bin = atob(b64 + pad);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

function decodeJwtPart(b64u) {
  const bytes = base64UrlToUint8Array(b64u);
  return JSON.parse(new TextDecoder().decode(bytes));
}

async function getGoogleJwks() {
  const now = Date.now();
  if (cachedJwks && now < cachedJwksExpires) return cachedJwks;
  const res = await fetch(GOOGLE_JWK_URL);
  if (!res.ok) throw new Error('No se pudieron obtener claves públicas de Google');
  const data = await res.json();
  const cc = res.headers.get('Cache-Control') || '';
  const match = cc.match(/max-age=(\d+)/);
  const ttlSec = match ? Math.min(Number(match[1]), 3600) : 900;
  cachedJwks = data.keys || [];
  cachedJwksExpires = now + ttlSec * 1000;
  return cachedJwks;
}

async function verifyFirebaseIdToken(request) {
  const authHeader = request.headers.get('Authorization') || '';
  if (!authHeader.startsWith('Bearer ')) {
    return { ok: false, status: 401, error: 'Falta token de autorización' };
  }
  const token = authHeader.slice(7).trim();
  const parts = token.split('.');
  if (parts.length !== 3) {
    return { ok: false, status: 401, error: 'Token JWT inválido' };
  }

  let header;
  let payload;
  try {
    header = decodeJwtPart(parts[0]);
    payload = decodeJwtPart(parts[1]);
  } catch {
    return { ok: false, status: 401, error: 'No se pudo decodificar el token' };
  }

  if (header.alg !== 'RS256' || !header.kid) {
    return { ok: false, status: 401, error: 'Algoritmo de token no permitido' };
  }

  const nowSec = Math.floor(Date.now() / 1000);
  if (
    payload.aud !== FIREBASE_PROJECT_ID ||
    payload.iss !== FIREBASE_ISSUER ||
    typeof payload.sub !== 'string' ||
    !payload.sub ||
    typeof payload.exp !== 'number' ||
    payload.exp <= nowSec
  ) {
    return { ok: false, status: 401, error: 'Token expirado o de otro proyecto' };
  }

  let keys;
  try {
    keys = await getGoogleJwks();
  } catch {
    return { ok: false, status: 503, error: 'Error al validar claves de autenticación' };
  }
  const jwk = keys.find((k) => k.kid === header.kid);
  if (!jwk) {
    return { ok: false, status: 401, error: 'Clave de firma desconocida' };
  }

  const key = await crypto.subtle.importKey(
    'jwk',
    jwk,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['verify']
  );

  const signingInput = new TextEncoder().encode(`${parts[0]}.${parts[1]}`);
  const signature = base64UrlToUint8Array(parts[2]);
  const valid = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, signature, signingInput);
  if (!valid) {
    return { ok: false, status: 401, error: 'Firma de token inválida' };
  }

  if (
    !payload.email ||
    payload.email.toLowerCase() !== AUTHORIZED_EMAIL ||
    payload.email_verified !== true
  ) {
    return { ok: false, status: 403, error: 'Usuario no autorizado' };
  }

  return { ok: true, uid: payload.sub, email: payload.email };
}

function normText(s) {
  return String(s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]/g, '');
}

const VALID_2CHAR_PLACES = new Set(['ur', 'on', 'no', 'uz', 'ai', 'ar']);

function isLikelyNoise(text) {
  const s = (text || '').trim();
  if (s.length < 2) return true;
  if (/^[A-I]$/i.test(s)) return true;
  if (/^\d{1,3}$/.test(s)) return true;
  if (/^[\d\s.,:;!?'"`\-_()\[\]{}|\\/@#$%^&*+=<>~]+$/.test(s)) return true;
  if (/^(0\s*mi|0\s*km|mi|km|n|rutas|leyenda|escala|mapa\s+detallado|mapa)$/i.test(s)) return true;
  if (!/[a-záéíóúüñA-ZÁÉÍÓÚÜÑ]{2,}/.test(s)) return true;
  if (s.length === 2) {
    if (!VALID_2CHAR_PLACES.has(normText(s)) || !/^[A-ZÁÉÍÓÚÜÑ]/.test(s)) return true;
  }
  if (s.length <= 3 && s === s.toLowerCase()) return true;
  return false;
}

const TYPO_FIXES = [
  [/^['‘’.,:;`•·*]+|['‘’.,:;`•·*]+$/g, ''],
  [/M@AB/gi, 'MOAB'],
  [/DE\s+SINA[EÉ]/gi, 'DESIERTO DE SINAÍ'],
  [/Mcnfis/gi, 'Menfis'],
  [/Cesarca/gi, 'Cesarea'],
  [/Becr-?scba/gi, 'Beer-seba'],
  [/\bOS[ÉE]N\b/g, 'GOSÉN'],
  [/\bSE[ÉE]R\b/g, 'SEÍR'],
  [/\bLDEA\b/g, 'CALDEA'],
  [/\s+/g, ' ']
];

function deterministicClean(rawLabels) {
  const out = [];
  const seen = new Set();
  for (const item of rawLabels || []) {
    if (!item || !item.t || !Array.isArray(item.c) || item.c.length < 3) continue;
    let t = String(item.t).trim();
    for (const [rx, rep] of TYPO_FIXES) t = t.replace(rx, rep);
    t = t.trim();
    if (isLikelyNoise(t)) continue;
    const cx = Math.round(item.c.reduce((a, p) => a + Number(p[0] || 0), 0) / item.c.length);
    const cy = Math.round(item.c.reduce((a, p) => a + Number(p[1] || 0), 0) / item.c.length);
    const key = `${normText(t)}@${Math.round(cx / 18)}:${Math.round(cy / 18)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      t: t.slice(0, 120),
      c: item.c.map((p) => [Math.round(Number(p[0]) || 0), Math.round(Number(p[1]) || 0)]),
      type: item.type === 'rect' ? 'rect' : 'poly',
      manual: false,
      conf: typeof item.conf === 'number' && Number.isFinite(item.conf) ? item.conf : 55
    });
  }
  return out;
}

function stripConf(labels) {
  return labels.map(({ t, c, type, manual }) => ({ t, c, type, manual }));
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

function calcIoU(a, b) {
  const ix0 = Math.max(a.minX, b.minX);
  const iy0 = Math.max(a.minY, b.minY);
  const ix1 = Math.min(a.maxX, b.maxX);
  const iy1 = Math.min(a.maxY, b.maxY);
  const iw = Math.max(0, ix1 - ix0);
  const ih = Math.max(0, iy1 - iy0);
  const inter = iw * ih;
  if (inter <= 0) return 0;
  const union = a.w * a.h + b.w * b.h - inter;
  return union > 0 ? inter / union : 0;
}

function calcContainment(a, b) {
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

function shareTextSimilarity(t1, t2) {
  const a = normText(t1);
  const b = normText(t2);
  if (!a || !b) return false;
  if (a === b) return true;
  if (Math.min(a.length, b.length) < 3) return a === b;
  if (a.includes(b) || b.includes(a)) return true;
  const minPrefix = Math.min(3, a.length, b.length);
  return minPrefix >= 3 && a.slice(0, minPrefix) === b.slice(0, minPrefix);
}

function extractAiText(resp) {
  if (!resp) return '';
  if (typeof resp === 'string') return resp;
  const choiceContent = resp?.choices?.[0]?.message?.content;
  if (typeof choiceContent === 'string') return choiceContent;
  if (typeof resp?.response === 'string') return resp.response;
  if (typeof resp?.result?.choices?.[0]?.message?.content === 'string') {
    return resp.result.choices[0].message.content;
  }
  return '';
}

function extractJsonObject(raw) {
  const s = extractAiText(raw);
  if (!s) return null;
  const start = s.indexOf('{');
  const end = s.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) return null;
  try {
    return JSON.parse(s.slice(start, end + 1));
  } catch {
    return null;
  }
}

function parseVisionBoxes(resp, width, height) {
  const s = extractAiText(resp);
  if (!s) return [];

  let entries = [];
  const start = s.indexOf('[');
  const end = s.lastIndexOf(']');
  if (start !== -1 && end > start) {
    try {
      const parsed = JSON.parse(s.slice(start, end + 1));
      if (Array.isArray(parsed)) entries = parsed;
    } catch {
      entries = [];
    }
  }

  // Fallback si la respuesta JSON quedó truncada: rescatar cada objeto completo
  if (entries.length === 0) {
    const objRegex = /\{[^{}]*"(?:label|t)"\s*:\s*"[^"]+"[^{}]*\}/g;
    const matches = s.match(objRegex) || [];
    for (const m of matches) {
      try {
        entries.push(JSON.parse(m));
      } catch {
        // ignorar fragmento incompleto
      }
    }
  }

  const out = [];
  for (const entry of entries) {
    if (!entry) continue;
    const rawText = entry.label ?? entry.t ?? entry.text ?? entry.name;
    if (typeof rawText !== 'string') continue;
    const t = rawText.trim().slice(0, 120);
    if (isLikelyNoise(t)) continue;
    const arr = entry.box_2d || entry.b || entry.box || entry.bbox || entry.bbox_2d;
    if (!Array.isArray(arr) || arr.length !== 4) continue;
    const ymin = Number(arr[0]);
    const xmin = Number(arr[1]);
    const ymax = Number(arr[2]);
    const xmax = Number(arr[3]);
    if (
      !Number.isFinite(ymin) ||
      !Number.isFinite(xmin) ||
      !Number.isFinite(ymax) ||
      !Number.isFinite(xmax)
    ) {
      continue;
    }
    if (ymin < 0 || xmin < 0 || ymax > 1000 || xmax > 1000 || ymin >= ymax || xmin >= xmax) {
      continue;
    }
    const x0 = Math.max(0, Math.min(width, Math.round((xmin / 1000) * width)));
    const y0 = Math.max(0, Math.min(height, Math.round((ymin / 1000) * height)));
    const x1 = Math.max(0, Math.min(width, Math.round((xmax / 1000) * width)));
    const y1 = Math.max(0, Math.min(height, Math.round((ymax / 1000) * height)));
    if (x1 - x0 < 6 || y1 - y0 < 6) continue;
    out.push({
      t,
      c: [
        [x0, y0],
        [x1, y0],
        [x1, y1],
        [x0, y1]
      ],
      type: 'rect',
      manual: false
    });
  }
  return out;
}

function fuseVisionAndOcr(visionLabels, ocrLabels, width, height = 900, options = {}) {
  const isTile = Boolean(options.isTile);
  const includeAnchored = Boolean(options.includeAnchored);

  const exactMaxDist = isTile ? Math.max(45, width * 0.11) : Math.max(90, width * 0.085);
  const simMaxDist = isTile ? Math.max(28, width * 0.065) : Math.max(48, width * 0.045);

  const ocrBoxes = ocrLabels.map((o) => getBox(o.c));

  // Descartar fragmentos OCR contenidos dentro de una caja OCR más grande y confiable
  const isOcrSubFragment = (oIdx) => {
    const ob = ocrBoxes[oIdx];
    const obArea = ob.w * ob.h;
    const oConf = ocrLabels[oIdx].conf ?? 55;
    for (let j = 0; j < ocrLabels.length; j++) {
      if (j === oIdx) continue;
      const jb = ocrBoxes[j];
      if (jb.w * jb.h <= obArea * 1.25) continue;
      if ((ocrLabels[j].conf ?? 55) < oConf - 5) continue;
      if (calcContainment(ob, jb) >= 0.75) return true;
    }
    return false;
  };

  // Paso 1: Emparejamiento global ordenado por puntuación (Visión <-> OCR)
  const candidates = [];
  for (let vIdx = 0; vIdx < visionLabels.length; vIdx++) {
    const v = visionLabels[vIdx];
    const vb = getBox(v.c);
    const vt = normText(v.t);
    for (let oIdx = 0; oIdx < ocrLabels.length; oIdx++) {
      if (isOcrSubFragment(oIdx)) continue;
      const o = ocrLabels[oIdx];
      const ob = ocrBoxes[oIdx];
      const ot = normText(o.t);
      const iou = calcIoU(vb, ob);
      const cont = calcContainment(vb, ob);
      const dist = Math.hypot(vb.cx - ob.cx, vb.cy - ob.cy);
      const confBonus = ((o.conf ?? 55) / 100) * 1.2;

      if (vt && vt === ot) {
        if (iou < 0.1 && cont < 0.35 && dist >= exactMaxDist) continue;
        if (
          ob.w < 8 ||
          ob.h < 6 ||
          ob.w > width * 0.45 ||
          ob.h > Math.max(vb.h * 2.5, height * 0.12)
        ) {
          continue;
        }
        const score = 10 + iou * 3 + cont * 2 + (1 - Math.min(dist / exactMaxDist, 1)) * 2 + confBonus;
        candidates.push({ vIdx, oIdx, score });
      } else if (shareTextSimilarity(v.t, o.t)) {
        if (iou < 0.15 && cont < 0.45 && dist >= simMaxDist) continue;
        if (ob.w < vb.w * 0.4 || ob.w > vb.w * 1.75 || ob.h > Math.max(vb.h * 1.8, 55)) {
          continue;
        }
        const score = 5 + iou * 3 + cont * 1.5 + (1 - Math.min(dist / simMaxDist, 1)) + confBonus;
        candidates.push({ vIdx, oIdx, score });
      }
    }
  }

  candidates.sort((a, b) => b.score - a.score);
  const usedVision = new Map();
  const usedOcr = new Set();
  for (const cand of candidates) {
    if (usedVision.has(cand.vIdx) || usedOcr.has(cand.oIdx)) continue;
    usedVision.set(cand.vIdx, cand.oIdx);
    usedOcr.add(cand.oIdx);
  }

  const fused = [];
  for (let vIdx = 0; vIdx < visionLabels.length; vIdx++) {
    const v = visionLabels[vIdx];
    if (usedVision.has(vIdx)) {
      const o = ocrLabels[usedVision.get(vIdx)];
      fused.push({
        t: v.t,
        c: o.c,
        type: o.type,
        manual: false,
        anchored: true
      });
    } else {
      fused.push({
        t: v.t,
        c: v.c,
        type: 'rect',
        manual: false,
        anchored: false
      });
    }
  }

  // Paso 2: Conservar detecciones OCR de alta confianza no cubiertas por visión
  const minDistOther = isTile ? Math.max(14, width * 0.022) : Math.max(26, width * 0.025);
  const sameNameSkipDist = isTile ? Math.max(45, width * 0.09) : Math.max(95, width * 0.09);
  const simNameSkipDist = isTile ? Math.max(30, width * 0.06) : Math.max(60, width * 0.055);
  const minOcrConf = isTile ? 68 : 62;
  for (let i = 0; i < ocrLabels.length; i++) {
    if (usedOcr.has(i)) continue;
    const o = ocrLabels[i];
    const ot = normText(o.t);
    if ((o.conf ?? 55) < minOcrConf || isLikelyNoise(o.t)) continue;
    if (isTile && ot.length < 3 && !VALID_2CHAR_PLACES.has(ot)) continue;
    const ob = getBox(o.c);
    let skip = false;
    for (const existing of fused) {
      const eb = getBox(existing.c);
      const et = normText(existing.t);
      const dist = Math.hypot(ob.cx - eb.cx, ob.cy - eb.cy);
      if (
        calcIoU(ob, eb) >= 0.15 ||
        calcContainment(ob, eb) >= 0.45 ||
        dist < minDistOther ||
        (ot === et && dist < sameNameSkipDist) ||
        (shareTextSimilarity(o.t, existing.t) && dist < simNameSkipDist)
      ) {
        skip = true;
        break;
      }
    }
    if (!skip) {
      fused.push({ t: o.t, c: o.c, type: o.type, manual: false, anchored: true });
    }
  }

  // Paso 3: Deduplicación inteligente por mismo nombre (prefiere cajas ancladas a OCR)
  const dedupeDist = isTile ? Math.max(42, width * 0.085) : Math.max(85, width * 0.085);
  const deduped = [];
  for (const item of fused) {
    const nb = getBox(item.c);
    const nt = normText(item.t);
    const dupIdx = deduped.findIndex((ex) => {
      if (normText(ex.t) !== nt) return false;
      const eb = getBox(ex.c);
      return Math.hypot(nb.cx - eb.cx, nb.cy - eb.cy) < dedupeDist;
    });
    if (dupIdx === -1) {
      deduped.push(item);
    } else if (item.anchored && !deduped[dupIdx].anchored) {
      deduped[dupIdx] = item;
    }
  }

  // Paso 4: Detectar índices no anclados para refinamiento en Stage 2 (colisiones primero)
  const boxes = deduped.map((it) => getBox(it.c));
  const colliding = [];
  const otherUnanchored = [];
  for (let i = 0; i < deduped.length; i++) {
    if (deduped[i].anchored) continue;
    const nt = normText(deduped[i].t);
    let hasCollision = false;
    for (let j = 0; j < deduped.length; j++) {
      if (i === j || normText(deduped[j].t) === nt) continue;
      if (calcContainment(boxes[i], boxes[j]) >= 0.4 || calcIoU(boxes[i], boxes[j]) >= 0.2) {
        hasCollision = true;
        break;
      }
    }
    if (hasCollision) colliding.push(i);
    else otherUnanchored.push(i);
  }

  const refineIndices = [...colliding, ...otherUnanchored];
  const labels = deduped.map(({ t, c, type, manual, anchored }) =>
    includeAnchored ? { t, c, type, manual, anchored: Boolean(anchored) } : { t, c, type, manual }
  );
  return { labels, refineIndices };
}

async function handleScanRefine(request, env) {
  const auth = await verifyFirebaseIdToken(request);
  if (!auth.ok) {
    return jsonResponse({ error: auth.error }, auth.status);
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: 'Cuerpo JSON inválido' }, 400);
  }

  const width = Math.max(100, Math.min(16000, Math.round(Number(body.width) || 1200)));
  const height = Math.max(100, Math.min(16000, Math.round(Number(body.height) || 900)));
  const rawLabels = Array.isArray(body.rawLabels) ? body.rawLabels.slice(0, 350) : [];
  const imageDataUrl = typeof body.imageDataUrl === 'string' ? body.imageDataUrl : '';
  const cleanedBase = deterministicClean(rawLabels);

  if (!env.AI) {
    return jsonResponse({
      labels: stripConf(cleanedBase),
      refineIndices: [],
      missingLabels: [],
      engine: 'deterministic'
    });
  }

  // 1. Motor principal: Gemma 4 Vision Grounding + fusión OCR
  if (imageDataUrl.startsWith('data:image/')) {
    const visionPrompt = `Detecta TODOS los nombres geográficos impresos en este mapa bíblico en español: ciudades, pueblos, ríos, mares, lagos, valles, montes, desiertos, regiones y tribus.

Reglas estrictas de precisión de coordenadas:
- Cada caja debe rodear ajustadamente SOLO las letras impresas de ese nombre exacto (sin puntos de ciudad, sin nombres vecinos, sin espacio vacío extra).
- En nombres curvos, inclinados o de dos palabras (ej. "Mar Grande", "Río Éufrates", "MESOPOTAMIA", "SUR"), cubre desde la primera hasta la última letra completas.
- NUNCA pongas dos nombres distintos en la misma caja (ej. "Ur" y "CALDEA" son palabras impresas separadas en posiciones distintas).
- Incluye obligatoriamente: textos curvos, inclinados o verticales; textos azules (agua) o en mayúsculas espaciadas; nombres cortos de 2-3 letras (Ur, Dan, On, Hai, Sur, Gat, Dor, Zif); y nombres repetidos dentro de recuadros de ampliación/zoom (ambos con cajas separadas).

IGNORA completamente:
- La letra N de la brújula, letras de cuadrícula (A-I), números de cuadrícula (1-12).
- Escalas ("0 km", "0 mi", cifras de distancia), títulos de mapa ("MAPA DETALLADO") y cuadros de leyenda ("Rutas", "Leyenda").

Devuelve ÚNICAMENTE un arreglo JSON compacto con coordenadas enteras de 0 a 1000 en formato [ymin,xmin,ymax,xmax]:
[{"box_2d":[ymin,xmin,ymax,xmax],"label":"Nombre exacto con tildes"}]`;

    try {
      const resp = await env.AI.run('@cf/google/gemma-4-26b-a4b-it', {
        messages: [
          {
            role: 'user',
            content: [
              { type: 'text', text: visionPrompt },
              { type: 'image_url', image_url: { url: imageDataUrl } }
            ]
          }
        ],
        max_tokens: 4096,
        temperature: 0,
        chat_template_kwargs: { enable_thinking: false }
      });

      const visionLabels = parseVisionBoxes(resp, width, height);
      if (visionLabels.length > 0) {
        const { labels: fused, refineIndices } = fuseVisionAndOcr(
          visionLabels,
          cleanedBase,
          width,
          height
        );
        console.log(
          JSON.stringify({
            level: 'info',
            msg: 'scan-refine result',
            engine: '@cf/google/gemma-4-26b-a4b-it',
            ocrCount: cleanedBase.length,
            visionCount: visionLabels.length,
            finalCount: fused.length,
            refineCount: refineIndices.length
          })
        );
        return jsonResponse({
          labels: fused,
          refineIndices,
          missingLabels: [],
          engine: '@cf/google/gemma-4-26b-a4b-it',
          visionCount: visionLabels.length
        });
      }
      console.log(
        JSON.stringify({
          level: 'warn',
          msg: 'AI refine fallback',
          model: '@cf/google/gemma-4-26b-a4b-it',
          error: '0 bounding boxes parsed',
          rawPreview: extractAiText(resp).slice(0, 220),
          finishReason: resp?.choices?.[0]?.finish_reason || null
        })
      );
    } catch (err) {
      console.log(
        JSON.stringify({
          level: 'warn',
          msg: 'AI refine fallback',
          model: '@cf/google/gemma-4-26b-a4b-it',
          error: String(err)
        })
      );
    }
  }

  // 2. Fallback: Mistral Small 3.1 (refinamiento OCR + lista de pendientes)
  const compactInput = cleanedBase.map((item, idx) => ({
    i: idx,
    t: item.t,
    x: item.c[0]?.[0] ?? 0,
    y: item.c[0]?.[1] ?? 0
  }));

  const fallbackPrompt =
    `Eres un experto en mapas bíblicos en español.
Observa la imagen del mapa y la lista de detecciones OCR (índice i, texto t, posición aproximada x, y).
1. Para cada entrada OCR válida, corrige errores de ortografía o tildes bíblicas.
2. Pon en "drop" los índices que sean basura OCR, cuadrícula (A..I, 1..12) o leyendas ("Rutas", "0 km", "0 mi").
3. En "missingLabels", lista hasta 30 nombres geográficos bíblicos visibles que NO estén en la lista OCR.
Devuelve ÚNICAMENTE JSON válido:
{"updates":[{"i":0,"t":"Texto corregido"}],"drop":[2,5],"missingLabels":["Río Éufrates","Mar Grande"]}` +
    `\n\nLista OCR:\n${JSON.stringify(compactInput)}`;

  let aiResult = null;
  let usedEngine = 'deterministic';

  try {
    const content = imageDataUrl.startsWith('data:image/')
      ? [
          { type: 'text', text: fallbackPrompt },
          { type: 'image_url', image_url: { url: imageDataUrl } }
        ]
      : fallbackPrompt;
    const resp = await env.AI.run('@cf/mistralai/mistral-small-3.1-24b-instruct', {
      messages: [{ role: 'user', content }],
      max_tokens: 1800,
      temperature: 0.1
    });
    const parsed = extractJsonObject(resp);
    if (
      parsed &&
      (Array.isArray(parsed.updates) || Array.isArray(parsed.drop) || Array.isArray(parsed.missingLabels))
    ) {
      aiResult = parsed;
      usedEngine = '@cf/mistralai/mistral-small-3.1-24b-instruct';
    }
  } catch (err) {
    console.log(
      JSON.stringify({
        level: 'warn',
        msg: 'AI refine fallback',
        model: '@cf/mistralai/mistral-small-3.1-24b-instruct',
        error: String(err)
      })
    );
  }

  if (!aiResult) {
    const labelsOut = stripConf(cleanedBase);
    console.log(
      JSON.stringify({
        level: 'info',
        msg: 'scan-refine result',
        engine: 'deterministic',
        ocrCount: cleanedBase.length,
        visionCount: 0,
        finalCount: labelsOut.length,
        refineCount: 0
      })
    );
    return jsonResponse({
      labels: labelsOut,
      refineIndices: [],
      missingLabels: [],
      engine: 'deterministic',
      visionCount: 0
    });
  }

  const dropSet = new Set(Array.isArray(aiResult.drop) ? aiResult.drop.map(Number) : []);
  const updates = new Map();
  if (Array.isArray(aiResult.updates)) {
    for (const u of aiResult.updates) {
      if (u && Number.isInteger(Number(u.i)) && typeof u.t === 'string' && u.t.trim().length >= 2) {
        updates.set(Number(u.i), u.t.trim().slice(0, 120));
      }
    }
  }

  const refined = [];
  for (let i = 0; i < cleanedBase.length; i++) {
    if (dropSet.has(i)) continue;
    const item = cleanedBase[i];
    const nextText = updates.get(i) || item.t;
    if (isLikelyNoise(nextText)) continue;
    refined.push({ t: nextText, c: item.c, type: item.type, manual: false });
  }

  const existingNorm = new Set(refined.map((r) => normText(r.t)));
  const missingLabels = Array.isArray(aiResult.missingLabels)
    ? [
        ...new Set(
          aiResult.missingLabels
            .map((s) => String(s || '').trim())
            .filter((s) => s.length >= 2 && !isLikelyNoise(s) && !existingNorm.has(normText(s)))
        )
      ].slice(0, 40)
    : [];

  console.log(
    JSON.stringify({
      level: 'info',
      msg: 'scan-refine result',
      engine: usedEngine,
      ocrCount: cleanedBase.length,
      visionCount: 0,
      finalCount: refined.length,
      refineCount: 0
    })
  );

  return jsonResponse({
    labels: refined,
    refineIndices: [],
    missingLabels,
    engine: usedEngine,
    visionCount: 0
  });
}

async function handleScanRefineCrops(request, env) {
  const auth = await verifyFirebaseIdToken(request);
  if (!auth.ok) {
    return jsonResponse({ error: auth.error }, auth.status);
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: 'Cuerpo JSON inválido' }, 400);
  }

  const width = Math.max(100, Math.min(16000, Math.round(Number(body.width) || 1200)));
  const height = Math.max(100, Math.min(16000, Math.round(Number(body.height) || 900)));
  const rawCrops = Array.isArray(body.crops) ? body.crops.slice(0, 4) : [];

  if (!env.AI || rawCrops.length === 0) {
    return jsonResponse({ updates: [], refinedCount: 0 });
  }

  const validCrops = rawCrops
    .map((crop) => {
      if (!crop || typeof crop.imageDataUrl !== 'string' || !crop.imageDataUrl.startsWith('data:image/')) {
        return null;
      }
      const x0 = Math.max(0, Math.min(width - 1, Math.round(Number(crop.x0) || 0)));
      const y0 = Math.max(0, Math.min(height - 1, Math.round(Number(crop.y0) || 0)));
      const w = Math.max(10, Math.min(width - x0, Math.round(Number(crop.w) || width)));
      const h = Math.max(10, Math.min(height - y0, Math.round(Number(crop.h) || height)));
      const targets = Array.isArray(crop.targets)
        ? crop.targets
            .slice(0, 20)
            .filter(
              (t) =>
                t &&
                Number.isInteger(Number(t.idx)) &&
                typeof t.t === 'string' &&
                t.t.trim().length >= 2
            )
            .map((t) => ({
              idx: Number(t.idx),
              t: t.t.trim().slice(0, 120),
              cx: Number(t.cx) || x0 + w / 2,
              cy: Number(t.cy) || y0 + h / 2
            }))
        : [];
      if (targets.length === 0) return null;
      return { x0, y0, w, h, imageDataUrl: crop.imageDataUrl, targets };
    })
    .filter(Boolean);

  if (validCrops.length === 0) {
    return jsonResponse({ updates: [], refinedCount: 0 });
  }

  const maxShift = Math.max(200, Math.round(Math.max(width, height) * 0.22));
  let requestedCount = 0;
  for (const c of validCrops) requestedCount += c.targets.length;

  const cropResults = await Promise.all(
    validCrops.map(async (crop) => {
      const uniqueNames = [...new Set(crop.targets.map((t) => t.t))];
      const prompt = `Localiza con máxima precisión en este recorte ampliado de mapa bíblico ÚNICAMENTE los siguientes nombres impresos:
${JSON.stringify(uniqueNames)}

Reglas estrictas:
- Cada caja debe rodear ajustadamente SOLO las letras impresas de ese nombre exacto (sin puntos de ciudad ni otros nombres vecinos).
- En nombres curvos, inclinados o de dos palabras, cubre desde la primera hasta la última letra completas.
- Si un nombre aparece dos veces en el recorte (por ejemplo mapa principal y recuadro de zoom), incluye ambas cajas por separado.
- Si alguno de los nombres de la lista no es visible en este recorte, omítelo.

Devuelve ÚNICAMENTE un arreglo JSON compacto con coordenadas enteras de 0 a 1000 en formato [ymin,xmin,ymax,xmax]:
[{"box_2d":[ymin,xmin,ymax,xmax],"label":"Nombre exacto de la lista"}]`;

      try {
        const resp = await env.AI.run('@cf/google/gemma-4-26b-a4b-it', {
          messages: [
            {
              role: 'user',
              content: [
                { type: 'text', text: prompt },
                { type: 'image_url', image_url: { url: crop.imageDataUrl } }
              ]
            }
          ],
          max_tokens: 2048,
          temperature: 0,
          chat_template_kwargs: { enable_thinking: false }
        });

        const parsed = parseVisionBoxes(resp, crop.w, crop.h).map((item) => {
          const translated = item.c.map(([px, py]) => [
            Math.max(0, Math.min(width, crop.x0 + px)),
            Math.max(0, Math.min(height, crop.y0 + py))
          ]);
          return {
            t: item.t,
            c: translated,
            box: getBox(translated)
          };
        });

        // Emparejamiento global voraz por similitud + cercanía
        const pairs = [];
        for (let tIdx = 0; tIdx < crop.targets.length; tIdx++) {
          const target = crop.targets[tIdx];
          const tt = normText(target.t);
          for (let bIdx = 0; bIdx < parsed.length; bIdx++) {
            const det = parsed[bIdx];
            const dt = normText(det.t);
            const isExact = tt && tt === dt;
            if (!isExact && !shareTextSimilarity(target.t, det.t)) continue;
            const dist = Math.hypot(target.cx - det.box.cx, target.cy - det.box.cy);
            if (dist > maxShift) continue;
            const score = (isExact ? 10 : 5) + (1 - Math.min(dist / maxShift, 1)) * 2;
            pairs.push({ tIdx, bIdx, score });
          }
        }

        pairs.sort((a, b) => b.score - a.score);
        const usedT = new Set();
        const usedB = new Set();
        const cropUpdates = [];
        for (const p of pairs) {
          if (usedT.has(p.tIdx) || usedB.has(p.bIdx)) continue;
          usedT.add(p.tIdx);
          usedB.add(p.bIdx);
          cropUpdates.push({
            idx: crop.targets[p.tIdx].idx,
            c: parsed[p.bIdx].c,
            type: 'rect'
          });
        }
        return cropUpdates;
      } catch (err) {
        console.log(
          JSON.stringify({
            level: 'warn',
            msg: 'AI crop refine failed',
            error: String(err)
          })
        );
        return [];
      }
    })
  );

  const updatesMap = new Map();
  for (const list of cropResults) {
    for (const u of list) {
      if (!updatesMap.has(u.idx)) updatesMap.set(u.idx, u);
    }
  }
  const updatesOut = [...updatesMap.values()];

  console.log(
    JSON.stringify({
      level: 'info',
      msg: 'scan-refine-crops result',
      cropCount: validCrops.length,
      requested: requestedCount,
      refinedCount: updatesOut.length
    })
  );

  return jsonResponse({ updates: updatesOut, refinedCount: updatesOut.length });
}

async function handleScanTiles(request, env) {
  const auth = await verifyFirebaseIdToken(request);
  if (!auth.ok) {
    return jsonResponse({ error: auth.error }, auth.status);
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: 'Cuerpo JSON inválido' }, 400);
  }

  const width = Math.max(100, Math.min(16000, Math.round(Number(body.width) || 1200)));
  const height = Math.max(100, Math.min(16000, Math.round(Number(body.height) || 900)));
  const rawTiles = Array.isArray(body.tiles) ? body.tiles.slice(0, 4) : [];

  if (!env.AI || rawTiles.length === 0) {
    return jsonResponse({
      detections: [],
      tileCount: 0,
      totalDetections: 0,
      anchoredTotal: 0,
      truncatedTiles: 0
    });
  }

  const validTiles = rawTiles
    .map((tile) => {
      if (
        !tile ||
        typeof tile.imageDataUrl !== 'string' ||
        !tile.imageDataUrl.startsWith('data:image/')
      ) {
        return null;
      }
      const x0 = Math.max(0, Math.min(width - 1, Math.round(Number(tile.x0) || 0)));
      const y0 = Math.max(0, Math.min(height - 1, Math.round(Number(tile.y0) || 0)));
      const w = Math.max(10, Math.min(width - x0, Math.round(Number(tile.w) || width)));
      const h = Math.max(10, Math.min(height - y0, Math.round(Number(tile.h) || height)));
      const ocrLabels = deterministicClean(
        Array.isArray(tile.ocrLabels) ? tile.ocrLabels.slice(0, 160) : []
      );
      return { x0, y0, w, h, imageDataUrl: tile.imageDataUrl, ocrLabels };
    })
    .filter(Boolean);

  if (validTiles.length === 0) {
    return jsonResponse({
      detections: [],
      tileCount: 0,
      totalDetections: 0,
      anchoredTotal: 0,
      truncatedTiles: 0
    });
  }

  const tilePrompt = `Detecta TODOS los nombres geográficos impresos visibles en este recorte ampliado de un mapa bíblico detallado en español: ciudades, pueblos, aldeas, ríos, arroyos, mares, lagos, valles, montes, desiertos, regiones y tribus.

Reglas estrictas:
- Cada caja debe rodear ajustadamente SOLO las letras impresas de ese nombre exacto (sin puntos de ciudad, sin nombres vecinos).
- Incluye obligatoriamente nombres pequeños, letras muy separadas, textos inclinados/curvos y textos en color azul (agua).
- Si un nombre aparece claramente cortado en el borde del recorte y es ilegible, omítelo.
- IGNORA letras/números de cuadrícula (A-I, 1-12), brújula (N), escalas ("0 km", "0 mi"), títulos ("MAPA DETALLADO") y leyendas.

Devuelve ÚNICAMENTE un arreglo JSON compacto con coordenadas enteras de 0 a 1000 en formato [ymin,xmin,ymax,xmax]:
[{"box_2d":[ymin,xmin,ymax,xmax],"label":"Nombre exacto con tildes"}]`;

  const results = await Promise.all(
    validTiles.map(async (tile) => {
      try {
        const resp = await env.AI.run('@cf/google/gemma-4-26b-a4b-it', {
          messages: [
            {
              role: 'user',
              content: [
                { type: 'text', text: tilePrompt },
                { type: 'image_url', image_url: { url: tile.imageDataUrl } }
              ]
            }
          ],
          max_tokens: 4096,
          temperature: 0,
          chat_template_kwargs: { enable_thinking: false }
        });

        const finishReason = resp?.choices?.[0]?.finish_reason || null;
        const truncated = finishReason === 'length';
        if (truncated) {
          console.log(
            JSON.stringify({
              level: 'warn',
              msg: 'AI tile response truncated',
              finishReason,
              tileX0: tile.x0,
              tileY0: tile.y0
            })
          );
        }

        const visionLabels = parseVisionBoxes(resp, tile.w, tile.h);
        if (visionLabels.length === 0) {
          console.log(
            JSON.stringify({
              level: 'warn',
              msg: 'AI tile returned 0 boxes',
              rawPreview: extractAiText(resp).slice(0, 180)
            })
          );
        }

        let fusedTile = [];
        if (visionLabels.length > 0 && tile.ocrLabels.length > 0) {
          const fusedRes = fuseVisionAndOcr(visionLabels, tile.ocrLabels, tile.w, tile.h, {
            isTile: true,
            includeAnchored: true
          });
          fusedTile = fusedRes.labels;
        } else if (visionLabels.length > 0) {
          fusedTile = visionLabels.map((item) => ({ ...item, anchored: false }));
        } else if (tile.ocrLabels.length > 0) {
          fusedTile = tile.ocrLabels
            .filter((o) => {
              const ot = normText(o.t);
              return (
                (o.conf ?? 55) >= 68 &&
                !isLikelyNoise(o.t) &&
                (ot.length >= 3 || VALID_2CHAR_PLACES.has(ot))
              );
            })
            .map(({ t, c, type }) => ({
              t,
              c,
              type: type || 'rect',
              manual: false,
              anchored: true
            }));
        }

        const mapped = fusedTile.map((item) => {
          const b = getBox(item.c);
          const margins = [];
          if (tile.x0 > 0) margins.push(b.minX);
          if (tile.x0 + tile.w < width) margins.push(tile.w - b.maxX);
          if (tile.y0 > 0) margins.push(b.minY);
          if (tile.y0 + tile.h < height) margins.push(tile.h - b.maxY);
          const edgeMargin = margins.length > 0 ? Math.max(0, Math.round(Math.min(...margins))) : 9999;

          const translated = item.c.map(([px, py]) => [
            Math.max(0, Math.min(width, tile.x0 + px)),
            Math.max(0, Math.min(height, tile.y0 + py))
          ]);
          return {
            t: item.t,
            c: translated,
            type: item.type || 'rect',
            manual: false,
            edgeMargin,
            anchored: Boolean(item.anchored)
          };
        });

        return {
          detections: mapped,
          visionCount: visionLabels.length,
          ocrCount: tile.ocrLabels.length,
          anchoredCount: mapped.filter((d) => d.anchored).length,
          truncated
        };
      } catch (err) {
        console.log(
          JSON.stringify({
            level: 'warn',
            msg: 'AI tile scan failed',
            error: String(err)
          })
        );
        return {
          detections: [],
          visionCount: 0,
          ocrCount: tile.ocrLabels.length,
          anchoredCount: 0,
          truncated: false
        };
      }
    })
  );

  const detections = results.flatMap((r) => r.detections);
  const visionTotal = results.reduce((sum, r) => sum + r.visionCount, 0);
  const ocrTotal = results.reduce((sum, r) => sum + r.ocrCount, 0);
  const anchoredTotal = results.reduce((sum, r) => sum + r.anchoredCount, 0);
  const truncatedTiles = results.reduce((sum, r) => sum + (r.truncated ? 1 : 0), 0);

  console.log(
    JSON.stringify({
      level: 'info',
      msg: 'scan-tiles result',
      tileCount: validTiles.length,
      totalDetections: detections.length,
      visionTotal,
      ocrTotal,
      anchoredTotal,
      truncatedTiles
    })
  );

  return jsonResponse({
    detections,
    tileCount: validTiles.length,
    totalDetections: detections.length,
    anchoredTotal,
    truncatedTiles
  });
}

async function fetchEdgeCached(request, env, repoPath, contentType, cacheControl, cors = false) {
  if (env.ASSETS) {
    const assetRes = await env.ASSETS.fetch(request);
    if (assetRes.ok) return assetRes;
  }

  const cache = caches.default;
  const cacheKey = new Request(request.url, { method: 'GET' });
  const cached = await cache.match(cacheKey);
  if (cached) return cached;

  const upstream = await fetch(`${GITHUB_RAW_BASE}${repoPath}`, {
    headers: { 'User-Agent': 'atlas-biblico-worker' }
  });
  if (!upstream.ok) {
    return new Response('Recurso no disponible', { status: upstream.status === 404 ? 404 : 502 });
  }

  const headers = new Headers();
  headers.set('Content-Type', contentType);
  headers.set('Cache-Control', cacheControl);
  if (cors) headers.set('Access-Control-Allow-Origin', '*');

  const response = new Response(upstream.body, { status: 200, headers });
  await cache.put(cacheKey, response.clone());
  return response;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const { pathname } = url;

    if (pathname === '/api/health') {
      return jsonResponse({ ok: true, service: 'atlas-biblico' });
    }

    if (pathname === '/favicon.ico') {
      return new Response(
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="#9e2a2b" stroke-width="2"><circle cx="12" cy="12" r="10"/><polygon points="16.24 7.76 14.12 14.12 7.76 16.24 9.88 9.88 16.24 7.76" fill="#9e2a2b" fill-opacity="0.2"/></svg>',
        {
          status: 200,
          headers: {
            'Content-Type': 'image/svg+xml',
            'Cache-Control': 'public, max-age=604800'
          }
        }
      );
    }

    if (
      pathname === '/api/scan-refine' ||
      pathname === '/api/scan-refine-crops' ||
      pathname === '/api/scan-tiles'
    ) {
      if (request.method === 'OPTIONS') {
        return new Response(null, {
          status: 204,
          headers: {
            'Access-Control-Allow-Origin': url.origin,
            'Access-Control-Allow-Methods': 'POST, OPTIONS',
            'Access-Control-Allow-Headers': 'Authorization, Content-Type'
          }
        });
      }
      if (request.method !== 'POST') {
        return jsonResponse({ error: 'Método no permitido' }, 405);
      }
      if (pathname === '/api/scan-tiles') return handleScanTiles(request, env);
      return pathname === '/api/scan-refine-crops'
        ? handleScanRefineCrops(request, env)
        : handleScanRefine(request, env);
    }

    if (pathname === '/data/seed-maps.json') {
      return fetchEdgeCached(
        request,
        env,
        'public/data/seed-maps.json',
        'application/json; charset=utf-8',
        'public, max-age=300',
        true
      );
    }

    if (pathname.startsWith('/assets/')) {
      const filename = pathname.slice('/assets/'.length);
      if (!/^[a-zA-Z0-9._-]+\.(js|css|svg|png|json|woff2?)$/i.test(filename)) {
        return new Response('Asset no encontrado', { status: 404 });
      }
      const mime = filename.endsWith('.css')
        ? 'text/css; charset=utf-8'
        : filename.endsWith('.js')
          ? 'application/javascript; charset=utf-8'
          : filename.endsWith('.svg')
            ? 'image/svg+xml'
            : filename.endsWith('.png')
              ? 'image/png'
              : filename.endsWith('.json')
                ? 'application/json; charset=utf-8'
                : 'application/octet-stream';
      return fetchEdgeCached(
        request,
        env,
        `dist/assets/${filename}`,
        mime,
        'public, max-age=31536000, immutable',
        false
      );
    }

    if (pathname === '/' || pathname === '/index.html' || !pathname.includes('.')) {
      const indexReq = new Request(new URL('/index.html', url.origin), { method: 'GET' });
      return fetchEdgeCached(
        indexReq,
        env,
        'dist/index.html',
        'text/html; charset=utf-8',
        'public, max-age=60',
        false
      );
    }

    return new Response('No encontrado', { status: 404 });
  }
};
