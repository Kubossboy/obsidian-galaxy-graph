# Galaxie poznámek (Obsidian plugin)

3D graf vaultu jako galaxie. Poznámky jsou hvězdy, odkazy vlákna se světelnými kuličkami, složky oblouky na prstencích kolem jádra.

- Klepnutí na hvězdu: detail a propojené poznámky. Dvojklik nebo tlačítko otevře poznámku.
- Hledat, Reset view, Focus (F), Obnovit, Customize (barva, glow, kuličky, komety, kvalita).
- Funguje na desktopu i mobilu. three.js je přibalený v `main.js`, žádná síť.

## Instalace přes BRAT
1. Pluginy komunity → nainstaluj a zapni **BRAT**.
2. BRAT → Add Beta plugin → zadej `Kubossboy/obsidian-galaxy-graph`.
3. Zapni **Galaxie poznámek**. Otevři ikonou v liště nebo příkazem „Otevřít galaxii poznámek“.

## Build
`src/main.js` → `npx esbuild src/main.js --bundle --format=cjs --external:obsidian --minify --outfile=main.js` (three@0.160.0).
