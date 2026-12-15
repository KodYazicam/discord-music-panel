# 🎵 Discord Music Bot Management Panel

![License](https://img.shields.io/badge/license-MIT-blue.svg)
![Node](https://img.shields.io/badge/node-22.12%2B-green.svg)
![Discord.js](https://img.shields.io/badge/discord.js-v14-blurple.svg)
![Author](https://img.shields.io/badge/Author-KodYazicam-purple.svg)

**Created by [KodYazicam](https://github.com/KodYazicam)** | [Instagram: @kodyazicam](https://instagram.com/kodyazicam)

Self-hosted Discord music bot **panel**. One Node process, SQLite, a React dashboard. Run a handful of bots you own — not a SaaS for a hundred tenants.

**Default ports:** API/panel **4000**, Vite dev **3000**. Docker compose binds `127.0.0.1:4000`.

Read [SECURITY.md](./SECURITY.md) before you publish the port.

---

## 📋 Table of Contents

1. [Features](#-features)
2. [Requirements](#-requirements)
3. [Installation](#-installation)
4. [Configuration](#-configuration)
5. [Running the Application](#-running-the-application)
6. [Creating a Discord Bot](#-creating-a-discord-bot)
7. [Project Structure](#-project-structure)
8. [File Reference](#-file-reference)
9. [Environment Variables](#-environment-variables)
10. [API Reference](#-api-reference)
11. [WebSocket Events](#-websocket-events)
12. [Commands Reference](#-commands-reference)
13. [Database Schema](#-database-schema)
14. [Customization Guide](#-customization-guide)
15. [Troubleshooting](#-troubleshooting)
16. [License](#-license)

---

## ✨ Features

- **Multi-bot**: several Discord clients in one process (voice + yt-dlp will OOM long before “100 bots”)
- **Flexible prefixes**: slash (`/`), text (`!`, `.`), or both
- **Music sources**: YouTube / SoundCloud / Spotify **hosts only**, via **yt-dlp** (allowlisted; `--` terminator; 30s timeout)
- **AuthZ**: non-admin users only see and control bots they created; REST and Socket.IO re-read the session user on every request and socket event, so a deleted or demoted account loses access immediately instead of keeping its token claims or its handshake snapshot for up to 24 hours
- **Tokens at rest**: AES-256-GCM (`TOKEN_ENCRYPTION_KEY`)
- **Playlists**: IDOR-safe (owner or admin)
- **Per-guild presets**: validated volume, queue size, loop mode, announcements, and stay-in-channel overrides persisted in SQLite
- **Real-time**: Socket.IO (`bot:status`, `music:queueUpdate`, `music:trackStart`, plus the older `bot:update` / `queue:update` names)
- **Web dashboard**: React + TailwindCSS. Bot Settings persist in `bots.extra_settings` (JSON), not a fake success toast. Token changes require a restart.
- **User management**: first account is admin; later signups stay closed until an admin opens them
- **Helmet + rate limit** on `/api/auth/*`
- **Health**: `GET /api/health` probes SQLite and returns 503 when unhealthy
- **Public status**: `GET /api/status` and the read-only `/status` page expose aggregate counters, bot names, and yt-dlp availability
- **Metrics**: optional Prometheus `GET /metrics` (`METRICS_ENABLED=true`, bearer token or panel JWT)

### Localization

The dashboard UI is English-only today, so `frontend/index.html` declares
`lang="en"` and an English meta description to match the rendered strings.
There is no i18n library, language picker, or translated string catalog yet;
adding one means extracting the UI strings first. Until then, screen readers,
browsers, and search engines should treat the page as English, not Turkish.

---

## 📦 Requirements

- Node.js 22.12+
- npm 9.0+
- Discord Bot Token(s)
- **ffmpeg** on `PATH` (voice decode)
- **yt-dlp** on `PATH` (`pipx install yt-dlp` or `YTDLP_PATH=/full/path/yt-dlp`)
- Optional: YouTube cookie file (`YOUTUBE_COOKIE`) for age-restricted / bot-blocked videos

---

## 🚀 Installation

```bash
# Clone the repository
git clone https://github.com/KodYazicam/discord-music-panel.git
cd discord-music-panel

# Install backend dependencies
npm install

# Install frontend dependencies
cd frontend
npm install
cd ..

# Create configuration file
cp .env.example .env
```

### Docker (production-style)

```bash
cp .env.example .env
# set JWT_SECRET and TOKEN_ENCRYPTION_KEY to long random values
docker compose up --build
# dashboard: http://localhost:4000
```

The image includes Node, ffmpeg, and yt-dlp. SQLite lives in the `panel-data` volume. First open `/register` — that user becomes admin.

To run the panel together with one standalone bot, set `DISCORD_TOKEN` in `.env` and enable the optional `bot` profile:

```bash
docker compose --profile bot up --build
```

The bot runs `src/bot/standalone.js` with its own `bot-data` and `bot-logs` volumes, so it never shares the panel's SQLite file. By default `docker compose up` starts only the panel. The image runs as UID 10001 and creates `/app/data` and `/app/logs` with that ownership, so new named volumes are writable on first start.

---

## ⚙️ Configuration

### `.env` File

Create `.env` in the root directory:

```env
PORT=4000
NODE_ENV=development
JWT_SECRET=your-secret-key-minimum-32-characters
TOKEN_ENCRYPTION_KEY=change-this-token-encryption-key
DATABASE_PATH=./data/database.sqlite
FRONTEND_URL=http://localhost:3000
CORS_ORIGINS=http://localhost:3000,http://localhost:4000
RATE_LIMIT_WINDOW_MS=900000
RATE_LIMIT_MAX_REQUESTS=100
```

Install **ffmpeg** and **yt-dlp** on the host (`pipx install yt-dlp`). Voice encryption uses `libsodium-wrappers` (already in package.json).

**First-run accounts**

1. Open the dashboard and **register**. That user becomes **admin**.
2. Registration then **closes automatically**. Random visitors cannot create accounts or paste bot tokens.
3. Admin → **Settings → Users**:
   - **Open registration** / **Close registration** (asks the world whether signups are allowed)
   - Create users (username, password, role)
   - Promote / demote / delete (cannot delete yourself or the last admin)

`CLIENT_ID` is optional when adding a bot: a valid token is sent to Discord’s `/oauth2/applications/@me` and the application id is stored.

| Variable | Description | Default | Required |
|----------|-------------|---------|----------|
| `PORT` | Backend server port | `4000` | No |
| `NODE_ENV` | Environment mode (`development`/`production`) | `development` | No |
| `JWT_SECRET` | Secret key for JWT authentication (min 32 chars). Required in production, and production refuses a non-placeholder value shorter than 32 characters; without it development uses a random per-process secret, so tokens stop working after a restart | - | **Yes** in production |
| `DATABASE_PATH` | SQLite database file location | `./data/database.sqlite` | No |
| `FRONTEND_URL` | Frontend URL for CORS (used if `CORS_ORIGINS` is unset) | `http://localhost:3000` | No |
| `CORS_ORIGINS` | Comma-separated allowed origins | `FRONTEND_URL` | No |
| `TOKEN_ENCRYPTION_KEY` | AES-256 material for Discord bot tokens at rest. Production refuses the documented placeholder or a value shorter than 32 characters | falls back to `JWT_SECRET` | **Yes** in production |
| `RATE_LIMIT_WINDOW_MS` | Auth rate-limit window | `900000` | No |
| `RATE_LIMIT_MAX_REQUESTS` | Auth rate-limit max | `100` (auth routes cap at 30) | No |
| `YTDLP_PATH` | yt-dlp binary | `yt-dlp` | No |
| `YTDLP_TIMEOUT_MS` | yt-dlp kill timeout | `30000` | No |
| `YOUTUBE_COOKIE` | Cookie file path or raw `Cookie:` header | - | No (helps age-gated YouTube) |

---

## ▶️ Running the Application

### Development Mode

**Terminal 1 - Backend:**
```bash
npm run dev
```

**Terminal 2 - Frontend:**
```bash
cd frontend
npm run dev
```

### Production Mode

```bash
# Build frontend
cd frontend
npm run build
cd ..

# Start backend
npm start
```

**Access Points:**
- Backend API: `http://localhost:3000`
- Frontend Dashboard: `http://localhost:5173`

---

## 🤖 Creating a Discord Bot

1. Go to [Discord Developer Portal](https://discord.com/developers/applications)
2. Click **New Application** → Enter name → Create
3. Go to **Bot** section
4. Click **Reset Token** → Copy and save the token
5. Enable **Privileged Gateway Intents**:
   - Presence Intent
   - Server Members Intent
   - Message Content Intent (required for text commands)
6. Go to **OAuth2 → URL Generator**
7. Select scopes: `bot`, `applications.commands`
8. Select permissions for music (Connect, Speak, Send Messages, Embed Links, Read Message History). Do not tick Administrator unless you understand the blast radius.
9. Copy URL and invite bot to your server

---

## 📁 Project Structure

```
discord-music-panel/
├── .env                          # Environment configuration
├── .env.example                  # Example configuration
├── .gitignore                    # Git ignore rules
├── package.json                  # Backend dependencies
├── LICENSE                       # MIT License
├── CONTRIBUTING.md               # Contribution guidelines
├── README.md                     # This file
│
├── src/                          # Backend source code
│   ├── index.js                  # Main entry point
│   ├── api/
│   │   ├── routes.js             # REST API endpoints
│   │   └── socket.js             # WebSocket event handlers
│   ├── bot/
│   │   ├── BotManager.js         # Multi-bot instance manager
│   │   ├── MusicBot.js           # Individual bot logic
│   │   ├── MusicQueue.js         # Queue management system
│   │   └── commands/
│   │       ├── index.js          # Command loader
│   │       ├── slash/            # Slash commands
│   │       └── text/             # Text prefix commands
│   ├── database/
│   │   └── db.js                 # SQLite database setup
│   └── utils/
│       └── Logger.js             # Logging utility
│
└── frontend/                     # React frontend
    ├── package.json              # Frontend dependencies
    ├── index.html                # HTML template
    ├── vite.config.js            # Vite configuration
    ├── tailwind.config.js        # TailwindCSS configuration
    └── src/
        ├── App.jsx               # Main React component
        ├── main.jsx              # React entry point
        ├── index.css             # Global styles
        ├── layouts/
        │   ├── AuthLayout.jsx    # Login/Register layout
        │   └── DashboardLayout.jsx # Main dashboard layout
        ├── pages/
        │   ├── Dashboard.jsx     # Home page
        │   ├── Bots.jsx          # Bot list
        │   ├── BotDetail.jsx     # Single bot view
        │   ├── BotSettings.jsx   # Bot configuration (7 tabs)
        │   ├── Guilds.jsx        # Server list
        │   ├── GuildDetail.jsx   # Single server view
        │   ├── GuildSettings.jsx # Server configuration (8 tabs)
        │   ├── MusicControl.jsx  # Music player interface
        │   ├── Playlists.jsx     # Playlist management
        │   ├── Statistics.jsx    # Usage statistics
        │   ├── Settings.jsx      # User settings
        │   └── auth/
        │       ├── Login.jsx     # Login page
        │       └── Register.jsx  # Registration page
        ├── stores/
        │   ├── authStore.js      # Authentication state
        │   ├── botStore.js       # Bot data state
        │   └── musicStore.js     # Music playback state
        └── utils/
            ├── api.js            # API client (axios)
            └── socket.js         # WebSocket client
```

---

## 📄 File Reference

### Backend Files

#### `src/index.js`
Main entry point. Starts Express server and initializes components.

**Key Variables:**
```javascript
const PORT = process.env.PORT || 4000;  // Server port
```

**Modification:** Change port in `.env` file.

---

#### `src/api/routes.js`
REST API endpoints.

**Endpoints:**
| Method | Path | Description |
|--------|------|-------------|
| POST | `/api/auth/register` | Create account |
| POST | `/api/auth/login` | Login |
| GET | `/api/auth/me` | Get current user |
| GET | `/api/bots` | List all bots |
| GET | `/api/bots/:id` | Get single bot |
| POST | `/api/bots` | Create bot |
| PUT | `/api/bots/:id` | Update bot |
| DELETE | `/api/bots/:id` | Delete bot |
| POST | `/api/bots/:id/start` | Start bot |
| POST | `/api/bots/:id/stop` | Stop bot |
| POST | `/api/bots/:id/restart` | Restart bot |
| GET | `/api/bots/:id/guilds` | Get bot's servers |
| GET | `/api/bots/:id/guilds/:guildId/queue` | Get queue |
| POST | `/api/bots/:id/guilds/:guildId/command` | Run play/pause/skip/… (`{ command, args }`) |
| PATCH | `/api/auth/profile` | Update username/email (username must be unique) |
| POST | `/api/auth/password` | Change password |

**Adding a new endpoint:**
```javascript
router.get('/api/custom', authenticate, async (req, res) => {
  // Your code here
  res.json({ success: true });
});
```

---

#### `src/api/socket.js`
WebSocket event handlers.

**Events:**
| Event | Direction | Description |
|-------|-----------|-------------|
| `join-bot` | Client → Server | Subscribe to bot updates |
| `leave-bot` | Client → Server | Unsubscribe |
| `bot-status` | Server → Client | Bot online/offline |
| `queue-update` | Server → Client | Queue changed |
| `track-start` | Server → Client | New track started |
| `track-end` | Server → Client | Track finished |

---

#### `src/bot/BotManager.js`
Manages multiple bot instances.

**Key Variables:**
```javascript
this.bots = new Map();  // Stores all bot instances
```

**Key Methods:**
| Method | Description |
|--------|-------------|
| `createBot(config)` | Create new bot instance |
| `startBot(botId)` | Start a bot |
| `stopBot(botId)` | Stop a bot |
| `getBot(botId)` | Get bot instance |
| `getAllBots()` | Get all bots |
| `deleteBot(botId)` | Delete a bot |

**Adding a new method:**
```javascript
async customMethod(botId) {
  const bot = this.bots.get(botId);
  if (!bot) return null;
  // Your code here
  return result;
}
```

---

#### `src/bot/MusicBot.js`
Individual bot logic.

**Constructor Parameters:**
```javascript
{
  id: string,           // Bot ID in database
  token: string,        // Discord bot token
  prefix: string,       // Text command prefix (e.g., "!")
  prefixType: string,   // "slash", "text", or "both"
  name: string          // Display name
}
```

**Key Variables:**
```javascript
this.client = new Client();     // Discord.js client
this.queues = new Map();        // Music queues per guild
this.prefix = config.prefix;    // Command prefix
this.prefixType = config.prefixType;
```

**Key Methods:**
| Method | Description |
|--------|-------------|
| `start()` | Connect bot to Discord |
| `stop()` | Disconnect bot |
| `getQueue(guildId)` | Get queue for a server |
| `play(guildId, query, member)` | Play a track |
| `pause(guildId)` | Pause playback |
| `resume(guildId)` | Resume playback |
| `skip(guildId)` | Skip to next track |
| `stop(guildId)` | Stop playback |
| `setVolume(guildId, volume)` | Set volume (0-200) |
| `shuffle(guildId)` | Shuffle queue |
| `setLoop(guildId, mode)` | Set loop mode |

**Modifying bot behavior:**
```javascript
// In MusicBot.js constructor, add event handlers:
this.client.on('messageCreate', async (message) => {
  // Your custom message handling
});
```

---

#### `src/bot/MusicQueue.js`
Queue management for each server.

**Key Variables:**
```javascript
this.tracks = [];           // Array of tracks
this.currentIndex = 0;      // Current track index
this.isPlaying = false;     // Playback state
this.volume = 100;          // Volume level (0-200)
this.loopMode = 'off';      // "off", "track", "queue"
```

**Track Object Structure:**
```javascript
{
  title: string,        // Track title
  url: string,          // Original URL
  duration: number,     // Duration in seconds
  thumbnail: string,    // Thumbnail URL
  requestedBy: {
    id: string,         // User ID
    username: string,   // Username
    avatar: string      // Avatar URL
  }
}
```

**Key Methods:**
| Method | Description |
|--------|-------------|
| `addTrack(track)` | Add track to queue |
| `removeTrack(index)` | Remove track by index (0 = now playing; removing it skips to the next track) |
| `clear()` | Clear entire queue |
| `shuffle()` | Randomize queue |
| `getCurrentTrack()` | Get current track |
| `getNextTrack()` | Get next track |
| `setLoop(mode)` | Set loop mode |

---

#### `src/bot/commands/index.js`
Command loader.

**Loading custom commands:**
```javascript
// Commands are auto-loaded from slash/ and text/ directories
// File name = command name (e.g., play.js = "play" command)
```

---

#### `src/bot/commands/slash/play.js`
Example slash command structure.

**Structure:**
```javascript
const { SlashCommandBuilder } = require('discord.js');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('play')
    .setDescription('Play a song')
    .addStringOption(option =>
      option.setName('query')
        .setDescription('Song name or URL')
        .setRequired(true)),
  
  async execute(interaction, bot) {
    const query = interaction.options.getString('query');
    // Command logic here
  }
};
```

---

#### `src/bot/commands/text/play.js`
Example text command structure.

**Structure:**
```javascript
module.exports = {
  name: 'play',
  aliases: ['p'],
  description: 'Play a song',
  usage: '<song name or URL>',
  
  async execute(message, args, bot) {
    const query = args.join(' ');
    // Command logic here
  }
};
```

**Properties:**
| Property | Type | Description |
|----------|------|-------------|
| `name` | string | Command name |
| `aliases` | array | Alternative names |
| `description` | string | Help text |
| `usage` | string | Usage syntax |
| `execute` | function | Command logic |

---

#### `src/database/db.js`
SQLite database setup.

**Tables:**
| Table | Description |
|-------|-------------|
| `users` | User accounts |
| `bots` | Bot configurations |
| `guild_settings` | Per-server settings |
| `playlists` | Saved playlists |

**Modifying database:**
```javascript
// Add new table:
db.exec(`
  CREATE TABLE IF NOT EXISTS custom_table (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )
`);
```

---

#### `src/utils/Logger.js`
Logging utility using Winston.

**Log Levels:**
| Level | Method | Description |
|-------|--------|-------------|
| error | `Logger.error()` | Error messages |
| warn | `Logger.warn()` | Warnings |
| info | `Logger.info()` | Information |
| debug | `Logger.debug()` | Debug messages |

**Usage:**
```javascript
const Logger = require('./utils/Logger');
Logger.info('Server started');
Logger.error('Something went wrong', error);
```

---

### Frontend Files

#### `frontend/src/App.jsx`
Main React component with routing.

**Routes:**
| Path | Component | Description |
|------|-----------|-------------|
| `/login` | Login | Login page |
| `/register` | Register | Registration page |
| `/dashboard` | Dashboard | Home page |
| `/bots` | Bots | Bot list |
| `/bots/:id` | BotDetail | Bot details |
| `/bots/:id/settings` | BotSettings | Bot configuration |
| `/guilds` | Guilds | Server list |
| `/guilds/:botId/:guildId` | GuildDetail | Server details |
| `/guilds/:botId/:guildId/settings` | GuildSettings | Server configuration |
| `/music/:botId/:guildId` | MusicControl | Music player |
| `/playlists` | Playlists | Playlist management |
| `/statistics` | Statistics | Usage stats |
| `/settings` | Settings | User settings |

**Adding a new route:**
```jsx
<Route path="/custom" element={<CustomPage />} />
```

---

#### `frontend/src/stores/authStore.js`
Authentication state management using Zustand.

**State:**
```javascript
{
  user: null,           // Current user object
  token: null,          // JWT token
  isAuthenticated: false
}
```

**Actions:**
| Action | Description |
|--------|-------------|
| `login(credentials)` | Login user |
| `register(data)` | Register user |
| `logout()` | Logout user |
| `loadUser()` | Load user from token |

---

#### `frontend/src/stores/botStore.js`
Bot data state management.

**State:**
```javascript
{
  bots: [],             // All bots
  currentBot: null,     // Selected bot
  loading: false
}
```

**Actions:**
| Action | Description |
|--------|-------------|
| `fetchBots()` | Load all bots |
| `fetchBot(id)` | Load single bot |
| `createBot(data)` | Create new bot |
| `updateBot(id, data)` | Update bot |
| `deleteBot(id)` | Delete bot |
| `startBot(id)` | Start bot |
| `stopBot(id)` | Stop bot |

---

#### `frontend/src/stores/musicStore.js`
Music playback state.

**State:**
```javascript
{
  queues: {},          // Per-guild queue keyed by `${botId}-${guildId}`
  isLoading: false,
  error: null
}
```

`selectQueue(state, botId, guildId)` returns the normalised per-guild queue
(`tracks`, `currentTrack`, `loopMode`, `position`) or an empty queue before the first fetch.

**Actions:**
| Action | Description |
|--------|-------------|
| `fetchQueue(botId, guildId)` | Load the guild queue from `GET /api/bots/:id/guilds/:guildId/queue` |
| `play(botId, guildId, query)` / `addToQueue(...)` | Queue a search or URL through the `play` command |
| `pause(botId, guildId)` / `resume(...)` / `skip(...)` / `stop(...)` | Playback controls |
| `setVolume(botId, guildId, level)` | Set volume |
| `shuffle(...)` / `shuffleQueue(...)` | Shuffle queue |
| `setLoop(botId, guildId, mode)` / `toggleLoop(...)` | Set or cycle `off` / `track` / `queue` |
| `removeTrack(botId, guildId, index)` / `removeFromQueue(...)` | Remove from queue |
| `clearQueue(...)` / `moveTrack(...)` / `seek(...)` | Clear, reorder, or seek |

---

#### `frontend/src/utils/api.js`
Axios API client.

**Configuration:**
```javascript
const API_URL = 'http://localhost:3000/api';
```

**Change API URL:** Edit `API_URL` constant.

**Usage:**
```javascript
import api from '../utils/api';

// GET request
const response = await api.get('/bots');

// POST request
const response = await api.post('/bots', { name: 'My Bot' });
```

---

#### `frontend/src/utils/socket.js`
Socket.IO client.

**Configuration:**
```javascript
const SOCKET_URL = 'http://localhost:3000';
```

**Usage:**
```javascript
import { socket, initSocket, disconnectSocket } from '../utils/socket';

// Initialize connection
initSocket();

// Listen to events
socket.on('queue-update', (data) => {
  console.log('Queue updated:', data);
});

// Emit events
socket.emit('join-bot', { botId: '123' });
```

---

#### `frontend/src/pages/BotSettings.jsx`
Bot configuration page with 7 tabs.

**Tabs:**
| Tab | Settings |
|-----|----------|
| General | Name, token, prefix type, prefix, status, activity |
| Music | Default volume, max volume, queue size, track duration, auto-play, loop mode |
| Voice | Auto-leave, leave delay, auto-pause, 24/7 mode |
| DJ Mode | Enable/disable, DJ role, restricted commands |
| Embeds | Color, thumbnails, compact mode, buttons |
| Restrictions | Allowed channels, blocked channels, allowed roles |
| Advanced | Caching, logging, log channel |

---

#### `frontend/src/pages/GuildSettings.jsx`
Server configuration page with 8 tabs.

**Tabs:**
| Tab | Settings |
|-----|----------|
| General | Enable bot, language, timezone |
| Music | Volume, queue size, playlists, live streams, vote skip |
| Voice | Auto-leave, default channel |
| DJ Mode | Server-specific DJ settings |
| Channels | Allowed/blocked text and voice channels |
| Roles | Allowed/blocked roles and users |
| Appearance | Embed color, thumbnails, delete commands |
| Auto-DJ | Enable, playlist URL, shuffle, welcome message |

---

## 🌐 API Reference

### Public health and status

**Health:**
```http
GET /api/health
```
Returns `200 { "success": true, "status": "healthy" }` when a SQLite probe succeeds, or `503 { "success": false, "status": "unhealthy" }` when it fails. Docker's healthcheck uses this endpoint.

**Read-only status:**
```http
GET /api/status
```
No authentication required. Returns the panel version, uptime, a timestamp, aggregate counters (`runningBots`, `totalBots`, `totalGuilds`, `totalPlaying`, `totalQueued`, `totalUsers`), an allowlisted bot list (`id`, `name`, `status`, `guildCount`, `playingCount`, `totalQueuedSongs`, `uptime`), and `ytDlp` (`available`, `version`, `error`, `checkedAt`). The yt-dlp probe runs `yt-dlp --version` with a 5-second timeout and caches its result for 30 seconds. Tokens, client IDs, guild names, queue contents, and settings are never included. Responses use `Cache-Control: no-store`.

The React dashboard serves the same data at `/status`, refreshing every 15 seconds.

### Prometheus metrics (optional)

**Metrics:**
```http
GET /metrics
Authorization: Bearer <METRICS_TOKEN or panel JWT>
```

Disabled by default and returns `404` unless `METRICS_ENABLED=true`. When enabled, set `METRICS_TOKEN` to use a dedicated scrape token; if it is empty, a valid panel JWT is required instead. Responses use `Cache-Control: no-store` and the Prometheus text exposition format.

Exported series:

- `http_requests_total{method,route,status}` and `http_request_duration_seconds` (histogram) for route-pattern based request counts and durations.
- `music_queue_depth{bot_id}` and `music_active_players{bot_id}` from running bots.
- `ytdlp_available` and `ytdlp_last_check_timestamp_seconds` from the cached yt-dlp health probe.

### Authentication

**Register:**
```http
POST /api/auth/register
Content-Type: application/json

{
  "username": "user123",
  "email": "user@example.com",
  "password": "password123"
}
```

**Login:**
```http
POST /api/auth/login
Content-Type: application/json

{
  "username": "user123",
  "password": "password123"
}

Response:
{
  "token": "jwt-token-here",
  "user": { "id": 1, "username": "user123" }
}
```

### Bots

**Create Bot:**
```http
POST /api/bots
Authorization: Bearer <token>
Content-Type: application/json

{
  "name": "Music Bot",
  "token": "discord-bot-token",
  "prefix": "!",
  "prefixType": "both"
}
```

**Start Bot:**
```http
POST /api/bots/:id/start
Authorization: Bearer <token>
```

### Per-guild playback presets

```http
GET /api/bots/:id/guilds/:guildId/presets
Authorization: Bearer <token>
```

```http
PUT /api/bots/:id/guilds/:guildId/presets
Authorization: Bearer <token>
Content-Type: application/json

{
  "volume": 60,
  "maxQueueSize": 50,
  "defaultLoopMode": "off",
  "announceSongs": false,
  "stayInChannel": true
}
```

All fields are optional; only the allowlisted keys above are accepted. `volume` is an integer `0-200`, `maxQueueSize` is `1-500`, and `defaultLoopMode` is `off`, `track`, or `queue`. Unknown keys and invalid values return `400`. Presets apply when a guild queue is created and immediately to an active queue; the response reports `appliedToActiveQueue`.

### Dashboard statistics

`GET /api/stats/overview` returns caller-scoped `totalBots`, `onlineBots`,
`totalGuilds`, `totalTracksPlayed`, `totalPlaytime` (seconds), `totalCommands`,
`activeQueues` and a 7-day `daily` series. `GET /api/stats/recent-activity`
returns the caller's ten latest command logs. Admins see every bot; other users
only the bots they created. The legacy `GET /api/stats` endpoint and the
`stats:global` Socket.IO event return the same caller-scoped aggregate, never
another operator's totals.

### Music

There is no `/api/music/...` tree. Playback goes through the bot command endpoint.

`voiceChannelId` is required for a cold start; omit it when the bot is already connected.

**Play Track:**
```http
POST /api/bots/:id/guilds/:guildId/command
Authorization: Bearer <token>
Content-Type: application/json

{
  "command": "play",
  "args": {
    "query": "never gonna give you up",
    "voiceChannelId": "123456789"
  }
}
```

**Set Volume:**
```http
POST /api/bots/:id/guilds/:guildId/command
Authorization: Bearer <token>
Content-Type: application/json

{
  "command": "volume",
  "args": { "volume": 80 }
}
```

---

## 📡 WebSocket Events

Auth is JWT in `socket.handshake.auth.token`. REST and Socket.IO resolve the signing secret from `JWT_SECRET` (one shared resolver in `src/utils/jwt-secret.js`): a configured non-placeholder value of at least 32 characters is used as-is, `NODE_ENV=production` refuses a missing, placeholder, or too-short secret at startup, and development falls back to a random per-process secret. A token signed with the old public fallback constant is therefore rejected with `Invalid token` (or `401` over REST). After verifying the signature, both boundaries call `resolveSessionUser` in `src/utils/access.js` and replace the token claims with the current `users` row; a deleted account is rejected (`401` / `Invalid token`), and a demoted admin no longer keeps admin routes until the 24-hour token expires. Socket.IO revalidates per event: every user-driven handler and `bots:list` re-read the `users` row before authorization, so an already-open connection follows role changes and a deleted account gets `{ success: false, error: 'Session is no longer valid' }` and is disconnected instead of keeping its handshake snapshot. Bot actions are authorized the same way as REST (`created_by` or admin): every per-bot request (`bot:start`, `bot:stop`, `bot:restart`, `bot:status`, `guilds:list`, `queue:get`, and all `music:*` events) checks ownership first and answers a non-owner with `{ success: false, error: 'Forbidden' }` (or `Bot not found`) without touching the bot. `bots:list` returns only the caller's bots; admins see every bot. `GET /api/stats/:botId` enforces the same ownership check. Every handler replies through the acknowledgement callback only when the client supplied one, so emitting an event without a callback is safe and never throws inside the server listener. Listeners are also wrapped so a malformed packet (missing or `null` payload, wrong type) is logged server-side instead of reaching the `uncaughtException` handler that exits the process; room subscription events (`guild:subscribe`, `guild:unsubscribe`, `bot:subscribe`) no-op when `botId`/`guildId` is missing.

### Client → Server

```javascript
socket.emit('join:bot', { botId });
socket.emit('leave:bot', { botId });
socket.emit('join:music', { botId, guildId });
socket.emit('bot:subscribe', botId);      // alias
socket.emit('guild:subscribe', { botId, guildId });
```

### Server → Client

Frontend listens to these (backend emits both new and legacy names):

```javascript
socket.on('bot:status', ({ botId, status }) => {});
socket.on('music:queueUpdate', ({ botId, guildId, queue }) => {});
socket.on('music:trackStart', ({ botId, guildId, track }) => {});
socket.on('music:pause', ({ botId, guildId }) => {});
socket.on('music:resume', ({ botId, guildId }) => {});
socket.on('music:stop', ({ botId, guildId }) => {});
socket.on('music:volumeChange', ({ botId, guildId, volume }) => {});
```

Legacy aliases still fire: `bot:update`, `queue:update`, `nowplaying:update`.

---

## 🎹 Commands Reference

### Slash Commands

| Command | Description | Options |
|---------|-------------|---------|
| `/play <query>` | Play a song | query: Song name or URL |
| `/pause` | Pause playback | - |
| `/resume` | Resume playback | - |
| `/skip` | Skip current track | - |
| `/stop` | Stop and clear queue | - |
| `/queue` | View queue | - |
| `/nowplaying` | Show current track | - |
| `/volume <level>` | Set volume | level: 0-200 |
| `/shuffle` | Shuffle queue | - |
| `/loop <mode>` | Set loop mode | mode: off/track/queue |
| `/remove <position>` | Remove from queue | position: 1 = now playing; removing it skips to the next track |
| `/clear` | Clear queue | - |
| `/seek <time>` | Seek position | time: `90`, `1:30`, or `1:30:15` |
| `/jump <number>` | Jump to track | number: Track number (1-based) |
| `/help` | Show commands | - |

### Text Commands

With prefix `!` (configurable):

| Command | Aliases | Description |
|---------|---------|-------------|
| `!play <query>` | `!p` | Play a song |
| `!pause` | - | Pause playback |
| `!resume` | - | Resume playback |
| `!skip` | `!s` | Skip track |
| `!stop` | - | Stop playback |
| `!queue` | `!q` | View queue |
| `!nowplaying` | `!np` | Show current track |
| `!volume <level>` | `!vol` | Set volume |
| `!shuffle` | - | Shuffle queue |
| `!loop <mode>` | - | Set loop mode |
| `!remove <pos>` | - | Remove from queue (1 = now playing; removing it skips to the next track) |
| `!clear` | - | Clear queue |
| `!search <query>` | - | Search for songs |
| `!lyrics` | - | Get lyrics |
| `!leave` | - | Disconnect bot |
| `!seek <seconds>` | - | Seek position |
| `!jump <position>` | - | Jump to track |
| `!move <from> <to>` | - | Move track |
| `!help` | - | Show commands |

### Command permissions (DJ Mode and restrictions)

The Bot Settings page stores DJ Mode and channel/role/user restrictions with
each bot. Both the prefix and slash command paths enforce them before a command
runs, and a running bot picks up saved changes without a restart.

- **DJ Mode**: when enabled, the commands listed in `djOnlyCommands` require
  the configured DJ role. Administrators and the guild owner are exempt. If DJ
  Mode is enabled without a DJ role, only administrators and the guild owner
  can run those commands.
- **Restrictions**: `blockedUsers` and `blockedChannels` always deny;
  `allowedChannels` and `allowedRoles` deny anyone outside the list. A denied
  command gets a short reply and is not counted in statistics.

---

## 🗄️ Database Schema

### Users Table
```sql
CREATE TABLE users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT UNIQUE NOT NULL,
  email TEXT UNIQUE NOT NULL,
  password TEXT NOT NULL,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
```

### Bots Table
```sql
CREATE TABLE bots (
  id TEXT PRIMARY KEY,
  user_id INTEGER,
  name TEXT NOT NULL,
  token TEXT NOT NULL,
  prefix TEXT DEFAULT '!',
  prefix_type TEXT DEFAULT 'both',
  status TEXT DEFAULT 'offline',
  settings TEXT DEFAULT '{}',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id) REFERENCES users(id)
);
```

### Bot Guilds Table
```sql
CREATE TABLE bot_guilds (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  bot_id TEXT NOT NULL,
  guild_id TEXT NOT NULL,
  guild_name TEXT,
  member_count INTEGER DEFAULT 0,
  joined_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  prefix_override TEXT,
  dj_role_override TEXT,
  volume_override INTEGER,
  presets TEXT DEFAULT '{}',
  FOREIGN KEY (bot_id) REFERENCES bots(id) ON DELETE CASCADE,
  UNIQUE(bot_id, guild_id)
);
```
`presets` stores the validated per-guild playback preset JSON described in the API Reference.

### Playlists Table
```sql
CREATE TABLE playlists (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER,
  name TEXT NOT NULL,
  tracks TEXT DEFAULT '[]',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id) REFERENCES users(id)
);
```

---

## 🎨 Customization Guide

### Changing Default Volume
**File:** `src/bot/MusicQueue.js`
```javascript
// Line 6
this.volume = 100;  // Change to desired default (0-200)
```

### Changing Default Prefix
**File:** `src/bot/MusicBot.js`
```javascript
// In constructor
this.prefix = config.prefix || '!';  // Change default prefix
```

### Adding New Command

**Slash Command:** Create `src/bot/commands/slash/custom.js`
```javascript
const { SlashCommandBuilder } = require('discord.js');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('custom')
    .setDescription('My custom command'),
  
  async execute(interaction, bot) {
    await interaction.reply('Hello from custom command!');
  }
};
```

**Text Command:** Create `src/bot/commands/text/custom.js`
```javascript
module.exports = {
  name: 'custom',
  aliases: ['c'],
  description: 'My custom command',
  
  async execute(message, args, bot) {
    await message.reply('Hello from custom command!');
  }
};
```

### Changing Embed Color
**File:** `src/bot/MusicBot.js`

Find embed creation and change color:
```javascript
const embed = new EmbedBuilder()
  .setColor('#5865F2')  // Change this hex color
  .setTitle('Title');
```

### Adding New API Endpoint
**File:** `src/api/routes.js`
```javascript
router.get('/api/custom', authenticate, async (req, res) => {
  try {
    // Your logic here
    res.json({ success: true, data: result });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});
```

### Adding New Frontend Page

1. Create `frontend/src/pages/CustomPage.jsx`:
```jsx
function CustomPage() {
  return (
    <div>
      <h1>Custom Page</h1>
    </div>
  );
}

export default CustomPage;
```

2. Add route in `frontend/src/App.jsx`:
```jsx
import CustomPage from './pages/CustomPage';

// In routes:
<Route path="/custom" element={<CustomPage />} />
```

3. Add navigation in `frontend/src/layouts/DashboardLayout.jsx`:
```javascript
const navigation = [
  // ... existing items
  { name: 'Custom', href: '/custom', icon: CustomIcon },
];
```

---

## 🧪 Testing

The backend test suite uses the built-in `node:test` runner and needs no
Discord token, network access, or real audio pipeline:

```bash
npm test
```

Queue and player lifecycle coverage lives in `tests/music-queue.test.js` and
`tests/music-bot.test.js`. Those tests mock the Socket.IO emitter, audio player,
voice connection, `yt-dlp` resource creation, and the database module, so they
run with `npm ci --ignore-scripts` (the CI configuration) even when the
`better-sqlite3` native binding has not been compiled.

The dashboard has its own suite next to the Vite app. It uses the built-in
`node:test` runner as well, needs no browser or network, and runs in the
`frontend` CI job:

```bash
cd frontend
npm test
```

`frontend/tests/api-unauthorized.test.js` pins the shared Axios interceptor: a
401 from `/auth/login` (wrong password) must not clear the session or navigate,
while a 401 from a protected endpoint still logs the user out and redirects to
`/login`.

---

## 🔧 Troubleshooting

### Bot doesn't respond to commands

1. Check MESSAGE CONTENT INTENT is enabled in Discord Developer Portal
2. Verify correct prefix in bot settings
3. Check bot has permissions in the channel

### "Invalid token" error

1. Go to Discord Developer Portal
2. Bot section → Reset Token
3. Copy new token
4. Update in dashboard

### Nothing plays / “yt-dlp is not installed”

1. `yt-dlp --version` in a shell. If missing: `pipx install yt-dlp` (or pip)
2. `ffmpeg -version` must work
3. Age-restricted videos: set `YOUTUBE_COOKIE` to a Netscape cookie file from a logged-in browser
4. play-dl / ytdl-core are **not** used anymore — do not add them back

### Cannot connect to voice channel

1. Bot needs Connect and Speak permissions
2. Check voice channel isn't full
3. Verify `@discordjs/voice` and `libsodium-wrappers` are installed
4. Jumping tracks should not skip the selected song (fixed: `skipAdvance`)

### Cannot add a bot (clientId required)

Leave Client ID blank. The API derives it from the token. If derivation fails, the token is invalid or Discord is unreachable.

### Registration says closed

Expected after the first admin exists. Sign in as admin → Settings → Users → Open registration. Or create users yourself on that page.

### Frontend shows "Cannot connect to server"

1. Make sure backend is running (`npm run dev`)
2. Check PORT in `.env` matches
3. Verify CORS settings allow frontend URL

### Music is laggy

1. Check internet connection
2. Try different Discord voice region
3. Restart bot

### Database errors

1. Delete `data/database.sqlite`
2. Restart backend (database will be recreated)

---

## 👤 Author

**KodYazicam**

- 🐙 GitHub: [@KodYazicam](https://github.com/KodYazicam)
- 📸 Instagram: [@kodyazicam](https://instagram.com/kodyazicam)

---

## 📄 License

MIT License - see [LICENSE](LICENSE) file for details.

---

**Repository:** [https://github.com/KodYazicam/discord-music-panel](https://github.com/KodYazicam/discord-music-panel)
