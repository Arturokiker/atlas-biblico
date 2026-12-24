import { calcularCentroideYBounds, normalizar, obtenerSinonimos } from './search.js';

// Diccionario geográfico bíblico (coordenadas WGS84 reales) para auto-alinear mapas antiguos sobre mapas modernos
export const BIBLICAL_GAZETTEER = [
  // Judea, Samaria y Benjamín
  { name: 'Jerusalén', aliases: ['salem', 'sion', 'ciudad de david'], lat: 31.778, lon: 35.235 },
  { name: 'Belén', aliases: ['efrat', 'efrata'], lat: 31.705, lon: 35.202 },
  { name: 'Hebrón', aliases: ['quiryat arba', 'kiriat arba', 'macpela'], lat: 31.529, lon: 35.106 },
  { name: 'Beer-seba', aliases: ['berseba', 'beerseba', 'beersheba'], lat: 31.245, lon: 34.791 },
  { name: 'Jericó', aliases: ['jericoh'], lat: 31.866, lon: 35.45 },
  { name: 'Siquem', aliases: ['shequem'], lat: 32.214, lon: 35.282 },
  { name: 'Samaria', aliases: ['samir'], lat: 32.276, lon: 35.191 },
  { name: 'Bet-el', aliases: ['betel', 'luz'], lat: 31.93, lon: 35.222 },
  { name: 'Silo', aliases: ['siloh'], lat: 32.056, lon: 35.289 },
  { name: 'Hai', aliases: ['ai'], lat: 31.917, lon: 35.261 },
  { name: 'Gabaón', aliases: ['gibeon'], lat: 31.849, lon: 35.185 },
  { name: 'Gaba', aliases: ['guibea', 'guibeah', 'guibeá'], lat: 31.855, lon: 35.236 },
  { name: 'Quiryat-jearim', aliases: ['kiriat jearim'], lat: 31.805, lon: 35.099 },
  { name: 'Bet-semes', aliases: ['beth semes'], lat: 31.751, lon: 34.974 },
  { name: 'Gezer', aliases: [], lat: 31.859, lon: 34.919 },
  { name: 'Afec', aliases: ['afeq', 'antipatris'], lat: 32.106, lon: 34.929 },
  { name: 'Gilgal', aliases: [], lat: 31.869, lon: 35.479 },
  { name: 'En-guedí', aliases: ['en gedi', 'engadi'], lat: 31.46, lon: 35.388 },
  { name: 'Arad', aliases: [], lat: 31.281, lon: 35.125 },
  { name: 'Debir', aliases: [], lat: 31.418, lon: 35.018 },
  { name: 'Laquis', aliases: ['lakis', 'lacon'], lat: 31.565, lon: 34.849 },
  { name: 'Maresa', aliases: [], lat: 31.594, lon: 34.899 },
  { name: 'Libna', aliases: [], lat: 31.63, lon: 34.867 },
  { name: 'Tirsa', aliases: [], lat: 32.288, lon: 35.344 },
  { name: 'Dotán', aliases: [], lat: 32.414, lon: 35.24 },
  { name: 'Emaús', aliases: [], lat: 31.839, lon: 34.99 },
  { name: 'Ayalón', aliases: ['ajalon'], lat: 31.835, lon: 35.025 },
  { name: 'Soco', aliases: ['socoh'], lat: 31.682, lon: 34.967 },
  { name: 'Azeca', aliases: [], lat: 31.7, lon: 34.935 },
  { name: 'Adulam', aliases: [], lat: 31.648, lon: 35.001 },
  { name: 'Tecoa', aliases: [], lat: 31.636, lon: 35.214 },
  { name: 'Zif', aliases: [], lat: 31.478, lon: 35.134 },
  { name: 'Carmel', aliases: [], lat: 31.423, lon: 35.133 },
  { name: 'Maón', aliases: [], lat: 31.412, lon: 35.14 },

  // Llanura costera y Filistea
  { name: 'Jope', aliases: ['jafa', 'jaffa'], lat: 32.054, lon: 34.752 },
  { name: 'Gaza', aliases: [], lat: 31.501, lon: 34.467 },
  { name: 'Ascalón', aliases: ['asquelon', 'ashkelon'], lat: 31.669, lon: 34.571 },
  { name: 'Asdod', aliases: ['azoto'], lat: 31.792, lon: 34.65 },
  { name: 'Ecrón', aliases: [], lat: 31.778, lon: 34.851 },
  { name: 'Gat', aliases: [], lat: 31.7, lon: 34.847 },
  { name: 'Guerar', aliases: [], lat: 31.383, lon: 34.607 },
  { name: 'Cesarea', aliases: ['cesarea maritima'], lat: 32.5, lon: 34.892 },
  { name: 'Dor', aliases: [], lat: 32.617, lon: 34.916 },
  { name: 'Acó', aliases: ['aco', 'tolemaida', 'ptolemaida'], lat: 32.922, lon: 35.069 },

  // Galilea, Jezreel y norte
  { name: 'Nazaret', aliases: [], lat: 32.702, lon: 35.298 },
  { name: 'Capernaúm', aliases: ['cafarnaum', 'capernaum'], lat: 32.88, lon: 35.575 },
  { name: 'Tiberíades', aliases: ['tiberias'], lat: 32.792, lon: 35.531 },
  { name: 'Caná', aliases: ['cana'], lat: 32.748, lon: 35.337 },
  { name: 'Meguido', aliases: ['megido', 'armagedon'], lat: 32.585, lon: 35.184 },
  { name: 'Bet-seán', aliases: ['bet san', 'betsean', 'escitopolis'], lat: 32.502, lon: 35.502 },
  { name: 'Jezreel', aliases: [], lat: 32.558, lon: 35.327 },
  { name: 'Sunem', aliases: [], lat: 32.605, lon: 35.335 },
  { name: 'Endor', aliases: ['en dor'], lat: 32.633, lon: 35.381 },
  { name: 'Hazor', aliases: ['jasor'], lat: 33.017, lon: 35.568 },
  { name: 'Dan', aliases: ['lais'], lat: 33.249, lon: 35.652 },
  { name: 'Cesarea de Filipo', aliases: ['panias', 'banias'], lat: 33.248, lon: 35.694 },
  { name: 'Tiro', aliases: [], lat: 33.271, lon: 35.196 },
  { name: 'Sidón', aliases: ['sidon'], lat: 33.56, lon: 35.376 },
  { name: 'Mar de Galilea', aliases: ['lago de galilea', 'genesaret', 'cineret'], lat: 32.823, lon: 35.588 },
  { name: 'Mar Muerto', aliases: ['mar salado', 'salt sea', 'dead sea'], lat: 31.559, lon: 35.473 },
  { name: 'Monte Carmelo', aliases: ['carmelo'], lat: 32.735, lon: 35.048 },
  { name: 'Monte Hermón', aliases: ['hermon'], lat: 33.416, lon: 35.857 },
  { name: 'Monte Tabor', aliases: ['tabor'], lat: 32.687, lon: 35.39 },
  { name: 'Monte Nebo', aliases: ['nebo'], lat: 31.768, lon: 35.725 },
  { name: 'Monte Ebal', aliases: ['ebal'], lat: 32.233, lon: 35.274 },
  { name: 'Monte Guerizim', aliases: ['guerizim', 'gerizim'], lat: 32.199, lon: 35.272 },
  { name: 'Monte Guilboa', aliases: ['guilboa', 'gilboa'], lat: 32.506, lon: 35.417 },

  // Transjordania, Moab, Amón, Edom
  { name: 'Rabá', aliases: ['raba', 'raba de los hijos de amon', 'filadelfia'], lat: 31.954, lon: 35.934 },
  { name: 'Hesbón', aliases: [], lat: 31.801, lon: 35.809 },
  { name: 'Medeba', aliases: ['madaba'], lat: 31.716, lon: 35.794 },
  { name: 'Dibón', aliases: [], lat: 31.502, lon: 35.778 },
  { name: 'Aroer', aliases: [], lat: 31.467, lon: 35.825 },
  { name: 'Ar', aliases: [], lat: 31.345, lon: 35.744 },
  { name: 'Qir-haresete', aliases: ['quir hareset', 'qir hareset', 'quir de moab', 'quir heres'], lat: 31.181, lon: 35.704 },
  { name: 'Ramot-galaad', aliases: [], lat: 32.502, lon: 36.02 },
  { name: 'Jabes-galaad', aliases: [], lat: 32.4, lon: 35.676 },
  { name: 'Sucot', aliases: [], lat: 32.198, lon: 35.622 },
  { name: 'Penuel', aliases: [], lat: 32.183, lon: 35.71 },
  { name: 'Bosra', aliases: ['bozra'], lat: 30.735, lon: 35.605 },
  { name: 'Sela', aliases: ['petra'], lat: 30.329, lon: 35.444 },
  { name: 'Esión-guéber', aliases: ['ezion gueber', 'ezion geber', 'elat', 'elot'], lat: 29.558, lon: 34.948 },

  // Sinaí, Egipto, Siria, Mesopotamia, Mediterráneo
  { name: 'Qades-barnea', aliases: ['cades barnea', 'qades', 'cades'], lat: 30.648, lon: 34.421 },
  { name: 'Monte Sinaí', aliases: ['sinai', 'horeb'], lat: 28.539, lon: 33.975 },
  { name: 'Menfis', aliases: ['nof'], lat: 29.845, lon: 31.251 },
  { name: 'On', aliases: ['heliopolis'], lat: 30.129, lon: 31.307 },
  { name: 'Alejandría', aliases: ['alejandria'], lat: 31.2, lon: 29.918 },
  { name: 'No', aliases: ['tebas', 'no amon'], lat: 25.719, lon: 32.657 },
  { name: 'Ramesés', aliases: ['rameses', 'pi rameses'], lat: 30.787, lon: 31.821 },
  { name: 'Damasco', aliases: [], lat: 33.513, lon: 36.292 },
  { name: 'Ribla', aliases: [], lat: 34.447, lon: 36.548 },
  { name: 'Hamat', aliases: [], lat: 35.131, lon: 36.757 },
  { name: 'Tadmor', aliases: ['palmira'], lat: 34.55, lon: 38.268 },
  { name: 'Carquemis', aliases: [], lat: 36.83, lon: 38.015 },
  { name: 'Harán', aliases: ['haran'], lat: 36.865, lon: 39.031 },
  { name: 'Nínive', aliases: ['ninive'], lat: 36.359, lon: 43.153 },
  { name: 'Babilonia', aliases: ['babel'], lat: 32.542, lon: 44.421 },
  { name: 'Ur', aliases: [], lat: 30.963, lon: 46.103 },
  { name: 'Susa', aliases: ['susan'], lat: 32.189, lon: 48.244 },
  { name: 'Antioquía de Siria', aliases: ['antioquia'], lat: 36.202, lon: 36.161 },
  { name: 'Tarso', aliases: [], lat: 36.917, lon: 34.895 },
  { name: 'Salamina', aliases: [], lat: 35.185, lon: 33.902 },
  { name: 'Pafos', aliases: [], lat: 34.756, lon: 32.404 },
  { name: 'Éfeso', aliases: ['efeso'], lat: 37.941, lon: 27.341 },
  { name: 'Esmirna', aliases: [], lat: 38.419, lon: 27.129 },
  { name: 'Pérgamo', aliases: [], lat: 39.132, lon: 27.184 },
  { name: 'Sardis', aliases: [], lat: 38.488, lon: 28.04 },
  { name: 'Laodicea', aliases: [], lat: 37.836, lon: 29.108 },
  { name: 'Mileto', aliases: [], lat: 37.531, lon: 27.278 },
  { name: 'Atenas', aliases: [], lat: 37.984, lon: 23.727 },
  { name: 'Corinto', aliases: [], lat: 37.906, lon: 22.88 },
  { name: 'Tesalónica', aliases: [], lat: 40.64, lon: 22.944 },
  { name: 'Filipos', aliases: [], lat: 41.013, lon: 24.287 },
  { name: 'Roma', aliases: [], lat: 41.902, lon: 12.496 }
];

