// XivMediaPlayer-Server: TVs + watch-together sync for XIVMediaPlayer (modified by NhaUwU).
// Based on XivMediaPlayer.Server by Sebane1 (github.com/Sebane1/XivMediaPlayer).
// Licensed under the GNU Affero General Public License v3.0, see LICENSE.
// Source code: https://github.com/mrbjnb/XivMediaPlayer-Server

import { TvRegistry, type ApiResult } from "./tvRegistry";
import { SyncRoom } from "./syncRoom";
import { getRegistry, type Env } from "./env";

export { TvRegistry, SyncRoom };

const SOURCE_URL = "https://github.com/mrbjnb/XivMediaPlayer-Server";
const MAX_LOCATION_KEY_LENGTH = 256;
const MAX_BODY_BYTES = 64 * 1024;

function toResponse(result: ApiResult): Response {
  if (result.body !== undefined) return Response.json(result.body, { status: result.status });
  if (result.text !== undefined) return new Response(result.text, { status: result.status });
  return new Response(null, { status: result.status });
}

async function readJson(request: Request): Promise<unknown> {
  const text = await request.text();
  if (text.length > MAX_BODY_BYTES) throw new RangeError("Body too large");
  return JSON.parse(text);
}

function decodeSegment(segment: string): string | null {
  try {
    const value = decodeURIComponent(segment);
    return value.length > 0 && value.length <= MAX_LOCATION_KEY_LENGTH ? value : null;
  } catch {
    return null;
  }
}

async function handle(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const method = request.method.toUpperCase();
  // Split before decoding, so an encoded "/" inside a location key stays part of the key.
  const parts = url.pathname.split("/").filter((p) => p.length > 0);

  if (parts.length === 0) {
    return new Response(`XivMediaPlayer sync server. Source code (AGPL-3.0): ${SOURCE_URL}\n`);
  }

  if (parts[0] !== "api" || parts[1] !== "rooms") {
    return new Response("Not found", { status: 404 });
  }

  // GET /api/rooms/time
  if (parts.length === 3 && parts[2] === "time" && method === "GET") {
    return Response.json(Date.now());
  }

  // POST /api/rooms/batch/tvs
  if (parts.length === 4 && parts[2] === "batch" && parts[3] === "tvs" && method === "POST") {
    let keys: unknown;
    try {
      keys = await readJson(request);
    } catch {
      return new Response("Invalid JSON body.", { status: 400 });
    }
    return toResponse(await getRegistry(env).getTvsBatch(keys));
  }

  if (parts.length < 4) return new Response("Not found", { status: 404 });

  const locationKey = decodeSegment(parts[2]);
  if (locationKey === null) return new Response("Invalid location key.", { status: 400 });

  // GET /api/rooms/{locationKey}/sync  (WebSocket for watch-together sync)
  if (parts.length === 4 && parts[3] === "sync" && method === "GET") {
    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
      return new Response("Expected a WebSocket upgrade.", { status: 426 });
    }
    const room = env.SYNC_ROOM.get(env.SYNC_ROOM.idFromName(locationKey));
    const headers = new Headers(request.headers);
    headers.set("X-Location-Key", encodeURIComponent(locationKey));
    return room.fetch(new Request(request.url, { method: "GET", headers }));
  }

  if (parts[3] !== "tvs") return new Response("Not found", { status: 404 });
  const registry = getRegistry(env);

  // GET /api/rooms/{locationKey}/tvs
  if (parts.length === 4 && method === "GET") {
    return toResponse(await registry.getTvs(locationKey));
  }

  // POST /api/rooms/{locationKey}/tvs?create=true
  if (parts.length === 4 && method === "POST") {
    let body: unknown;
    try {
      body = await readJson(request);
    } catch {
      return new Response("Invalid JSON body.", { status: 400 });
    }
    const create = url.searchParams.get("create")?.toLowerCase() === "true";
    return toResponse(await registry.registerTv(locationKey, body, create));
  }

  // DELETE /api/rooms/{locationKey}/tvs/{tvId}?ownerId=...&bypassLock=...
  if (parts.length === 5 && method === "DELETE") {
    const tvId = decodeSegment(parts[4]);
    if (tvId === null) return new Response("Invalid TV id.", { status: 400 });
    const ownerId = url.searchParams.get("ownerId") ?? "";
    const bypassLock = url.searchParams.get("bypassLock")?.toLowerCase() === "true";
    return toResponse(await registry.removeTv(locationKey, tvId, ownerId, bypassLock));
  }

  return new Response("Not found", { status: 404 });
}

export default {
  async fetch(request, env): Promise<Response> {
    try {
      return await handle(request, env);
    } catch (err) {
      console.error("Unhandled error", err);
      return new Response("Server error", { status: 500 });
    }
  },
} satisfies ExportedHandler<Env>;
