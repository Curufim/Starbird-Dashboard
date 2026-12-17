import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { RefreshStatusLine, SafeAreaTopScrim } from "@hatch/space-sdk/client";
import {
Bar,
CartesianGrid,
ComposedChart,
Line,
ResponsiveContainer,
Tooltip,
XAxis,
YAxis,
} from "recharts";
import { api, type ApiResponse } from "./api";
import starbirdUrl from "./assets/starbird.png";

type Dashboard = ApiResponse<typeof api, "getDashboard">;
type Snapshot = NonNullable<Dashboard["snapshot"]>;

const ALL = "all";

function fmtInt(n: number): string {
  return n.toLocaleString("en-US");
}

function fmtHours(ms: number): string {
  const hours = ms / 3_600_000;
  return hours >= 100 ? `${fmtInt(Math.round(hours))}h` : `${hours.toFixed(1)}h`;
}

function fmtUptime(sec: number | null): string {
  if (sec == null) return "—";
  const d = Math.floor(sec / 86_400);
  const h = Math.floor((sec % 86_400) / 3_600);
  const m = Math.floor((sec % 3_600) / 60);
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
}

function fmtBytes(bytes: number): string {
  if (bytes >= 1_048_576) return `${(bytes / 1_048_576).toFixed(1)} MB`;
  if (bytes >= 1_024) return `${(bytes / 1_024).toFixed(0)} KB`;
  return `${bytes} B`;
}

function fmtWhen(iso: string | null): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function guildName(guild: { id: string; name: string }): string {
  // Real server name from the bot's name sync; ID suffix only when the bot
  // has no name for that guild (e.g. it is no longer a member there).
  return guild.name || `Guild …${guild.id.slice(-4)}`;
}

function fmtTimeSec(iso: string): string {
  return new Date(iso).toLocaleTimeString("en-US", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

function Panel({
  title,
  aside,
  children,
}: {
  title: string;
  aside?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="border border-[var(--border)] bg-[var(--surface)]">
      <header className="flex items-center justify-between gap-3 border-b border-[var(--border)] px-4 py-2.5">
        <h2 className="font-mono text-xs font-semibold tracking-[0.18em] text-[var(--dim)] uppercase">
          {title}
        </h2>
        {aside}
      </header>
      <div className="px-4 py-4">{children}</div>
    </section>
  );
}

function Stat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="min-w-0">
      <div className="font-mono text-[11px] tracking-[0.14em] text-[var(--dim)] uppercase">
        {label}
      </div>
      <div className="font-mono text-2xl font-semibold break-words text-[var(--text)]">
        {value}
      </div>
      {sub ? <div className="truncate text-xs text-[var(--dim)]">{sub}</div> : null}
    </div>
  );
}

function RankedBars({
  rows,
  format,
}: {
  rows: { name: string; value: number }[];
  format: (n: number) => string;
}) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  if (rows.length === 0) {
    return <p className="text-sm text-[var(--dim)]">No activity recorded yet.</p>;
  }
  return (
    <ol className="space-y-2">
      {rows.map((row, i) => (
        <li key={`${row.name}-${i}`} className="grid grid-cols-[1.5rem_1fr_auto] items-center gap-2">
          <span className="font-mono text-xs text-[var(--dim)]">{i + 1}</span>
          <span className="min-w-0">
            <span className="block truncate text-sm text-[var(--text)]">{row.name}</span>
            <span className="mt-0.5 block h-1.5 bg-[var(--surface-alt)]">
              <span
                className="block h-full bg-[var(--accent)]"
                style={{ width: `${Math.max(2, (row.value / max) * 100)}%` }}
              />
            </span>
          </span>
          <span className="font-mono text-sm text-[var(--text)]">{format(row.value)}</span>
        </li>
      ))}
    </ol>
  );
}

