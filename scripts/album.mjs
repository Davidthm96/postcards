#!/usr/bin/env node
// ==========================================================================
// POSTCARDS — crea o aggiorna un album
//
//   npm run album -- <cartella-foto> --slug <slug> [opzioni]
//
//   --slug      nome della cartella dell'album (es. lanzarote-2026)   [obbligatorio]
//   --title     titolo della scheda del browser (solo alla creazione dell'album)
//   --place     luogo per l'elenco "Other albums", es. "Lanzarote, Spain"
//   --legacy    vecchio portfolio_data.json da cui prendere i metadati
//               quando le immagini sorgente non hanno EXIF
//   --exif-from cartella degli originali (es. la DCIM della scheda SD, anche con
//               sottocartelle): se le foto della sorgente sono state compresse o
//               esportate senza EXIF, i metadati vengono letti dall'originale con lo
//               stesso nome. Le immagini pubblicate restano quelle della sorgente.
//   --force     rigenera anche le foto già elaborate
//   --prune     rimuove dall'album le foto che non sono più nella cartella
//
// Gli originali restano dove sono (non entrano nel repo). Lo script scrive:
//   albums/<slug>/thumb/<id>.webp    miniature per la griglia
//   albums/<slug>/large/<id>.webp    immagini per la vista Scroll
//   albums/<slug>/photos.json        metadati (EXIF + palette), generato
//   albums.json                      indice degli album (modificabile a mano)
// ==========================================================================

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import exifr from 'exifr';
import { computeHalo } from './halo.mjs';
import { generatePages } from './pages.mjs';

// --- Impostazioni --------------------------------------------------------
const LARGE_EDGE = 1620;   // lato lungo delle immagini in vista Scroll
const THUMB_EDGE = 640;    // lato lungo delle miniature (griglia + copertine)
const LARGE_QUALITY = 82;
const THUMB_QUALITY = 74;
const PALETTE_COLORS = 10;
const CONCURRENCY = 4;
const SOURCE_EXT = new Set(['.jpg', '.jpeg', '.png', '.tif', '.tiff', '.webp', '.heic', '.heif', '.avif']);

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ALBUMS_DIR = path.join(ROOT, 'albums');
const INDEX_FILE = path.join(ROOT, 'albums.json');

// --- CLI -----------------------------------------------------------------
function parseArgs(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('--')) args[key] = true;
      else { args[key] = next; i++; }
    } else args._.push(a);
  }
  return args;
}

const args = parseArgs(process.argv.slice(2));
const sourceDir = args._[0] ? path.resolve(args._[0]) : null;
const slug = typeof args.slug === 'string' ? slugify(args.slug) : null;

if (!sourceDir || !slug) {
  console.log(`
Uso:  npm run album -- <cartella-foto> --slug <slug> [--title "Titolo"] [--place "Luogo"] [--exif-from cartella-originali] [--legacy file.json] [--force] [--prune]

Esempio:
  npm run album -- ~/Pictures/Export/Islanda --slug iceland-2027 --title "Postcards from Iceland" --place "Iceland"
`);
  process.exit(1);
}

// --- Utilità -------------------------------------------------------------
function slugify(s) {
  return String(s).normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '');
}

async function exists(p) { try { await fs.access(p); return true; } catch { return false; } }
async function mtime(p) { try { return (await fs.stat(p)).mtimeMs; } catch { return 0; } }
async function readJSON(p, fallback) {
  try { return JSON.parse(await fs.readFile(p, 'utf8')); } catch (e) {
    if (e.code === 'ENOENT') return fallback;
    throw new Error(`Non riesco a leggere ${path.relative(ROOT, p)}: ${e.message}`);
  }
}

