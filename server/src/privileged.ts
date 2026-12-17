// Privileged host-side reader for the Starbird bot's local state.
//
// Runs outside the action sandbox so it can open the bot's SQLite database
// read-only, stat its files, and check whether the bot process is alive.
// It only reads; nothing here writes to the bot, its database, or the host.

import { Database } from "bun:sqlite";
import { readdirSync, readFileSync, readlinkSync, statSync } from "node:fs";
import { join } from "node:path";
import { definePrivilegedContracts, definePrivilegedHandlers, z } from "@hatch/space-sdk";

// Absolute: the privileged runner's HOME is not guaranteed to be the user's.
const HOME = "/home/hatch";
const BOT_ROOT = join(HOME, "workspace/meteion-bot/Meteion");
const BOT_DB = join(BOT_ROOT, "src/meteion.db");
const SNAPSHOT_DIR = join(HOME, "workspace/meteion-bot/snapshots");
const TIME_ZONE = "America/Sao_Paulo";


export const contracts = definePrivilegedContracts({
  readBotSnapshot: {
    request: z.object({}),
    response: z.object({
  capturedAt: z.string(),
  service: z.object({
    active: z.boolean(),
    pid: z.number().nullable(),
    uptimeSec: z.number().nullable(),
  }),
  commandCount: z.number(),
  totals: z.object({
    messages: z.number(),
    voiceMs: z.number(),
    musicMs: z.number(),
    musicRequests: z.number(),
    invites: z.number(),
    events: z.number(),
  }),
  guilds: z.array(
    z.object({
      id: z.string(),
      // Real server name from the bot's name sync; "" in snapshots taken
      // before names were exported (UI falls back to the ID suffix).
      name: z.string().default(""),
      setupDone: z.boolean(),
      messages: z.number(),
      voiceMs: z.number(),
      events: z.number(),
      members: z.number(),
    }),
  ),
  // Per-guild daily activity, last 30 days (America/Sao_Paulo days).
  daily: z.array(
    z.object({
      day: z.string(),
      guildId: z.string(),
      messages: z.number(),
      voiceMs: z.number(),
    }),
  ),
  // Per-guild message counts for every day of the current month.
  heatmap: z.object({
    month: z.string(),
    cells: z.array(
      z.object({ day: z.string(), guildId: z.string(), messages: z.number() }),
    ),
  }),
  members: z.array(
    z.object({
      guildId: z.string(),
      userId: z.string(),
      name: z.string(),
      messages: z.number(),
      voiceMs: z.number(),
      invites: z.number(),
    }),
  ),
  music: z.object({
    topArtists: z.array(z.object({ artist: z.string(), count: z.number() })),
    recent: z.array(
      z.object({
        title: z.string(),
        artist: z.string().nullable(),
        ts: z.string(),
        guildId: z.string(),
      }),
    ),
  }),
  eventTypes: z.array(z.object({ type: z.string(), count: z.number() })),
  // Presence proxy (GuildPresences intent is not enabled): members with an
  // open voice session, plus distinct members with events in the last hour.
  // Defaults keep snapshots stored before this panel existed parseable.
  live: z
    .object({
      inVoice: z.array(
        z.object({
          guildId: z.string(),
          guildName: z.string(),
          userId: z.string(),
          name: z.string(),
          channelId: z.string(),
          startedAt: z.string(),
        }),
      ),
      recentlyActive: z.array(
        z.object({
          guildId: z.string(),
          guildName: z.string(),
          userId: z.string(),
          name: z.string(),
          lastEventAt: z.string(),
          lastType: z.string(),
          eventCount: z.number(),
        }),
      ),
    })
    .default({ inVoice: [], recentlyActive: [] }),
  // Recent mod_action events (same source as the bot's /modlog command).
  // actorName null = automated action.
  moderation: z
    .array(
      z.object({
        ts: z.string(),
        guildId: z.string(),
        guildName: z.string(),
        actorId: z.string().nullable(),
        actorName: z.string().nullable(),
        targetId: z.string().nullable(),
        targetName: z.string().nullable(),
        action: z.string(),
        detail: z.string().nullable(),
        value: z.number().nullable(),
      }),
    )
    .default([]),
  system: z.object({
    dbBytes: z.number(),
    walBytes: z.number(),
    eventCount: z.number(),
    lastEventAt: z.string().nullable(),
    lastDbSnapshotAt: z.string().nullable(),
    schemaVersion: z.string().nullable(),
  }),
}),
    timeoutMs: 30_000,
  },
});

