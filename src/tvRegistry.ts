// TV placements: a port of the TV parts of Sebane1's RoomsController.cs
// (XivMediaPlayer.Server/Controllers/RoomsController.cs), same routes and JSON,
// without Discord login (turned off in this fork).
//
// Copyright (C) Sebane1 (original C# server) and NhaUwU (this port).
// Licensed under the GNU Affero General Public License v3.0, see LICENSE.

import { DurableObject } from "cloudflare:workers";
import type { Env } from "./env";

/** Same fields as TvPlacement in the original server's Models.cs (JSON in camelCase, as ASP.NET sends it). */
export interface TvPlacement {
  id: string;
  locationKey: string;
  positionX: number;
  positionY: number;
  positionZ: number;
  rotationX: number;
  rotationY: number;
  rotationZ: number;
  scaleX: number;
  scaleY: number;
  scaleAspectMode: number;
  ownerId: string;
  isLocked: boolean;
  opacity: number;
  isProjectorMode: boolean;
  screensaverColorR: number;
  screensaverColorG: number;
  screensaverColorB: number;
  screensaverStyle: number;
  idleBrandingUrl: string;
  visualEffectMode: number;
  effectIntensity: number;
  effectSpeed: number;
  // Kept so the plugin's JSON stays the same; Discord login is off, so these stay empty.
  discordOwnerId: string | null;
  allowedDiscordOwnerIdsJson: string | null;
  lastOwnerActivityUtc: string | null;
  // Not stored (NotMapped in the original); the client sends it with a request.
  bypassLock: boolean;
  lastUpdated: string;
}

export interface ApiResult {
  status: number;
  body?: TvPlacement | TvPlacement[];
  text?: string;
}

// Same limits as RoomsController.cs
const MAX_VISUAL_EFFECT_MODE = 7;
const MAX_EFFECT_INTENSITY = 2;
const MIN_EFFECT_SPEED = 0.1;
const MAX_EFFECT_SPEED = 3;
// Ephemeral grid cells lose their lock when nobody fetched them for 2 minutes (RoomsController.cs GetTvs/RegisterTv).
const GRID_FORFEIT_MS = 2 * 60 * 1000;

// Size limits added for this server (the free plan has daily limits, so refuse silly requests).
const MAX_ID_LENGTH = 128;
const MAX_URL_LENGTH = 4096;
const MAX_JSON_FIELD_LENGTH = 8192;
const MAX_BATCH_KEYS = 200;

const MULTI_TV_MESSAGE = "Multiple TVs exist for this location. Pass create=true to add another screen.";