function Heatmap({ snapshot, guild }: { snapshot: Snapshot; guild: string }) {
  const { month, cells } = snapshot.heatmap;
  const [year = 2026, monthNum = 1] = month.split("-").map(Number);
  const daysInMonth = new Date(year, monthNum, 0).getDate();
  const firstWeekday = (new Date(year, monthNum - 1, 1).getDay() + 6) % 7; // Mon = 0
  const byDay = new Map<number, number>();
  for (const cell of cells) {
    if (guild !== ALL && cell.guildId !== guild) continue;
    const day = Number(cell.day.slice(8, 10));
    byDay.set(day, (byDay.get(day) ?? 0) + cell.messages);
  }
  const max = Math.max(1, ...byDay.values());
  const monthName = new Date(year, monthNum - 1, 1).toLocaleDateString("en-US", {
    month: "long",
    year: "numeric",
  });
  const color = (value: number) => {
    if (value === 0) return "#0e1822";
    const t = value / max;
    if (t < 0.25) return "#0b3a5c";
    if (t < 0.5) return "#0f5e96";
    if (t < 0.75) return "#1288c9";
    return "#22c8f5";
  };
  return (
    <div>
      <div className="mb-2 flex items-baseline justify-between">
        <span className="text-sm text-[var(--text)]">{monthName}</span>
        <span className="font-mono text-xs text-[var(--dim)]">
          messages/day · peak {fmtInt(max === 1 && byDay.size === 0 ? 0 : max)}
        </span>
      </div>
      <div className="grid grid-cols-7 font-mono text-[10px] text-[var(--dim)]">
        {["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"].map((d) => (
          <span key={d} className="pb-1 text-center">
            {d}
          </span>
        ))}
      </div>
      <div className="grid grid-cols-7">
        {Array.from({ length: firstWeekday }, (_, i) => (
          <span key={`blank-${i}`} className="aspect-square" />
        ))}
        {Array.from({ length: daysInMonth }, (_, i) => {
          const day = i + 1;
          const value = byDay.get(day) ?? 0;
          return (
            <span
              key={day}
              title={`${month}-${String(day).padStart(2, "0")}: ${fmtInt(value)} messages`}
              className="flex aspect-square items-center justify-center font-mono text-[10px]"
              style={{
                backgroundColor: color(value),
                color: value / max >= 0.5 ? "#00131c" : "#6b8296",
              }}
            >
              {day}
            </span>
          );
        })}
      </div>
    </div>
  );
}