export type BotSnapshot = z.infer<typeof contracts.readBotSnapshot.response>;

const dayFmt = new Intl.DateTimeFormat("en-CA", {
  timeZone: TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

function dayKey(date: Date): string {
  return dayFmt.format(date); // YYYY-MM-DD
}

function fileSize(path: string): number {
  try {
    return statSync(path).size;
  } catch {
    return 0;
  }
}

function botProcess(): { active: boolean; pid: number | null; uptimeSec: number | null } {
  try {
    const bootTime = Number(
      readFileSync("/proc/stat", "utf8").match(/^btime (\d+)$/m)?.[1] ?? 0,
    );
    const ticksPerSec = 100;
    for (const entry of readdirSync("/proc")) {
      if (!/^\d+$/.test(entry)) continue;
      let cmdline: string;
      try {
        cmdline = readFileSync(`/proc/${entry}/cmdline`, "utf8");
      } catch {
        continue;
      }
      if (!cmdline.includes("index.js")) continue;
      // The service runs `node index.js` with the bot's src/ as its working
      // directory; match on that so other node processes don't count.
      let cwd: string;
      try {
        cwd = readlinkSync(`/proc/${entry}/cwd`);
      } catch {
        continue;
      }
      if (cwd !== join(BOT_ROOT, "src")) continue;
      const stat = readFileSync(`/proc/${entry}/stat`, "utf8");
      const startTicks = Number(stat.slice(stat.lastIndexOf(")") + 2).split(" ")[19] ?? 0);
      const startedAtSec = bootTime + startTicks / ticksPerSec;
      return {
        active: true,
        pid: Number(entry),
        uptimeSec: Math.max(0, Math.floor(Date.now() / 1000 - startedAtSec)),
      };
    }
  } catch {
    // /proc unavailable: report inactive rather than guessing.
  }
  return { active: false, pid: null, uptimeSec: null };
}

function countSlashCommands(): number {
  let count = 0;
  const walk = (dir: string) => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.isDirectory()) walk(join(dir, entry.name));
      else if (entry.name.endsWith(".js")) count += 1;
    }
  };
  walk(join(BOT_ROOT, "src/slashcommands"));
  return count;
}

function lastDbSnapshotAt(): string | null {
  try {
    let latest = 0;
    for (const name of readdirSync(SNAPSHOT_DIR)) {
      if (!name.endsWith(".db")) continue;
      latest = Math.max(latest, statSync(join(SNAPSHOT_DIR, name)).mtimeMs);
    }
    return latest > 0 ? new Date(latest).toISOString() : null;
  } catch {
    return null;
  }
}

type Row = Record<string, unknown>;

