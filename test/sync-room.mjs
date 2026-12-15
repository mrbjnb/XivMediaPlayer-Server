// Room lifecycle tests against a local `wrangler dev`. Only Node built-ins.
// Licensed under the GNU Affero General Public License v3.0, see LICENSE.

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

const PORT = 8799;
/** How long the room must be empty before it pauses (30 s on the real server). */
const EMPTY_PAUSE_MS = 2000;
const URL_A = "https://example.com/a.mp4";

let server;
let stateDir;
let serverLog = "";
const clients = new Set();

before(async () => {
  stateDir = await mkdtemp(join(tmpdir(), "sync-room-"));
  server = spawn(
    "node_modules/.bin/wrangler",
    ["dev", "--ip", "127.0.0.1", "--port", String(PORT), "--persist-to", stateDir,
      "--var", `EMPTY_ROOM_PAUSE_MS:${EMPTY_PAUSE_MS}`],
    // Own process group, so the workerd child is stopped too.
    { detached: true, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, WRANGLER_SEND_METRICS: "false" } },
  );
  server.stdout.on("data", (d) => (serverLog += d));
  server.stderr.on("data", (d) => (serverLog += d));

  for (let i = 0; i < 240; i++) {
    if (server.exitCode !== null) break;
    try {
      const res = await fetch(`http://127.0.0.1:${PORT}/api/rooms/time`);
      if (res.ok) return;
    } catch {
      // not listening yet
    }
    await sleep(250);
  }
  throw new Error(`wrangler dev did not start:\n${serverLog}`);
});

after(async () => {
  for (const client of clients) client.socket.close();
  if (server && server.exitCode === null) {
    const exited = new Promise((resolve) => server.once("exit", resolve));
    process.kill(-server.pid, "SIGTERM");
    await exited;
  }
  if (stateDir) await rm(stateDir, { recursive: true, force: true });
});

/** A player: keeps every message, so a test can wait for one that already arrived. */
async function connect(room, ownerId, player = `hash-${ownerId}`) {
  const socket = new WebSocket(`ws://127.0.0.1:${PORT}/api/rooms/${room}/sync?ownerId=${ownerId}&player=${player}`);
  const messages = [];
  const listeners = new Set();
  let cursor = 0;

  socket.addEventListener("message", (event) => {
    messages.push(JSON.parse(event.data));
    for (const listener of listeners) listener();
  });
  const closed = new Promise((resolve) => socket.addEventListener("close", (event) => resolve(event.code)));

  const client = {
    socket,
    messages,
    closed,
    send: (message) => socket.send(JSON.stringify(message)),
    /** The first message from the cursor on that matches; moves the cursor past it. */
    next(match, timeoutMs = 3000) {
      return new Promise((resolve, reject) => {
        const look = () => {
          while (cursor < messages.length) {
            const message = messages[cursor++];
            if (match(message)) {
              clearTimeout(timer);
              listeners.delete(look);
              resolve(message);
              return;
            }
          }
        };
        const timer = setTimeout(() => {
          listeners.delete(look);
          reject(new Error(`${ownerId}: no matching message; got ${JSON.stringify(messages)}`));
        }, timeoutMs);
        listeners.add(look);
        look();
      });
    },
    async leave() {
      socket.close(1000, "bye");
      await closed;
      await sleep(200); // let the room handle the close
    },
  };
  clients.add(client);
  client.welcome = await client.next((m) => m.type === "welcome");
  return client;
}

const phase = (name) => (m) => m.type === "state" && m.phase === name;
const newRoom = () => `test-${crypto.randomUUID()}`;

/** Fails if a matching message shows up within the time. */
async function never(client, match, ms = 700) {
  await sleep(ms);
  assert.equal(client.messages.find(match), undefined);
}