const GAZETTEER_LOOKUP = new Map();
for (const entry of BIBLICAL_GAZETTEER) {
  const keys = [entry.name, ...(entry.aliases || [])].map((k) => normalizar(k)).filter(Boolean);
  for (const k of keys) {
    if (!GAZETTEER_LOOKUP.has(k)) GAZETTEER_LOOKUP.set(k, entry);
  }
}

export const REGION_PRESETS = {
  'tierra-prometida': {
    label: 'Tierra Prometida (Israel / Jordania)',
    minLat: 30.5,
    maxLat: 33.8,
    minLon: 34.0,
    maxLon: 36.6
  },
  'medio-oriente': {
    label: 'Medio Oriente (Egipto a Babilonia)',
    minLat: 24.5,
    maxLat: 39.5,
    minLon: 28.5,
    maxLon: 48.5
  },
  mediterraneo: {
    label: 'Mediterráneo (Pablo / NT)',
    minLat: 29.5,
    maxLat: 43.5,
    minLon: 10.0,
    maxLon: 40.0
  }
};

const BROAD_REGIONS = new Set([
  'egipto',
  'siria',
  'edom',
  'moab',
  'amon',
  'ammon',
  'juda',
  'galilea',
  'samaria',
  'filistea',
  'canaan',
  'canan',
  'galaad',
  'araba',
  'negueb',
  'neguev',
  'sur',
  'mesopotamia',
  'asiria',
  'babilonia',
  'caldea',
  'fenicia',
  'israel'
]);