function readSnapshot(): BotSnapshot {
  const now = new Date();
  try {
    statSync(BOT_DB);
  } catch (error) {
    throw new Error(
      `bot db not reachable at ${BOT_DB}: uid=${process.getuid?.()} home=${process.env.HOME ?? "?"} cwd=${process.cwd()} cause=${error instanceof Error ? error.message : String(error)}`,
    );
  }
  const db = new Database(BOT_DB, { readonly: true });
  try {
    const all = (sql: string): Row[] => db.query(sql).all() as Row[];

    const baseline = all(
      "SELECT guild_id, user_id, metric, value FROM baseline_counters",
    );
    const events = all(
      "SELECT ts, guild_id, user_id, type, target_id, value, meta FROM events ORDER BY ts ASC",
    );
    const sessions = all(
      "SELECT guild_id, user_id, channel_id, started_at, ended_at FROM voice_sessions",
    );
    const names = new Map<string, string>();
    for (const row of all("SELECT user_id, value FROM entries WHERE key = 'name'")) {
      try {
        const parsed: unknown = JSON.parse(String(row.value));
        if (typeof parsed === "string" && parsed.trim()) {
          names.set(String(row.user_id), parsed);
        }
      } catch {
        // Non-JSON name value: skip, fall back to ID suffix.
      }
    }
    // Real server names and member display names, synced by the bot itself
    // into meta key 'names' at startup and hourly. Synced display names win
    // over the older per-guild 'name' entries; those remain the fallback for
    // members who have since left (and so no longer sync).
    const guildNames = new Map<string, string>();
    const syncedNamesRaw = all("SELECT value FROM meta WHERE key = 'names'")[0]?.value;
    if (typeof syncedNamesRaw === "string") {
      try {
        const parsed = JSON.parse(syncedNamesRaw) as {
          guilds?: Record<string, unknown>;
          users?: Record<string, unknown>;
        };
        for (const [id, name] of Object.entries(parsed.guilds ?? {})) {
          if (typeof name === "string" && name.trim()) guildNames.set(id, name);
        }
        for (const [id, name] of Object.entries(parsed.users ?? {})) {
          if (typeof name === "string" && name.trim()) names.set(id, name);
        }
      } catch {
        // Malformed sync payload: keep entry names and ID fallbacks.
      }
    }
    const setupDone = new Map<string, boolean>();
    const guildIds = new Set<string>();
    for (const row of all("SELECT guild_id, setting, value FROM guild_config")) {
      const guildId = String(row.guild_id ?? "");
      if (!guildId) continue;
      guildIds.add(guildId);
      if (row.setting === "setupDone") setupDone.set(guildId, row.value === "true");
    }
    const schemaVersion =
      (all("SELECT value FROM meta WHERE key = 'schema_version'")[0]?.value as
        | string
        | undefined) ?? null;

    // Member aggregates: baseline counters plus everything recorded since.
    interface MemberAgg {
      guildId: string;
      userId: string;
      messages: number;
      voiceMs: number;
      invites: number;
    }
    const memberMap = new Map<string, MemberAgg>();
    const member = (guildId: string, userId: string): MemberAgg => {
      const key = `${guildId}:${userId}`;
      let agg = memberMap.get(key);
      if (!agg) {
        agg = { guildId, userId, messages: 0, voiceMs: 0, invites: 0 };
        memberMap.set(key, agg);
      }
      return agg;
    };
    let musicMs = 0;
    for (const row of baseline) {
      const guildId = String(row.guild_id);
      guildIds.add(guildId);
      const agg = member(guildId, String(row.user_id));
      const value = Number(row.value) || 0;
      if (row.metric === "messages") agg.messages += value;
      else if (row.metric === "voice_ms") agg.voiceMs += value;
      else if (row.metric === "invites") agg.invites += value;
      else if (row.metric === "music_ms") musicMs += value;
    }

    const todayKey = dayKey(now);
    const monthKey = todayKey.slice(0, 7);
    const dailyMap = new Map<string, { day: string; guildId: string; messages: number; voiceMs: number }>();
    const heatMap = new Map<string, { day: string; guildId: string; messages: number }>();
    const dailyCell = (day: string, guildId: string) => {
      const key = `${day}:${guildId}`;
      let cell = dailyMap.get(key);
      if (!cell) {
        cell = { day, guildId, messages: 0, voiceMs: 0 };
        dailyMap.set(key, cell);
      }
      return cell;
    };

    const eventTypeCounts = new Map<string, number>();
    const guildEventCounts = new Map<string, number>();
    const artistCounts = new Map<string, number>();
    const recentMusic: BotSnapshot["music"]["recent"] = [];
    let musicRequests = 0;
    let lastEventAt: string | null = null;

    for (const row of events) {
      const ts = String(row.ts);
      const guildId = String(row.guild_id);
      const type = String(row.type);
      guildIds.add(guildId);
      lastEventAt = ts;
      eventTypeCounts.set(type, (eventTypeCounts.get(type) ?? 0) + 1);
      guildEventCounts.set(guildId, (guildEventCounts.get(guildId) ?? 0) + 1);
      const day = dayKey(new Date(ts));
      if (type === "message") {
        if (row.user_id) member(guildId, String(row.user_id)).messages += 1;
        dailyCell(day, guildId).messages += 1;
        if (day.startsWith(monthKey)) {
          const key = `${day}:${guildId}`;
          const cell = heatMap.get(key) ?? { day, guildId, messages: 0 };
          cell.messages += 1;
          heatMap.set(key, cell);
        }
      } else if (type === "music_request") {
        musicRequests += 1;
        let title = "Unknown track";
        let artist: string | null = null;
        try {
          const meta = JSON.parse(String(row.meta ?? "{}")) as {
            title?: unknown;
            artist?: unknown;
          };
          if (typeof meta.title === "string" && meta.title) title = meta.title;
          if (typeof meta.artist === "string" && meta.artist) artist = meta.artist;
        } catch {
          // Keep defaults.
        }
        if (artist) artistCounts.set(artist, (artistCounts.get(artist) ?? 0) + 1);
        recentMusic.push({ title, artist, ts, guildId });
      }
    }

    for (const row of sessions) {
      const guildId = String(row.guild_id);
      guildIds.add(guildId);
      const started = new Date(String(row.started_at));
      const ended = row.ended_at ? new Date(String(row.ended_at)) : now;
      const durationMs = Math.max(0, ended.getTime() - started.getTime());
      member(guildId, String(row.user_id)).voiceMs += durationMs;
      dailyCell(dayKey(started), guildId).voiceMs += durationMs;
    }

    const members = [...memberMap.values()]
      .filter((m) => m.messages > 0 || m.voiceMs > 0 || m.invites > 0)
      .map((m) => ({
        ...m,
        name: names.get(m.userId) ?? `…${m.userId.slice(-4)}`,
      }))
      .sort((a, b) => b.voiceMs + b.messages * 60_000 - (a.voiceMs + a.messages * 60_000))
      .slice(0, 60);

    const guilds = [...guildIds].map((id) => {
      const guildMembers = members.filter((m) => m.guildId === id);
      return {
        id,
        name: guildNames.get(id) ?? "",
        setupDone: setupDone.get(id) ?? false,
        messages: guildMembers.reduce((sum, m) => sum + m.messages, 0),
        voiceMs: guildMembers.reduce((sum, m) => sum + m.voiceMs, 0),
        events: guildEventCounts.get(id) ?? 0,
        members: guildMembers.length,
      };
    });

    const cutoff = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
    const cutoffKey = dayKey(cutoff);

    const nameFor = (userId: string) => names.get(userId) ?? `…${userId.slice(-4)}`;
    const guildNameFor = (guildId: string) =>
      guildNames.get(guildId) ?? `Guild …${guildId.slice(-4)}`;

    // Live activity: open voice sessions are "in voice now"; distinct
    // members with any event in the last hour are "recently active".
    const inVoice = sessions
      .filter((row) => !row.ended_at)
      .map((row) => ({
        guildId: String(row.guild_id),
        guildName: guildNameFor(String(row.guild_id)),
        userId: String(row.user_id),
        name: nameFor(String(row.user_id)),
        channelId: String(row.channel_id ?? ""),
        startedAt: String(row.started_at),
      }))
      .sort((a, b) => a.startedAt.localeCompare(b.startedAt));

    const hourAgoMs = now.getTime() - 60 * 60 * 1000;
    const recentMap = new Map<
      string,
      BotSnapshot["live"]["recentlyActive"][number]
    >();
    for (const row of events) {
      if (!row.user_id) continue;
      const ts = String(row.ts);
      if (new Date(ts).getTime() < hourAgoMs) continue;
      const guildId = String(row.guild_id);
      const userId = String(row.user_id);
      const key = `${guildId}:${userId}`;
      const existing = recentMap.get(key);
      if (existing) {
        existing.eventCount += 1;
        existing.lastEventAt = ts;
        existing.lastType = String(row.type);
      } else {
        recentMap.set(key, {
          guildId,
          guildName: guildNameFor(guildId),
          userId,
          name: nameFor(userId),
          lastEventAt: ts,
          lastType: String(row.type),
          eventCount: 1,
        });
      }
    }
    const recentlyActive = [...recentMap.values()]
      .sort((a, b) => b.lastEventAt.localeCompare(a.lastEventAt))
      .slice(0, 25);

    // Moderation log: last 25 mod_action events, newest first. Meta carries
    // {action, detail?}; actor null = automated (see bot's /modlog).
    const moderation: BotSnapshot["moderation"] = events
      .filter((row) => row.type === "mod_action")
      .slice(-25)
      .reverse()
      .map((row) => {
        let action = "action";
        let detail: string | null = null;
        try {
          const meta = JSON.parse(String(row.meta ?? "{}")) as {
            action?: unknown;
            detail?: unknown;
          };
          if (typeof meta.action === "string" && meta.action) action = meta.action;
          if (typeof meta.detail === "string" && meta.detail) detail = meta.detail;
        } catch {
          // Keep defaults.
        }
        const guildId = String(row.guild_id);
        const actorId = row.user_id ? String(row.user_id) : null;
        const targetId = row.target_id ? String(row.target_id) : null;
        return {
          ts: String(row.ts),
          guildId,
          guildName: guildNameFor(guildId),
          actorId,
          actorName: actorId ? nameFor(actorId) : null,
          targetId,
          targetName: targetId ? nameFor(targetId) : null,
          action,
          detail,
          value:
            row.value === null || row.value === undefined
              ? null
              : Number(row.value),
        };
      });

    return {
      capturedAt: now.toISOString(),
      service: botProcess(),
      commandCount: countSlashCommands(),
      totals: {
        messages: members.reduce((sum, m) => sum + m.messages, 0),
        voiceMs: members.reduce((sum, m) => sum + m.voiceMs, 0),
        musicMs,
        musicRequests,
        invites: members.reduce((sum, m) => sum + m.invites, 0),
        events: events.length,
      },
      guilds,
      daily: [...dailyMap.values()]
        .filter((cell) => cell.day >= cutoffKey)
        .sort((a, b) => a.day.localeCompare(b.day)),
      heatmap: {
        month: monthKey,
        cells: [...heatMap.values()].sort((a, b) => a.day.localeCompare(b.day)),
      },
      members,
      music: {
        topArtists: [...artistCounts.entries()]
          .map(([artist, count]) => ({ artist, count }))
          .sort((a, b) => b.count - a.count)
          .slice(0, 8),
        recent: recentMusic.slice(-10).reverse(),
      },
      eventTypes: [...eventTypeCounts.entries()]
        .map(([type, count]) => ({ type, count }))
        .sort((a, b) => b.count - a.count),
      live: { inVoice, recentlyActive },
      moderation,
      system: {
        dbBytes: fileSize(BOT_DB),
        walBytes: fileSize(`${BOT_DB}-wal`),
        eventCount: events.length,
        lastEventAt,
        lastDbSnapshotAt: lastDbSnapshotAt(),
        schemaVersion,
      },
    };
  } finally {
    db.close();
  }
}

// Used by exporter/export.ts, which runs outside the sandbox on a per-minute
// hook and writes snapshot.json into the artifact directory.
export { readSnapshot };

export default definePrivilegedHandlers(contracts, {
  // The privileged runner is filesystem-sandboxed to the artifact directory,
  // so it cannot open the bot database directly. It reads the snapshot file
  // the per-minute exporter hook writes here instead.
  readBotSnapshot: async () => {
    const path = join(process.cwd(), "snapshot.json");
    let raw: string;
    try {
      raw = readFileSync(path, "utf8");
    } catch {
      throw new Error("snapshot.json not written yet by the exporter hook");
    }
    return contracts.readBotSnapshot.response.parse(JSON.parse(raw));
  },
});
