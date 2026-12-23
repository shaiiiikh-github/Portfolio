# Spotify Live Sync — Architecture & Implementation Guide

> **Updated:** The Spotify widget is now powered by a Cloudflare Worker (`spotify-live/worker.js`) and [`spotify-live.js`](spotify-live.js) — see [`spotify-live/SETUP.md`](spotify-live/SETUP.md) for deployment steps. (The sections below retain notes on the legacy Lanyard/Last.fm code that was replaced.)

---

## 1. Overview

### What the widget shows
Looking at [`index.html`](index.html), [`style.css`](style.css), and [`script.js`](script.js), the Spotify Glass Mini Player (`#spotify-widget`) displays:

- **Status indicator dot (`#spotify-status-indicator`)**:
  - Pulsing green dot when live (`playing` class).
  - Amber dot when showing a past track (`recent` class).
  - Neutral grey dot while connecting.
- **Status label (`#spotify-status-label`)**:
  - `"Connecting to Spotify..."` during initial load.
  - `"Listening on Spotify"` when live playback is detected.
  - `"Recently Played"` when showing the most recent track from Last.fm, cache, or an expired Lanyard track.
  - `"Featured Track"` when no live data or cached history exists (`CURATED_DEFAULT`).
- **Relative timestamp (`#spotify-time-tag`)**: Shown in `"Recently Played"` mode (for example: `• Just now`, `• 12m ago`, `• 2h ago`, `• Yesterday`, `• 3d ago`, or `• Recently`).
- **Animated equalizer & ambient glow (`#spotify-eq`, `#spotify-ambient-glow`)**: 4 bouncing green bars and a soft green corner glow shown while `.playing` is active (disabled automatically under `prefers-reduced-motion: reduce`).
- **Track title (`#spotify-title`)**: Clickable link opening `https://open.spotify.com/track/<TRACK_ID>` when a Spotify track ID is available, or a Spotify search link (`https://open.spotify.com/search/...`) otherwise.
- **Artist name (`#spotify-artist`)**: Cleans semicolon-separated artist strings (`;`) into comma-separated text via `formatArtists()`.
- **Album cover (`#spotify-art`)**: Displays the track's album art, falling back to `assets/favicon.png` if the image is missing, broken, or matches Last.fm's default star placeholder.
- **Progress bar**: **Not found in code.** The widget does not render a progress bar. It only reads `timestamps.end` from Discord/Lanyard to decide whether a song has finished playing.
- **Paused state**: **Not found in code.** There is no separate `"Paused"` badge; once Spotify stops or a track's end timestamp passes (`end + endGraceMs <= now`), the widget switches to `"Recently Played"`.

### Summary of the method actually used
No Cloudflare Worker or direct Spotify Web API integration exists in this repository (**Not found in code**).

Instead, `script.js` runs a **100% client-side multi-source engine** directly in the browser:
1. **Lanyard WebSocket** (`wss://api.lanyard.rest/socket`) for instant real-time Spotify presence from Discord.
2. **Lanyard REST API** (`https://api.lanyard.rest/v1/users/<DISCORD_USER_ID>`) as an automatic polling fallback while the WebSocket is disconnected.
3. **Last.fm API** (`user.getrecenttracks`) for cross-device listening history and backup now-playing detection.
4. **`localStorage` cache** (`portfolio_spotify_last_played_v2`) for instant first paint and offline resilience, plus a hardcoded `CURATED_DEFAULT` track (`"Starboy"`).

---

## 2. Architecture

### Actual architecture in this repository

```mermaid
flowchart LR
    B["Browser (script.js)"] -->|"1. WebSocket (live INIT_STATE / PRESENCE_UPDATE)"| LWS["Lanyard WebSocket\nwss://api.lanyard.rest/socket"]
    B -->|"2. REST fallback every 15s (only if WS down)"| LREST["Lanyard REST\napi.lanyard.rest/v1/users/<DISCORD_USER_ID>"]
    B -->|"3. Poll every 30s (recent & nowplaying)"| LFM["Last.fm API\nws.audioscrobbler.com/2.0/"]
    B <-->|"4. Instant first paint & cache"| LS["Browser localStorage\nportfolio_spotify_last_played_v2"]
    LWS -->|"Discord Spotify Rich Presence"| B
    LREST -->|"JSON presence"| B
    LFM -->|"JSON recenttracks"| B
    B -->|"If all sources empty"| DEF["CURATED_DEFAULT\n(Featured Track)"]
```