/**
 * Extrae alias de etiquetas entre paréntesis o separadas por punto y coma,
 * p. ej. "Afeq (Antípatris)" -> ["afeq", "antipatris"], "Quir de Moab (Quir-haréset; Quir-heres)".
 */
export function extractLabelCandidates(rawText) {
  const s = String(rawText || '').trim();
  if (!s) return [];
  const out = [];
  const add = (val) => {
    const n = normalizar(val);
    if (n && n.length >= 2 && !out.includes(n)) out.push(n);
  };

  const outside = s.replace(/\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim();
  if (outside) {
    outside.split(/[;\/]/).forEach(add);
  }
  const parenMatches = s.match(/\(([^)]+)\)/g) || [];
  for (const pm of parenMatches) {
    pm.slice(1, -1)
      .split(/[;,\/]/)
      .forEach(add);
  }
  add(s);
  return out;
}

/**
 * Detecta nombres de regiones amplias, rutas, mares, ríos o cajas enormes para
 * dar prioridad a ciudades puntuales durante el ajuste automático.
 */
export function isBroadFeature(rawText, box, mapW = 1200, mapH = 1500) {
  const raw = String(rawText || '').trim();
  const n = normalizar(raw);
  if (!n) return true;
  if (/^(mar |rio |lago |valle |desierto |via |camino |ruta |golfo |llanura |tierras |montes )/.test(n)) {
    return true;
  }
  if (box && (box.w > mapW * 0.18 || box.h > mapH * 0.09)) return true;

  const letters = raw.replace(/[^A-Za-zÁÉÍÓÚÜÑáéíóúüñ]/g, '');
  const isAllCaps = letters.length >= 3 && letters === letters.toUpperCase();
  if (BROAD_REGIONS.has(n) && isAllCaps) return true;
  const wordCount = raw.split(/\s+/).filter(Boolean).length;
  if (isAllCaps && wordCount <= 2 && box && box.w > mapW * 0.08) return true;
  return false;
}

export function latLonToMercator(lat, lon) {
  const clampedLat = Math.max(-85.0511, Math.min(85.0511, Number(lat) || 0));
  const x = (Number(lon) + 180) / 360;
  const sinLat = Math.sin((clampedLat * Math.PI) / 180);
  const y = 0.5 - Math.log((1 + sinLat) / (1 - sinLat)) / (4 * Math.PI);
  return { x, y };
}

