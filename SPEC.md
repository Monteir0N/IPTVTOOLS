# Data formats (contract with the player)

## Rules: one per playlist
```json
{ "format": "iptv-rules", "v": 1,
  "excludeGroups": ["group-title"],
  "excludeChannels": [["group-title", "channel name"]],
  "guideIds": [["group-title", "channel name", "guide channel id"]] }
```
- Names are compared exactly, as the player reads them. Entries with the same group and name are treated as one channel.
- New groups and channels from the provider are included.
- A renamed channel or group no longer matches its rule. The rule is kept and reported as unused.
- `guideIds` sets `guideId` on a channel. `tvgId` is never changed, so favourites keep working. Export writes it as `tvg-id`.
- Unknown fields are preserved. A breaking change raises `v`.

## Channel list: input of the guide step, never published
```json
{ "format": "iptv-channels", "v": 1,
  "channels": [{ "id": "guide or tvg id", "name": "", "tvgName": "", "group": "" }] }
```
Contains no addresses.

## Guide
Built on the device from per-country XMLTV files and kept in IndexedDB. Not a file that is published.
```json
{ "format": "iptv-guide", "v": 1,
  "assign": [["group", "name", "channel list id", "guide id", "how"]],
  "prog": [["guide id", [[startMs, endMs, "title", "description"]]]],
  "stats": {} }
```
`how`: `id`, `loose-id`, `name`, `other-country`.

Matching order: override or tvg-id; id ignoring punctuation and quality suffix, same country; cleaned name then tvg-name,
same country first; else a country with the same language; else any country. A non-Latin name never matches on digits alone.
`@HD`-style marks in ids are ignored. A country code before the name (`PT:`, `PT |`, `PT -`, `|PT|`, `[PT]`, `(PT)`,
`PT `) sets the channel's country and is also tried removed.

Stored record, IndexedDB `guide:<playlistId>`: `{ "at": ms, "tried": ms, "sig": "", "names": ["file names"], "guide": {...} }`.

Countries: only channels of the ticked countries (and channels with no country marked) are matched and kept in the guide.
Fill missing tvg-ids: only `name` matches whose guide id has the channel's own country; written as `guideIds` rules, one undo.
