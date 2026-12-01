# Postcards

Album fotografici di viaggio su GitHub Pages. Il sito resta statico: il "backend" è uno script che fai girare sul Mac quando aggiungi un album. Legge gli EXIF dagli originali, genera le immagini per il web e scrive i metadati in JSON.

## Struttura

```
index.html                      il sito
albums.json                     elenco degli album + testi (si modifica a mano)
albums/
  lanzarote-2026/
    photos.json                 metadati delle foto (generato dallo script)
    thumb/r0001795.webp         miniature, lato lungo 640px (griglia, copertine)
    large/r0001795.webp         vista Scroll, lato lungo 1620px
scripts/album.mjs               crea o aggiorna un album
scripts/serve.mjs               server locale per le prove
```

Gli originali **non** entrano nel repo: restano dove sono, sul Mac o sul disco esterno.

## Prima volta

Serve Node 18 o più recente (`brew install node`), poi nella cartella del repo:

```
npm install
```

## Aggiungere un album

1. Esporta (o copia) le foto scelte in una cartella qualsiasi: JPG, TIFF, PNG o WebP. Gli HEIC dell'iPhone vanno prima convertiti in JPG.
2. Lancia:

   ```
   npm run album -- ~/Pictures/Export/Islanda --slug iceland-2027 --title "Postcards from Iceland" --place "Reykjavík, Iceland"
   ```

3. Apri `albums.json` e controlla la voce nuova:
   - `title`: il titolo nella scheda del browser
   - `place` e `dates`: compongono la riga nell'elenco "Other albums" dell'About, es. `(April 11–25) Lanzarote, Spain`. Le date vengono calcolate dalle foto: correggile se il viaggio è durato di più
   - `about`: la descrizione dell'album (si può usare HTML, es. link). La frase sulla licenza CC BY viene aggiunta in automatico, come prima
4. Controlla in locale con `npm run dev` → http://localhost:8080
5. `git add . && git commit -m "Iceland" && git push`

Il layout è identico al sito originale per ogni album: non c'è un indice, ogni viaggio ha il suo indirizzo (vedi sotto). Dal secondo album in poi, nell'About compare sotto E-MAIL e IG l'elenco "Other albums" con tutti gli album tranne quello che stai guardando; con un album solo l'About resta com'era.

I nuovi album vengono aggiunti in fondo ad `albums.json`, e l'elenco "Other albums" segue lo stesso ordine. Il **primo** album della lista è quello che si apre all'indirizzo principale.

## Altre operazioni

- **Aggiungere foto a un album esistente**: stesso comando, con una cartella che contiene solo le nuove. Le foto già presenti restano.
- **Rimuovere foto**: rilancia sulla cartella completa con `--prune`. Le foto che non ci sono più vengono tolte, file compresi.
- **Nascondere una foto senza cancellarla**: in `photos.json` aggiungi `"hidden": true` al suo record. Lo script conserva i campi che aggiungi a mano.
- **Rigenerare tutto** (es. dopo aver cambiato qualità o dimensioni in cima a `album.mjs`): aggiungi `--force`. Senza, le foto già elaborate vengono saltate.

## Alone colorato

L'alone che compare quando il mouse sta fermo va dal bianco al nero passando per due colori, diversi per ogni album: lo script sceglie i due colori più saturi e più presenti nelle foto, con tinte distanti tra loro almeno 60°. Vengono ricalcolati da soli ogni volta che lanci `npm run album`. Per ricalcolarli su tutti gli album senza rielaborare le foto:

```
npm run halo
```

Per sceglierli a mano, aggiungi `halo` alla voce dell'album in `albums.json`, con il colore più scuro per primo. Hanno la precedenza su quelli calcolati:

```
"halo": ["#a04b48", "#949b4a"]
```

(questi sono il rosso e il verde originali).

## photos.json

I valori uguali in tutte le foto (fotocamera, profilo colore…) stanno una volta sola in `defaults`; ogni foto contiene solo ciò che cambia. La palette è una lista `[colore, percentuale]` ordinata dal più scuro al più chiaro, con percentuali che sommano sempre a 100. Per Lanzarote sono state tenute le palette di prima (ripulite dai valori non validi); per gli album nuovi vengono calcolate nello stesso stile (colori sulla griglia #101010, #806040…).

Le immagini pubblicate non contengono metadati: GPS ed EXIF restano solo negli originali.

## Condividere un album

Le app come WhatsApp o iMessage non eseguono il JavaScript del sito e ignorano la parte dopo `#`. Per questo ogni album ha una sua pagina da condividere, con titolo e descrizione. Chi la apre finisce subito nell'album.

Per ora le anteprime sono solo testo (`"previewImages": false` in `"site"`). Con `true` compare anche un'immagine con tre foto dell'album affiancate; un singolo album si può accendere o spegnere con `"previewImage": true` o `false` nella sua voce.

- `https://davidthm96.github.io/postcards/` per il sito
- `https://davidthm96.github.io/postcards/thanksgiving-2026/` per un album (lo slug con la barra finale)

Pagine e immagini si aggiornano da sole con `npm run album` e `npm run dev`, oppure a mano con `npm run pages`. Titolo e descrizione vengono da `albums.json`. Con le immagini accese, per scegliere le tre foto aggiungi alla voce dell'album, per esempio, `"share": ["r0004433", "r0004571", "r0004602"]`.

Se in `albums.json` cambi l'indirizzo del sito (`"url"` dentro `"site"`), rilancia `npm run pages`. WhatsApp tiene in memoria le anteprime già viste: se un link mostra ancora quella vecchia, aggiungi `?1` in fondo.

## Link

- `…/postcards/` apre il primo album di `albums.json` (oggi Lanzarote)
- `…/#/iceland-2027` apre un altro album
- `…/#/lanzarote-2026/r0002045` apre direttamente quella foto in vista Scroll (l'indirizzo si aggiorna mentre scorri, quindi puoi copiarlo e condividerlo; "indietro" riporta alla griglia)

## Spazio

GitHub Pages pubblica siti fino a 1 GB. Un album da ~100 foto occupa circa 20 MB, quindi c'è posto per parecchie decine di viaggi.
