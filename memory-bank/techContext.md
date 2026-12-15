# Tech Context

## Stack
TypeScript, Cloudflare Workers + Durable Objects (SQLite storage, hibernatable WebSockets). From `package.json`: wrangler 4.173.1, typescript 5.9.3, @cloudflare/workers-types 5.20261211.1; compatibility date 2026-12-01 (`wrangler.jsonc`). Tests need Node 24.

## Files
`src/index.ts` (router), `src/tvRegistry.ts`, `src/syncRoom.ts`, `src/env.ts`, `PROTOCOL.md`, `test/sync-room.mjs` (room tests against a local `wrangler dev`), `wrangler.jsonc` (bindings, `EMPTY_ROOM_PAUSE_MS`).

## Build and test (GitHub only; never on the user's PC)
GitHub Actions `Check` (`.github/workflows/check.yml`) on every push and pull request: `npm ci`, `npm run check` (type check), `npm run build` (bundle dry run), `npm test` (7 room tests).

## Deploy
- Cloudflare Workers Builds, linked in the Cloudflare dashboard (not in this repo): **every push to `main` deploys.** Other branches are built there too and may show "failure" in the dashboard; production is not affected (reason not checked). Source: the session notes; the setting is in the Cloudflare dashboard. The deploy of `5dbac7e` is confirmed on GitHub.
- Ask before any push, and especially before pushing `main`.

## Limits in the code (`src/syncRoom.ts`)
50 connections per area, messages up to 16 KiB, URL up to 4096 characters, title 512, playlist 8192.

## Free plan
- Free plan (Cloudflare docs): WebSocket protocol pings and server-to-player messages are free. Player-to-server messages count as requests, including the plugin's JSON `ping` (every 2 s for the first 5, then every 30 s) (checked 2026-12-15). Over a daily limit the Worker returns errors until 00:00 UTC; it is never billed (checked 2026-12-14). Source: [Cloudflare pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/), note 2; `RoomSyncClient.cs` `PingLoopAsync` in the plugin repo.

## Conventions
- Commits: author `mrbjnb`, Claude as co-author.
- A plugin change needing a message change: `PROTOCOL.md` and the server first, test, then the plugin.
- `AGENTS.md` only, no `CLAUDE.md` (Claude Code 2.1.277 or later reads it by itself).
- Memory bank is public on GitHub in both repos (user's decision, 2026-12-15).

## Not verified
Anything in the real game: start closeness between players, how fast Cloudflare drops a dead connection, behaviour under Wine.
