# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

### Added

- Added the first frontend test suite (`frontend/tests/`, built-in `node:test`,
  no new dependencies) and run it in the `frontend` CI job. A regression test
  pins the shared Axios interceptor: a 401 from `/auth/login` no longer clears
  the session or reloads the page, while protected-endpoint 401s still log out
  and redirect once.
- Added queue and player lifecycle test coverage under `tests/` using
  `node:test` with mocked Socket.IO, audio player, voice connection, `yt-dlp`,
  and database modules. Queue mutations, max size, loop modes, pause/resume,
  skip, stop, and playback transitions are now covered without network access.
- Added a Testing section to the README.
- Added a public read-only `/status` page and `GET /api/status`, showing
  aggregate counters and an allowlisted per-bot summary without tokens, client
  IDs, guild names, queue contents, or settings.
- `GET /api/health` now probes SQLite and returns 503 when the database is
  unavailable, so Docker restarts a wedged panel instead of reporting healthy.
- Added auth and rate-limit tests covering registration, login, `/api/auth/me`,
  admin-only `/api/users`, and the global 429 response, using an in-memory
  database stub.
- Added a cached yt-dlp health probe (`--version`, 5s timeout) exposed as
  `ytDlp` in `GET /api/status`, shown on the `/status` page, and logged once at
  startup with an actionable warning when the binary is missing or broken.
- Added optional Prometheus metrics export at `GET /metrics`, disabled by
  default. When `METRICS_ENABLED=true`, the endpoint requires `METRICS_TOKEN`
  or a panel JWT and exposes route-based request counters/durations, per-bot
  queue depth and active players, and yt-dlp availability.
- Added per-guild playback presets (`volume`, `maxQueueSize`,
  `defaultLoopMode`, `announceSongs`, `stayInChannel`) with validated
  `GET`/`PUT /api/bots/:id/guilds/:guildId/presets`, SQLite persistence, and
  immediate application to active queues. The server detail page now saves a
  real playback preset instead of showing a fake success message.

### Changed

- Migrated the dashboard from Tailwind CSS 3 to 4: the PostCSS plugin is now
  `@tailwindcss/postcss`, the theme colors and animations live in a CSS-first
  `@theme` block, and the removed v3 utilities (`bg-opacity-*`,
  `bg-gradient-to-*`, `flex-shrink-*`) were replaced. `tailwind.config.js` is
  retired. The set of generated utility classes is unchanged.
- Docker Compose now includes an optional `bot` profile that runs the panel plus
  one standalone bot (`docker compose --profile bot up --build`). The bot keeps
  its own `bot-data` and `bot-logs` volumes so it never shares SQLite with the
  panel. `.env.example` and the README document `DISCORD_TOKEN`, `BOT_NAME`, and
  `BOT_PREFIX`.
- The image creates `/app/data` and `/app/logs` with ownership for UID 10001
  before dropping privileges, so first-run named volumes are writable.
- Added deployment tests covering compose services, profile isolation, separate
  volumes, image permissions, and absence of committed tokens.
- CI now builds the frontend with `npm ci` and `npm run build`, cached with
  `frontend/package-lock.json`, and Dependabot watches the `/frontend` npm
  ecosystem with weekly, grouped updates and the `deps(frontend)` commit prefix.
  Backend `dotenv` and `express-rate-limit` patch updates are included.
- Cleaned up the MIT license file so GitHub detects the license.
- Added issue templates, pull request template, roadmap, Dependabot, and code of conduct.
- Removed the unused `express-session` middleware; authentication is JWT bearer-token only.

### Fixed

- `/seek` and `!seek` now restart the current track at the requested offset
  instead of always returning "Seeking not yet implemented". The stream is
  reopened with yt-dlp's `--download-sections *<seconds>-inf`, the queue's
  playback clock is rebased so the progress bar shows the new position, and
  the Idle handler replays the current track rather than advancing. Positions
  past the track duration and invalid offsets are rejected.
- The documented and deployed Node versions now match the locked dependency
  graph. `package.json` and the lockfile root declare `>=22.12.0`, both
  Dockerfile stages use `node:22-bookworm-slim`, and the README badge and
  requirements say Node 22.12+. `tests/node-version.test.js` fails when the
  manifest, lockfile, Dockerfile, README, and CI node-version disagree.