// JSON leggibile ma compatto: gli array "piatti" (es. la palette) stanno su una riga
function pretty(v, ind = '') {
  const flat = x => x === null || typeof x !== 'object';
  if (Array.isArray(v)) {
    if (v.every(e => flat(e) || (Array.isArray(e) && e.every(flat)))) return JSON.stringify(v);
    return '[\n' + v.map(e => ind + '  ' + pretty(e, ind + '  ')).join(',\n') + '\n' + ind + ']';
  }
  if (v && typeof v === 'object') {
    const entries = Object.entries(v).filter(([, x]) => x !== undefined);
    if (!entries.length) return '{}';
    return '{\n' + entries.map(([k, x]) => `${ind}  ${JSON.stringify(k)}: ${pretty(x, ind + '  ')}`).join(',\n') + '\n' + ind + '}';
  }
  return JSON.stringify(v);
}
const writeJSON = (p, data) => fs.writeFile(p, pretty(data) + '\n');

async function pool(items, n, fn) {
  const out = new Array(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) { const k = i++; out[k] = await fn(items[k], k); }
  }));
  return out;
}

// --- Formattazione EXIF --------------------------------------------------
const METERING = { 0: 'Unknown', 1: 'Average', 2: 'Center-weighted', 3: 'Spot', 4: 'Multi-spot', 5: 'Pattern', 6: 'Partial', 255: 'Other' };
const PROGRAM = { 0: 'Not defined', 1: 'Manual', 2: 'Normal', 3: 'Aperture priority', 4: 'Shutter priority', 5: 'Creative', 6: 'Action', 7: 'Portrait', 8: 'Landscape' };

const clean = s => (typeof s === 'string' ? s.replace(/\0/g, '').trim() || undefined : undefined);

// "2026:04:11 19:54:00" -> "2026-04-11T19:54" (ora locale dello scatto, nessun fuso)
function exifDate(s) {
  const m = typeof s === 'string' && s.match(/^(\d{4}):(\d{2}):(\d{2})[ T](\d{2}):(\d{2})/);
  return m ? `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}` : undefined;
}

// "11 April 2026 at 19:54" (vecchio formato) -> "2026-04-11T19:54"
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
function legacyDate(s) {
  const m = typeof s === 'string' && s.match(/^(\d{1,2}) (\w+) (\d{4}) at (\d{2}):(\d{2})/);
  if (!m) return undefined;
  const mo = MONTHS.indexOf(m[2].toLowerCase()) + 1;
  return mo ? `${m[3]}-${String(mo).padStart(2, '0')}-${m[1].padStart(2, '0')}T${m[4]}:${m[5]}` : undefined;
}

function fmtExposure(t) {
  if (typeof t !== 'number' || !(t > 0)) return undefined;
  if (t >= 1) return `${+t.toFixed(1)} s`;
  return `1/${Math.round(1 / t)}`;
}
const fmtAperture = f => (typeof f === 'number' && f > 0 ? `f/${f.toFixed(1)}` : undefined);
const fmtFocal = f => (typeof f === 'number' && f > 0 ? `${Math.round(f)} mm` : undefined);

