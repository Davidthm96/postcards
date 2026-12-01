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

## Link

- `…/Postcards_From_Lanzarote/` apre il primo album di `albums.json` (oggi Lanzarote), esattamente come prima
- `…/#/iceland-2027` apre un altro album
- `…/#/lanzarote-2026/r0002045` apre direttamente quella foto in vista Scroll (l'indirizzo si aggiorna mentre scorri, quindi puoi copiarlo e condividerlo; "indietro" riporta alla griglia)

## Spazio

GitHub Pages pubblica siti fino a 1 GB. Un album da ~100 foto occupa circa 20 MB, quindi c'è posto per parecchie decine di viaggi.
