# Starbird Dashboard

A private, read-only dashboard for the **Starbird** Discord bot — status,
activity, members, music, live presence, and moderation at a glance.

Branded with the cyan Starbird bird. Square geometry throughout, single
blue scheme (`#27cbfe` accent, `#2f6fed` deep blue, `#1e1f22` background),
no rounded corners, matching the bot's graph commands.

## Capabilities

- **Status header** — bot online state, uptime, server count, slash
  command count, and snapshot staleness, always visible.
- **Totals** — lifetime messages, voice hours, music playback, invites,
  and recorded events across all servers.
- **Activity chart** — messages and voice over the last 7 or 30 days.
- **Monthly heatmap** — gapless 1:1 square cells, days × hours
  (America/Sao_Paulo), intensity by activity.
- **Members** — top members by voice time and message count, grouped
  bars with no gap between a member's two bars.
- **Music profile** — top requested artists, play counts, skip rates.
- **Live activity** — members in voice right now and members active in
  the last hour. An honest proxy: presence intent stays off, nothing
  extra is collected.
- **Moderation log** — the last 25 moderation actions (warns, mutes,
  purges, bad-word changes), automated actions labeled.
- **Per-server filter** — every panel scopes to one server or all.
- **Real names** — server names and member display names resolved from
  the bot's hourly name sync; raw IDs appear only when no name exists.

## Architecture

```
Starbird bot (SQLite) ──► exporter (every minute) ──► snapshot.json
                                                          │
                              dashboard pull (5 min) ◄────┘
                                          │
                                   private Space UI
```

- The **exporter** (`exporter/export.ts`) reads the bot's SQLite
  database read-only and writes an aggregated snapshot. It is
  deterministic script work: routine refresh costs zero model tokens,
  and an agent wakes only on failure.
- The **dashboard** pulls the snapshot every five minutes, auto-pulls
  when its copy is over two minutes old, and the Refresh button reports
  the capture time of the snapshot it pulled. A failed refresh keeps
  the prior data and surfaces the error; staleness is always displayed.
- **Hosting** is a private Space. There is no public URL and no login
  screen; platform account access is the access control. The dashboard
  is read-only — no start/stop/restart controls, no bot mutation.

## Privacy

- No message content is collected by the bot's analytics, so none can
  appear here.
- No tokens or credentials are read, stored, or displayed.
- Live snapshots and the dashboard database are runtime data and are
  not part of this repository.

## Repository layout

| Path | Contents |
| --- | --- |
| `client/` | React dashboard UI |
| `server/` | Snapshot actions and host-side bot reader |
| `exporter/` | Per-minute snapshot exporter |
| `drizzle/` | Dashboard database migrations |

Note: binary assets (bird image, icon) are not included in this
snapshot; `client/src/App.tsx` expects `client/src/assets/starbird.png`
at build time.

## Design rules

- Square full rectangles only; no rounded corners anywhere.
- Heatmap cells gapless, 1:1.
- One blue scheme across every panel.
- Empty states are honest: a panel with no data says so instead of
  inventing numbers.