// --- Palette (k-means su una versione ridotta dell'immagine) -------------
// Stile del sito originale: colori sulla griglia di 16 livelli per canale (#101010, #806040…)
async function computePalette(file, k = PALETTE_COLORS) {
  const { data, info } = await sharp(file).rotate()
    .resize(72, 72, { fit: 'inside' }).removeAlpha().toColourspace('srgb')
    .raw().toBuffer({ resolveWithObject: true });
  const n = info.width * info.height;
  const lum = (r, g, b) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

  // Inizializzazione deterministica: un centro per ogni fascia di luminosità
  const order = Array.from({ length: n }, (_, i) => i)
    .sort((a, b) => lum(data[a * 3], data[a * 3 + 1], data[a * 3 + 2]) - lum(data[b * 3], data[b * 3 + 1], data[b * 3 + 2]));
  let centers = Array.from({ length: k }, (_, c) => {
    const i = order[Math.floor(((c + 0.5) / k) * n)];
    return [data[i * 3], data[i * 3 + 1], data[i * 3 + 2]];
  });

  const assign = new Uint8Array(n);
  for (let iter = 0; iter < 14; iter++) {
    const sums = centers.map(() => [0, 0, 0, 0]);
    for (let i = 0; i < n; i++) {
      const r = data[i * 3], g = data[i * 3 + 1], b = data[i * 3 + 2];
      let best = 0, bestD = Infinity;
      for (let c = 0; c < centers.length; c++) {
        const [cr, cg, cb] = centers[c];
        const d = (r - cr) ** 2 + (g - cg) ** 2 + (b - cb) ** 2;
        if (d < bestD) { bestD = d; best = c; }
      }
      assign[i] = best;
      const s = sums[best]; s[0] += r; s[1] += g; s[2] += b; s[3]++;
    }
    centers = centers.map((c, j) => (sums[j][3] ? [sums[j][0] / sums[j][3], sums[j][1] / sums[j][3], sums[j][2] / sums[j][3]] : c));
  }

  const counts = centers.map(() => 0);
  for (let i = 0; i < n; i++) counts[assign[i]]++;

  // Percentuali intere che sommano esattamente a 100 (metodo del resto maggiore)
  const raw = counts.map(c => (c / n) * 100);
  const pct = raw.map(Math.floor);
  let rest = 100 - pct.reduce((a, b) => a + b, 0);
  raw.map((r, i) => [r - Math.floor(r), i]).sort((a, b) => b[0] - a[0])
    .forEach(([, i]) => { if (rest > 0) { pct[i]++; rest--; } });

  // Aggancia ogni colore alla griglia (0x00…0xf0) e unisce quelli che coincidono
  const snap = v => Math.max(0, Math.min(240, Math.round(v / 16) * 16));
  const merged = new Map();
  centers.forEach((c, i) => {
    if (!pct[i]) return;
    const s = c.map(snap);
    const key = '#' + s.map(v => v.toString(16).padStart(2, '0')).join('');
    merged.set(key, { s, p: (merged.get(key)?.p || 0) + pct[i] });
  });
  return [...merged.entries()]
    .sort((a, b) => lum(...a[1].s) - lum(...b[1].s))
    .map(([hex, x]) => [hex, x.p]);
}

// Palette del vecchio portfolio_data.json, ripulita:
// i colori non validi (es. "#100100100") diventano un grigio della stessa luminosità,
// le percentuali nulle o negative spariscono e il totale torna a 100.
function cleanLegacyPalette(list) {
  if (!Array.isArray(list) || !list.length) return null;
  const snap = v => Math.max(0, Math.min(240, Math.round(v / 16) * 16));
  const entries = list
    .filter(e => e && e.percent > 0)
    .map(e => {
      let hex = String(e.colorStr || '').toLowerCase();
      if (!/^#[0-9a-f]{6}$/.test(hex)) {
        const g = snap(Number(e.luminosity) || 0).toString(16).padStart(2, '0');
        hex = `#${g}${g}${g}`;
      }
      return [hex, e.percent];
    });
  const total = entries.reduce((a, e) => a + e[1], 0);
  if (!total) return null;
  const raw = entries.map(e => (e[1] / total) * 100);
  const pct = raw.map(Math.floor);
  let rest = 100 - pct.reduce((a, b) => a + b, 0);
  raw.map((r, i) => [r - Math.floor(r), i]).sort((a, b) => b[0] - a[0])
    .forEach(([, i]) => { if (rest > 0) { pct[i]++; rest--; } });
  return entries.map((e, i) => [e[0], pct[i]]).filter(e => e[1] > 0);
}

