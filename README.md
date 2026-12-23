# Atlas Bíblico

Aplicación web privada para buscar lugares en mapas bíblicos, editar etiquetas vectoriales y escanear mapas nuevos con OCR + visión asistida temporal en memoria.

## Arquitectura de privacidad y almacenamiento (Opción A)

- **Cero imágenes en la nube:** ninguna imagen de mapa se guarda en GitHub, Cloudflare ni Firestore.
- **Imágenes locales en el dispositivo:** cada mapa se almacena únicamente en **IndexedDB** dentro del navegador del usuario (`src/localImages.js`), en su calidad original y sin consumir cuotas en la nube.
- **Solo coordenadas sincronizadas:** en Firestore (`atlas-biblico-db`, colección `maps`) se guardan únicamente títulos, categorías, sugerencias de nombre de archivo y polígonos/coordenadas JSON (~10 KB por mapa).
- **Reglas estrictas:** la colección heredada `map_images` está bloqueada para creación/actualización (`allow create, update: if false;`) y solo permite lectura/eliminación al propietario (`arenreve@gmail.com`) para migrar automáticamente imágenes previas al navegador y borrarlas de la nube.
- **Escaneo temporal en memoria:** al escanear o re-escanear un mapa, se envía una copia temporal a `/api/scan-refine` y `/api/scan-refine-crops` para detectar nombres y coordenadas, y se descarta al instante sin almacenarse.

## Funciones principales

- **Buscador y Atlas interactivo (`src/viewer.js`)**: filtro exacto por sugerencia o búsqueda general por subcadena, sinónimos bíblicos, tolerancia a errores, zoom/pan/pellizco, auto-enfoque al centroide y navegación entre coincidencias.
- **Editor Vectorial Unificado (`src/editor.js`)**: selección cíclica, mano/pan, rectángulos y polígonos, rotación, conversión rectángulo ↔ polígono, vértices y puntos medios, mover toda la capa, escala global, deshacer/rehacer (50 pasos), bandeja de pendientes y exportación/importación de `datos.js`.
- **Escáner inteligente (`src/scanner.js`)**: OCR en el navegador (`tesseract.js` en español) + refinamiento temporal con Gemma 4 Vision Grounding + segunda pasada por recortes ampliados. Guarda el archivo original en IndexedDB y solo las coordenadas en Firestore.
- **Gestor de imágenes locales (`src/localImages.js`)**: vinculación masiva por carpeta, múltiples archivos o arrastrar/soltar con emparejamiento automático por nombre de archivo, descarga de copia local y resumen de almacenamiento.

## Desarrollo

```bash
npm install
npm run dev
npm run build
npm run lint:rules
```

## Estructura

- `index.html`, `src/styles.css`, `src/main.js` — Shell, autenticación y botón de gestión de imágenes locales.
- `src/localImages.js` — Almacenamiento IndexedDB, emparejador de nombres y modal gestor.
- `src/search.js` — Motor de búsqueda con filtro exacto, normalización, sinónimos y Levenshtein.
- `src/viewer.js` — Visor interactivo.
- `src/editor.js` — Editor vectorial unificado.
- `src/scanner.js` — Escáner OCR + visión temporal integrado.
- `src/firebase.js` — Cliente Firebase Auth + Firestore (solo metadatos/coordenadas + migración automática desde `map_images` heredado).
- `src/worker.js` — Cloudflare Worker (frontend estático, `/api/health`, `/api/scan-refine`, `/api/scan-refine-crops`; sin `/maps/*`).
- `public/data/seed-maps.json` — Metadatos y coordenadas limpias de los 10 mapas base (sin imágenes).
- `firebase-blueprint.json`, `firestore.rules` — Modelo y reglas de seguridad.
