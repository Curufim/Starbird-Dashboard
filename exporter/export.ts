// Deterministic snapshot exporter. Runs outside the artifact sandbox via a
// per-minute hook (zero model tokens): reads the bot database read-only through
// the same aggregation the privileged handler defines, and writes
// snapshot.json into the artifact directory for the dashboard to pick up.

import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { readSnapshot } from "../server/src/privileged";

const artifactDir = dirname(dirname(fileURLToPath(import.meta.url)));
const snapshot = readSnapshot();
writeFileSync(join(artifactDir, "snapshot.json"), JSON.stringify(snapshot));
console.log(
  `snapshot ${snapshot.capturedAt} events=${snapshot.totals.events} active=${snapshot.service.active} inVoice=${snapshot.live.inVoice.length} recent=${snapshot.live.recentlyActive.length} mod=${snapshot.moderation.length}`,
);