// --- Elaborazione di una foto --------------------------------------------
async function processPhoto(src, id, outDir, legacy, previous, force, original) {
  const large = path.join(outDir, 'large', `${id}.webp`);
  const thumb = path.join(outDir, 'thumb', `${id}.webp`);
  const srcTime = await mtime(src);

  // Già elaborata e invariata: riusa il record esistente
  if (!force && previous && (await mtime(large)) >= srcTime && (await mtime(thumb)) >= srcTime) {
    return { record: previous, skipped: true };
  }

  const meta = await sharp(src).metadata();
  // Dimensioni e EXIF dall'originale, se c'è; altrimenti dal file stesso
  const metaSrc = original || src;
  const om = original ? await sharp(original).metadata() : meta;
  const rotated = (om.orientation || 1) >= 5;
  const ow = rotated ? om.height : om.width;
  const oh = rotated ? om.width : om.height;

  let tags = {};
  try {
    tags = (await exifr.parse(metaSrc, {
      tiff: true, exif: true, icc: true, gps: false, xmp: false, iptc: false, jfif: false, ihdr: false,
      translateValues: false, reviveValues: false, mergeOutput: true,
    })) || {};
  } catch { /* nessun EXIF leggibile */ }

  const space = { srgb: 'RGB', rgb: 'RGB', 'b-w': 'Gray', cmyk: 'CMYK', rgb16: 'RGB', grey16: 'Gray' }[meta.space] || meta.space;

  // Valori letti dal file
  const fromFile = {
    date: exifDate(tags.DateTimeOriginal || tags.CreateDate || tags.DateTime),
    size: `${ow}×${oh}`,
    make: clean(tags.Make),
    model: clean(tags.Model),
    colorSpace: space,
    profile: clean(tags.ProfileDescription) || (tags.ColorSpace === 1 ? 'sRGB IEC61966-2.1' : undefined),
    focal: fmtFocal(tags.FocalLength),
    aperture: fmtAperture(tags.FNumber),
    exposure: fmtExposure(tags.ExposureTime),
    iso: Array.isArray(tags.ISO) ? tags.ISO[0] : tags.ISO,
    metering: METERING[tags.MeteringMode],
    program: PROGRAM[tags.ExposureProgram],
    alpha: meta.hasAlpha ? 'Yes' : 'No',
  };
  // Valori dal vecchio JSON: descrivono gli originali, quindi hanno la precedenza
  const L = legacy || {};
  const fromLegacy = {
    date: legacyDate(L.created),
    size: clean(L.dimensions),
    make: clean(L.make),
    model: clean(L.model),
    colorSpace: clean(L.color_space),
    profile: clean(L.color_profile),
    focal: clean(L.focal_length),
    aperture: clean(L.f_number),
    exposure: clean(L.exposure_time),
    metering: clean(L.metering_mode),
    program: clean(L.exposure_program),
    alpha: clean(L.alpha_channel),
  };

  const record = { id, name: clean(L.filename) || path.basename(original || src), w: 0, h: 0 };
  for (const k of Object.keys(fromFile)) record[k] = fromLegacy[k] ?? fromFile[k];

  // Le immagini pubblicate non contengono metadati (niente GPS, niente EXIF)
  const base = sharp(src).rotate().toColourspace('srgb');
  const info = await base.clone()
    .resize(LARGE_EDGE, LARGE_EDGE, { fit: 'inside', withoutEnlargement: true })
    .webp({ quality: LARGE_QUALITY, smartSubsample: true }).toFile(large);
  await base.clone()
    .resize(THUMB_EDGE, THUMB_EDGE, { fit: 'inside', withoutEnlargement: true })
    .webp({ quality: THUMB_QUALITY }).toFile(thumb);

  record.w = info.width;
  record.h = info.height;
  // Album migrato: tiene la palette di prima; altrimenti la calcola dall'immagine già in sRGB
  record.palette = cleanLegacyPalette(L.palette) || await computePalette(large);

  // Conserva i campi aggiunti a mano (hidden, ...), non i vecchi dati tecnici
  const generated = new Set([...Object.keys(fromFile), 'id', 'name', 'w', 'h', 'palette']);
  if (previous) for (const [k, v] of Object.entries(previous)) if (!generated.has(k)) record[k] = v;

  return { record, skipped: false };
}

