# Handoff: IPTV tooling (playlist editor + automatic guide), v0.6.0

Repository Monteir0N/IPTVTOOLS, to be merged into Monteir0N/IPTV later. Read the player's HANDOFF.md too.
`playlist-editor.html` in the root is the built page: after `npm run build`, copy `dist/playlist-editor.html` over it.

## Status
- [x] 1. Lossless M3U read/write (`src/core/m3u.js`)
- [x] 2. Rules, channel list, format spec (`src/core/rules.js`, `keys.js`, `SPEC.md`)
- [x] 3. Matcher and guide filter (`src/core/match.js`, `epg-parser.js`)
- [x] 4. Refresh logic (`src/core/refresh.js`): file choice, daily refresh, keep last good. Browser loaders come with step 5
- [ ] 5. Editor page (Playwright tests with a fake host start here)
- [x] 5. Editor page (`src/index.html`, `src/ui/`, `build.js` -> `dist/playlist-editor.html`), browser tests with a fake host
- [ ] Try on the owner's desktop and phone; then merge into the player

## Decisions
- Edits are rules on top of the live playlist; M3U export is optional.
- Exclusions are keyed by group + exact name, not favKey alone (channels sharing a tvg-id share favKey).
- tvg-id fixes go to a separate guide-id field in the player; changing tvgId would change favKey and lose favourites.
- Guide: refresh daily, keep 3 days. Several playlists.
- Matching: player order (tvg-id, cleaned name, tvg-name), same country preferred, another country only as fallback.

- The guide is built ON THE DEVICE (owner, 2026-12-17): nothing published, no GitHub Actions job. It refreshes only while
  the app is open. One country file at a time; US_LOCALS1 (55 MB gzipped) off unless switched on.

## Commands
`npm test` (no dependencies). `PLAYER=<player repo> npm test` also checks that norm() still matches the player. `node tests/real.js <playlist> [player repo]` checks a local playlist; prints counts only.
Never commit playlists, backups or credentials (see .gitignore).

## Measured on the owner's playlist (2026-12-17)
15,063 channels, 420 groups, 5,550 with tvg-id, 5 entries cut by a line break inside tvg-id.
The player's parseM3U agrees on 15,058; for the 5 it takes the second half of the #EXTINF line as the address.

## m3u.js
`readM3U(text) -> {bom, items}`, `serializeM3U(doc, keep?)`, `channels(doc)`, `repairEntry(ch)`, `setAttr(ch, key, value)`.
Round trip is byte identical. #EXTVLCOPT/#EXTHTTP/#KODIPROP/#EXTGRP lines travel with their channel; other lines never move.

## Merging into the player
- Copy `src/core/m3u.js` and `rules.js` to `src/js/` and add them to the `<!--@script ...-->` marker in `src/index.html` before `app/*.js`.
- Each file defines one global (`M3U`, `Rules`) and needs nothing from the app.
- Suggested player fix: in `parseM3U` (70-playlist-manager-backup.js) join an #EXTINF whose attribute is left open
  with the following line(s), as `openAttr` does here.

## rules.js and keys.js
`empty, load, apply, setGroup, setChannel, setGuideId, groups, channelList, exportM3U`. `rules.js` needs `M3U` (load m3u.js first).
`keys.js` duplicates the player's norm/favKey: do not copy it in; use the player's.
- After `parseM3U`, run `Rules.apply(channels, rules).channels` before merging duplicates.
- In `applyEpg` and in the `want` list of `loadEpg`, try `c.guideId` before `c.tvgId`.
- Store rules as kv `rules:<playlistId>` and add the key to `BK_KEY`/`bkCollect`. Hosts allow as little as 256 KB per value:
  the editor must warn above that.

## Guide (match.js, epg-parser.js)
`Match.want(list)` -> per file `parseXmltv(buf, lo, hi, want, slow)` -> `builder.add(parsed)` -> `builder.result()`; `Match.assignTo(channels, guide)`.
- `epg-parser.js` is the player's file plus the lines marked `// +tools` (keeps channels whose id differs only in punctuation).
  A test keeps the rest identical. When merging, copy those lines into the player's parser.
- In the player: the stored guide and `assignTo` replace the name lookups in `applyEpg`. `match.js` then uses the player's `norm`.
- Tried 2026-12-17 on files rebuilt from epgshare01-slim's snapshot (not the real site files): 3,476 of 14,933 channels
  matched (id 180, loose id 718, same-country name 827, other country 1,751); about 17 MB stored.
- Owner's example (2026-12-17): `PT: Star Movies` carries tvg-id `FoxMovies.pt` in the provider's list; the right id is
  `star movies.pt` / `starmovies@HD.pt`. The snapshot's `Star.Movies.HD.pt` has no programmes, so the fallback applies.

## Refresh (refresh.js)
`Refresh.run({list, playlistId, store, loadIndex, loadFile, usLocals, force, onProgress})`.
In the player: `store = {get: idbGet, set: idbSet}`; `loadFile` = the existing worker with its three download routes,
given `want` (including `loose`); `loadIndex` = `mhub.fetch(url)` then `text()`. Stored under IndexedDB `guide:<playlistId>`
(not in the backup). Countries with fewer than 20 channels get no file. BEIN1 is added when a channel name says beIN.
Not verified: that the site allows the downloads from vypn or a browser (CORS), and which file holds `.qa` ids.

## Editor page
`npm run build` writes `dist/playlist-editor.html`. `npm install && npx playwright install chromium` for the browser tests.
Data is in IndexedDB `iptv-tools`, store `kv`: `rules:<id>`, `prefs:<id>` ({countries, usLocals}), `guide:<id>`,
`catalog:<id>` ([[guide id, name]] for suggestions), `recent` ([{url, name}], addresses hold credentials, device only).
`<id>` = hash of the address or `file:<name>`, so a provider changing the address loses the link: export/import rules.
The catalogue is only replaced when every guide file loaded. In the player, rules use the player's playlist id.
- VERIFIED on the owner's device (2026-12-17, v0.5.0, mHub host): PT1 downloaded from epgshare01 through the host proxy
  (the direct worker fetch did not work), guide updated, `PT: Star Crime HD` (no tvg-id) matched `Star.Crime.HD.pt` by name.
- v0.6.0: ticking countries limits which channels get a guide (`Refresh.limitToCountries`); `Match.fillable` + buttons
  fill missing tvg-ids from same-country name matches as `guideIds` rules (kv `fill:<id>` remembers the last fill for undo).
  Reason: real PT1 test showed 570 of 749 matches were other countries' channels given the Portuguese guide.
