// Watch-together sync for one area (location key). New for this fork; see PROTOCOL.md.
// Licensed under the GNU Affero General Public License v3.0, see LICENSE.

import { DurableObject } from "cloudflare:workers";
import { getRegistry, type Env } from "./env";

/** Delay between "start" and the moment everyone's video starts, so the message reaches everyone first. */
const START_LEAD_MS = 1000;
/** A host tick whose shared-clock time is further than this from the server's clock is stamped with the server's clock instead. */
const MAX_TICK_CLOCK_ERROR_MS = 10_000;
/** While playing, the room state is saved at most this often (control messages always save at once). */
const TICK_SAVE_INTERVAL_MS = 30_000;
const MAX_MESSAGE_BYTES = 16 * 1024;
const MAX_CONNECTIONS = 50;
const MAX_ID_LENGTH = 128;
const MAX_URL_LENGTH = 4096;
const MAX_TITLE_LENGTH = 512;
const MAX_PLAYLIST_LENGTH = 8192;
/** A room left empty at least this long pauses where it was (the EMPTY_ROOM_PAUSE_MS variable can change it). */
const DEFAULT_EMPTY_ROOM_PAUSE_MS = 30_000;
/** Close code for a connection that the same player replaced with a new one. */
const REPLACED_CLOSE_CODE = 4001;

type Phase = "idle" | "waiting" | "playing" | "paused";
type LoadStatus = "idle" | "loading" | "ready" | "error";

/** Per-connection data, kept on the WebSocket so it survives hibernation. */
interface Attachment {
  clientId: string;
  ownerId: string;
  playerHash: string;
  status: LoadStatus;
  loadId: number;
}

/** The area's media state. Saved in storage so it survives hibernation. */
interface RoomState {
  loadId: number;
  url: string;
  title: string;
  durationMs: number | null;
  playlistJson: string | null;
  hostOwnerId: string;
  phase: Phase;
  /** Video position (ms) at the shared-clock time atServerMs. */
  positionMs: number;
  /** Shared-clock time (server ms) when the video is at positionMs. May be in the future (start lead). */
  atServerMs: number;
  /** Players who disconnected while this load was waiting; the host sees them as an X. */
  left: string[];
  /** Server time when the last player left, or null while someone is here. */
  emptySince: number | null;
}

const EMPTY_STATE: RoomState = {
  loadId: 0,
  url: "",
  title: "",
  durationMs: null,
  playlistJson: null,
  hostOwnerId: "",
  phase: "idle",
  positionMs: 0,
  atServerMs: 0,
  left: [],
  emptySince: null,
};

type Message = Record<string, unknown>;

function asString(value: unknown, maxLength: number): string | null {
  return typeof value === "string" && value.length <= maxLength ? value : null;
}

function asNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function asPosition(value: unknown): number | null {
  const n = asNumber(value);
  return n !== null && n >= 0 ? Math.round(n) : null;
}

export class SyncRoom extends DurableObject<Env> {
  private state: RoomState | null = null;
  private locationKey: string | null = null;
  private lastTickSave = 0;

  // ---------- storage ----------

  private async getState(): Promise<RoomState> {
    if (this.state === null) {
      const saved = await this.ctx.storage.get<RoomState>("state");
      this.state = saved ? { ...EMPTY_STATE, ...saved } : { ...EMPTY_STATE };
    }
    return this.state;
  }

  private async saveState(state: RoomState): Promise<void> {
    this.state = state;
    await this.ctx.storage.put("state", state);
  }

  private async getLocationKey(): Promise<string> {
    if (this.locationKey === null) {
      this.locationKey = (await this.ctx.storage.get<string>("locationKey")) ?? "";
    }
    return this.locationKey;
  }

  // ---------- helpers ----------

  private sockets(except?: WebSocket): WebSocket[] {
    return this.ctx.getWebSockets().filter((ws) => ws !== except && ws.readyState === WebSocket.OPEN);
  }

  private attachment(ws: WebSocket): Attachment | null {
    try {
      return (ws.deserializeAttachment() as Attachment | null) ?? null;
    } catch {
      return null;
    }
  }

  private setAttachment(ws: WebSocket, att: Attachment): void {
    ws.serializeAttachment(att);
  }

  private send(ws: WebSocket, message: Message): void {
    try {
      ws.send(JSON.stringify(message));
    } catch {
      // The socket closed in the meantime; its close handler cleans up.
    }
  }

  private broadcast(message: Message, except?: WebSocket): void {
    const text = JSON.stringify(message);
    for (const ws of this.sockets(except)) {
      try {
        ws.send(text);
      } catch {
        // ignore, see send()
      }
    }
  }

