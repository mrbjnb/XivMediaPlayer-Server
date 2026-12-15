# AGENTS.md: XivMediaPlayer-Server

**Read `memory-bank/README.md`, `memory-bank/activeContext.md` and `memory-bank/tasks/_index.md` first**, then only what the task needs. **Update the bank after each task**, as its README says.

## Purpose

Cloudflare Worker (TypeScript, Durable Objects, Workers Free plan) for the XivMediaPlayer plugin fork
(github.com/mrbjnb/XivMediaPlayer, folder `repos/plugin` beside this one):
1. **TV registry**: HTTP routes with the same JSON as Sebane1's original server.
2. **Watch-together sync**: one WebSocket room per area (everyone loads a new link paused, auto start when all loaded, host position shared with clock sync).

Banners, venue settings, events, Discord login and media history are not included. Licence AGPL-3.0; keep the credit to Sebane1.

## Main files

| File | What |
|---|---|
| `src/index.ts` | Router; routes `/api/rooms/...` to the Durable Objects |
| `src/tvRegistry.ts` | `TvRegistry` Durable Object: all TV placements (SQLite storage) |
| `src/syncRoom.ts` | `SyncRoom` Durable Object: one per area, hibernatable WebSockets |
| `src/env.ts` | Bindings and variables type |
| `PROTOCOL.md` | **The only place the message format is written down.** Change it with the code. |
| `test/sync-room.mjs` | Room tests against a local `wrangler dev` |
| `wrangler.jsonc` | Worker config, bindings, `EMPTY_ROOM_PAUSE_MS` |
| `XivMediaPlayer.Server/`, `Dockerfile` | Sebane1's original C# server, kept for reference; not deployed |

## Build and test

Build and test **on GitHub only** (Actions workflow `Check`, every push): `npm ci`, `npm run check` (type check),
`npm run build` (bundle, no deploy), `npm test` (Node 24). Do not run them on the user's PC.

## Rules

- **Every push to `main` deploys the live server** (Cloudflare Workers Builds). Ask before pushing to `main`, and before any push or tag at all.
- Documents-only branches (like `docs/memory-bank`) are not merged alone into `main`: they would redeploy for nothing. Merge them with the next server change, after asking.
- A plugin change that needs a message change: change `PROTOCOL.md` and the server first, test, then the plugin.
- Stay inside the Free plan limits; never add anything that needs a card.
- The repo is public. Never write links to videos, names of players, location keys, OwnerIds, player hashes, where people live, home-folder paths, log extracts, keys or cookies into code, tests, logs or `memory-bank/`.
- Commits: author `mrbjnb`, Claude as co-author.
- Short, simple answers to the user.