### Cloudflare Worker + Spotify API flow (Not found in code)

> **Note:** No `worker.js`, `wrangler.toml`, or `api.spotify.com` code was found anywhere in this repository. For reference, if you later replace or supplement Lanyard/Last.fm with a Cloudflare Worker, the request path looks like this:

```mermaid
flowchart LR
    B["Browser (script.js)"] -->|"GET /now-playing"| CW["Cloudflare Worker\n(Not found in code)"]
    CW -->|"If access token expired:\nPOST /api/token (refresh_token)"| SA["Spotify Auth\naccounts.spotify.com"]
    SA -->|"New short-lived access_token"| CW
    CW -->|"GET /v1/me/player/currently-playing\n(Bearer access_token)"| SAPI["Spotify Web API\napi.spotify.com"]
    SAPI -->|"200 Track JSON or 204 Empty"| CW
    CW -->|"CORS headers + sanitized JSON"| B
    B -.->|"Optional fallback if Worker/Spotify idle"| FB["Lanyard / Last.fm"]
```

---

## 3. Current Method: Code Reality vs. Cloudflare Worker Pattern

Because this prompt asks about both the **Cloudflare Worker pattern** and **what the code actually does**, each item below states clearly whether it exists in the codebase or is **Not found in code**.

### Authorization (OAuth flow, refresh token, access token refresh)
- **Spotify OAuth Authorization Code Flow in this repo:** **Not found in code.**
- **How the current code authenticates instead:**
  - **Lanyard:** Requires no API key in code. It reads public Discord presence using `<DISCORD_USER_ID>` (stored as a string because Discord snowflake IDs exceed JavaScript's `Number.MAX_SAFE_INTEGER`) after the Discord account joins the Lanyard Discord server.
  - **Last.fm:** Uses `<LASTFM_USERNAME>` and `<LASTFM_API_KEY>` directly in query parameters inside `SPOTIFY_CONFIG` in `script.js`.

### Spotify scopes and endpoints used
- **Spotify scopes (`user-read-currently-playing`, `user-read-recently-played`, etc.):** **Not found in code.**
- **Spotify Web API endpoints (`accounts.spotify.com/api/token`, `api.spotify.com/v1/...`):** **Not found in code.**
- **Endpoints actually called in `script.js`:**
  - `wss://api.lanyard.rest/socket` (Lanyard WebSocket gateway)
  - `https://api.lanyard.rest/v1/users/<DISCORD_USER_ID>` (Lanyard REST fallback)
  - `https://ws.audioscrobbler.com/2.0/?method=user.getrecenttracks&user=<LASTFM_USERNAME>&api_key=<LASTFM_API_KEY>&format=json&limit=2&_=<TIMESTAMP>` (Last.fm recent tracks)

### What the Worker does (endpoints, CORS, caching, errors, secrets)
- **Cloudflare Worker (`worker.js` / `wrangler.toml`):** **Not found in code.**
- **How caching and errors are handled in `script.js` instead:**
  - Client-side `localStorage` caches the last known track (`portfolio_spotify_last_played_v2`), throttled by `rememberPlaying()` so writes happen at most once every 30 seconds for the same track.
  - `fetchJsonWithTimeout()` attaches a dedicated `AbortController` with an 8-second timeout (`requestTimeoutMs: 8000`) to each request.
  - If Lanyard returns HTTP `404` or WebSocket close code `4004` (account not monitored by Lanyard), `spState.lanyardBlocked = true` stops further Lanyard calls so the browser does not spam failing requests.

### How `script.js` fetches updates and handles empty/idle states

Here is the actual configuration from `script.js` (with personal identifiers replaced by placeholders):

```javascript
const SPOTIFY_CONFIG = {
  discordUserId: "<DISCORD_USER_ID>",
  lastFmUsername: "<LASTFM_USERNAME>",
  lastFmApiKey: "<LASTFM_API_KEY>",
  cacheKey: "portfolio_spotify_last_played_v2",

  lastFmPollMs: 30000,        // Last.fm refresh (30s)
  lanyardRestPollMs: 15000,   // REST polling, used only while the WebSocket is down (15s)
  requestTimeoutMs: 8000,     // per-request timeout (8s)
  uiTickMs: 10000,            // re-render (relative time, song-end detection) with no network (10s)
  endGraceMs: 3000,           // treat a Lanyard track as finished this long after its end time
  loadingMaxMs: 9000,         // never show "Connecting..." longer than this
  trustDiscordWhenOnline: true
};
```

- **Polling intervals & WebSocket:**
  - On load (`initSpotifyWidget`), `script.js` immediately paints any cached track from `localStorage` (or shows `"Connecting to Spotify..."` if cache is empty).
  - It opens `wss://api.lanyard.rest/socket` (`op: 1` Hello $\rightarrow$ starts heartbeat & sends `op: 2` subscribe) and temporarily starts Lanyard REST polling every **15 seconds** until the WebSocket confirms `INIT_STATE` or `PRESENCE_UPDATE` (at which point REST stops).
  - Last.fm is polled every **30 seconds**.
  - `tickTimer` runs every **10 seconds** (`uiTickMs`) without making network calls so `"• Xm ago"` labels stay fresh and finished Lanyard songs expire after `timestamps.end + 3000ms`.
  - Sync pauses completely when `document.hidden` becomes `true` (`visibilitychange` event) and reconnects when the tab becomes visible or the browser fires `online`.
- **Progress-bar updates between polls:** **Not found in code.**
- **When nothing is playing:** `resolveSpotifyView()` picks the newest saved track from `lastFm.lastPlayed`, `localStorage`, or the expired Lanyard track (`"Recently Played"`), or shows `CURATED_DEFAULT` (`"Featured Track"`).

### Actual fallback order and triggers

1. **Lanyard live track (`mode: "playing"`)**: Triggered when `lanyard.listening_to_spotify === true` and `timestamps.end + 3000ms > Date.now()`.
2. **Last.fm live track (`mode: "playing"`)**: Triggered when Last.fm returns `@attr.nowplaying === "true"`, **unless** `trustDiscordWhenOnline` is `true` and Discord is online (preventing stale Last.fm flags when Discord already shows you stopped listening).
3. **Most recent track (`mode: "recent"`)**: Triggered when neither source reports live playback. Compares timestamps across `lastFm.lastPlayed`, `getCachedTrack()`, and any just-expired Lanyard track, picking the newest one.
4. **Featured default (`mode: "featured"`)**: Triggered if no source has data and `localStorage` is empty (after the `9000ms` loading timeout), rendering `CURATED_DEFAULT` (`"Starboy"`).

### How to set this up from scratch

#### A. Current repo setup (Lanyard + Last.fm — what `script.js` uses today)
1. **Discord + Lanyard:** Copy your Discord user ID (Developer Mode $\rightarrow$ Copy User ID) and join the Lanyard Discord server (`discord.gg/lanyard`) with that account, then link Spotify in **Discord Settings $\rightarrow$ Connections**.
2. **Last.fm:** Create a Last.fm account, connect Spotify scrobbling in **Last.fm Settings $\rightarrow$ Applications**, and create an API key on Last.fm's API portal.
3. **Frontend config:** Put `<DISCORD_USER_ID>`, `<LASTFM_USERNAME>`, and `<LASTFM_API_KEY>` in `SPOTIFY_CONFIG` inside `script.js`.

#### B. Cloudflare Worker + Spotify Web API setup (if you decide to build it — not currently in repo)
1. **Spotify Dashboard App:** Create an app in the Spotify Developer Dashboard, save `<SPOTIFY_CLIENT_ID>` and `<SPOTIFY_CLIENT_SECRET>`, and add a Redirect URI (such as `http://127.0.0.1:8787/callback` or your Worker callback URL).
2. **One-time OAuth Authorization:** Open Spotify's `/authorize` URL in your browser with scope `user-read-currently-playing user-read-recently-played`, log in, copy the returned `code`, and `POST` it to `https://accounts.spotify.com/api/token` to obtain your long-lived `<SPOTIFY_REFRESH_TOKEN>`.
3. **Wrangler Secrets:** Inside the Worker project, never put secrets in `wrangler.toml` or JS code. Store them via:
   - `wrangler secret put SPOTIFY_CLIENT_ID`
   - `wrangler secret put SPOTIFY_CLIENT_SECRET`
   - `wrangler secret put SPOTIFY_REFRESH_TOKEN`
4. **Deploy Worker:** Write a `fetch` handler that exchanges `<SPOTIFY_REFRESH_TOKEN>` for an access token, calls Spotify's `currently-playing` / `recently-played` endpoints, handles `204 No Content`, adds `Access-Control-Allow-Origin` for your domain, and run `wrangler deploy`.
5. **Frontend Config:** Point `script.js` at your deployed `https://<worker-subdomain>.workers.dev/now-playing` URL and render the JSON response into `#spotify-widget`.

---

## 4. Other Ways to Implement It

### 1. Lanyard (Discord Presence) *(Already primary live source in `script.js`)*
- **How it works:** Discord tracks your Spotify playback locally and broadcasts it as Rich Presence. Lanyard watches your Discord account (after you join its server) and exposes the live track over WebSocket and REST.
- **Simple flow:** `Spotify App -> Discord Client -> Lanyard Gateway (WS / REST) -> Browser`
- **Pros:** True real-time updates (under 1 second over WebSocket), zero backend code to host, free, includes Spotify `track_id` and start/end timestamps.
- **Cons:** Requires Discord to be running and linked; stops working if you listen on devices without Discord open (like a car or smart speaker) unless paired with Last.fm; user ID must stay joined to Lanyard's server.
- **Effort:** Very low (minutes).

### 2. Last.fm Recent Tracks API *(Already secondary/fallback source in `script.js`)*
- **How it works:** Spotify sends your listening history directly to Last.fm in the cloud. Your frontend polls `user.getrecenttracks` over HTTPS.
- **Simple flow:** `Spotify Servers -> Last.fm Scrobbler -> Last.fm REST API -> Browser`
- **Pros:** Works across **all** devices (phone, web, desktop, car) without Discord; remembers your true last played song and exact timestamp; no backend needed.
- **Cons:** Scrobbling has lag (usually 30–60s or after ~50% of a song); does not include Spotify `track_id` (requires a search URL fallback); exposes `<LASTFM_API_KEY>` in frontend JS; occasionally returns a generic placeholder image hash.
- **Effort:** Low (15 minutes).

### 3. Spotify Web API via Vercel or Netlify Serverless Function
- **How it works:** Instead of a Cloudflare Worker, a serverless function (`api/now-playing.js` on Vercel or `netlify/functions/now-playing.js`) holds your Spotify OAuth secrets and fetches `/v1/me/player/currently-playing` on demand.
- **Simple flow:** `Browser -> Vercel/Netlify Function -> Spotify OAuth + Web API -> Browser`
- **Pros:** Keeps `<SPOTIFY_CLIENT_SECRET>` and `<SPOTIFY_REFRESH_TOKEN>` completely off the frontend; gives exact official Spotify track IDs, progress (`progress_ms` / `duration_ms`), and pause state (`is_playing: false`); generous free tiers.
- **Cons:** Cold starts can add 300ms–1s latency; still requires managing OAuth tokens and edge/CDN caching (`Cache-Control: s-maxage=15`) to avoid Spotify rate limits.
- **Effort:** Medium (1–2 hours).

### 4. WebSocket or Server-Sent Events (SSE) with a Durable Object or Small Server
- **How it works:** A persistent backend (Cloudflare Durable Object or small Node/Go server) polls Spotify once every ~5–10 seconds on a single shared timer and pushes changes over WebSocket or SSE to all connected portfolio visitors.
- **Simple flow:** `Spotify API -> Single Backend Poller -> WebSocket / SSE Broadcast -> All Visitors`
- **Pros:** No matter how many people visit your portfolio simultaneously, Spotify only sees **one** poller; visitors get near-instant push updates and live progress sync.
- **Cons:** Overkill for a personal portfolio; requires server/Durable Object setup, connection management, and potential paid tier depending on platform limits.
- **Effort:** High (half a day+).

### 5. Static "Last Played" Snapshot via Scheduled GitHub Action
- **How it works:** A `.github/workflows/*.yml` cron job runs every 15–30 minutes (using GitHub Actions secrets for Spotify OAuth), writes `spotify.json` into the repo (or a GitHub Gist), and the frontend simply fetches that static JSON file.
- **Simple flow:** `GitHub Action (cron) -> Spotify API -> Writes static JSON -> Browser fetches JSON`
- **Pros:** Zero runtime backend, zero CORS issues (when in same repo), zero secrets exposed, immune to traffic spikes.
- **Cons:** Not "live" (15–30+ minute delay because GitHub cron schedules can queue); commits clutter git history unless written to a Gist or separate branch.
- **Effort:** Low–Medium (30–60 minutes).

### Comparison Table

| Method | Delay | Reliability | Setup Difficulty | Cost | Privacy (Secrets Hidden?) | Works Without a Server? |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Lanyard (Discord)** *(in repo)* | < 1s (WS) / 15s (REST) | Medium (needs Discord open) | Very Easy | Free | Public Discord ID only | Yes |
| **Last.fm API** *(in repo)* | 30s – 2 min | High (all devices) | Easy | Free | Exposes `<LASTFM_API_KEY>` in JS | Yes |
| **Cloudflare Worker + Spotify API** | 5s – 30s (poll/cache) | Very High | Medium | Free tier | High (secrets in Worker) | No (needs Worker) |
| **Vercel / Netlify Function + Spotify API** | 5s – 30s (poll/cache) | Very High | Medium | Free tier | High (secrets in env vars) | No (needs serverless fn) |
| **WebSocket / SSE Server (Durable Object)** | 1s – 5s (broadcast) | Very High | Hard | Free–Low | High (secrets on server) | No (needs stateful server) |
| **GitHub Action Snapshot** | 15 – 60 min | High (for last played) | Easy–Medium | Free | High (GitHub Secrets) | Yes (static file at runtime) |

---

## 5. Security and Limits

### Keeping secrets out of the frontend
- Anything placed in `script.js` is downloaded by every visitor's browser and visible in DevTools.
- **In the current code:** `<DISCORD_USER_ID>` (non-secret identifier), `<LASTFM_USERNAME>`, and `<LASTFM_API_KEY>` are stored directly inside `SPOTIFY_CONFIG` in `script.js`. A Last.fm API key for read-only public scrobble lookups is low risk, **but you should never put Spotify's `<SPOTIFY_CLIENT_SECRET>` or `<SPOTIFY_REFRESH_TOKEN>` in `script.js`**, because anyone could use them to control your Spotify account or read private data.
- **With a Worker / serverless proxy:** Only the Worker URL appears in `script.js`; `<SPOTIFY_CLIENT_ID>`, `<SPOTIFY_CLIENT_SECRET>`, and `<SPOTIFY_REFRESH_TOKEN>` live in server-side environment secrets (`wrangler secret`).

### Rate limits and token expiry
- **Current code protections:**
  - `lastFmPollMs: 30000` (30s) and `lanyardRestPollMs: 15000` (15s, stopped whenever WebSocket is active) keep request volume low.
  - `visibilitychange` calls `stopSpotifySync()` when a visitor switches tabs, cutting background traffic to zero.
  - `requestTimeoutMs: 8000` aborts hung fetches after 8 seconds.
  - Lanyard `404` / `4004` sets `spState.lanyardBlocked = true` to avoid retry loops.
- **Spotify Web API specifics (if adding a Worker):**
  - Spotify access tokens expire after **3600 seconds (1 hour)**; the Worker must catch `401 Unauthorized` (or cache the expiry time) and exchange `<SPOTIFY_REFRESH_TOKEN>` for a fresh access token.
  - Spotify enforces rolling ~30-second rate limits and returns `429 Too Many Requests` with a `Retry-After` header. Always add short edge caching (`10–30s`) in the Worker so 50 visitors don't trigger 50 Spotify API calls per poll.

### CORS and allowed origins
- Lanyard and Last.fm explicitly send CORS headers allowing browser `fetch()` requests from any static domain (like GitHub Pages).
- Spotify's `accounts.spotify.com/api/token` does **not** allow client-secret token refreshes from arbitrary browser origins without CORS/security issues.
- If you deploy a Cloudflare Worker, set `Access-Control-Allow-Origin` strictly to your portfolio origin (for example `https://shaiiiikh-github.github.io` or your custom domain) rather than `*`, and handle `OPTIONS` preflight requests cleanly.

---

## 6. Troubleshooting

Here are the 5 most likely reasons the widget **"sometimes works, sometimes doesn't"**, and how to check each one:

1. **Nothing is playing / Spotify returns HTTP `204 No Content` (or Discord stops broadcasting)**
   - **Why it happens:** In a Spotify Web API Worker, pausing or closing Spotify makes `/v1/me/player/currently-playing` return **`204 No Content`** with an **empty body** (calling `response.json()` on a `204` throws a syntax error if not guarded!). In the current `script.js`, when Spotify pauses/stops, Lanyard drops `listening_to_spotify` to `false`, or `timestamps.end + 3000ms` passes, so the widget falls back to Last.fm / cache (`"Recently Played"`).
   - **How to check:** Open DevTools $\rightarrow$ **Network** tab, inspect Lanyard/Last.fm responses (or Worker status codes), and confirm `204` returns `{ isPlaying: false }` cleanly instead of throwing a JSON parse error.

2. **Expired/revoked tokens or unmonitored Discord account (`404` / WebSocket `4004`)**
   - **Why it happens:** With a Worker, changing your Spotify password or revoking app access invalidates `<SPOTIFY_REFRESH_TOKEN>` (`invalid_grant`). With the current Lanyard setup, if your Discord account isn't in the Lanyard server or leaves it, Lanyard returns HTTP `404` or closes the WebSocket with code `4004`, triggering `spState.lanyardBlocked = true`. Also, listening on mobile/TV without Discord running means Lanyard sees you as offline.
   - **How to check:** Open DevTools $\rightarrow$ **Console** and look for `[Spotify] Lanyard doesn't know this Discord ID` or `user not monitored` warnings (or `400`/`401` errors in a Worker's logs via `wrangler tail`).

3. **Last.fm scrobble lag or `trustDiscordWhenOnline` conflict**
   - **Why it happens:** Last.fm doesn't always update immediately when you skip tracks (it often scrobbles after 50% of a song or 4 minutes). Conversely, Last.fm sometimes leaves a stale `nowplaying: "true"` flag after you pause; `script.js` intentionally ignores Last.fm's `nowPlaying` when `trustDiscordWhenOnline: true` and Discord is online (`discord_status !== "offline"`), which can briefly show an older `"Recently Played"` track until Last.fm writes the scrobble.
   - **How to check:** Open your Last.fm profile or inspect the `ws.audioscrobbler.com` JSON response in DevTools $\rightarrow$ **Network** to see whether `@attr.nowplaying` and `date.uts` match what you actually played.

4. **Missing/placeholder album art or cached old track in `localStorage`**
   - **Why it happens:** Last.fm occasionally returns an empty image array or its generic star image (`2a96cbd8b46e442fc41c2b86b821562f`), which `trackFromLastFm()` strips so `setArt()` falls back to `assets/favicon.png`. If you are testing changes locally, old entries in `localStorage` (`portfolio_spotify_last_played_v2`) can also paint before live data arrives.
   - **How to check:** In DevTools $\rightarrow$ **Application $\rightarrow$ Local Storage**, inspect or clear `portfolio_spotify_last_played_v2` and reload.

5. **Ad-blockers, corporate/college firewalls, or background tab pausing**
   - **Why it happens:** Privacy extensions (uBlock Origin, Brave Shields) or strict networks sometimes block WebSocket connections (`wss://api.lanyard.rest/socket`) or `ws.audioscrobbler.com` as third-party trackers. Additionally, `script.js` pauses all polling whenever `document.hidden` is `true`, so switching tabs stops updates until you return.
   - **How to check:** Watch DevTools $\rightarrow$ **Network $\rightarrow$ WS / Fetch** for `(blocked:other)` or `ERR_BLOCKED_BY_CLIENT`, and test in an incognito window with extensions disabled.

---

## 7. File Map

| File | Present in Repo? | Role in the Spotify Feature |
| :--- | :---: | :--- |
| [`index.html`](index.html) | Yes | Defines `#spotify-widget` markup: status indicator, time tag, 4-bar equalizer (`#spotify-eq`), Spotify icon link, album art (`#spotify-art`), track link (`#spotify-title`), and artist text (`#spotify-artist`). |
| [`style.css`](style.css) | Yes | Styles `.spotify-widget` with frosted Liquid Glass blur, dark/light mode variants, `.playing` green ambient glow & radar pulse, `.recent` amber indicator, equalizer keyframes (`eqBounce`), mobile hero ordering (`order: 7`), and `@media (prefers-reduced-motion: reduce)` guards. |
| [`script.js`](script.js) | Yes | Runs the entire live sync engine: `SPOTIFY_CONFIG`, `localStorage` cache helpers, Lanyard WebSocket (`wss://api.lanyard.rest/socket`) + REST fallback, Last.fm `user.getrecenttracks` polling, `resolveSpotifyView()` priority waterfall, `10s` UI ticker, and `visibilitychange` / `online` lifecycle handlers. |
| [`assets/favicon.png`](assets/favicon.png) | Yes | Default/fallback cover image (`SPOTIFY_FALLBACK_ART`) displayed while loading or when album art fails to load. |
| `worker.js` / `wrangler.toml` | **No (Not found in code)** | No Cloudflare Worker or Spotify Web API proxy currently exists in the repository. |