- Moving a queue track no longer skips a track or replays the current one.
  `tracks[0]` is the playing track, but `MusicQueue.moveTrack()` allowed that
  track to move or an unplayed track to be inserted ahead of it, so the next
  track end shifted the wrong entry. Moves that target the playing slot are now
  rejected with a clear message; `!move`, `/move`, and `music:move` still
  reorder the upcoming tracks.
- `!np` / `!nowplaying` no longer throws `RangeError: Invalid count value: -1`
  when the wall-clock playback position reaches or passes the track duration.
  The progress marker is clamped to the last bar slot and the elapsed label is
  capped at the duration, so a buffering or overlong stream shows a full bar
  instead of the generic command error.
- Saved bot activity type and text are now applied when a bot starts, and
  selecting `PLAYING` (`ActivityType.Playing`, `0`) no longer falls back to
  `LISTENING`.
- A failed track now advances the queue exactly once. `@discordjs/voice`
  emits `error` and then transitions the player to Idle for the same resource,
  and both listeners called `handleTrackEnd()`, so one stream failure skipped
  the following track and started two overlapping `startPlayback()` runs. The
  error listener now only logs the failure; the Idle transition performs the
  single advance.
- `!shuffle` / `/shuffle` and the panel's shuffle command now keep the
  currently playing track at the head of the queue and shuffle only the
  upcoming tracks. Previously the playing track was moved and left in the
  array, so the next track end shifted an unplayed track (silently skipping it)
  and replayed the old current track later; queue-loop rotation inherited the
  same off-by-one.
- Removing the track that is currently playing no longer skips the next
  track. `tracks[0]` is the playing track, but `MusicBot.removeTrack()`
  removed it without moving playback, so the removed audio kept streaming
  and the following Idle event shifted the next track away. Removing index 0
  now stops the player and starts the new head; removing the last track ends
  the queue. Applies to `/remove 1`, `!remove 1`, the dashboard trash button,
  and `music:remove`.
- A stored volume of `0` (mute) is now kept when a bot starts and when a queue
  is created, instead of being replaced by the `100%` default. `/volume` and
  `!volume` with no argument also report `0%` for a muted queue. Only a missing
  volume falls back to `100`, matching the database default and the dashboard.
- `PATCH /api/auth/profile` now rejects a username that another account
  already owns (`400 Username already exists`) instead of writing a duplicate.
  Login resolves accounts by the first row with a username, so an earlier
  account could previously rename into a later account's username and lock
  that user out with the correct password. Saving an unchanged username still
  works. New `tests/profile-username.test.js` covers the collision and login.
- `!skip` / `/skip` and the panel's `music:skip` event now advance the queue
  while single-track loop is enabled. Previously the Idle handler replayed the
  same track and only reported success, so a guild in loop mode could not skip
  at all. Manual skips bypass the track-loop replay once without changing the
  user's loop setting; queue-loop rotation is unchanged.
- The music dashboard pages no longer crash and every control now posts to
  `/api/bots/:id/guilds/:guildId/command` instead of the non-existent
  `/api/music/*` tree; queue payloads are normalised across REST and Socket.IO.
- `MusicBot.play()` accepts a missing `voiceChannelId` for an already-connected
  guild; a cold start still returns `Voice channel not found`.

- The dashboard and statistics pages read real, caller-scoped numbers from
  `GET /api/stats/overview` and `/stats/recent-activity`; no invented sample
  data, trend percentages, or fixed chart.
- `GET /api/stats` and the `stats:global` Socket.IO event no longer return every
  operator's aggregate. Both now use `collectScopedStats()`
  (`src/api/scoped-stats.js`) over the bots the caller can read, so a normal
  account only sees its own bot count, guilds, playtime and command totals;
  admins still see the global aggregate.
- The dashboard shell now declares `lang="en"` and an English meta description
  instead of Turkish, matching the English UI and fixing screen-reader and
  browser-translation heuristics.
- Socket.IO `bot:restart` now answers a non-owner with `{ success: false,
  error: 'Forbidden' }` instead of the misleading `error is not defined`,
  matching `bot:start` and `bot:stop`.
- Production mode crashed at startup because Express 5 rejects the bare `'*'`
  route. The SPA fallback now uses `'/{*splat}'`, so `NODE_ENV=production`
  boots and serves `/status` and other client-side routes.
- Imported `EmbedBuilder` in `src/bot/MusicQueue.js`; the now-playing and queue
  embeds previously threw a `ReferenceError` when song announcements were enabled.
