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
  { name: 'Afec', aliases: ['antipatris'], lat: 32.106, lon: 34.929 },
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
  { name: 'Qir-haresete', aliases: ['quir hareset', 'qir hareset'], lat: 31.181, lon: 35.704 },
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

export function transformPoint(x, y, t) {
  const rad = ((Number(t.rotDeg) || 0) * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const s = Number(t.scale) || 1;
  return {
    x: s * (cos * x - sin * y) + (Number(t.tx) || 0),
    y: s * (sin * x + cos * y) + (Number(t.ty) || 0)
  };
}

export function inverseTransformPoint(bx, by, t) {
  const rad = ((Number(t.rotDeg) || 0) * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const s = Math.max(1e-12, Number(t.scale) || 1);
  const dx = (bx - (Number(t.tx) || 0)) / s;
  const dy = (by - (Number(t.ty) || 0)) / s;
  return {
    x: cos * dx + sin * dy,
    y: -sin * dx + cos * dy
  };
}

/**
 * Ajusta escala y rotación manteniendo inmóvil un punto pivote en coordenadas del mapa base.
 */
export function pivotTransform(t, basePivotX, basePivotY, nextScale, nextRotDeg) {
  const srcPivot = inverseTransformPoint(basePivotX, basePivotY, t);
  const next = {
    scale: nextScale,
    rotDeg: nextRotDeg,
    tx: 0,
    ty: 0
  };
  const moved = transformPoint(srcPivot.x, srcPivot.y, next);
  return {
    scale: nextScale,
    rotDeg: nextRotDeg,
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
  return { tx, ty, scale, rotDeg };
}

function fitLeastSquaresSimilarity(pairs) {
  const n = pairs.length;
  if (n < 2) return null;
  let msx = 0;
  let msy = 0;
  let mdx = 0;
  let mdy = 0;
  for (const p of pairs) {
    msx += p.src.x;
    msy += p.src.y;
    mdx += p.dst.x;
    mdy += p.dst.y;
  }
  msx /= n;
  msy /= n;
  mdx /= n;
  mdy /= n;

  let numA = 0;
  let numB = 0;
  let den = 0;
  for (const p of pairs) {
    const sx = p.src.x - msx;
    const sy = p.src.y - msy;
    const dx = p.dst.x - mdx;
    const dy = p.dst.y - mdy;
    numA += sx * dx + sy * dy;
    numB += sx * dy - sy * dx;
    den += sx * sx + sy * sy;
  }
  if (den < 1e-12) return null;
  const a = numA / den;
  const b = numB / den;
  const scale = Math.hypot(a, b);
  if (scale < 1e-9 || !Number.isFinite(scale)) return null;
  const rotDeg = (Math.atan2(b, a) * 180) / Math.PI;
  const tx = mdx - (a * msx - b * msy);
  const ty = mdy - (b * msx + a * msy);
  return { tx, ty, scale, rotDeg };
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

/**
 * RANSAC determinista de similitud 2D (descarta ubicaciones ambiguas u outliers).
 */
export function estimateSimilarityTransform(
  pairs,
  { maxTol = 45, maxRotDeg = 35, minScale = 1e-6, maxScale = 1e9 } = {}
) {
  if (!Array.isArray(pairs) || pairs.length < 2) return null;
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

  if (!best) return null;
  const refined = fitLeastSquaresSimilarity(best.inliers);
  if (!refined) return null;
  if (Math.abs(refined.rotDeg) > maxRotDeg || refined.scale < minScale || refined.scale > maxScale) {
    return null;
  }

  let finalSumSq = 0;
  for (const p of best.inliers) {
    const mapped = transformPoint(p.src.x, p.src.y, refined);
    const err = Math.hypot(mapped.x - p.dst.x, mapped.y - p.dst.y);
    finalSumSq += err * err;
  }
  const rmsError = Math.sqrt(finalSumSq / best.inliers.length);
  const matchedNames = [...new Set(best.inliers.map((p) => p.name).filter(Boolean))];
  return {
    ...refined,
    inlierCount: best.inliers.length,
    matchedNames,
    rmsError
  };
}

function buildUniquePlaceMap(mapObj, targetW, targetH) {
  const sx = targetW / Math.max(1, Number(mapObj?.refW) || targetW);
  const sy = targetH / Math.max(1, Number(mapObj?.refH) || targetH);
  const grouped = new Map();
  for (const item of mapObj?.data || []) {
    const key = normalizar(item?.t || '');
    if (!key || key.length < 2 || !Array.isArray(item.c) || item.c.length < 3) continue;
    const b = calcularCentroideYBounds(item.c);
    if (!grouped.has(key)) grouped.set(key, []);
    grouped.get(key).push({
      name: String(item.t).trim(),
      x: b.cx * sx,
      y: b.cy * sy
    });
  }
  return grouped;
}

/**
 * Auto-alinea un segundo mapa del Atlas (overlay) sobre el mapa base usando lugares compartidos y sinónimos.
 */
export function autoAlignTwoMaps(baseMap, overlayMap, baseW, baseH, overW, overH) {
  const basePlaces = buildUniquePlaceMap(baseMap, baseW, baseH);
  const overPlaces = buildUniquePlaceMap(overlayMap, overW, overH);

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
            dst: { x: bPt.x, y: bPt.y }
          });
        }
      }
      break;
    }
  }

  const maxTol = Math.max(40, Math.max(baseW, baseH) * 0.055);
  const fit = estimateSimilarityTransform(pairs, {
    maxTol,
    maxRotDeg: 30,
    minScale: 0.1,
    maxScale: 10
  });
  if (!fit) {
    return { ok: false, reason: 'No se encontraron suficientes lugares en común para auto-alinear.' };
  }
  return { ok: true, transform: { tx: fit.tx, ty: fit.ty, scale: fit.scale, rotDeg: fit.rotDeg }, ...fit };
}

