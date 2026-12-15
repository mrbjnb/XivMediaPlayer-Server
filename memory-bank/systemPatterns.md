# System Patterns

## Parts
- **Plugin** (github.com/mrbjnb/XivMediaPlayer, branch `test/room-sync`): sync client is `Networking/RoomSyncClient.cs` (WebSocket) and `PluginRoomSync.cs` (room logic); `Networking/ServerFeatures.cs` holds the default server address.
- **This Worker:** one deployed Cloudflare Worker.
  - `src/index.ts` splits requests by path.
  - `TvRegistry` Durable Object (one global object, SQLite): every TV placement. HTTP, same JSON as the original server.
  - `SyncRoom` Durable Object (one per location key, SQLite + hibernatable WebSockets): the live room.

## Request paths
| Path | Goes to |
|---|---|
| `GET /` | Plain text with the source link (AGPL) |
| `GET /api/rooms/time` | Server time in ms |
| `/api/rooms/{locationKey}/tvs...`, `POST /api/rooms/batch/tvs` | `TvRegistry` |
| `/api/rooms/{locationKey}/sync` (WebSocket) | `SyncRoom` for that key |

## Room life in one paragraph
A player connects; clocks sync by ping (lowest round trip of 8). Anyone allowed to control the area sends `load`; the room goes `waiting`, everybody loads paused and reports `loaded` or `loadFailed`; the host alone sees a members list. When nobody is still loading, or the host sends `play`, the server picks a start 1 s ahead (`START_LEAD_MS`) and the phase becomes `playing`. The host sends `tick` every 2 s; the server saves it at most every 30 s. A room left empty 30 s or more pauses where it was (`EMPTY_ROOM_PAUSE_MS`). The plugin computes the expected position from `positionMs`, `atServerMs` and the shared clock, and jumps if more than 1 s off.

## Lasting decisions (date, decision, reason)
| Date | Decision | Reason |
|---|---|---|
| 2026-12-14 | Host on Cloudflare Workers + Durable Objects, Free plan | No card, never billed; WebSockets with hibernation; other hosts (Oracle, Fly.io, Koyeb, Render, Hugging Face) failed on sign-up, card or sleep rules |
| 2026-12-14 | Scope: TVs and media sync only | User wants to watch movies with friends; banners, venue settings, events, Discord login, media history are off in plugin and server |
| 2026-12-14 | TV routes keep the original HTTP API and JSON | Plugin TV code then only changes the server address |
| 2026-12-14 | Media control rule as original: anyone in the area, unless a TV there is locked by someone else | Same behaviour users know |
| 2026-12-14 | Host's Play always works, even if not everyone loaded; late loaders jump to the right time | A stuck client must not block the room |
| 2026-12-14 | Guests send only on events; only the host sends regular ticks | Keeps requests far below the Free daily limit |
| 2026-12-14 | Clock sync: ping, lowest round trip of 8 | Same method as Jellyfin SyncPlay and OpenWatchParty |
| 2026-12-15 | Friends check on every host update (2 s) and jump on the first check over 1 s off | User's choice; 2 s is no slower than comparable tools check |
| 2026-12-15 | Start lead 1 s; whoever sends load/play/pause/seek/stop becomes host; host ticks saved at most every 30 s; max 50 connections per area | Claude's choices, shown to the user |
| 2026-12-15 | Empty room pauses where it was if the first player returns after 30 s or more | Nobody should find the video far ahead |
| 2026-12-15 | `wrangler.jsonc` uses `exports` with sqlite storage, not `migrations` | Current recommended form for SQLite Durable Objects |
| 2026-12-15 | `docs/memory-bank` is not merged alone into `main` | A push to `main` redeploys the live server |
