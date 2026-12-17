// Starbird Dashboard actions.
//
// Data path: refreshSnapshot reads the bot's local SQLite database through a
// privileged host handler (read-only, deterministic, no model involved) and
// stores one aggregated snapshot row. If that read fails, it falls back to a
// background agent task that gathers the same data and saves it through
// saveSnapshot. The client only ever reads stored snapshots.

import {
defineAction,
finishBackgroundRefresh,
refreshData,
refreshStatus,
refreshStatusSchema,
startBackgroundRefresh,
z,
type ActionsModule,
type Ctx,
} from "@hatch/space-sdk";
import { desc, eq } from "drizzle-orm";
import { contracts } from "@space/privileged";
import * as schema from "./schema";

const REFRESH_KEY = "bot-snapshot";
const snapshotSchema = contracts.readBotSnapshot.response;
type BotSnapshot = z.infer<typeof snapshotSchema>;

async function saveSnapshotRow(ctx: Ctx, snapshot: BotSnapshot): Promise<void> {
  const db = ctx.db<typeof schema>();
  await db.insert(schema.snapshots).values({
    payload: JSON.stringify(snapshot),
    capturedAt: new Date(snapshot.capturedAt),
  });
  // Keep the last 48 snapshots; older rows carry nothing the UI shows.
  const rows = await db
    .select({ id: schema.snapshots.id })
    .from(schema.snapshots)
    .orderBy(desc(schema.snapshots.id));
  for (const row of rows.slice(48)) {
    await db.delete(schema.snapshots).where(eq(schema.snapshots.id, row.id));
  }
}

export const Actions = {
  getDashboard: defineAction({
    description:
      "Returns the latest stored Starbird bot snapshot and refresh status.",
    request: z.object({}),
    response: z.object({
      snapshot: snapshotSchema.nullable(),
      status: refreshStatusSchema,
    }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const [latest] = await db
        .select()
        .from(schema.snapshots)
        .orderBy(desc(schema.snapshots.id))
        .limit(1);
      let snapshot: BotSnapshot | null = null;
      if (latest) {
        const parsed = snapshotSchema.safeParse(JSON.parse(latest.payload));
        snapshot = parsed.success ? parsed.data : null;
      }
      return { snapshot, status: await refreshStatus(ctx, REFRESH_KEY) };
    },
  }),

  refreshSnapshot: defineAction({
    description:
      "Pulls the latest exported Starbird bot snapshot (the exporter rewrites it every minute) into the dashboard and returns when that snapshot was captured. Runs on schedule and from the Refresh button.",
    request: z.object({}),
    response: z.object({
      status: refreshStatusSchema,
      mode: z.enum(["direct", "agent"]),
      directError: z.string().nullable(),
      capturedAt: z.string().nullable(),
    }),
    privileged: [contracts.readBotSnapshot],
    async handler(ctx) {
      let directError: string | null = null;
      let capturedAt: string | null = null;
      try {
        const status = await refreshData(ctx, REFRESH_KEY, {
          label: "bot data",
          isEmpty: () => false,
          fetch: async () => {
            try {
              return await ctx.executePrivileged(contracts.readBotSnapshot, {});
            } catch (error) {
              directError =
                error instanceof Error ? error.message : String(error);
              throw error;
            }
          },
          save: async (snapshot) => {
            capturedAt = snapshot.capturedAt;
            await saveSnapshotRow(ctx, snapshot);
          },
        });
        ctx.invalidateQueries();
        return { status, mode: "direct" as const, directError: null, capturedAt };
      } catch (error) {
        directError ??=
          error instanceof Error ? error.message : String(error);
        // Direct host read unavailable: hand the same job to the agent, which
        // reads the bot database itself and returns through saveSnapshot.
        const status = await startBackgroundRefresh(ctx, REFRESH_KEY, {
          label: "bot data",
          expectsAction: "saveSnapshot",
          message: [
            "Refresh the Starbird Dashboard snapshot (space slug: starbird-dashboard).",
            "Read the Discord bot's local state read-only: SQLite database at ~/workspace/meteion-bot/Meteion/src/meteion.db (tables: baseline_counters, events, voice_sessions, entries, guild_config, meta), whether the `meteion` systemd service / bot process is active and its uptime, slash command count under ~/workspace/meteion-bot/Meteion/src/slashcommands, database file sizes, and latest file in ~/workspace/meteion-bot/snapshots.",
            "Aggregate exactly as the saveSnapshot action schema requires: totals and per-guild messages/voice (baseline_counters plus message events and voice_sessions since), per-guild daily messages/voice for the last 30 America/Sao_Paulo days, current-month per-day message heatmap cells, top members and guild names resolved from the meta table key 'names' JSON ({guilds:{id:name}, users:{id:displayName}}; entries key='name' as fallback for users, ID suffix only when no name exists), music requests with top artists and recent tracks from events type='music_request' meta, event type counts, live activity (inVoice from voice_sessions where ended_at IS NULL with channel_id/started_at; recentlyActive distinct users with events in the last hour with last event time/type/count), moderation (last 25 events type='mod_action': ts, guild, actor user_id null=automated, target_id, value, meta action/detail, names resolved), and system fields. Never read src/.env or any token. Message content is not stored in the database; do not invent any.",
            "Then call the saveSnapshot action of space starbird-dashboard with { snapshot }.",
          ].join("\n"),
        });
        ctx.invalidateQueries();
        return { status, mode: "agent" as const, directError, capturedAt: null };
      }
    },
  }),

  saveSnapshot: defineAction({
    description:
      "Saves a Starbird bot snapshot gathered by the background refresh task.",
    request: z.object({ snapshot: snapshotSchema }),
    response: z.object({ status: refreshStatusSchema }),
    async handler(ctx, args) {
      const status = await finishBackgroundRefresh(ctx, REFRESH_KEY, {
        label: "bot data",
        data: args.snapshot,
        isEmpty: () => false,
        save: (snapshot) => saveSnapshotRow(ctx, snapshot),
      });
      ctx.invalidateQueries();
      return { status };
    },
  }),
} satisfies ActionsModule;