export function mercatorToLatLon(mx, my) {
  const lon = mx * 360 - 180;
  const n = Math.PI - 2 * Math.PI * my;
  const lat = (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
  return { lat, lon };
}

/**
 * Convierte cualquier transformación (afín 6-DOF `{ a, b, c, d, tx, ty }` o similitud heredada `{ scale, rotDeg, tx, ty }`)
 * a formato matriz afín 2D `{ a, b, c, d, tx, ty }`.
 * Convención: bx = a * x + c * y + tx, by = b * x + d * y + ty (compatible con CSS `matrix(a, b, c, d, tx, ty)`).
 */
export function normalizeTransform(t) {
  if (!t) return { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 };
  if (
    Number.isFinite(t.a) &&
    Number.isFinite(t.b) &&
    Number.isFinite(t.c) &&
    Number.isFinite(t.d)
  ) {
    return {
      a: Number(t.a),
      b: Number(t.b),
      c: Number(t.c),
      d: Number(t.d),
      tx: Number(t.tx) || 0,
      ty: Number(t.ty) || 0
    };
  }
  const s = Number(t.scale) || 1;
  const rad = ((Number(t.rotDeg) || 0) * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  return {
    a: s * cos,
    b: s * sin,
    c: -s * sin,
    d: s * cos,
    tx: Number(t.tx) || 0,
    ty: Number(t.ty) || 0
  };
}

export function decomposeAffine(t) {
  const m = normalizeTransform(t);
  const scaleX = Math.hypot(m.a, m.b);
  const scaleY = Math.hypot(m.c, m.d);
  const rotDeg = (Math.atan2(m.b, m.a) * 180) / Math.PI;
  let skewDeg = ((Math.atan2(m.d, m.c) - Math.atan2(m.b, m.a) - Math.PI / 2) * 180) / Math.PI;
  while (skewDeg <= -180) skewDeg += 360;
  while (skewDeg > 180) skewDeg -= 360;
  return {
    tx: m.tx,
    ty: m.ty,
    scaleX,
    scaleY,
    rotDeg,
    skewDeg
  };
}

export function composeAffine({ tx = 0, ty = 0, scaleX = 1, scaleY = 1, rotDeg = 0 }) {
  const rad = ((Number(rotDeg) || 0) * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const sx = Number(scaleX) || 1;
  const sy = Number(scaleY) || 1;
  return {
    a: sx * cos,
    b: sx * sin,
    c: -sy * sin,
    d: sy * cos,
    tx: Number(tx) || 0,
    ty: Number(ty) || 0
  };
}

export function transformPoint(x, y, t) {
  const m = normalizeTransform(t);
  return {
    x: m.a * x + m.c * y + m.tx,
    y: m.b * x + m.d * y + m.ty
  };
}

export function inverseTransformPoint(bx, by, t) {
  const m = normalizeTransform(t);
  const det = m.a * m.d - m.b * m.c;
  if (Math.abs(det) < 1e-18) return { x: bx, y: by };
  const dx = bx - m.tx;
  const dy = by - m.ty;
  return {
    x: (m.d * dx - m.c * dy) / det,
    y: (-m.b * dx + m.a * dy) / det
  };
}

/**
 * Ajusta escala X, escala Y y rotación manteniendo inmóvil un punto pivote en coordenadas del mapa base.
 */
export function pivotTransform(t, basePivotX, basePivotY, nextScaleX, nextRotDeg, nextScaleY = nextScaleX) {
  const srcPivot = inverseTransformPoint(basePivotX, basePivotY, t);
  const next = composeAffine({
    tx: 0,
    ty: 0,
    scaleX: nextScaleX,
    scaleY: nextScaleY,
    rotDeg: nextRotDeg
  });
  const moved = transformPoint(srcPivot.x, srcPivot.y, next);
  return {
    ...next,
    tx: basePivotX - moved.x,
    ty: basePivotY - moved.y
  };
}

/**
 * Ajuste exacto de similitud (escala + rotación + traslación) a partir de 2 pares de puntos.
 */
export function fitTwoPointSimilarity(src0, src1, dst0, dst1) {
  const svx = src1.x - src0.x;
  const svy = src1.y - src0.y;
  const dvx = dst1.x - dst0.x;
  const dvy = dst1.y - dst0.y;
  const sLen2 = svx * svx + svy * svy;
  const dLen2 = dvx * dvx + dvy * dvy;
  if (sLen2 < 1e-12 || dLen2 < 1e-12) return null;

  const a = (svx * dvx + svy * dvy) / sLen2;
  const b = (svx * dvy - svy * dvx) / sLen2;
  const scale = Math.hypot(a, b);
  const rotDeg = (Math.atan2(b, a) * 180) / Math.PI;
  const tx = dst0.x - (a * src0.x - b * src0.y);
  const ty = dst0.y - (b * src0.x + a * src0.y);
  return { a, b, c: -b, d: a, tx, ty, scale, rotDeg };
}

function solve3x3(A, rhs) {
  const M = A.map((row, i) => [row[0], row[1], row[2], rhs[i]]);
  for (let col = 0; col < 3; col++) {
    let piv = col;
    for (let r = col + 1; r < 3; r++) {
      if (Math.abs(M[r][col]) > Math.abs(M[piv][col])) piv = r;
    }
    [M[col], M[piv]] = [M[piv], M[col]];
    if (Math.abs(M[col][col]) < 1e-18) return null;
    const div = M[col][col];
    for (let j = col; j < 4; j++) M[col][j] /= div;
    for (let r = 0; r < 3; r++) {
      if (r === col) continue;
      const f = M[r][col];
      for (let j = col; j < 4; j++) M[r][j] -= f * M[col][j];
    }
  }
  return [M[0][3], M[1][3], M[2][3]];
}

/**
 * Ajuste exacto de transformación afín 6-DOF a partir de 3 pares de puntos no colineales.
 */
export function fitThreePointAffine(src0, src1, src2, dst0, dst1, dst2) {
  const A = [
    [src0.x, src0.y, 1],
    [src1.x, src1.y, 1],
    [src2.x, src2.y, 1]
  ];
  const rx = solve3x3(A, [dst0.x, dst1.x, dst2.x]);
  const ry = solve3x3(A, [dst0.y, dst1.y, dst2.y]);
  if (!rx || !ry) return null;
  const m = { a: rx[0], c: rx[1], tx: rx[2], b: ry[0], d: ry[1], ty: ry[2] };
  const det = m.a * m.d - m.b * m.c;
  if (!Number.isFinite(det) || det <= 1e-12) return null;
  const dec = decomposeAffine(m);
  return { ...m, scale: Math.sqrt(det), scaleX: dec.scaleX, scaleY: dec.scaleY, rotDeg: dec.rotDeg, skewDeg: dec.skewDeg };
}

function fitWeightedSimilarity(pairs, weights) {
  let wSum = 0;
  let msx = 0;
  let msy = 0;
  let mdx = 0;
  let mdy = 0;
  for (let i = 0; i < pairs.length; i++) {
    const w = weights ? weights[i] : 1;
    msx += w * pairs[i].src.x;
    msy += w * pairs[i].src.y;
    mdx += w * pairs[i].dst.x;
    mdy += w * pairs[i].dst.y;
    wSum += w;
  }
  if (wSum <= 1e-12) return null;
  msx /= wSum;
  msy /= wSum;
  mdx /= wSum;
  mdy /= wSum;

  let numA = 0;
  let numB = 0;
  let den = 0;
  for (let i = 0; i < pairs.length; i++) {
    const w = weights ? weights[i] : 1;
    const sx = pairs[i].src.x - msx;
    const sy = pairs[i].src.y - msy;
    const dx = pairs[i].dst.x - mdx;
    const dy = pairs[i].dst.y - mdy;
    numA += w * (sx * dx + sy * dy);
    numB += w * (sx * dy - sy * dx);
    den += w * (sx * sx + sy * sy);
  }
  if (den < 1e-12) return null;
  const a = numA / den;
  const b = numB / den;
  const scale = Math.hypot(a, b);
  if (scale < 1e-9 || !Number.isFinite(scale)) return null;
  const rotDeg = (Math.atan2(b, a) * 180) / Math.PI;
  const tx = mdx - (a * msx - b * msy);
  const ty = mdy - (b * msx + a * msy);
  return { a, b, c: -b, d: a, tx, ty, scale, scaleX: scale, scaleY: scale, rotDeg, skewDeg: 0 };
}

function fitWeightedAffine(pairs, weights) {
  let sxx = 0;
  let sxy = 0;
  let sx = 0;
  let syy = 0;
  let sy = 0;
  let sw = 0;
  let sxu = 0;
  let syu = 0;
  let su = 0;
  let sxv = 0;
  let syv = 0;
  let sv = 0;

  for (let i = 0; i < pairs.length; i++) {
    const w = weights ? weights[i] : 1;
    const { x, y } = pairs[i].src;
    const { x: u, y: v } = pairs[i].dst;
    sxx += w * x * x;
    sxy += w * x * y;
    sx += w * x;
    syy += w * y * y;
    sy += w * y;
    sw += w;
    sxu += w * x * u;
    syu += w * y * u;
    su += w * u;
    sxv += w * x * v;
    syv += w * y * v;
    sv += w * v;
  }

  const A = [
    [sxx, sxy, sx],
    [sxy, syy, sy],
    [sx, sy, sw]
  ];
  const rx = solve3x3(A, [sxu, syu, su]);
  const ry = solve3x3(A, [sxv, syv, sv]);
  if (!rx || !ry) return null;
  const m = { a: rx[0], c: rx[1], tx: rx[2], b: ry[0], d: ry[1], ty: ry[2] };
  const det = m.a * m.d - m.b * m.c;
  if (!Number.isFinite(det) || det <= 1e-12) return null;
  const dec = decomposeAffine(m);
  return { ...m, scale: Math.sqrt(det), scaleX: dec.scaleX, scaleY: dec.scaleY, rotDeg: dec.rotDeg, skewDeg: dec.skewDeg };
}

function calcErrors(pairs, m) {
  return pairs.map((p) => {
    const mapped = transformPoint(p.src.x, p.src.y, m);
    return Math.hypot(mapped.x - p.dst.x, mapped.y - p.dst.y);
  });
}

function calcRms(errs) {
  if (!errs.length) return Infinity;
  return Math.sqrt(errs.reduce((s, e) => s + e * e, 0) / errs.length);
}

function medianVal(vals) {
  if (!vals.length) return 0;
  const s = [...vals].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

function refineWithHuberIRLS(pairs, baseWeights, fitFn, initModel, rounds = 4) {
  let model = initModel;
  for (let r = 0; r < rounds; r++) {
    const errs = calcErrors(pairs, model);
    const med = medianVal(errs) || 12;
    const delta = Math.max(8, med * 1.3);
    const w = errs.map((e, i) => (baseWeights[i] ?? 1) * (e <= delta ? 1 : delta / e));
    const next = fitFn(pairs, w);
    if (!next) break;
    model = next;
  }
  return model;
}

function spreadSubset(pairs, maxCount = 32) {
  if (pairs.length <= maxCount) return pairs;
  const out = [];
  const step = pairs.length / maxCount;
  for (let i = 0; i < maxCount; i++) {
    out.push(pairs[Math.floor(i * step)]);
  }
  return out;
}

function runSimilarityRansac(pairs, { maxTol, maxRotDeg, minScale, maxScale }) {
  const sample = spreadSubset(pairs, 32);
  let best = null;
  for (let i = 0; i < sample.length; i++) {
    for (let j = i + 1; j < sample.length; j++) {
      const p0 = sample[i];
      const p1 = sample[j];
      if (p0.name && p0.name === p1.name) continue;
      const model = fitTwoPointSimilarity(p0.src, p1.src, p0.dst, p1.dst);
      if (!model) continue;
      if (Math.abs(model.rotDeg) > maxRotDeg) continue;
      if (model.scale < minScale || model.scale > maxScale) continue;

      const inliers = [];
      let sumSq = 0;
      for (const p of pairs) {
        const mapped = transformPoint(p.src.x, p.src.y, model);
        const err = Math.hypot(mapped.x - p.dst.x, mapped.y - p.dst.y);
        if (err <= maxTol) {
          inliers.push(p);
          sumSq += err * err;
        }
      }
      if (inliers.length < 2) continue;
      const rms = Math.sqrt(sumSq / inliers.length);
      if (
        !best ||
        inliers.length > best.inliers.length ||
        (inliers.length === best.inliers.length && rms < best.rms)
      ) {
        best = { inliers, rms };
      }
    }
  }
  return best;
}

/**
 * Estima la mejor transformación (Similitud o Afín 6-DOF con Huber IRLS) mediante RANSAC.
 * Da prioridad a ciudades puntuales (weight >= 1) y solo recurre a etiquetas amplias si hacen falta.
 */
export function estimateBestTransform(
  pairs,
  { maxTol = 45, maxRotDeg = 35, minScale = 1e-6, maxScale = 1e9, allowAffine = true } = {}
) {
  if (!Array.isArray(pairs) || pairs.length < 2) return null;

  const pointPairs = pairs.filter((p) => (p.weight ?? 1) >= 0.9);
  const ransacOpts = { maxTol, maxRotDeg, minScale, maxScale };

  let best = null;
  if (pointPairs.length >= 3) {
    const ptBest = runSimilarityRansac(pointPairs, ransacOpts);
    if (ptBest && ptBest.inliers.length >= 3) {
      best = ptBest;
    }
  }
  if (!best) {
    best = runSimilarityRansac(pairs, ransacOpts);
  }
  if (!best) return null;

  // Ampliar inliers con el conjunto completo usando el modelo ajustado a los puntos iniciales
  const seedWeights = best.inliers.map((p) => p.weight ?? 1);
  const seedSim = fitWeightedSimilarity(best.inliers, seedWeights);
  if (!seedSim) return null;

  const allErrs = calcErrors(pairs, seedSim);
  const expandTol = Math.max(maxTol * 1.15, maxTol);
  const expanded = pairs.filter((_, i) => allErrs[i] <= expandTol);
  const finalInliers = expanded.length >= 2 ? expanded : best.inliers;
  const baseWeights = finalInliers.map((p) => p.weight ?? 1);

  const simRefined = refineWithHuberIRLS(finalInliers, baseWeights, fitWeightedSimilarity, seedSim, 4);
  if (
    !simRefined ||
    Math.abs(simRefined.rotDeg) > maxRotDeg ||
    simRefined.scale < minScale ||
    simRefined.scale > maxScale
  ) {
    return null;
  }

  const simRms = calcRms(calcErrors(finalInliers, simRefined));
  let chosen = { ...simRefined, kind: 'similarity', rmsError: simRms };

  if (allowAffine && finalInliers.length >= 4) {
    const affInit = fitWeightedAffine(finalInliers, baseWeights);
    if (affInit) {
      const affRefined = refineWithHuberIRLS(finalInliers, baseWeights, fitWeightedAffine, affInit, 4);
      if (affRefined) {
        const aspect = affRefined.scaleX / Math.max(1e-9, affRefined.scaleY);
        const affValid =
          aspect >= 0.65 &&
          aspect <= 1.55 &&
          Math.abs(affRefined.skewDeg) <= 18 &&
          Math.abs(affRefined.rotDeg) <= 30 &&
          affRefined.scale >= minScale &&
          affRefined.scale <= maxScale;
        if (affValid) {
          const affRms = calcRms(calcErrors(finalInliers, affRefined));
          if (affRms <= simRms * 1.02) {
            chosen = { ...affRefined, kind: 'affine', rmsError: affRms };
          }
        }
      }
    }
  }

  const matchedNames = [...new Set(finalInliers.map((p) => p.name).filter(Boolean))];
  return {
    ...chosen,
    inlierCount: finalInliers.length,
    matchedNames
  };
}

export function estimateSimilarityTransform(pairs, options = {}) {
  return estimateBestTransform(pairs, { ...options, allowAffine: false });
}

function buildCandidatePlaceMap(mapObj, targetW, targetH) {
  const sx = targetW / Math.max(1, Number(mapObj?.refW) || targetW);
  const sy = targetH / Math.max(1, Number(mapObj?.refH) || targetH);
  const grouped = new Map();

  for (const item of mapObj?.data || []) {
    if (!item?.t || !Array.isArray(item.c) || item.c.length < 3) continue;
    const rawBox = calcularCentroideYBounds(item.c);
    const box = {
      w: rawBox.w * sx,
      h: rawBox.h * sy,
      cx: rawBox.cx * sx,
      cy: rawBox.cy * sy
    };
    const broad = isBroadFeature(item.t, box, targetW, targetH);
    const keys = extractLabelCandidates(item.t);
    for (const key of keys) {
      if (!grouped.has(key)) grouped.set(key, []);
      grouped.get(key).push({
        name: String(item.t).trim(),
        x: box.cx,
        y: box.cy,
        broad
      });
    }
  }
  return grouped;
}

/**
 * Auto-alinea un segundo mapa del Atlas (overlay) sobre el mapa base usando lugares compartidos,
 * alias entre paréntesis, sinónimos y ajuste Afín 6-DOF con Huber IRLS.
 */
export function autoAlignTwoMaps(baseMap, overlayMap, baseW, baseH, overW, overH) {
  const basePlaces = buildCandidatePlaceMap(baseMap, baseW, baseH);
  const overPlaces = buildCandidatePlaceMap(overlayMap, overW, overH);

  const pairs = [];
  const usedPairs = new Set();

  for (const [bKey, bList] of basePlaces.entries()) {
    if (bList.length > 2) continue;
    const candidateKeys = [bKey, ...obtenerSinonimos(bKey)];
    for (const cKey of candidateKeys) {
      const oList = overPlaces.get(cKey);
      if (!oList || oList.length > 2) continue;
      for (const bPt of bList) {
        for (const oPt of oList) {
          const sig = `${Math.round(bPt.x)}:${Math.round(bPt.y)}|${Math.round(oPt.x)}:${Math.round(oPt.y)}`;
          if (usedPairs.has(sig)) continue;
          usedPairs.add(sig);
          pairs.push({
            name: bPt.name,
            src: { x: oPt.x, y: oPt.y },
            dst: { x: bPt.x, y: bPt.y },
            weight: bPt.broad || oPt.broad ? 0.25 : 1
          });
        }
      }
      break;
    }
  }

  const maxTol = Math.max(32, Math.max(baseW, baseH) * 0.042);
  const fit = estimateBestTransform(pairs, {
    maxTol,
    maxRotDeg: 30,
    minScale: 0.1,
    maxScale: 10,
    allowAffine: true
  });
  if (!fit) {
    return { ok: false, reason: 'No se encontraron suficientes lugares en común para auto-alinear.' };
  }
  return {
    ok: true,
    transform: { a: fit.a, b: fit.b, c: fit.c, d: fit.d, tx: fit.tx, ty: fit.ty },
    ...fit
  };
}

function buildGridFromMercatorBox(minX, minY, maxX, maxY, baseW, baseH, mercToBaseTransform) {
  const m = normalizeTransform(mercToBaseTransform);
  const clampedMinX = Math.max(0, Math.min(0.9999, minX));
  const clampedMaxX = Math.max(clampedMinX + 1e-6, Math.min(0.9999, maxX));
  const clampedMinY = Math.max(0.01, Math.min(0.99, minY));
  const clampedMaxY = Math.max(clampedMinY + 1e-6, Math.min(0.99, maxY));

  let zoom = 5;
  let minTileX = 0;
  let maxTileX = 0;
  let minTileY = 0;
  let maxTileY = 0;

  for (let z = 11; z >= 4; z--) {
    const n = 1 << z;
    const x0 = Math.max(0, Math.floor(clampedMinX * n));
    const x1 = Math.min(n - 1, Math.floor(clampedMaxX * n));
    const y0 = Math.max(0, Math.floor(clampedMinY * n));
    const y1 = Math.min(n - 1, Math.floor(clampedMaxY * n));
    const count = (x1 - x0 + 1) * (y1 - y0 + 1);
    if (count <= 36 || z === 4) {
      zoom = z;
      minTileX = x0;
      maxTileX = x1;
      minTileY = y0;
      maxTileY = y1;
      break;
    }
  }

  const n = 1 << zoom;
  const tileDrawSize = 256;
  const cols = maxTileX - minTileX + 1;
  const rows = maxTileY - minTileY + 1;
  const canvasW = cols * tileDrawSize;
  const canvasH = rows * tileDrawSize;
  const worldPx = n * tileDrawSize;
  const originPxX = minTileX * tileDrawSize;
  const originPxY = minTileY * tileDrawSize;

  // Mapeo afín exacto: tileCanvas(cx, cy) -> mercator((cx + originPxX) / worldPx, (cy + originPxY) / worldPx) -> base
  const p0 = transformPoint(originPxX / worldPx, originPxY / worldPx, m);
  const transform = {
    a: m.a / worldPx,
    b: m.b / worldPx,
    c: m.c / worldPx,
    d: m.d / worldPx,
    tx: p0.x,
    ty: p0.y
  };

  return {
    grid: { zoom, minTileX, maxTileX, minTileY, maxTileY, cols, rows, tileDrawSize, canvasW, canvasH },
    transform
  };
}

/**
 * Auto-alinea un mapa moderno real (Web Mercator) sobre el mapa antiguo usando el diccionario bíblico
 * y ajuste Afín 6-DOF con Huber IRLS.
 */
export function autoAlignModernMap(baseMap, baseW, baseH) {
  const sx = baseW / Math.max(1, Number(baseMap?.refW) || baseW);
  const sy = baseH / Math.max(1, Number(baseMap?.refH) || baseH);
  const pairs = [];
  const usedKeys = new Set();

  for (const item of baseMap?.data || []) {
    if (!item?.t || !Array.isArray(item.c) || item.c.length < 3) continue;
    const rawBox = calcularCentroideYBounds(item.c);
    const box = {
      w: rawBox.w * sx,
      h: rawBox.h * sy,
      cx: rawBox.cx * sx,
      cy: rawBox.cy * sy
    };
    const candidates = extractLabelCandidates(item.t);
    let entry = null;
    for (const key of candidates) {
      if (GAZETTEER_LOOKUP.has(key)) {
        entry = GAZETTEER_LOOKUP.get(key);
        break;
      }
      for (const syn of obtenerSinonimos(key)) {
        if (GAZETTEER_LOOKUP.has(syn)) {
          entry = GAZETTEER_LOOKUP.get(syn);
          break;
        }
      }
      if (entry) break;
    }
    if (!entry) continue;

    const dedupeKey = `${entry.name}@${Math.round(rawBox.cx / 40)}`;
    if (usedKeys.has(dedupeKey)) continue;
    usedKeys.add(dedupeKey);

    const broad = isBroadFeature(entry.name, box, baseW, baseH) || isBroadFeature(item.t, box, baseW, baseH);
    const m = latLonToMercator(entry.lat, entry.lon);
    pairs.push({
      name: entry.name,
      src: { x: m.x, y: m.y },
      dst: { x: box.cx, y: box.cy },
      weight: broad ? 0.25 : 1
    });
  }

  const maxTol = Math.max(32, Math.max(baseW, baseH) * 0.042);
  const fit = estimateBestTransform(pairs, {
    maxTol,
    maxRotDeg: 28,
    minScale: 500,
    maxScale: 20_000_000,
    allowAffine: true
  });
  if (!fit) {
    return {
      ok: false,
      reason: 'No se reconocieron suficientes lugares conocidos en este mapa. Elige una región o usa 📍 2 pts / 📐 3 pts.'
    };
  }

  const corners = [
    inverseTransformPoint(0, 0, fit),
    inverseTransformPoint(baseW, 0, fit),
    inverseTransformPoint(baseW, baseH, fit),
    inverseTransformPoint(0, baseH, fit)
  ];
  let minX = Math.min(...corners.map((c) => c.x));
  let maxX = Math.max(...corners.map((c) => c.x));
  let minY = Math.min(...corners.map((c) => c.y));
  let maxY = Math.max(...corners.map((c) => c.y));
  const padX = (maxX - minX) * 0.1;
  const padY = (maxY - minY) * 0.1;
  minX -= padX;
  maxX += padX;
  minY -= padY;
  maxY += padY;

  const { grid, transform } = buildGridFromMercatorBox(minX, minY, maxX, maxY, baseW, baseH, fit);
  return {
    ok: true,
    grid,
    transform,
    kind: fit.kind,
    inlierCount: fit.inlierCount,
    matchedNames: fit.matchedNames,
    rmsError: fit.rmsError,
    rotDeg: fit.rotDeg,
    scaleX: fit.scaleX,
    scaleY: fit.scaleY,
    skewDeg: fit.skewDeg
  };
}

/**
 * Construye una cuadrícula de mapa moderno para un preset regional (ej. Tierra Prometida)
 * ajustada y centrada sobre el mapa base.
 */
export function buildRegionalModernGrid(regionKey, baseW, baseH) {
  const preset = REGION_PRESETS[regionKey] || REGION_PRESETS['tierra-prometida'];
  const tl = latLonToMercator(preset.maxLat, preset.minLon);
  const br = latLonToMercator(preset.minLat, preset.maxLon);
  const boxW = Math.max(1e-6, br.x - tl.x);
  const boxH = Math.max(1e-6, br.y - tl.y);
  const scale = Math.min(baseW / boxW, baseH / boxH);
  const cx = (tl.x + br.x) / 2;
  const cy = (tl.y + br.y) / 2;
  const mercToBase = composeAffine({
    scaleX: scale,
    scaleY: scale,
    rotDeg: 0,
    tx: baseW / 2 - cx * scale,
    ty: baseH / 2 - cy * scale
  });
  return buildGridFromMercatorBox(tl.x, tl.y, br.x, br.y, baseW, baseH, mercToBase);
}

const tileCache = new Map();

function loadTileImage(url) {
  if (tileCache.has(url)) return tileCache.get(url);
  const promise = new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => {
      tileCache.delete(url);
      reject(new Error(`Tile failed: ${url}`));
    };
    img.src = url;
  });
  tileCache.set(url, promise);
  return promise;
}

function getTileUrls(z, x, y, styleKey) {
  const sub = ['a', 'b', 'c', 'd'][Math.abs(x + y) % 4];
  const osm = `https://tile.openstreetmap.org/${z}/${x}/${y}.png`;
  if (styleKey === 'osm') return [osm];
  if (styleKey === 'positron') {
    return [
      `https://${sub}.basemaps.cartocdn.com/light_all/${z}/${x}/${y}@2x.png`,
      osm
    ];
  }
  return [
    `https://${sub}.basemaps.cartocdn.com/rastertiles/voyager/${z}/${x}/${y}@2x.png`,
    osm
  ];
}

export async function renderModernTilesToCanvas(canvas, grid, styleKey = 'voyager', isStale = () => false) {
  const dpr = 2; // 512px reales por baldosa de 256px lógicos -> ciudades muy nítidas al hacer zoom
  const size = grid.tileDrawSize;
  canvas.width = grid.canvasW * dpr;
  canvas.height = grid.canvasH * dpr;
  canvas.style.width = `${grid.canvasW}px`;
  canvas.style.height = `${grid.canvasH}px`;

  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#e8edf2';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  let loaded = 0;
  let failed = 0;
  const tasks = [];

  for (let ty = grid.minTileY; ty <= grid.maxTileY; ty++) {
    for (let tx = grid.minTileX; tx <= grid.maxTileX; tx++) {
      tasks.push(
        (async () => {
          const urls = getTileUrls(grid.zoom, tx, ty, styleKey);
          for (const url of urls) {
            try {
              const img = await loadTileImage(url);
              if (isStale()) return;
              ctx.drawImage(
                img,
                (tx - grid.minTileX) * size * dpr,
                (ty - grid.minTileY) * size * dpr,
                size * dpr,
                size * dpr
              );
              loaded++;
              return;
            } catch {
              // probar fallback
            }
          }
          failed++;
        })()
      );
    }
  }

  await Promise.all(tasks);
  return { loaded, failed };
}

function alignStorageKey(baseId, overlayKey) {
  return `atlas_overlay_align_v1::${baseId}::${overlayKey}`;
}

export function loadSavedOverlayAlignment(baseId, overlayKey) {
  try {
    const raw = localStorage.getItem(alignStorageKey(baseId, overlayKey));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed) return null;
    const hasAffine = Number.isFinite(parsed.a) && Number.isFinite(parsed.d);
    if (!hasAffine && !Number.isFinite(parsed.scale)) return null;
    return { ...parsed, ...normalizeTransform(parsed) };
  } catch {
    return null;
  }
}

export function saveOverlayAlignment(baseId, overlayKey, payload) {
  try {
    localStorage.setItem(alignStorageKey(baseId, overlayKey), JSON.stringify(payload));
  } catch {
    // ignorar si localStorage está lleno o bloqueado
  }
}

export function clearOverlayAlignment(baseId, overlayKey) {
  try {
    localStorage.removeItem(alignStorageKey(baseId, overlayKey));
  } catch {
    // ignorar
  }
}
