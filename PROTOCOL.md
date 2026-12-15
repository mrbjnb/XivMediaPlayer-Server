# Protocol

## TVs (HTTP, same as the original server)

| Method | Path | Notes |
|---|---|---|
| GET | `/api/rooms/time` | Server time in ms (JSON number) |
| GET | `/api/rooms/{locationKey}/tvs` | TVs in an area |
| POST | `/api/rooms/{locationKey}/tvs?create=true` | Add or update a TV (403 if locked by someone else) |
| DELETE | `/api/rooms/{locationKey}/tvs/{tvId}?ownerId=…&bypassLock=…` | Remove a TV (403 / 404) |
| POST | `/api/rooms/batch/tvs` | Body: list of location keys |

Discord login, banners, venue settings, events and media history are not on this server.

## Watch-together sync (WebSocket)

Connect: `GET /api/rooms/{locationKey}/sync?ownerId={OwnerId}&player={player id hash}` with a WebSocket upgrade.
`player` is the plugin's `ComputePlayerIdHash(name, worldId)`, so the host can draw status icons above the right head.

A new connection with the same `ownerId` and `player` replaces the old one: the server closes the old one with code
`4001` (`replaced`), and that close does not count as the player leaving.

All messages are JSON objects with a `type`.

### Clock

The client sends `{"type":"ping","t1":<client ms>}`; the server answers `{"type":"pong","t1":…,"t2":<server ms>}`.
On receiving it at `t3`: `rtt = t3 − t1`, `offset = t2 + rtt/2 − t3`.
Keep the offset of the ping with the lowest `rtt` out of the last 8. Ping every 2 s until there are 5 samples, then every 30 s.
Shared time = `localNow + offset`.

### Room state

The server sends `welcome` (on connect, plus `clientId`) and `state` with:

```
loadId, url, title, durationMs, playlistJson, hostOwnerId,
phase: "idle" | "waiting" | "playing" | "paused",
positionMs, atServerMs, serverTime
```

Expected video position: `playing` → `positionMs + (sharedNow − atServerMs)` (before `atServerMs`, stay paused at `positionMs` and start at that moment); otherwise `positionMs`.

### Client → server

| type | who | fields | effect |
|---|---|---|---|
| `load` | anyone* | `url`, `title?`, `durationMs?`, `playlistJson?`, `positionMs?`, `bypassLock?` | New link: everyone loads it paused, phase `waiting` |
| `loaded` | everyone | `loadId` | This player finished loading |
| `loadFailed` | everyone | `loadId` | This player could not load it (host sees X) |
| `play` | anyone* | `positionMs?`, `bypassLock?` | Start now (also "start without waiting"); starts 1 s later for everyone |
| `pause` | anyone* | `positionMs?`, `bypassLock?` | Pause everyone |
| `seek` | anyone* | `positionMs`, `bypassLock?` | Jump everyone |
| `stop` | anyone* | `bypassLock?` | Clear the media |
| `tick` | host | `loadId`, `positionMs`, `sharedTimeMs` | Every 2 s while playing |
| `getState` | everyone | | Ask for the current `state` |

\* Anyone in the area, unless a TV there is locked by someone else (same rule as the original server). The sender becomes the host. If refused: `{"type":"error","code":"locked"}`.

### Server → host only

`{"type":"members","loadId":…,"members":[{"playerHash":…,"status":"loading"|"ready"|"error"}]}` while waiting.
`error` also covers players who disconnected during the wait. A `seek` while waiting makes the sender the host, and the
new host gets the list.

### Waiting and auto start

After `load`, the server starts the video by itself (1 s later, for everyone) as soon as nobody in the area is still `loading`.
Players who fail or disconnect do not block it. With nobody connected it does not start. The host can `play` at any time.

### Empty room

The server notes when the last player leaves. If the first player to come back does so 30 s or more later
(`EMPTY_ROOM_PAUSE_MS`) and the room was `playing` or `waiting`, it becomes `paused` where it was when the room emptied.
A shorter drop changes nothing.

### Drift (plugin side)

On each `state` while playing, compare your own time with the expected position; jump if more than 1 s off. Log every jump.
