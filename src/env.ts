// Licensed under the GNU Affero General Public License v3.0, see LICENSE.

import type { TvRegistry } from "./tvRegistry";
import type { SyncRoom } from "./syncRoom";

export interface Env {
  TV_REGISTRY: DurableObjectNamespace<TvRegistry>;
  SYNC_ROOM: DurableObjectNamespace<SyncRoom>;
  /** How long a room must be empty before it pauses, in ms. */
  EMPTY_ROOM_PAUSE_MS?: string;
}

/** The single object that holds every TV placement. */
export function getRegistry(env: Env): DurableObjectStub<TvRegistry> {
  return env.TV_REGISTRY.get(env.TV_REGISTRY.idFromName("global"));
}