export function App() {
  const queryClient = useQueryClient();
  const dashboard = useQuery({
    queryKey: ["dashboard"],
    queryFn: () => api.getDashboard({}),
    refetchInterval: 60_000,
  });
  const invalidate = () =>
    queryClient.invalidateQueries({ queryKey: ["dashboard"] });
  const [refreshNote, setRefreshNote] = useState("");
  const [refreshError, setRefreshError] = useState("");
  const refresh = useMutation({
    mutationFn: () => api.refreshSnapshot({}),
    onSuccess: (result) => {
      setRefreshError("");
      setRefreshNote(
        result.mode === "agent"
          ? "Direct read unavailable — refresh running in the background."
          : result.capturedAt
            ? `Refreshed · snapshot captured ${fmtTimeSec(result.capturedAt)}`
            : "Refreshed.",
      );
    },
    onError: (error) => {
      setRefreshNote("");
      setRefreshError(
        error instanceof Error ? error.message : "Refresh failed. Try again.",
      );
    },
    onSettled: invalidate,
  });

  const [guild, setGuild] = useState<string>(ALL);
  const [range, setRange] = useState<7 | 30>(30);
  const lastAutoRefresh = useRef(0);

  const data = dashboard.data;
  const snapshot = data?.snapshot ?? null;

  // Keep the page current on its own: the exporter rewrites the snapshot
  // every minute, so whenever the stored one is over two minutes old (or
  // missing), pull the latest — at most one automatic pull per minute, so a
  // dead exporter can't cause a retry loop.
  useEffect(() => {
    if (!data || data.status.running || refresh.isPending) return;
    const capturedAt = data.snapshot
      ? new Date(data.snapshot.capturedAt).getTime()
      : 0;
    const stale = Date.now() - capturedAt > 120_000;
    if (stale && Date.now() - lastAutoRefresh.current > 60_000) {
      lastAutoRefresh.current = Date.now();
      refresh.mutate();
    }
  }, [data, refresh]);

  const activity = useMemo(() => {
    if (!snapshot) return [];
    const byDay = new Map<string, { day: string; messages: number; voiceMs: number }>();
    for (const cell of snapshot.daily) {
      if (guild !== ALL && cell.guildId !== guild) continue;
      const row = byDay.get(cell.day) ?? { day: cell.day, messages: 0, voiceMs: 0 };
      row.messages += cell.messages;
      row.voiceMs += cell.voiceMs;
      byDay.set(cell.day, row);
    }
    // Fill every day in range so gaps read as zero, not as missing time.
    const rows: { day: string; label: string; messages: number; voiceHours: number }[] = [];
    const today = new Date();
    for (let i = range - 1; i >= 0; i -= 1) {
      const date = new Date(today.getTime() - i * 86_400_000);
      const key = date.toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });
      const row = byDay.get(key);
      rows.push({
        day: key,
        label: key.slice(5),
        messages: row?.messages ?? 0,
        voiceHours: Math.round(((row?.voiceMs ?? 0) / 3_600_000) * 10) / 10,
      });
    }
    return rows;
  }, [snapshot, guild, range]);

  const members = useMemo(() => {
    if (!snapshot) return [];
    const rows = snapshot.members.filter((m) => guild === ALL || m.guildId === guild);
    if (guild !== ALL) return rows;
    // Merge the same person across guilds for the all-servers view.
    const merged = new Map<string, (typeof rows)[number]>();
    for (const row of rows) {
      const existing = merged.get(row.userId);
      if (existing) {
        existing.messages += row.messages;
        existing.voiceMs += row.voiceMs;
        existing.invites += row.invites;
      } else {
        merged.set(row.userId, { ...row });
      }
    }
    return [...merged.values()];
  }, [snapshot, guild]);

  const topVoice = [...members].sort((a, b) => b.voiceMs - a.voiceMs).slice(0, 8);
  const topMessages = [...members].sort((a, b) => b.messages - a.messages).slice(0, 8);
  const recentMusic = (snapshot?.music.recent ?? []).filter(
    (track) => guild === ALL || track.guildId === guild,
  );
  const selectedGuild = snapshot?.guilds.find((g) => g.id === guild);
  const inVoice = (snapshot?.live.inVoice ?? []).filter(
    (m) => guild === ALL || m.guildId === guild,
  );
  const recentlyActive = (snapshot?.live.recentlyActive ?? []).filter(
    (m) => guild === ALL || m.guildId === guild,
  );
  const moderation = (snapshot?.moderation ?? []).filter(
    (m) => guild === ALL || m.guildId === guild,
  );

  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--text)]">
      <SafeAreaTopScrim backgroundColor="var(--bg)" />
      <main className="mx-auto max-w-5xl px-4 pt-4 pb-10">
        {/* Status band */}
        <header className="flex items-center gap-4 border border-[var(--border)] bg-[var(--surface)] px-4 py-4">
          <img
            src={starbirdUrl}
            alt="Starbird"
            className="h-16 w-16 shrink-0 object-contain sm:h-20 sm:w-20"
          />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <h1 className="text-xl font-semibold tracking-wide">Starbird</h1>
              {snapshot ? (
                <span
                  className="inline-flex items-center gap-1.5 font-mono text-xs font-semibold tracking-[0.14em] uppercase"
                  style={{ color: snapshot.service.active ? "var(--accent)" : "var(--danger)" }}
                >
                  <span
                    className="inline-block h-2 w-2"
                    style={{
                      backgroundColor: snapshot.service.active
                        ? "var(--accent)"
                        : "var(--danger)",
                    }}
                  />
                  {snapshot.service.active ? "Online" : "Offline"}
                </span>
              ) : null}
            </div>
            <p className="mt-0.5 text-sm text-[var(--dim)]">
              {snapshot
                ? `Uptime ${fmtUptime(snapshot.service.uptimeSec)} · ${snapshot.guilds.length} servers · ${snapshot.commandCount} slash commands`
                : "Loading bot state…"}
            </p>
            <RefreshStatusLine
              status={data?.status}
              mutation={refresh}
              className="mt-1 text-xs text-[var(--dim)]"
            />
            {refreshError ? (
              <p role="alert" className="mt-1 text-xs text-[var(--danger)]">
                {refreshError}
              </p>
            ) : refreshNote ? (
              <p role="status" className="mt-1 font-mono text-xs text-[var(--accent)]">
                {refreshNote}
              </p>
            ) : snapshot ? (
              <p className="mt-1 font-mono text-xs text-[var(--dim)]">
                Snapshot captured {fmtTimeSec(snapshot.capturedAt)} · updates every
                minute
              </p>
            ) : null}
          </div>
          <button
            type="button"
            onClick={() => refresh.mutate()}
            disabled={refresh.isPending}
            className="shrink-0 border border-[var(--accent)] px-4 py-2 font-mono text-sm font-semibold text-[var(--accent)] disabled:opacity-50"
          >
            {refresh.isPending ? "Refreshing…" : "Refresh"}
          </button>
        </header>

        {dashboard.isPending ? (
          <p className="py-16 text-center text-sm text-[var(--dim)]">Loading…</p>
        ) : dashboard.isError ? (
          <p className="py-16 text-center text-sm text-[var(--danger)]">
            Couldn't load the dashboard. Pull Refresh to try again.
          </p>
        ) : !snapshot ? (
          <div className="border border-[var(--border)] bg-[var(--surface)] px-4 py-16 text-center">
            <p className="text-sm text-[var(--dim)]">
              No snapshot yet. The first read of the bot database is{" "}
              {refresh.isPending || data?.status.running ? "running" : "pending"}.
            </p>
          </div>
        ) : (
          <>
            {/* Totals */}
            <div className="mt-4 grid grid-cols-2 gap-px border border-[var(--border)] bg-[var(--border)] sm:grid-cols-3 lg:grid-cols-6">
              {[
                { label: "Messages", value: fmtInt(snapshot.totals.messages) },
                { label: "Voice time", value: fmtHours(snapshot.totals.voiceMs) },
                { label: "Music requests", value: fmtInt(snapshot.totals.musicRequests) },
                { label: "Music played", value: fmtHours(snapshot.totals.musicMs) },
                { label: "Invites", value: fmtInt(snapshot.totals.invites) },
                { label: "Events logged", value: fmtInt(snapshot.totals.events) },
              ].map((stat) => (
                <div key={stat.label} className="bg-[var(--surface)] px-4 py-3">
                  <Stat label={stat.label} value={stat.value} />
                </div>
              ))}
            </div>

            {/* Guild selector */}
            <div className="mt-4 flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setGuild(ALL)}
                aria-pressed={guild === ALL}
                className={`border px-3 py-1.5 font-mono text-sm ${
                  guild === ALL
                    ? "border-[var(--accent)] bg-[var(--accent)] font-semibold text-[var(--on-accent)]"
                    : "border-[var(--border)] text-[var(--dim)]"
                }`}
              >
                All servers
              </button>
              {snapshot.guilds.map((g) => (
                <button
                  key={g.id}
                  type="button"
                  onClick={() => setGuild(g.id)}
                  aria-pressed={guild === g.id}
                  className={`border px-3 py-1.5 font-mono text-sm ${
                    guild === g.id
                      ? "border-[var(--accent)] bg-[var(--accent)] font-semibold text-[var(--on-accent)]"
                      : "border-[var(--border)] text-[var(--dim)]"
                  }`}
                >
                  {guildName(g)}
                </button>
              ))}
            </div>

            {selectedGuild ? (
              <p className="mt-3 font-mono text-xs text-[var(--dim)]">
                {guildName(selectedGuild)} · {selectedGuild.members} members tracked
                · setup {selectedGuild.setupDone ? "done" : "pending"}
              </p>
            ) : null}

            <div className="mt-4 grid items-start gap-4 lg:grid-cols-2">
              <Panel title="Live activity">
                <p className="mb-3 text-xs text-[var(--dim)]">
                  In voice now + active in the last hour, derived from bot
                  events. Presence intent is not enabled, so online status
                  itself is not tracked.
                </p>
                <h3 className="mb-2 font-mono text-[11px] tracking-[0.14em] text-[var(--dim)] uppercase">
                  In voice now · {inVoice.length}
                </h3>
                {inVoice.length === 0 ? (
                  <p className="text-sm text-[var(--dim)]">
                    Nobody is in a voice channel right now.
                  </p>
                ) : (
                  <ul className="space-y-2">
                    {inVoice.map((m) => (
                      <li
                        key={`${m.guildId}-${m.userId}-${m.startedAt}`}
                        className="flex items-baseline justify-between gap-3"
                      >
                        <span className="min-w-0">
                          <span className="mr-2 inline-block h-2 w-2 bg-[var(--accent)]" />
                          <span className="text-sm text-[var(--text)]">{m.name}</span>
                          {guild === ALL ? (
                            <span className="ml-2 text-xs text-[var(--dim)]">
                              {m.guildName}
                            </span>
                          ) : null}
                        </span>
                        <span className="shrink-0 font-mono text-xs text-[var(--dim)]">
                          channel …{m.channelId.slice(-4)} ·{" "}
                          {fmtUptime(
                            Math.max(
                              0,
                              Math.floor(
                                (new Date(snapshot.capturedAt).getTime() -
                                  new Date(m.startedAt).getTime()) /
                                  1000,
                              ),
                            ),
                          )}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
                <h3 className="mt-4 mb-2 font-mono text-[11px] tracking-[0.14em] text-[var(--dim)] uppercase">
                  Active last hour · {recentlyActive.length}
                </h3>
                {recentlyActive.length === 0 ? (
                  <p className="text-sm text-[var(--dim)]">
                    No member activity recorded in the last hour.
                  </p>
                ) : (
                  <ul className="space-y-2">
                    {recentlyActive.map((m) => (
                      <li
                        key={`${m.guildId}-${m.userId}`}
                        className="flex items-baseline justify-between gap-3"
                      >
                        <span className="min-w-0 truncate text-sm text-[var(--text)]">
                          {m.name}
                          {guild === ALL ? (
                            <span className="ml-2 text-xs text-[var(--dim)]">
                              {m.guildName}
                            </span>
                          ) : null}
                        </span>
                        <span className="shrink-0 font-mono text-xs text-[var(--dim)]">
                          {m.lastType.replaceAll("_", " ")} · {m.eventCount}{" "}
                          {m.eventCount === 1 ? "event" : "events"} ·{" "}
                          {fmtTimeSec(m.lastEventAt)}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </Panel>

              <Panel title="Moderation log">
                {moderation.length === 0 ? (
                  <p className="text-sm text-[var(--dim)]">
                    No moderation actions recorded yet.
                  </p>
                ) : (
                  <ul className="space-y-2.5">
                    {moderation.map((m, i) => (
                      <li key={`${m.ts}-${i}`} className="flex items-baseline gap-3">
                        <span className="shrink-0 border border-[var(--accent)] px-1.5 py-0.5 font-mono text-[11px] font-semibold tracking-wide text-[var(--accent)] uppercase">
                          {m.action}
                        </span>
                        <span className="min-w-0 flex-1 text-sm text-[var(--text)]">
                          {m.detail ? <span>{m.detail} </span> : null}
                          {m.value != null ? (
                            <span className="font-mono text-xs text-[var(--dim)]">
                              ×{m.value}{" "}
                            </span>
                          ) : null}
                          <span className="text-[var(--dim)]">by </span>
                          {m.actorName ?? "automated"}
                          {m.targetName ? (
                            <>
                              <span className="text-[var(--dim)]"> → </span>
                              {m.targetName}
                            </>
                          ) : null}
                          {guild === ALL ? (
                            <span className="ml-2 text-xs text-[var(--dim)]">
                              {m.guildName}
                            </span>
                          ) : null}
                        </span>
                        <span className="shrink-0 font-mono text-xs text-[var(--dim)]">
                          {fmtWhen(m.ts)}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </Panel>
            </div>

            <div className="mt-4 grid items-start gap-4 lg:grid-cols-2">
              <Panel
                title="Activity"
                aside={
                  <div className="flex gap-1">
                    {([7, 30] as const).map((days) => (
                      <button
                        key={days}
                        type="button"
                        onClick={() => setRange(days)}
                        aria-pressed={range === days}
                        className={`border px-2.5 py-1 font-mono text-xs ${
                          range === days
                            ? "border-[var(--accent)] text-[var(--accent)]"
                            : "border-[var(--border)] text-[var(--dim)]"
                        }`}
                      >
                        {days}d
                      </button>
                    ))}
                  </div>
                }
              >
                <div className="mb-2 flex gap-4 font-mono text-xs text-[var(--dim)]">
                  <span>
                    <span className="mr-1.5 inline-block h-2 w-2 bg-[#1d6fe0]" />
                    Messages / day
                  </span>
                  <span>
                    <span className="mr-1.5 inline-block h-2 w-2 bg-[#22c8f5]" />
                    Voice hours / day
                  </span>
                </div>
                <ResponsiveContainer width="100%" height={220}>
                  <ComposedChart data={activity} margin={{ top: 4, right: 0, bottom: 0, left: -12 }}>
                    <CartesianGrid stroke="#16222e" vertical={false} />
                    <XAxis
                      dataKey="label"
                      tick={{ fill: "#6b8296", fontSize: 11, fontFamily: "IBM Plex Mono, monospace" }}
                      axisLine={{ stroke: "#16222e" }}
                      tickLine={false}
                      interval={range === 30 ? 4 : 0}
                    />
                    <YAxis
                      yAxisId="messages"
                      domain={[0, "auto"]}
                      allowDecimals={false}
                      tick={{ fill: "#6b8296", fontSize: 11, fontFamily: "IBM Plex Mono, monospace" }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <YAxis
                      yAxisId="voice"
                      orientation="right"
                      domain={[0, "auto"]}
                      tick={{ fill: "#6b8296", fontSize: 11, fontFamily: "IBM Plex Mono, monospace" }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: "#0a1118",
                        border: "1px solid #16222e",
                        borderRadius: 0,
                        fontFamily: "IBM Plex Mono, monospace",
                        fontSize: 12,
                      }}
                      labelFormatter={(_, payload) =>
                        (payload?.[0]?.payload as { day?: string } | undefined)?.day ?? ""
                      }
                    />
                    <Bar yAxisId="messages" dataKey="messages" name="Messages" fill="#1d6fe0" />
                    <Line
                      yAxisId="voice"
                      type="monotone"
                      dataKey="voiceHours"
                      name="Voice hours"
                      stroke="#22c8f5"
                      strokeWidth={2}
                      dot={false}
                    />
                  </ComposedChart>
                </ResponsiveContainer>
              </Panel>

              <Panel title="Message heatmap">
                <Heatmap snapshot={snapshot} guild={guild} />
              </Panel>

              <Panel title="Top voice">
                <RankedBars
                  rows={topVoice.map((m) => ({ name: m.name, value: m.voiceMs }))}
                  format={fmtHours}
                />
              </Panel>

              <Panel title="Top messages">
                <RankedBars
                  rows={topMessages.map((m) => ({ name: m.name, value: m.messages }))}
                  format={fmtInt}
                />
              </Panel>

              <Panel title="Music">
                {snapshot.music.topArtists.length > 0 ? (
                  <>
                    <h3 className="mb-2 font-mono text-[11px] tracking-[0.14em] text-[var(--dim)] uppercase">
                      Top artists · all servers
                    </h3>
                    <RankedBars
                      rows={snapshot.music.topArtists.map((a) => ({
                        name: a.artist,
                        value: a.count,
                      }))}
                      format={(n) => `${fmtInt(n)}×`}
                    />
                  </>
                ) : null}
                <h3 className="mt-4 mb-2 font-mono text-[11px] tracking-[0.14em] text-[var(--dim)] uppercase">
                  Recent requests
                </h3>
                {recentMusic.length === 0 ? (
                  <p className="text-sm text-[var(--dim)]">No requests recorded yet.</p>
                ) : (
                  <ul className="space-y-2">
                    {recentMusic.map((track, i) => (
                      <li key={`${track.ts}-${i}`} className="flex items-baseline justify-between gap-3">
                        <span className="min-w-0 truncate text-sm text-[var(--text)]">
                          {track.title}
                        </span>
                        <span className="shrink-0 font-mono text-xs text-[var(--dim)]">
                          {fmtWhen(track.ts)}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </Panel>

              <Panel title="System">
                <dl className="grid grid-cols-2 gap-x-4 gap-y-3">
                  <Stat label="Database" value={fmtBytes(snapshot.system.dbBytes)} sub={`WAL ${fmtBytes(snapshot.system.walBytes)}`} />
                  <Stat label="Events" value={fmtInt(snapshot.system.eventCount)} sub={`last ${fmtWhen(snapshot.system.lastEventAt)}`} />
                  <Stat label="DB snapshot" value={fmtWhen(snapshot.system.lastDbSnapshotAt)} sub="weekly backup" />
                  <Stat label="Schema" value={snapshot.system.schemaVersion ?? "—"} sub={`PID ${snapshot.service.pid ?? "—"}`} />
                </dl>
                <h3 className="mt-4 mb-2 font-mono text-[11px] tracking-[0.14em] text-[var(--dim)] uppercase">
                  Servers
                </h3>
                <ul className="space-y-1.5">
                  {snapshot.guilds.map((g) => (
                    <li key={g.id} className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
                      <span className="text-[var(--text)]">{guildName(g)}</span>
                      <span className="font-mono text-xs text-[var(--dim)]">
                        {g.members} members tracked · {fmtInt(g.messages)} msgs ·{" "}
                        {fmtHours(g.voiceMs)} voice · setup {g.setupDone ? "done" : "pending"}
                      </span>
                    </li>
                  ))}
                </ul>
                <h3 className="mt-4 mb-2 font-mono text-[11px] tracking-[0.14em] text-[var(--dim)] uppercase">
                  Event types
                </h3>
                <p className="font-mono text-xs leading-5 text-[var(--dim)]">
                  {snapshot.eventTypes
                    .map((e) => `${e.type} ${fmtInt(e.count)}`)
                    .join("  ·  ") || "none yet"}
                </p>
              </Panel>
            </div>

            <p className="mt-4 font-mono text-xs text-[var(--dim)]">
              Snapshot{" "}
              {new Date(snapshot.capturedAt).toLocaleDateString("en-US", {
                month: "short",
                day: "numeric",
              })}{" "}
              {fmtTimeSec(snapshot.capturedAt)} · updates every minute
            </p>
          </>
        )}
      </main>
    </div>
  );
}