function buildGridFromMercatorBox(minX, minY, maxX, maxY, baseW, baseH, mercToBaseTransform) {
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

  // Mapeo: tileCanvas(cx, cy) -> mercator((cx + originPxX) / worldPx, (cy + originPxY) / worldPx) -> base
  const p0 = transformPoint(originPxX / worldPx, originPxY / worldPx, mercToBaseTransform);
  const scale = mercToBaseTransform.scale / worldPx;
  const transform = {
    tx: p0.x,
    ty: p0.y,
    scale,
    rotDeg: mercToBaseTransform.rotDeg
  };

  return {
    grid: { zoom, minTileX, maxTileX, minTileY, maxTileY, cols, rows, tileDrawSize, canvasW, canvasH },
    transform
  };
}

/**
 * Auto-alinea un mapa moderno real (Web Mercator) sobre el mapa antiguo usando el diccionario bíblico.
 */
export function autoAlignModernMap(baseMap, baseW, baseH) {
  const sx = baseW / Math.max(1, Number(baseMap?.refW) || baseW);
  const sy = baseH / Math.max(1, Number(baseMap?.refH) || baseH);
  const pairs = [];
  const usedNames = new Set();

  for (const item of baseMap?.data || []) {
    const key = normalizar(item?.t || '');
    if (!key || !Array.isArray(item.c) || item.c.length < 3) continue;
    let entry = GAZETTEER_LOOKUP.get(key);
    if (!entry) {
      for (const syn of obtenerSinonimos(key)) {
        if (GAZETTEER_LOOKUP.has(syn)) {
          entry = GAZETTEER_LOOKUP.get(syn);
          break;
        }
      }
    }
    if (!entry) continue;
    const dedupeKey = `${entry.name}@${Math.round(calcularCentroideYBounds(item.c).cx / 40)}`;
    if (usedNames.has(dedupeKey)) continue;
    usedNames.add(dedupeKey);

    const b = calcularCentroideYBounds(item.c);
    const m = latLonToMercator(entry.lat, entry.lon);
    pairs.push({
      name: entry.name,
      src: { x: m.x, y: m.y },
      dst: { x: b.cx * sx, y: b.cy * sy }
    });
  }

  const maxTol = Math.max(45, Math.max(baseW, baseH) * 0.055);
  const fit = estimateSimilarityTransform(pairs, {
    maxTol,
    maxRotDeg: 28,
    minScale: 500,
    maxScale: 20_000_000
  });
  if (!fit) {
    return {
      ok: false,
      reason: 'No se reconocieron suficientes lugares conocidos en este mapa. Elige una región o usa Calibrar 2 pts.'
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
    inlierCount: fit.inlierCount,
    matchedNames: fit.matchedNames,
    rmsError: fit.rmsError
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
  const mercToBase = {
    scale,
    rotDeg: 0,
    tx: baseW / 2 - cx * scale,
    ty: baseH / 2 - cy * scale
  };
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
    if (!parsed || !Number.isFinite(parsed.scale)) return null;
    return parsed;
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
