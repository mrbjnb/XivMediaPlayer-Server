# Progress

## What works
- Worker with TV registry and sync rooms deployed from `main` (`5dbac7e`).
- Room lifecycle fixes: reconnects do not break a waiting room, a replaced connection is closed with 4001 and never counts as a failure, an empty room pauses after 30 s.
- 7 room tests pass in the Check workflow (run on `5dbac7e`, 2026-12-15).
- Live checks after the deploy: `/api/rooms/time` answers, WebSocket welcome works.

## What is left
- Shared queue for the room (new `queue` message, server first).
- No server change planned for plugin 0.1.8.4.

## Known issues and limits
- Untested in the game with two players: start closeness, 30 s empty-room pause, behaviour when the connection drops.
- Plugin 0.1.8.3 was tested in game on 2026-12-15 with one friend; the friend's video failed to load (likely a plugin-side link problem, not proven; see the plugin's `memory-bank/progress.md`). No server fault found.
- Host leaves during a video: nobody advances the queue.
- A link pasted on a silently dead connection is given up after 5 s (plugin side).
