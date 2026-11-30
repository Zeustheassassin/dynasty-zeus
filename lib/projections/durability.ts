// ============================================================
// Each player's durability tag for the season (stage 13): games missed hurt
// over the two seasons before, the tag the availability fit graded
// (models/availability.json durability: × 0.952 durable / 1.062 some /
// 1.214 often on the weekly miss rate). Built offline once a season by
// scripts/model/build-durability-tags.ts into models/durability.json, keyed by
// Sleeper id; a season the file wasn't built for reads no tag (× 1).
// ============================================================

import durabilityJson from "./models/durability.json";
import type { DurabilityTag } from "./availability";

interface DurabilityFile {
  season: number;
  from: number[];
  builtAt: string;
  tags: Record<string, "d" | "s" | "o">;
}

export const DURABILITY = durabilityJson as DurabilityFile;
const TAG_OF: Readonly<Record<"d" | "s" | "o", DurabilityTag>> = { d: "durable", s: "some", o: "often" };

/** His tag for `season` (null: no tag, or the file is for another season). */
export function playerDurabilityTag(sleeperId: string, season: number | string | null | undefined, file: DurabilityFile = DURABILITY): DurabilityTag | null {
  if (Number(season) !== file.season) return null;
  const code = file.tags[sleeperId];
  return code ? TAG_OF[code] : null;
}
