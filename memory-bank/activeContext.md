# Active Context

## For the human
- Working on: the memory bank (TASK001), rebuilt in the standard layout.
- Works now: the server is deployed from `main` (`5dbac7e`); 7 room tests pass in the Check workflow.
- Blocked / waiting on: your OK to push `docs/memory-bank` (reviewed 2026-12-15, findings fixed).
- Next decision you need to make: push the docs branch now (do not merge it into `main` alone; that redeploys the server).

## Current focus
Finish the memory bank (waiting for the push) (documents only, branch `docs/memory-bank`; reviewed 2026-12-15, findings fixed). No server change is planned for plugin 0.1.8.4; change the server only if the plugin's new sync debug log shows a server-side cause.

## Open tasks
- TASK001 — in progress — reviewed, waiting for your OK to push — [record](tasks/TASK001-create-memory-bank.md)

## Recently finished (last ~5)
- Room lifecycle fixes — deployed 2026-12-15 (`5dbac7e`). No task record; see `progress.md`.

## Next steps
1. Memory bank reviewed; ask before pushing the docs branch only.
2. Merge the docs branch into `main` only together with the next server change, after asking.
3. Later: shared queue for the room (new `queue` message, server first).

## Decisions to preserve
- Every push to `main` deploys: ask first.
- The docs branch is not merged alone into `main`.
- Message format only in `PROTOCOL.md`.
- Free plan only; nothing that needs a card.
- No private details in this public memory bank.