- The dashboard footer and auth sidebar no longer import the `Github` and
  `Instagram` icons from `lucide-react`, which removed them in 1.x and broke the
  frontend build on every dependency bump. Both marks are now local components
  in `frontend/src/components/BrandIcons.jsx` with the same geometry, and
  `npm run icons:check` in the frontend CI job reports any icon name that the
  installed `lucide-react` does not export.
- `/queue` no longer fails when a page of long track titles exceeds Discord's
  1024-character embed field limit. Entries keep their links and shrink their
  titles; a page that still cannot fit ends with a visible "and N more tracks"
  marker, and a single oversized entry is truncated as plain text.

### Security

- DJ Mode and the bot-level channel/role/user restrictions are now enforced on
  both command paths through `src/bot/command-permissions.js`. A member without
  the DJ role (or outside the restriction lists) is refused without executing
  the command; administrators and the guild owner stay exempt from DJ Mode, and
  saved changes apply without a restart. Previously the dashboard stored these
  values but no command code read them, so `!skip` / `/stop` worked for every
  member.
- Production startup now refuses a placeholder or short `TOKEN_ENCRYPTION_KEY`
  before initializing the database. A deployment that copied the documented
  `.env` example kept storing Discord bot tokens under the public
  `change-this-token-encryption-key` value while only `JWT_SECRET` was checked,
  so the ciphertext could be decrypted by anyone with the repository. The
  configured key must now be non-placeholder and at least 32 characters, the
  same bar as `JWT_SECRET`; when it is unset the validated `JWT_SECRET` is still
  used. `tests/token-encryption-key.test.js` covers the rejection and a real
  startup exit.
- REST `authMiddleware` and the Socket.IO handshake now re-read the session user
  through `resolveSessionUser` (`src/utils/access.js`) instead of trusting the
  JWT claims. Deleting or demoting an account therefore takes effect
  immediately: a deleted token gets `401 Session is no longer valid` (or
  `Invalid token` on the socket) and a demoted admin loses admin routes, rather
  than keeping the old role until the 24-hour token expired.
- An already-open Socket.IO connection now revalidates its session per event.
  `refreshSocketUser` (`src/api/socket.js`) re-reads the `users` row inside
  `guard()` and `bots:list`, so a demoted admin immediately loses admin-scoped
  bot visibility and control, and a deleted account receives
  `{ success: false, error: 'Session is no longer valid' }` and is disconnected
  instead of keeping the handshake snapshot until the tab reconnects.
- Socket.IO handlers now answer through a shared `respond(callback, payload)`
  helper that skips a missing acknowledgement callback. Previously a client
  could emit `bots:list` or `stats:global` without an ack, make the listener
  throw a second `TypeError` outside its `try`, and terminate the panel through
  the `uncaughtException` handler. Async handlers produced an unhandled
  rejection on the same path. Authorization is unchanged.
- Production now refuses a configured `JWT_SECRET` shorter than 32 characters,
  matching the minimum the README already documented.
  `src/utils/jwt-secret.js` exports `MIN_SECRET_LENGTH`/`isWeakSecret` and
  throws from both the shared resolver and the `src/index.js` preflight.
  Non-production keeps using a configured short value unchanged.
- Removed the hardcoded `discord-music-panel-jwt-secret` fallback from
  `src/api/routes.js` and `src/api/socket.js`. Both now share
  `src/utils/jwt-secret.js`: a configured non-placeholder `JWT_SECRET` is used
  unchanged, production throws when the secret is missing or a documented
  placeholder, and development generates one random per-process secret. Tokens
  forged with the old public constant are rejected by REST and the Socket.IO
  handshake.
- Added a global API rate limiter and a separate static-asset limiter.
- Replaced the disabled Helmet CSP with explicit development and production policies.
- Overrode `tar` to `^7.5.21` and `minimatch` to `^11.0.5` for transitive
  install-time dependencies, clearing the remaining Dependabot advisories.
- Upgraded the frontend to `vite@^6.4.4` and `react-router-dom@^7.18.5`,
  added a frontend lockfile, and cleared the remaining Vite and React Router
  advisories. The production frontend build still succeeds.

## [1.0.0] - 2026-09-20

### Added

- Self-hosted Discord music bot panel with a React dashboard.
- SQLite storage, JWT auth, rate limiting, and WebSocket events.
- Docker Compose support bound to localhost by default.
