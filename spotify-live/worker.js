/**
 * Spotify "Now Playing" proxy for a Cloudflare Worker.
 *
 * Secrets (set with `wrangler secret put`):
 *   SPOTIFY_CLIENT_ID, SPOTIFY_CLIENT_SECRET, SPOTIFY_REFRESH_TOKEN
 * Variable (wrangler.toml):
 *   ALLOWED_ORIGINS  comma-separated list of sites allowed to call this Worker
 *
 * GET /now-playing  ->  { state, track, progressMs, durationMs, playedAt, serverTime }
 *   state: "playing" | "paused" | "recent" | "idle"
 */

const TOKEN_URL = "https://accounts.spotify.com/api/token";
const API = "https://api.spotify.com/v1/me/player";

// Per-isolate memory. Cloudflare may recycle it at any time, which is fine:
// the worst case is one extra token refresh.
const mem = { token: null, tokenExp: 0, now: null, nowAt: 0, recent: null, recentAt: 0 };

const NOW_TTL_MS = 2500;     // many visitors -> one Spotify call per ~2.5 s
const RECENT_TTL_MS = 30000; // "recently played" changes rarely

export default {
  async fetch(request, env) {
    const cors = corsHeaders(request, env);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    if (request.method !== "GET") return json({ error: "method_not_allowed" }, 405, cors);

    const url = new URL(request.url);
    if (url.pathname === "/" || url.pathname === "/health") return json({ ok: true }, 200, cors);
    if (url.pathname !== "/now-playing") return json({ error: "not_found" }, 404, cors);

    // Block other websites from using your quota (browsers always send Origin on cross-site fetch).
    const origin = request.headers.get("Origin");
    if (origin && !cors["Access-Control-Allow-Origin"]) return json({ error: "origin_not_allowed" }, 403, cors);

    try {
      return json(await getNowPlaying(env), 200, cors);
    } catch (err) {
      if (err.status === 429) {
        // Spotify rate limit: serve the last good answer if we have one.
        if (mem.now) return json({ ...mem.now, stale: true }, 200, cors);
        return json({ error: "rate_limited" }, 429, { ...cors, "Retry-After": String(err.retryAfter || 5) });
      }
      if (err.code === "invalid_grant") return json({ error: "reauthorize" }, 500, cors);
      if (mem.now) return json({ ...mem.now, stale: true }, 200, cors);
      return json({ error: "upstream_error" }, 502, cors);
    }
  },
};

async function getNowPlaying(env) {
  const t = Date.now();
  if (mem.now && t - mem.nowAt < NOW_TTL_MS) return mem.now;

  const res = await spotify(env, `${API}/currently-playing?additional_types=track,episode`);
  let payload;

  if (res.status === 200) {
    const data = await res.json();
    const item = data.item;
    // item is null during ads or private sessions -> treat as nothing playing
    if (item) {
      payload = {
        state: data.is_playing ? "playing" : "paused",
        track: shapeItem(item),
        progressMs: data.progress_ms ?? 0,
        durationMs: item.duration_ms ?? 0,
        serverTime: Date.now(),
      };
    }
  } // 204 = nothing playing, no body. Never call res.json() on it.

  if (!payload) payload = await recentPayload(env);
  mem.now = payload;
  mem.nowAt = Date.now();
  return payload;
}

async function recentPayload(env) {
  const t = Date.now();
  if (mem.recent && t - mem.recentAt < RECENT_TTL_MS) return { ...mem.recent, serverTime: t };

  const res = await spotify(env, `${API}/recently-played?limit=1`);
  let payload = { state: "idle", track: null, serverTime: t };
  if (res.status === 200) {
    const data = await res.json();
    const last = data.items && data.items[0];
    if (last && last.track) {
      payload = { state: "recent", track: shapeItem(last.track), playedAt: last.played_at, serverTime: t };
    }
  }
  mem.recent = payload;
  mem.recentAt = t;
  return payload;
}

// Only expose what the widget needs.
function shapeItem(item) {
  const images = (item.album && item.album.images) || (item.images) || [];
  const art = (images[1] || images[0] || {}).url || null; // images are sorted large -> small
  const artists = item.artists
    ? item.artists.map((a) => a.name).join(", ")
    : (item.show && item.show.publisher) || "";
  return {
    id: item.id,
    name: item.name,
    artists,
    album: (item.album && item.album.name) || (item.show && item.show.name) || "",
    art,
    url: item.external_urls && item.external_urls.spotify,
    type: item.type, // "track" | "episode"
  };
}

// Calls Spotify, refreshing the access token once if it was rejected.
async function spotify(env, url, retried = false) {
  const token = await getAccessToken(env, retried);
  const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  if (res.status === 401 && !retried) {
    mem.token = null;
    return spotify(env, url, true);
  }
  if (res.status === 429) {
    const e = new Error("rate_limited");
    e.status = 429;
    e.retryAfter = Number(res.headers.get("Retry-After")) || 5;
    throw e;
  }
  if (!res.ok && res.status !== 204) {
    const e = new Error("spotify_" + res.status);
    e.status = res.status;
    throw e;
  }
  return res;
}

async function getAccessToken(env, force) {
  if (!force && mem.token && Date.now() < mem.tokenExp) return mem.token;

  const basic = btoa(`${env.SPOTIFY_CLIENT_ID}:${env.SPOTIFY_CLIENT_SECRET}`);
  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { Authorization: `Basic ${basic}`, "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: env.SPOTIFY_REFRESH_TOKEN }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const e = new Error(data.error || "token_error");
    e.code = data.error;
    e.status = res.status;
    throw e;
  }
  mem.token = data.access_token;
  mem.tokenExp = Date.now() + (data.expires_in - 60) * 1000; // refresh a minute early
  return mem.token;
}

function corsHeaders(request, env) {
  const origin = request.headers.get("Origin");
  const allowed = (env.ALLOWED_ORIGINS || "").split(",").map((s) => s.trim()).filter(Boolean);
  const h = { Vary: "Origin", "Access-Control-Allow-Methods": "GET, OPTIONS", "Access-Control-Allow-Headers": "Content-Type" };
  if (origin && allowed.includes(origin)) h["Access-Control-Allow-Origin"] = origin;
  return h;
}

function json(body, status, extra = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...extra },
  });
}
