// Búsqueda bíblica avanzada: normalización, sinónimos, tolerancia a errores y centroides

const SYNONYM_GROUPS = [
  ['mar muerto', 'mar salado', 'salt sea', 'dead sea'],
  ['mar grande', 'mar mediterraneo', 'mediterraneo'],
  ['mar de galilea', 'lago de galilea', 'tiberiades', 'genesaret', 'cineret'],
  ['mar rojo', 'mar de los juncos'],
  ['sinai', 'horeb', 'mte sinai', 'monte sinai'],
  ['jerusalen', 'salem', 'sion', 'ciudad de david'],
  ['hebron', 'quiryat arba', 'kiriat arba', 'macpela'],
  ['betel', 'luz'],
  ['belen', 'efrat', 'efrata'],
  ['dan', 'lais'],
  ['menfis', 'nof'],
  ['qades', 'cades', 'qades barnea', 'cades barnea'],
  ['siria', 'aram'],
  ['bet sean', 'bet san', 'betsean'],
  ['seba', 'jesua'],
  ['samir', 'samaria'],
  ['ibleam', 'gat rimon'],
  ['mizpa', 'mizpe'],
  ['eter', 'token'],
  ['betuel', 'kesil'],
  ['saruhen', 'saaraim', 'silhim'],
  ['bet lebaot', 'bet biri'],
  ['baalat beer', 'baal'],
  ['elat', 'elot'],
  ['berotai', 'cun'],
  ['lo debar', 'debir'],
  ['joqneam', 'joqmeam'],
  ['soco', 'socoh'],
  ['hazar addar', 'addar'],
  ['araba', 'valle del rift', 'rift'],
  ['jordan', 'rio jordan'],
  ['eufrates', 'rio eufrates'],
  ['tigris', 'rio tigris'],
  ['nilo', 'rio nilo'],
  ['meguido', 'megido', 'armagedon'],
  ['beersheba', 'beer seba', 'berseba', 'beerseba'],
  ['jope', 'jafa', 'jaffa'],
  ['galaad', 'gilead'],
  ['filistea', 'filisteos'],
  ['ammon', 'amon'],
  ['negued', 'negueb', 'neguev', 'negeb'],
  ['canan', 'canaan'],
  ['v t', 'valle torrencial', 'arroyo', 'torrente'],
  ['mte', 'monte', 'montana'],
  ['via maris', 'camino del mar'],
  ['camino del rey', 'ruta real'],
  ['mesopotamia', 'padan aram'],
  ['babilonia', 'caldea', 'babel'],
  ['tiro', 'fenicia'],
  ['egipto', 'gosen'],
  ['carmelo', 'mte carmelo', 'monte carmelo'],
  ['hermon', 'mte hermon', 'monte hermon'],
  ['nebo', 'mte nebo', 'monte nebo'],
  ['hor', 'mte hor', 'monte hor'],
  ['tabor', 'mte tabor', 'monte tabor'],
  ['guilboa', 'mte guilboa', 'monte guilboa', 'gilboa'],
  ['ebal', 'mte ebal', 'monte ebal'],
  ['guerizim', 'mte guerizim', 'monte guerizim', 'gerizim'],
  ['seir', 'edom'],
  ['sefa', 'sefela', 'colinas bajas'],
  ['lacon', 'lakis', 'laquis'],
  ['asquelon', 'ascalon', 'ashkelon'],
  ['querit', 'quiryat jearim', 'kiriat jearim'],
  ['hazor', 'jasor'],
  ['siquem', 'shequem'],
  ['jerico', 'jericoh'],
  ['siloh', 'silo'],
  ['esion gueber', 'ezion gueber', 'ezion geber'],
  ['gabaon', 'gibeon'],
  ['guibeah', 'gaba', 'guibea'],
  ['qad', 'qades'],
  ['antioquia de siria', 'antioquia'],
  ['antioquia de pisidia', 'pisidia'],
  ['jardin de eden', 'eden']
];