test("two players load, then the video starts by itself", async () => {
  const room = newRoom();
  const a = await connect(room, "a");
  const b = await connect(room, "b");

  a.send({ type: "load", url: URL_A });
  const waiting = await b.next(phase("waiting"));
  await a.next(phase("waiting"));

  a.send({ type: "loaded", loadId: waiting.loadId });
  await never(a, phase("playing"));

  b.send({ type: "loaded", loadId: waiting.loadId });
  for (const client of [a, b]) {
    const playing = await client.next(phase("playing"));
    assert.ok(playing.atServerMs > playing.serverTime, "start lead");
  }
});

test("a reconnect while waiting does not block the start", async () => {
  const room = newRoom();
  const a = await connect(room, "a");
  const oldB = await connect(room, "b");

  a.send({ type: "load", url: URL_A });
  const waiting = await oldB.next(phase("waiting"));
  a.send({ type: "loaded", loadId: waiting.loadId });

  // B's connection died without the server noticing, and B connects again.
  const b = await connect(room, "b");
  assert.equal(b.welcome.phase, "waiting");
  b.send({ type: "loaded", loadId: waiting.loadId });
  await a.next(phase("playing"));
});

test("a replaced connection is closed and never shown as failed", async () => {
  const room = newRoom();
  const a = await connect(room, "a");
  const oldB = await connect(room, "b");

  a.send({ type: "load", url: URL_A });
  const waiting = await oldB.next(phase("waiting"));

  const b = await connect(room, "b");
  await sleep(1000);
  const stateAfterOneSecond = oldB.socket.readyState;
  assert.equal(await Promise.race([oldB.closed, sleep(15_000, "no close event")]), 4001,
    `readyState after 1 s: ${stateAfterOneSecond}`);
  b.send({ type: "loaded", loadId: waiting.loadId });
  await a.next((m) => m.type === "members" && m.members.some((x) => x.playerHash === "hash-b" && x.status === "ready"));
  await never(a, (m) => m.type === "members" && m.members.some((x) => x.status === "error"));
});

test("an empty room keeps playing through a short drop", async () => {
  const room = newRoom();
  const a = await connect(room, "a");
  a.send({ type: "load", url: URL_A, positionMs: 10_000 });
  const waiting = await a.next(phase("waiting"));
  a.send({ type: "loaded", loadId: waiting.loadId });
  await a.next(phase("playing"));
  await a.leave();

  await sleep(EMPTY_PAUSE_MS / 4);
  const back = await connect(room, "a");
  assert.equal(back.welcome.phase, "playing");
});

test("an empty room pauses where it was after the limit", async () => {
  const room = newRoom();
  const a = await connect(room, "a");
  a.send({ type: "load", url: URL_A, positionMs: 10_000 });
  const waiting = await a.next(phase("waiting"));
  a.send({ type: "loaded", loadId: waiting.loadId });
  await a.next(phase("playing"));
  await sleep(1500); // 1 s start lead, then about half a second of video
  await a.leave();

  await sleep(EMPTY_PAUSE_MS + 1000);
  const back = await connect(room, "a");
  assert.equal(back.welcome.phase, "paused");
  assert.ok(back.welcome.positionMs >= 10_000 && back.welcome.positionMs < 12_000,
    `the time nobody was there is not counted: ${back.welcome.positionMs}`);
});

test("a waiting room left empty past the limit comes back paused", async () => {
  const room = newRoom();
  const a = await connect(room, "a");
  a.send({ type: "load", url: URL_A, positionMs: 5_000 });
  await a.next(phase("waiting"));
  await a.leave();

  await sleep(EMPTY_PAUSE_MS + 1000);
  const back = await connect(room, "a");
  assert.equal(back.welcome.phase, "paused");
  assert.equal(back.welcome.positionMs, 5_000);
});

test("with nobody connected the video does not start by itself", async () => {
  const room = newRoom();
  const a = await connect(room, "a");
  a.send({ type: "load", url: URL_A });
  await a.next(phase("waiting"));
  await a.leave();

  const back = await connect(room, "a");
  assert.equal(back.welcome.phase, "waiting");
});