  private emptyRoomPauseMs(): number {
    const value = Number(this.env.EMPTY_ROOM_PAUSE_MS);
    return value > 0 ? value : DEFAULT_EMPTY_ROOM_PAUSE_MS;
  }

  /** Where the video is now, on the shared clock. */
  private currentPosition(state: RoomState, now: number): number {
    if (state.phase !== "playing") return state.positionMs;
    return Math.max(0, state.positionMs + Math.max(0, now - state.atServerMs));
  }

  private stateMessage(state: RoomState, now: number): Message {
    return {
      type: "state",
      serverTime: now,
      loadId: state.loadId,
      url: state.url,
      title: state.title,
      durationMs: state.durationMs,
      playlistJson: state.playlistJson,
      hostOwnerId: state.hostOwnerId,
      phase: state.phase,
      positionMs: state.positionMs,
      atServerMs: state.atServerMs,
    };
  }

  /** Same rule as the original server: anyone may control the media unless a TV in the area is locked by someone else. */
  private async isLocked(ownerId: string, bypassLock: boolean): Promise<boolean> {
    const key = await this.getLocationKey();
    if (key === "") return false;
    return getRegistry(this.env).isMediaLocked(key, ownerId, bypassLock);
  }

  /** Sends the load status of everyone else to the host (only the host sees it, as icons above heads). */
  private sendMembersToHost(state: RoomState, except?: WebSocket): void {
    if (state.hostOwnerId === "") return;
    const members: { playerHash: string; status: LoadStatus }[] = [];
    const hostSockets: WebSocket[] = [];

    for (const ws of this.sockets(except)) {
      const att = this.attachment(ws);
      if (!att) continue;
      if (att.ownerId === state.hostOwnerId) {
        hostSockets.push(ws);
        continue;
      }
      if (att.loadId === state.loadId && att.playerHash !== "") {
        members.push({ playerHash: att.playerHash, status: att.status });
      }
    }
    for (const playerHash of state.left) {
      if (!members.some((m) => m.playerHash === playerHash)) {
        members.push({ playerHash, status: "error" });
      }
    }

    const message = { type: "members", loadId: state.loadId, members };
    for (const ws of hostSockets) this.send(ws, message);
  }

  /** While waiting: start by itself once nobody in the area is still loading. */
  private async maybeAutoStart(state: RoomState, now: number, except?: WebSocket): Promise<void> {
    if (state.phase !== "waiting") return;
    const sockets = this.sockets(except);
    if (sockets.length === 0) return; // nobody here to start it for
    for (const ws of sockets) {
      const att = this.attachment(ws);
      if (att && att.loadId === state.loadId && att.status === "loading") return;
    }
    const next: RoomState = { ...state, phase: "playing", atServerMs: now + START_LEAD_MS, left: [] };
    await this.saveState(next);
    this.broadcast(this.stateMessage(next, now), except);
  }

  private error(ws: WebSocket, code: string, message: string): void {
    this.send(ws, { type: "error", code, message });
  }

  // ---------- connection ----------

  async fetch(request: Request): Promise<Response> {
    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
      return new Response("Expected a WebSocket upgrade.", { status: 426 });
    }

    const url = new URL(request.url);
    const ownerId = url.searchParams.get("ownerId") ?? "";
    const playerHash = url.searchParams.get("player") ?? "";
    if (ownerId === "" || ownerId.length > MAX_ID_LENGTH || playerHash.length > MAX_ID_LENGTH) {
      return new Response("Missing or invalid ownerId/player.", { status: 400 });
    }

    // The same player connecting again replaces their old connection, which may be dead without the server knowing.
    for (const socket of this.sockets()) {
      const old = this.attachment(socket);
      if (!old || old.ownerId !== ownerId || old.playerHash !== playerHash) continue;
      this.setAttachment(socket, { ...old, loadId: -1 });
      socket.close(REPLACED_CLOSE_CODE, "replaced");
    }
    if (this.sockets().length >= MAX_CONNECTIONS) {
      return new Response("Too many connections in this area.", { status: 429 });
    }

    const keyHeader = request.headers.get("X-Location-Key");
    if (keyHeader !== null && (await this.getLocationKey()) === "") {
      this.locationKey = decodeURIComponent(keyHeader);
      await this.ctx.storage.put("locationKey", this.locationKey);
    }

    let state = await this.getState();
    const now = Date.now();