/** Same as IsEphemeralGridKey in RoomsController.cs. */
export function isEphemeralGridKey(locationKey: string): boolean {
  return locationKey.startsWith("zone_") && locationKey.includes("_grid_");
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

/** Reads a JSON body field in any letter case (the plugin sends camelCase, older clients may send PascalCase). */
function pick(source: Record<string, unknown>, name: string): unknown {
  if (name in source) return source[name];
  const lower = name.toLowerCase();
  for (const key of Object.keys(source)) {
    if (key.toLowerCase() === lower) return source[key];
  }
  return undefined;
}

function num(source: Record<string, unknown>, name: string, fallback: number): number {
  const value = pick(source, name);
  const n = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  return Number.isFinite(n) ? n : fallback;
}

function int(source: Record<string, unknown>, name: string, fallback: number): number {
  return Math.trunc(num(source, name, fallback));
}

function bool(source: Record<string, unknown>, name: string, fallback: boolean): boolean {
  const value = pick(source, name);
  if (typeof value === "boolean") return value;
  if (typeof value === "string") return value.toLowerCase() === "true";
  return fallback;
}

function str(source: Record<string, unknown>, name: string, fallback: string, maxLength: number): string {
  const value = pick(source, name);
  return typeof value === "string" ? value.slice(0, maxLength) : fallback;
}

function nullableStr(source: Record<string, unknown>, name: string, maxLength: number): string | null {
  const value = pick(source, name);
  return typeof value === "string" ? value.slice(0, maxLength) : null;
}

/** Builds a TvPlacement from a request body, with the same defaults as Models.cs. */
export function parsePlacement(raw: unknown): TvPlacement | null {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return null;
  const s = raw as Record<string, unknown>;
  return {
    id: str(s, "id", "", MAX_ID_LENGTH),
    locationKey: "",
    positionX: num(s, "positionX", 0),
    positionY: num(s, "positionY", 0),
    positionZ: num(s, "positionZ", 0),
    rotationX: num(s, "rotationX", 0),
    rotationY: num(s, "rotationY", 0),
    rotationZ: num(s, "rotationZ", 0),
    scaleX: num(s, "scaleX", 0),
    scaleY: num(s, "scaleY", 0),
    scaleAspectMode: int(s, "scaleAspectMode", 0),
    ownerId: str(s, "ownerId", "", MAX_ID_LENGTH),
    isLocked: bool(s, "isLocked", false),
    opacity: num(s, "opacity", 1),
    isProjectorMode: bool(s, "isProjectorMode", false),
    screensaverColorR: num(s, "screensaverColorR", 0),
    screensaverColorG: num(s, "screensaverColorG", 0),
    screensaverColorB: num(s, "screensaverColorB", 0),
    screensaverStyle: int(s, "screensaverStyle", 0),
    idleBrandingUrl: str(s, "idleBrandingUrl", "", MAX_URL_LENGTH),
    visualEffectMode: int(s, "visualEffectMode", 0),
    effectIntensity: num(s, "effectIntensity", 0.65),
    effectSpeed: num(s, "effectSpeed", 1),
    discordOwnerId: null,
    allowedDiscordOwnerIdsJson: nullableStr(s, "allowedDiscordOwnerIdsJson", MAX_JSON_FIELD_LENGTH),
    lastOwnerActivityUtc: null,
    bypassLock: bool(s, "bypassLock", false),
    lastUpdated: new Date().toISOString(),
  };
}

/** Same as NormalizeVisualFx in RoomsController.cs. */
function normalizeVisualFx(p: TvPlacement): void {
  p.visualEffectMode = clamp(p.visualEffectMode, 0, MAX_VISUAL_EFFECT_MODE);
  p.effectIntensity = clamp(p.effectIntensity, 0, MAX_EFFECT_INTENSITY);
  p.effectSpeed = clamp(p.effectSpeed, MIN_EFFECT_SPEED, MAX_EFFECT_SPEED);
}

/** Same as ApplyPlacementFields in RoomsController.cs. */
function applyPlacementFields(target: TvPlacement, source: TvPlacement): void {
  target.positionX = source.positionX;
  target.positionY = source.positionY;
  target.positionZ = source.positionZ;
  target.rotationX = source.rotationX;
  target.rotationY = source.rotationY;
  target.rotationZ = source.rotationZ;
  target.scaleX = source.scaleX;
  target.scaleY = source.scaleY;
  target.scaleAspectMode = source.scaleAspectMode;
  target.opacity = source.opacity;
  target.isProjectorMode = source.isProjectorMode;
  target.screensaverColorR = source.screensaverColorR;
  target.screensaverColorG = source.screensaverColorG;
  target.screensaverColorB = source.screensaverColorB;
  target.screensaverStyle = source.screensaverStyle;
  target.idleBrandingUrl = source.idleBrandingUrl ?? "";
  target.visualEffectMode = source.visualEffectMode;
  target.effectIntensity = source.effectIntensity;
  target.effectSpeed = source.effectSpeed;
  target.isLocked = source.isLocked;
  if (source.allowedDiscordOwnerIdsJson !== null) {
    target.allowedDiscordOwnerIdsJson = source.allowedDiscordOwnerIdsJson;
  }
  target.ownerId = source.ownerId;
}

type TvRow = { data: string };

export class TvRegistry extends DurableObject<Env> {
  // Last time each area's TV list was fetched (in memory, like the static dictionary in the original).
  private lastFetchTimes = new Map<string, number>();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => {
      this.ctx.storage.sql.exec(`
        CREATE TABLE IF NOT EXISTS tvs (
          id TEXT PRIMARY KEY,
          location_key TEXT NOT NULL,
          data TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS tvs_location_key ON tvs (location_key);
      `);
    });
  }

  private loadRoom(locationKey: string): TvPlacement[] {
    return this.ctx.storage.sql
      .exec<TvRow>("SELECT data FROM tvs WHERE location_key = ?", locationKey)
      .toArray()
      .map((row) => JSON.parse(row.data) as TvPlacement);
  }

  private save(tv: TvPlacement): void {
    const stored: TvPlacement = { ...tv, bypassLock: false };
    this.ctx.storage.sql.exec(
      "INSERT INTO tvs (id, location_key, data) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET location_key = excluded.location_key, data = excluded.data",
      stored.id,
      stored.locationKey,
      JSON.stringify(stored),
    );
  }

  private idExists(id: string): boolean {
    return this.ctx.storage.sql.exec("SELECT 1 FROM tvs WHERE id = ?", id).toArray().length > 0;
  }

  /** GET /api/rooms/{locationKey}/tvs */
  async getTvs(locationKey: string): Promise<ApiResult> {
    const tvs = this.loadRoom(locationKey);
    const now = Date.now();

    if (isEphemeralGridKey(locationKey)) {
      const lastFetch = this.lastFetchTimes.get(locationKey);
      const gridEmpty = lastFetch !== undefined && now - lastFetch >= GRID_FORFEIT_MS;
      if (gridEmpty) {
        for (const tv of tvs) {
          if (tv.discordOwnerId || tv.allowedDiscordOwnerIdsJson || tv.isLocked) {
            tv.discordOwnerId = null;
            tv.allowedDiscordOwnerIdsJson = null;
            tv.isLocked = false;
            this.save(tv);
          }
        }
      }
    }

    this.lastFetchTimes.set(locationKey, now);
    return { status: 200, body: tvs };
  }

  /** POST /api/rooms/{locationKey}/tvs?create=true|false */
  async registerTv(locationKey: string, rawPlacement: unknown, create: boolean): Promise<ApiResult> {
    const placement = parsePlacement(rawPlacement);
    if (!placement) return { status: 400, text: "Invalid TV placement." };

    placement.locationKey = locationKey;
    placement.lastUpdated = new Date().toISOString();
    normalizeVisualFx(placement);

    const roomTvs = this.loadRoom(locationKey);
    let existing: TvPlacement | undefined;

    if (!create) {
      if (placement.id.trim() !== "") {
        existing = roomTvs.find((t) => t.id === placement.id);
      }
      // Legacy clients send a fresh random Id on every save but expect upsert-by-room.
      if (!existing && roomTvs.length === 1) {
        existing = roomTvs[0];
      }
    }

    if (placement.id.trim() === "") {
      placement.id = crypto.randomUUID();
    }

    if (existing) {
      let isForfeited = false;
      if (isEphemeralGridKey(locationKey)) {
        const lastFetch = this.lastFetchTimes.get(locationKey);
        if (lastFetch !== undefined && Date.now() - lastFetch >= GRID_FORFEIT_MS) {
          isForfeited = true;
        }
      }

      if (isForfeited) {
        existing.discordOwnerId = null;
        existing.allowedDiscordOwnerIdsJson = null;
        existing.isLocked = false;
      }

      // Ownership & lock check (the original's Discord branch is gone: Discord login is off).
      if (!isForfeited && !placement.bypassLock) {
        if (existing.isLocked && existing.ownerId !== placement.ownerId) {
          return { status: 403 };
        }
      }

      applyPlacementFields(existing, placement);
      existing.lastUpdated = placement.lastUpdated;
      this.save(existing);
      return { status: 200, body: existing };
    }

    if (create || roomTvs.length === 0) {
      // The original's primary key is the TV id; never overwrite a TV from another area.
      if (this.idExists(placement.id)) {
        placement.id = crypto.randomUUID();
      }
      this.save(placement);
      return { status: 200, body: placement };
    }

    return { status: 400, text: MULTI_TV_MESSAGE };
  }

  /** DELETE /api/rooms/{locationKey}/tvs/{tvId}?ownerId=...&bypassLock=... */
  async removeTv(locationKey: string, tvId: string, ownerId: string, bypassLock: boolean): Promise<ApiResult> {
    const tv = this.loadRoom(locationKey).find((t) => t.id === tvId);
    if (!tv) return { status: 404 };

    if (tv.ownerId !== ownerId && !bypassLock) {
      return { status: 403 };
    }

    this.ctx.storage.sql.exec("DELETE FROM tvs WHERE id = ?", tv.id);
    return { status: 200 };
  }

  /** POST /api/rooms/batch/tvs (body: list of location keys) */
  async getTvsBatch(rawKeys: unknown): Promise<ApiResult> {
    if (!Array.isArray(rawKeys) || rawKeys.length === 0) return { status: 400 };
    const keys = rawKeys.filter((k): k is string => typeof k === "string").slice(0, MAX_BATCH_KEYS);
    if (keys.length === 0) return { status: 400 };

    const tvs: TvPlacement[] = [];
    for (const key of new Set(keys)) {
      tvs.push(...this.loadRoom(key));
    }
    return { status: 200, body: tvs };
  }

  /**
   * Same rule as IsRoomMediaLockedAsync in RoomsController.cs: the area's media is locked
   * when any TV there is locked by someone else.
   */
  async isMediaLocked(locationKey: string, ownerId: string, bypassLock: boolean): Promise<boolean> {
    if (bypassLock) return false;
    return this.loadRoom(locationKey).some((t) => t.isLocked && t.ownerId !== ownerId);
  }
}