// I valori identici in tutte le foto finiscono in "defaults"
function hoistDefaults(photos) {
  const keys = ['make', 'model', 'colorSpace', 'profile', 'focal', 'aperture', 'exposure', 'iso', 'metering', 'program', 'alpha', 'size'];
  const defaults = {};
  if (photos.length < 2) return { defaults, photos };
  for (const k of keys) {
    const v = photos[0][k];
    if (v !== undefined && photos.every(p => p[k] === v)) defaults[k] = v;
  }
  const slim = photos.map(p => {
    const o = { ...p };
    for (const k of Object.keys(defaults)) delete o[k];
    return o;
  });
  return { defaults, photos: slim };
}

// Date nel formato dell'elenco "Other albums": "April 11–25", "March 28 – April 4"
function formatRange(dates) {
  const ds = dates.filter(Boolean).sort();
  if (!ds.length) return '';
  const M = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const p = s => ({ y: +s.slice(0, 4), m: +s.slice(5, 7) - 1, d: +s.slice(8, 10) });
  const a = p(ds[0]), b = p(ds[ds.length - 1]);
  if (a.y === b.y && a.m === b.m) return a.d === b.d ? `${M[a.m]} ${a.d}` : `${M[a.m]} ${a.d}–${b.d}`;
  return `${M[a.m]} ${a.d} – ${M[b.m]} ${b.d}`;
}

