#!/usr/bin/env node
// ==========================================================================
// POSTCARDS — colori dell'alone quadtone di ogni album
//
//   npm run halo                  ricalcola tutti gli album
//   npm run halo -- <slug>        solo un album
//
// L'alone va dal bianco al nero passando per due colori: qui vengono scelti
// i due colori più saturi e più presenti nelle foto dell'album (tinte diverse
// tra loro di almeno 60°) e salvati come "halo" in albums/<slug>/photos.json.
// Per forzarli a mano: "halo": ["#a04b48", "#949b4a"] nella voce dell'album
// in albums.json.
// album.mjs lo esegue da solo alla fine di ogni elaborazione.
// ==========================================================================

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import sharp from 'sharp';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ALBUMS_DIR = path.join(ROOT, 'albums');

const SAMPLE = 64;          // lato del campione per foto (px)
const MIN_CHROMA = 0.035;   // sotto questa saturazione un pixel conta come grigio
const HUE_BINS = 36;        // istogramma delle tinte a passi di 10°
const MIN_SEPARATION = 60;  // gradi minimi tra i due colori
const L_RANGE = [0.42, 0.76]; // luminosità tenuta tra il bianco e il nero dell'alone
const FALLBACK = ['#a04b48', '#949b4a']; // rosso e verde originali

// --- sRGB <-> OKLab ------------------------------------------------------
const toLin = c => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const toSrgb = c => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);

function oklab(r8, g8, b8) {
  const r = toLin(r8 / 255), g = toLin(g8 / 255), b = toLin(b8 / 255);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s,
  ];
}

function oklabToRgb(L, a, b) {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.2914855480 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s,
  ].map(toSrgb);
}

// Colore da luminosità/croma/tinta, riducendo la croma finché sta nel gamut sRGB
function lchToHex(L, C, hDeg) {
  const h = (hDeg * Math.PI) / 180;
  for (let c = C; c >= 0; c -= 0.002) {
    const rgb = oklabToRgb(L, c * Math.cos(h), c * Math.sin(h));
    if (rgb.every(v => v >= -0.0005 && v <= 1.0005)) {
      return '#' + rgb.map(v => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, '0')).join('');
    }
  }
  return '#808080';
}

const hueDist = (a, b) => { const d = Math.abs(a - b) % 360; return d > 180 ? 360 - d : d; };

// --- Calcolo -------------------------------------------------------------
export async function computeHalo(files) {
  const px = [];   // [L, C, hue°]
  for (const file of files) {
    let data;
    try {
      ({ data } = await sharp(file).resize(SAMPLE, SAMPLE, { fit: 'inside' }).removeAlpha().raw().toBuffer({ resolveWithObject: true }));
    } catch { continue; }
    for (let i = 0; i < data.length; i += 3) {
      const [L, a, b] = oklab(data[i], data[i + 1], data[i + 2]);
      const C = Math.hypot(a, b);
      if (C < MIN_CHROMA || L < 0.12 || L > 0.97) continue;
      px.push([L, C, ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360]);
    }
  }
  if (!px.length) return FALLBACK.slice();

  // Istogramma delle tinte: ogni pixel pesa quanto è saturo (presenza × saturazione)
  const hist = new Array(HUE_BINS).fill(0);
  const bin = h => Math.floor(h / (360 / HUE_BINS)) % HUE_BINS;
  for (const [, C, h] of px) hist[bin(h)] += C;
  const smooth = hist.map((_, i) => hist[(i + HUE_BINS - 1) % HUE_BINS] * 0.5 + hist[i] + hist[(i + 1) % HUE_BINS] * 0.5);
  const center = i => (i + 0.5) * (360 / HUE_BINS);

  const order = smooth.map((w, i) => [w, i]).sort((a, b) => b[0] - a[0]);
  const first = order[0][1];
  const second = order.find(([w, i]) => w > 0 && hueDist(center(i), center(first)) >= MIN_SEPARATION);

  const colorAround = hueCenter => {
    const sel = px.filter(([, , h]) => hueDist(h, hueCenter) <= 20);
    if (!sel.length) return null;
    let wSum = 0, Ls = 0, x = 0, y = 0;
    for (const [L, C, h] of sel) {
      wSum += C; Ls += L * C;
      x += Math.cos((h * Math.PI) / 180) * C; y += Math.sin((h * Math.PI) / 180) * C;
    }
    const hue = ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
    // "più saturo": croma al 90° percentile del gruppo
    const chromas = sel.map(p => p[1]).sort((a, b) => a - b);
    const C = chromas[Math.floor(chromas.length * 0.9)];
    const L = Math.min(L_RANGE[1], Math.max(L_RANGE[0], Ls / wSum));
    return { L, hex: lchToHex(L, C, hue) };
  };

  const a = colorAround(center(first));
  const b = second ? colorAround(center(second[1])) : null;
  if (!a) return FALLBACK.slice();
  if (!b) return [a.hex, FALLBACK[1]];
  // Il più scuro va per primo, come il rosso nell'alone originale
  return a.L <= b.L ? [a.hex, b.hex] : [b.hex, a.hex];
}

// Calcola e salva l'alone di un album a partire dalle sue miniature
export async function updateAlbumHalo(slug) {
  const dir = path.join(ALBUMS_DIR, slug);
  const file = path.join(dir, 'photos.json');
  const raw = await fs.readFile(file, 'utf8');
  const data = JSON.parse(raw);
  const files = data.photos.filter(p => !p.hidden).map(p => path.join(dir, 'thumb', `${p.id}.webp`));
  const halo = await computeHalo(files);
  // Inserisce "halo" subito dopo "version", senza toccare il resto del file
  const json = raw.replace(/("version":\s*\d+,\n)(\s*"halo":\s*\[[^\]]*\],\n)?/, (m, v) => `${v}  "halo": ${JSON.stringify(halo)},\n`);
  await fs.writeFile(file, json.includes('"halo"') ? json : raw);
  return halo;
}

// --- CLI -----------------------------------------------------------------
if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const only = process.argv[2];
  const index = JSON.parse(await fs.readFile(path.join(ROOT, 'albums.json'), 'utf8'));
  const slugs = only ? [only] : index.albums.map(a => a.slug);
  for (const slug of slugs) {
    try {
      const halo = await updateAlbumHalo(slug);
      const manual = index.albums.find(a => a.slug === slug)?.halo;
      console.log(`${slug.padEnd(24)} ${halo.join('  ')}${manual ? `   (in uso quelli di albums.json: ${manual.join('  ')})` : ''}`);
    } catch (e) {
      console.log(`${slug.padEnd(24)} errore: ${e.message}`);
    }
  }
}
