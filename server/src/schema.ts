import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

// One row per refresh: the full aggregated bot snapshot as JSON.
export const snapshots = sqliteTable("snapshots", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  payload: text("payload").notNull(),
  capturedAt: integer("captured_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

// Legacy: user-chosen guild labels from before the bot synced real server
// names into its meta table. No longer read or written; kept so existing
// rows are preserved.
export const guildLabels = sqliteTable("guild_labels", {
  guildId: text("guild_id").primaryKey(),
  label: text("label").notNull(),
});
