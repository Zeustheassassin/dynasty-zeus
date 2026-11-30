// ============================================================
// The shipped availability model (stage 9; scripts/model/fit-availability.ts
// → models/availability.json, 4 KB), typed, for the browser (Simulator,
// Gameday) and the projection cron alike. Client-safe.
// ============================================================

import type { AvailabilityModel } from "./availability";
import availabilityJson from "./models/availability.json";

export const AVAILABILITY_MODEL = availabilityJson as unknown as AvailabilityModel;

/** Inactives come out about 90 minutes before kickoff: from then on a Questionable player who isn't ruled out plays. */
export const INACTIVES_OUT_MS = 90 * 60_000;
