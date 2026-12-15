# XivMediaPlayer-Server

TV and watch-together sync server for [XIVMediaPlayer](https://github.com/mrbjnb/XivMediaPlayer) (modified by NhaUwU),
running as a Cloudflare Worker with Durable Objects (Workers Free plan).

- **TVs:** the same HTTP routes and JSON as the original server, so the plugin's TV code only needs the new address.
- **Sync:** a WebSocket per area: everyone loads a new link paused, it starts by itself when everyone has loaded
  (or when the host presses Play), and the host's position is shared with clock sync. See [PROTOCOL.md](PROTOCOL.md).
- Discord login, banners, venue settings, events and media history are not included.

## Credits

Based on **XivMediaPlayer.Server** by [Sebane1](https://github.com/Sebane1), from the
[XivMediaPlayer](https://github.com/Sebane1/XivMediaPlayer) repository. The TV routes in `src/tvRegistry.ts`
are a port of its `RoomsController.cs`. The original C# server is kept in `XivMediaPlayer.Server/`
(copied from mrbjnb/XivMediaPlayer commit `3c20869`, without its database files).

## Build

`npm ci`, then `npm run check` (type check), `npm run build` (bundle without deploying) and `npm test`
(room tests against a local `wrangler dev`, Node 24). GitHub Actions runs all three on every push.

## Licence

GNU Affero General Public License v3.0 (AGPL-3.0), the same as the original — see [LICENSE](LICENSE).
Anyone using a running copy of this server can get its source code here.