    // Someone is back. A room that was empty for long enough waits paused where the last player left it.
    if (state.emptySince !== null) {
      const longEmpty = now - state.emptySince >= this.emptyRoomPauseMs();
      if (longEmpty && (state.phase === "playing" || state.phase === "waiting")) {
        const positionMs = this.currentPosition(state, state.emptySince);
        state = { ...state, phase: "paused", positionMs, atServerMs: now, left: [] };
      }
      state = { ...state, emptySince: null };
      await this.saveState(state);
    }

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    this.ctx.acceptWebSocket(server);

    // Someone who arrives while the room waits joins the wait; anyone else just follows the current state.
    const waiting = state.phase === "waiting";
    const att: Attachment = {
      clientId: crypto.randomUUID(),
      ownerId,
      playerHash,
      status: waiting ? "loading" : "idle",
      loadId: state.loadId,
    };
    this.setAttachment(server, att);

    if (waiting && playerHash !== "" && state.left.includes(playerHash)) {
      await this.saveState({ ...state, left: state.left.filter((p) => p !== playerHash) });
    }

    this.send(server, { ...this.stateMessage(this.state ?? state, now), type: "welcome", clientId: att.clientId });
    if (waiting) this.sendMembersToHost(this.state ?? state);

    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer): Promise<void> {
    if (typeof raw !== "string" || raw.length > MAX_MESSAGE_BYTES) return;
    let msg: Message;
    try {
      const parsed: unknown = JSON.parse(raw);
      if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return;
      msg = parsed as Message;
    } catch {
      return;
    }
    const att = this.attachment(ws);
    if (!att) return;
    // Date.now() on Cloudflare is the time this message arrived (it only moves on I/O).
    const now = Date.now();

    switch (msg.type) {
      case "ping":
        // Clock sync: the client works out travel time and clock offset from t1 (its send time) and t2.
        this.send(ws, { type: "pong", t1: asNumber(msg.t1), t2: now });
        return;
      case "load":
        return this.onLoad(ws, att, msg, now);
      case "loaded":
        return this.onLoadResult(ws, att, msg, "ready", now);
      case "loadFailed":
        return this.onLoadResult(ws, att, msg, "error", now);
      case "play":
        return this.onPlay(ws, att, msg);
      case "pause":
        return this.onPause(ws, att, msg, now);
      case "seek":
        return this.onSeek(ws, att, msg, now);
      case "stop":
        return this.onStop(ws, att, msg, now);
      case "tick":
        return this.onTick(ws, att, msg, now);
      case "getState":
        this.send(ws, this.stateMessage(await this.getState(), now));
        return;
      default:
        return;
    }
  }

  async webSocketClose(ws: WebSocket, code: number, reason: string): Promise<void> {
    try {
      ws.close(code, reason);
    } catch {
      // already closed
    }
    await this.onDisconnect(ws);
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    await this.onDisconnect(ws);
  }

  private async onDisconnect(ws: WebSocket): Promise<void> {
    const att = this.attachment(ws);
    // A replaced connection: the player is still here on the new one.
    if (att?.loadId === -1) return;
    let state = await this.getState();

    if (state.emptySince === null && this.sockets(ws).length === 0) {
      state = { ...state, emptySince: Date.now() };
      await this.saveState(state);
    }
    if (!att || state.phase !== "waiting" || att.loadId !== state.loadId) return;

    let next = state;
    if (att.ownerId !== state.hostOwnerId && att.playerHash !== "" && !state.left.includes(att.playerHash)) {
      next = { ...state, left: [...state.left, att.playerHash] };
      await this.saveState(next);
    }
    this.sendMembersToHost(next, ws);
    await this.maybeAutoStart(next, Date.now(), ws);
  }

  // ---------- control messages (anyone, unless a TV here is locked by someone else) ----------

  private async checkControl(ws: WebSocket, att: Attachment, msg: Message): Promise<boolean> {
    const bypassLock = msg.bypassLock === true;
    if (await this.isLocked(att.ownerId, bypassLock)) {
      this.error(ws, "locked", "The TV in this area is locked by its owner.");
      return false;
    }
    return true;
  }

  /** Host pasted a link: everyone loads it paused, and the room waits. */
  private async onLoad(ws: WebSocket, att: Attachment, msg: Message, now: number): Promise<void> {
    const url = asString(msg.url, MAX_URL_LENGTH);
    if (url === null || url.trim() === "") {
      this.error(ws, "bad_request", "Missing url.");
      return;
    }
    if (!(await this.checkControl(ws, att, msg))) return;

    const state = await this.getState();
    const next: RoomState = {
      loadId: state.loadId + 1,
      url,
      title: asString(msg.title, MAX_TITLE_LENGTH) ?? "",
      durationMs: asPosition(msg.durationMs),
      playlistJson: asString(msg.playlistJson, MAX_PLAYLIST_LENGTH),
      hostOwnerId: att.ownerId,
      phase: "waiting",
      positionMs: asPosition(msg.positionMs) ?? 0,
      atServerMs: now,
      left: [],
      emptySince: null,
    };

    for (const socket of this.sockets()) {
      const a = this.attachment(socket);
      if (!a) continue;
      this.setAttachment(socket, { ...a, status: "loading", loadId: next.loadId });
    }

    await this.saveState(next);
    this.broadcast(this.stateMessage(next, now));
    this.sendMembersToHost(next);
  }

  /** A player finished loading (or failed to). */
  private async onLoadResult(ws: WebSocket, att: Attachment, msg: Message, status: LoadStatus, now: number): Promise<void> {
    const state = await this.getState();
    if (asNumber(msg.loadId) !== state.loadId || att.loadId !== state.loadId) return;

    this.setAttachment(ws, { ...att, status });
    if (state.phase === "waiting") {
      this.sendMembersToHost(state);
      await this.maybeAutoStart(state, now);
    } else {
      // Loaded after the host already started: send the current state so it can jump in.
      this.send(ws, this.stateMessage(state, now));
    }
  }

  /** Play now (also the host's "start without waiting"). */
  private async onPlay(ws: WebSocket, att: Attachment, msg: Message): Promise<void> {
    if (!(await this.checkControl(ws, att, msg))) return;
    // Read the clock again: the lock check took time, and everyone needs the full start lead.
    const now = Date.now();
    const state = await this.getState();
    if (state.loadId === 0 || state.url === "") return;

    const next: RoomState = {
      ...state,
      hostOwnerId: att.ownerId,
      phase: "playing",
      positionMs: asPosition(msg.positionMs) ?? this.currentPosition(state, now),
      atServerMs: now + START_LEAD_MS,
      left: [],
    };
    await this.saveState(next);
    this.broadcast(this.stateMessage(next, now));
  }

  private async onPause(ws: WebSocket, att: Attachment, msg: Message, now: number): Promise<void> {
    if (!(await this.checkControl(ws, att, msg))) return;
    const state = await this.getState();
    if (state.loadId === 0 || state.url === "") return;

    const next: RoomState = {
      ...state,
      hostOwnerId: att.ownerId,
      phase: "paused",
      positionMs: asPosition(msg.positionMs) ?? this.currentPosition(state, now),
      atServerMs: now,
      left: [],
    };
    await this.saveState(next);
    this.broadcast(this.stateMessage(next, now));
  }

  private async onSeek(ws: WebSocket, att: Attachment, msg: Message, now: number): Promise<void> {
    const positionMs = asPosition(msg.positionMs);
    if (positionMs === null) {
      this.error(ws, "bad_request", "Missing positionMs.");
      return;
    }
    if (!(await this.checkControl(ws, att, msg))) return;
    const state = await this.getState();
    if (state.loadId === 0 || state.url === "") return;

    const next: RoomState = { ...state, hostOwnerId: att.ownerId, positionMs, atServerMs: now };
    await this.saveState(next);
    this.broadcast(this.stateMessage(next, now));
    // The sender is the host now, and needs the load list while the room still waits.
    if (next.phase === "waiting") this.sendMembersToHost(next);
  }

  private async onStop(ws: WebSocket, att: Attachment, msg: Message, now: number): Promise<void> {
    if (!(await this.checkControl(ws, att, msg))) return;
    const state = await this.getState();
    const next: RoomState = {
      ...EMPTY_STATE,
      loadId: state.loadId,
      hostOwnerId: att.ownerId,
    };
    await this.saveState(next);
    this.broadcast(this.stateMessage(next, now));
  }

  /** The host's position every 2 s while playing. Friends compare it with their own time and jump if > 1 s off. */
  private async onTick(ws: WebSocket, att: Attachment, msg: Message, now: number): Promise<void> {
    const state = await this.getState();
    if (state.phase !== "playing" || att.ownerId !== state.hostOwnerId) return;
    if (asNumber(msg.loadId) !== null && asNumber(msg.loadId) !== state.loadId) return;

    const positionMs = asPosition(msg.positionMs);
    if (positionMs === null) return;
    let sharedTime = asNumber(msg.sharedTimeMs) ?? now;
    if (Math.abs(sharedTime - now) > MAX_TICK_CLOCK_ERROR_MS) sharedTime = now;

    const next: RoomState = { ...state, positionMs, atServerMs: sharedTime };
    this.state = next;
    if (now - this.lastTickSave >= TICK_SAVE_INTERVAL_MS) {
      this.lastTickSave = now;
      await this.saveState(next);
    }
    this.broadcast(this.stateMessage(next, now), ws);
  }
}
