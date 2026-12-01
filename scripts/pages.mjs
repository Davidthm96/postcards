#!/usr/bin/env node
// ==========================================================================
// POSTCARDS — anteprime per WhatsApp, iMessage, Instagram…
//
//   npm run pages
//
// Le app di messaggistica non eseguono il JavaScript e ignorano la parte dopo
// "#": senza queste pagine ogni link mostrerebbe la stessa anteprima.
// Lo script genera:
//   <slug>/index.html           pagina da condividere (titolo, descrizione,
//                               immagine) che porta subito all'album
//   albums/<slug>/share.jpg     immagine dell'anteprima (le prime 3 foto dell'album,
//                               oppure quelle indicate con "share": ["id", "id", "id"])
//   share.jpg + <head> di index.html   anteprima del link principale
// Parte da solo con "npm run album" e "npm run dev".
// Serve "url" in "site" dentro albums.json, es. "https://davidthm96.github.io/postcards/".
// Anteprime senza foto: "previewImages": false in "site" (per tutto il sito) oppure
// "previewImage": false / true nella voce di un singolo album.
// ==========================================================================

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import sharp from 'sharp';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MARK = '<!-- postcards:share -->';
const W = 1200, H = 630, PAD = 10;   // formato standard delle anteprime, con il margine del sito

const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const plain = html => String(html ?? '').replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
const TITLE = t => `David Thiam© ${t}`;

// Tre foto affiancate su fondo bianco, come la griglia del sito
async function shareImage(files, out) {
  const n = 3;
  const cw = Math.floor((W - PAD * (n + 1)) / n);
  const ch = H - PAD * 2;
  const tiles = await Promise.all(files.slice(0, n).map(f =>
    sharp(f).resize(cw, ch, { fit: 'cover', position: 'attention' }).toBuffer()));
  const x0 = Math.round((W - (tiles.length * cw + (tiles.length - 1) * PAD)) / 2);
  await sharp({ create: { width: W, height: H, channels: 3, background: '#ffffff' } })
    .composite(tiles.map((input, i) => ({ input, left: x0 + i * (cw + PAD), top: PAD })))
    .jpeg({ quality: 84, mozjpeg: true })
    .toFile(out);
}

function metaTags({ title, description, url, image }) {
  return [
    `<title>${esc(title)}</title>`,
    `<meta name="description" content="${esc(description)}">`,
    `<meta property="og:type" content="website">`,
    `<meta property="og:site_name" content="David Thiam©">`,
    `<meta property="og:title" content="${esc(title)}">`,
    `<meta property="og:description" content="${esc(description)}">`,
    `<meta property="og:url" content="${esc(url)}">`,
    ...(image ? [
      `<meta property="og:image" content="${esc(image)}">`,
      `<meta property="og:image:width" content="${W}">`,
      `<meta property="og:image:height" content="${H}">`,
      `<meta name="twitter:card" content="summary_large_image">`,
    ] : [
      `<meta name="twitter:card" content="summary">`,
    ]),
  ];
}

// Crea l'immagine oppure, se le anteprime sono senza foto, cancella quella vecchia
async function shareImageOrRemove(enabled, files, out) {
  if (enabled) { await shareImage(files, out); return true; }
  await fs.rm(out, { force: true });
  return false;
}

export async function generatePages({ quiet = false } = {}) {
  const log = (...a) => { if (!quiet) console.log(...a); };
  const index = JSON.parse(await fs.readFile(path.join(ROOT, 'albums.json'), 'utf8'));
  const site = index.site || {};
  if (!/^https?:\/\//.test(site.url || '')) {
    log('Anteprime: manca "url" in "site" dentro albums.json (es. "https://davidthm96.github.io/postcards/").');
    return;
  }
  const base = site.url.replace(/\/?$/, '/');
  const images = site.previewImages !== false;   // "previewImages": false -> anteprime solo testo

  const albums = [];
  for (const a of index.albums) {
    let photos = [];
    try {
      const data = JSON.parse(await fs.readFile(path.join(ROOT, 'albums', a.slug, 'photos.json'), 'utf8'));
      photos = data.photos.filter(p => !p.hidden);
    } catch { continue; }
    if (!photos.length) continue;
    const large = id => path.join(ROOT, 'albums', a.slug, 'large', `${id}.webp`);
    albums.push({ ...a, photos, large });

    // "share": ["id1", "id2", "id3"] in albums.json per scegliere le foto dell'anteprima
    const chosen = Array.isArray(a.share) ? a.share.filter(id => photos.some(p => p.id === id)) : [];
    const pick = [...chosen, ...photos.map(p => p.id).filter(id => !chosen.includes(id))];
    const hasImage = await shareImageOrRemove(a.previewImage ?? images, pick.map(large), path.join(ROOT, 'albums', a.slug, 'share.jpg'));

    const url = `${base}${a.slug}/`;
    const description = plain(a.about) || [a.place, a.dates && `(${a.dates})`].filter(Boolean).join(' ');
    const target = `../#/${a.slug}`;
    const html = [
      '<!DOCTYPE html>',
      '<html lang="en">',
      '<head>',
      MARK,
      '<meta charset="UTF-8">',
      '<meta name="viewport" content="width=device-width, initial-scale=1.0">',
      ...metaTags({ title: TITLE(a.title), description, url, image: hasImage && `${base}albums/${a.slug}/share.jpg` }),
      `<link rel="canonical" href="${esc(url)}">`,
      `<script>location.replace(${JSON.stringify(target)});</script>`,
      '</head>',
      `<body style="font-family: 'Courier New', Courier, monospace; font-size: 6pt; margin: 10px;"><a href="${esc(target)}">${esc(a.title)}</a></body>`,
      '</html>',
      '',
    ].join('\n');
    await fs.mkdir(path.join(ROOT, a.slug), { recursive: true });
    await fs.writeFile(path.join(ROOT, a.slug, 'index.html'), html);
    log(`  ${url}`);
  }

  // Toglie le pagine di album che non esistono più
  const slugs = new Set(albums.map(a => a.slug));
  for (const e of await fs.readdir(ROOT, { withFileTypes: true })) {
    if (!e.isDirectory() || slugs.has(e.name)) continue;
    const file = path.join(ROOT, e.name, 'index.html');
    try {
      if ((await fs.readFile(file, 'utf8')).includes(MARK)) await fs.rm(path.join(ROOT, e.name), { recursive: true });
    } catch { /* non è una pagina di condivisione */ }
  }

  // Link principale: una foto per album, poi altre del primo album
  if (albums.length) {
    const picks = albums.map(a => a.large(a.photos[0].id));
    for (const p of albums[0].photos.slice(1)) { if (picks.length >= 3) break; picks.push(albums[0].large(p.id)); }
    const hasImage = await shareImageOrRemove(images, picks, path.join(ROOT, 'share.jpg'));

    const description = plain(site.about) || albums.map(a => a.place || a.title).join(' · ');
    const tags = metaTags({ title: TITLE('Postcards'), description, url: base, image: hasImage && `${base}share.jpg` });
    const file = path.join(ROOT, 'index.html');
    const html = await fs.readFile(file, 'utf8');
    const block = `<!-- share:start -->\n    ${tags.join('\n    ')}\n    <!-- share:end -->`;
    const next = html.includes('<!-- share:start -->')
      ? html.replace(/<!-- share:start -->[\s\S]*?<!-- share:end -->/, block)
      : html.replace(/<title>[\s\S]*?<\/title>/, block);
    if (next !== html) await fs.writeFile(file, next);
    log(`  ${base}`);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log('Anteprime per la condivisione:');
  await generatePages();
}