export function normalizar(texto) {
  if (!texto) return '';
  return texto
    .toString()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[-_–—'"`‘’“”.,:;()\[\]{}!?/\\]+/g, ' ')
    .replace(/\bmt\.?\s*/g, 'monte ')
    .replace(/\bmte\.?\s*/g, 'monte ')
    .replace(/\bv\s*t\s+de\b/g, 'valle torrencial de')
    .replace(/\s+/g, ' ')
    .trim();
}

export function compactar(texto) {
  return normalizar(texto).replace(/\s+/g, '');
}

const SYNONYM_MAP = new Map();
for (const group of SYNONYM_GROUPS) {
  const normGroup = [...new Set(group.map((g) => normalizar(g)).filter(Boolean))];
  for (const term of normGroup) {
    if (!SYNONYM_MAP.has(term)) SYNONYM_MAP.set(term, new Set());
    for (const other of normGroup) {
      if (other !== term) SYNONYM_MAP.get(term).add(other);
    }
  }
}

export function obtenerSinonimos(textoNormalizado) {
  const out = new Set();
  if (!textoNormalizado) return out;
  const direct = SYNONYM_MAP.get(textoNormalizado);
  if (direct) direct.forEach((s) => out.add(s));

  for (const [key, syns] of SYNONYM_MAP.entries()) {
    if (key.length >= 4 && textoNormalizado.includes(key)) {
      syns.forEach((s) => out.add(s));
    }
  }
  return out;
}

export function levenshteinBounded(a, b, maxDist) {
  if (Math.abs(a.length - b.length) > maxDist) return maxDist + 1;
  if (a === b) return 0;
  const lenA = a.length;
  const lenB = b.length;
  let prev = new Array(lenB + 1);
  let curr = new Array(lenB + 1);
  for (let j = 0; j <= lenB; j++) prev[j] = j;

  for (let i = 1; i <= lenA; i++) {
    curr[0] = i;
    let rowMin = curr[0];
    const ca = a.charCodeAt(i - 1);
    for (let j = 1; j <= lenB; j++) {
      const cost = ca === b.charCodeAt(j - 1) ? 0 : 1;
      const val = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
      curr[j] = val;
      if (val < rowMin) rowMin = val;
    }
    if (rowMin > maxDist) return maxDist + 1;
    const tmp = prev;
    prev = curr;
    curr = tmp;
  }
  return prev[lenB];
}

export function evaluarCoincidencia(labelText, queryRaw) {
  const q = normalizar(queryRaw);
  const qComp = compactar(queryRaw);
  if (q.length < 1) return null;

  const t = normalizar(labelText);
  const tComp = compactar(labelText);
  if (!t) return null;

  // 1. Exacto
  if (t === q || tComp === qComp) {
    return { score: 100, kind: 'exacto', matchedVia: null };
  }

  // 2. Prefijo exacto de nombre o palabra
  const words = t.split(' ');
  if (t.startsWith(q) || tComp.startsWith(qComp)) {
    return { score: 90, kind: 'prefijo', matchedVia: null };
  }
  if (words.some((w) => w.startsWith(q))) {
    return { score: 85, kind: 'prefijo', matchedVia: null };
  }

  // 3. Subcadena
  if (q.length >= 2 && (t.includes(q) || tComp.includes(qComp))) {
    return { score: 75, kind: 'contiene', matchedVia: null };
  }

  // 4. Sinónimo bíblico
  const qSyns = obtenerSinonimos(q);
  if (qSyns.size > 0) {
    for (const syn of qSyns) {
      const synComp = syn.replace(/\s+/g, '');
      if (t === syn || tComp === synComp) {
        return { score: 70, kind: 'sinonimo', matchedVia: syn };
      }
      if (t.includes(syn) || (synComp.length >= 4 && tComp.includes(synComp))) {
        return { score: 65, kind: 'sinonimo', matchedVia: syn };
      }
    }
  }

  // 5. Tolerancia a errores (fuzzy)
  const maxDist = qComp.length >= 7 ? 2 : qComp.length >= 4 ? 1 : 0;
  if (maxDist > 0) {
    const candidates = [tComp, ...words.filter((w) => w.length >= 4)];
    for (const cand of candidates) {
      const d = levenshteinBounded(qComp, cand, maxDist);
      if (d <= maxDist) {
        return { score: d === 1 ? 55 : 45, kind: 'aproximado', matchedVia: null };
      }
    }
  }

  return null;
}

export function buscarEnMapas(maps, query, { exact = false } = {}) {
  const q = String(query ?? '').trim();
  if (!exact && q.length < 2) return [];
  if (exact && q.length < 1) return [];

  const qNorm = exact ? normalizar(q) : '';
  if (exact && !qNorm) return [];

  const results = [];
  for (const map of maps) {
    const matches = [];
    for (let i = 0; i < (map.data || []).length; i++) {
      const item = map.data[i];
      if (exact) {
        if (normalizar(item.t) === qNorm) {
          matches.push({
            ...item,
            index: i,
            score: 100,
            kind: 'exacto',
            matchedVia: null
          });
        }
      } else {
        const ev = evaluarCoincidencia(item.t, q);
        if (ev) {
          matches.push({
            ...item,
            index: i,
            score: ev.score,
            kind: ev.kind,
            matchedVia: ev.matchedVia
          });
        }
      }
    }
    if (matches.length > 0) {
      matches.sort((a, b) => b.score - a.score || a.t.localeCompare(b.t, 'es'));
      results.push({
        map,
        matches,
        topScore: matches[0].score
      });
    }
  }

  results.sort((a, b) => b.topScore - a.topScore || b.matches.length - a.matches.length);
  return results;
}

export function obtenerSugerencias(maps, query, limit = 10) {
  const q = normalizar(query);
  if (q.length < 1) return [];

  const byKey = new Map();
  for (const map of maps) {
    for (const item of map.data || []) {
      const ev = evaluarCoincidencia(item.t, query);
      if (!ev) continue;
      const key = normalizar(item.t);
      const existing = byKey.get(key);
      if (existing) {
        existing.mapIds.add(map.id);
        if (ev.score > existing.score) {
          existing.score = ev.score;
          existing.kind = ev.kind;
          existing.matchedVia = ev.matchedVia;
        }
      } else {
        byKey.set(key, {
          text: item.t,
          score: ev.score,
          kind: ev.kind,
          matchedVia: ev.matchedVia,
          mapIds: new Set([map.id])
        });
      }
    }
  }

  return [...byKey.values()]
    .map((entry) => ({
      text: entry.text,
      score: entry.score,
      kind: entry.kind,
      matchedVia: entry.matchedVia,
      mapCount: entry.mapIds.size
    }))
    .sort((a, b) => b.score - a.score || b.mapCount - a.mapCount || a.text.localeCompare(b.text, 'es'))
    .slice(0, limit);
}

export function calcularCentroideYBounds(points) {
  if (!points || points.length === 0) {
    return { cx: 0, cy: 0, minX: 0, maxX: 0, minY: 0, maxY: 0, w: 0, h: 0 };
  }
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let sx = 0;
  let sy = 0;
  for (const p of points) {
    const x = p[0];
    const y = p[1];
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
    sx += x;
    sy += y;
  }
  return {
    cx: sx / points.length,
    cy: sy / points.length,
    minX,
    maxX,
    minY,
    maxY,
    w: maxX - minX,
    h: maxY - minY
  };
}

export function crearSlug(texto) {
  return (texto || 'mapa')
    .toString()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80) || 'mapa';
}