// --- Main ----------------------------------------------------------------
async function main() {
  if (!(await exists(sourceDir))) throw new Error(`La cartella ${sourceDir} non esiste.`);

  const outDir = path.join(ALBUMS_DIR, slug);
  await fs.mkdir(path.join(outDir, 'large'), { recursive: true });
  await fs.mkdir(path.join(outDir, 'thumb'), { recursive: true });

  const photosFile = path.join(outDir, 'photos.json');
  const existing = await readJSON(photosFile, { defaults: {}, photos: [] });
  const prevById = new Map(existing.photos.map(p => [p.id, { ...existing.defaults, ...p }]));

  const legacyMap = new Map();
  if (typeof args.legacy === 'string') {
    for (const r of await readJSON(path.resolve(args.legacy), [])) legacyMap.set(r.filename.toLowerCase(), r);
    console.log(`Metadati legacy: ${legacyMap.size} voci da ${args.legacy}`);
  }

  const isImage = f => !f.startsWith('.') && SOURCE_EXT.has(path.extname(f).toLowerCase());
  const idOf = f => slugify(path.parse(f).name) || 'photo';
  const files = (await fs.readdir(sourceDir)).filter(isImage).sort().map(f => path.join(sourceDir, f));

  // Originali per i metadati: cerca nella cartella indicata e nelle sue sottocartelle
  const originals = new Map();
  if (typeof args['exif-from'] === 'string') {
    const walk = async dir => {
      for (const e of await fs.readdir(dir, { withFileTypes: true })) {
        if (e.name.startsWith('.')) continue;
        const full = path.join(dir, e.name);
        if (e.isDirectory()) await walk(full);
        else if (isImage(e.name) && !originals.has(idOf(e.name))) originals.set(idOf(e.name), full);
      }
    };
    await walk(path.resolve(args['exif-from']));
    const matched = files.filter(f => originals.has(idOf(f))).length;
    console.log(`Originali in ${args['exif-from']}: ${matched}/${files.length} foto trovate.`);
    const missing = files.filter(f => !originals.has(idOf(f))).map(f => path.basename(f));
    if (missing.length) console.log(`  Senza originale (metadati dal file stesso): ${missing.join(', ')}`);
  }
  if (!files.length) throw new Error('Nessuna immagine trovata nella cartella (jpg, png, tif, webp, heic).');

  const used = new Set();
  const jobs = files.map(f => {
    let id = idOf(f);
    while (used.has(id)) id += '-b';
    used.add(id);
    return { src: f, id, legacy: legacyMap.get(path.basename(f).toLowerCase()), original: originals.get(idOf(f)) };
  });

  console.log(`Album "${slug}": ${jobs.length} immagini da ${sourceDir}`);
  let done = 0, skipped = 0;
  const failed = [];
  const results = await pool(jobs, CONCURRENCY, async job => {
    try {
      const r = await processPhoto(job.src, job.id, outDir, job.legacy, prevById.get(job.id), !!args.force, job.original);
      if (r.skipped) skipped++;
      done++;
      if (process.stdout.isTTY) process.stdout.write(`\r  ${done}/${jobs.length}  ${job.id.padEnd(24)}`);
      return r.record;
    } catch (e) {
      failed.push(`${path.basename(job.src)}: ${e.message.split('\n')[0]}`);
      done++;
      return null;
    }
  });
  if (process.stdout.isTTY) process.stdout.write('\n');

  // Unisce con le foto già presenti nell'album (a meno di --prune)
  const byId = new Map();
  if (!args.prune) for (const [id, p] of prevById) byId.set(id, p);
  for (const r of results) if (r) byId.set(r.id, r);

  if (args.prune) {
    for (const dir of ['large', 'thumb']) {
      for (const f of await fs.readdir(path.join(outDir, dir))) {
        if (!byId.has(path.parse(f).name)) await fs.rm(path.join(outDir, dir, f));
      }
    }
  }

  const all = [...byId.values()].sort((a, b) => (a.date || '').localeCompare(b.date || '') || a.id.localeCompare(b.id));
  const { defaults, photos } = hoistDefaults(all);
  // I due colori dell'alone: i più saturi e presenti nelle foto dell'album
  const halo = await computeHalo(all.filter(p => !p.hidden).map(p => path.join(outDir, 'thumb', `${p.id}.webp`)));
  await writeJSON(photosFile, { version: 1, halo, defaults, photos });

  // Aggiorna l'indice degli album
  const index = await readJSON(INDEX_FILE, {
    site: {
      about: '',
      license: 'If you would like to use or share these images, please feel free to do so under the terms of the <a href="https://creativecommons.org/licenses/by/4.0/deed.en">Creative Commons Attribution (CC BY)</a>, ensuring proper credit is given.',
    },
    albums: [],
  });
  let entry = index.albums.find(a => a.slug === slug);
  if (!entry) {
    entry = {
      slug,
      title: typeof args.title === 'string' ? args.title : slug,
      place: typeof args.place === 'string' ? args.place : '',
      dates: '',
      about: '',
    };
    index.albums.push(entry);                // in coda: il primo album resta quello dell'indirizzo principale
  }
  if (!entry.dates) entry.dates = formatRange(all.map(p => p.date));
  await writeJSON(INDEX_FILE, index);

  console.log(`Fatto: ${results.filter(Boolean).length - skipped} elaborate, ${skipped} invariate, ${all.length} foto nell'album.`);
  console.log(`Alone: ${halo.join('  ')}${entry.halo ? `  (in uso quelli scritti in albums.json: ${entry.halo.join('  ')})` : ''}`);
  if (failed.length) console.log(`\nNon elaborate (${failed.length}):\n  ` + failed.join('\n  '));

  // Pagine e immagini per le anteprime di WhatsApp & co.
  try {
    await generatePages({ quiet: true });
    if (index.site?.url) console.log(`Link da condividere: ${index.site.url.replace(/\/?$/, '/')}${slug}/`);
  } catch (e) { console.log(`Anteprime non generate: ${e.message}`); }
}

main().catch(e => { console.error('\nErrore:', e.message); process.exit(1); });
