# Project Brief

## Purpose
Cloudflare Worker (TypeScript, Durable Objects, Workers Free plan) for the XivMediaPlayer plugin fork (github.com/mrbjnb/XivMediaPlayer, folder `repos/plugin` beside this one):
1. **TV registry:** HTTP routes with the same JSON as Sebane1's original server.
2. **Watch-together sync:** one WebSocket room per area (everyone loads a new link paused, auto start when all loaded, host position shared with clock sync).

Licence AGPL-3.0; keep the credit to Sebane1. Source link is served at `GET /`.

## Scope
TVs and media sync only (user's decision, 2026-12-14). Hosting must be free with no card and no chance of charges.

## Left out
Banners, venue settings, events, Discord login, media history. They are also switched off in the plugin.

## Message format
[PROTOCOL.md](../PROTOCOL.md) is the only place it is written down. Change it together with the code.

## Original server
Sebane1's C# server is kept in `XivMediaPlayer.Server/` with its `Dockerfile`, for reference; it is not deployed.
