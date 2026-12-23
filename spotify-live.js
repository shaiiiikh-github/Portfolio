/**
 * spotify-live.js  -  live Spotify widget powered by your Cloudflare Worker.
 * Replaces the old Lanyard + Last.fm engine. Needs the existing widget markup:
 *   #spotify-widget, #spotify-status-indicator, #spotify-status-label, #spotify-time-tag,
 *   #spotify-title (<a>), #spotify-artist, #spotify-art (<img>)
 * The progress bar is created automatically under the artist name.
 */
(() => {
  "use strict";

  const CONFIG = {
    workerUrl: "https://spotify-now-playing.shabbirrrrr.workers.dev/now-playing",
    pollPlayingMs: 5000,    // while a song is playing
    pollPausedMs: 8000,     // while paused
    pollIdleMs: 20000,      // nothing playing
    retryMs: 10000,         // after a failed request (grows up to 60 s)
    requestTimeoutMs: 8000,
    loadingMaxMs: 9000,     // never show "Connecting..." longer than this
    cacheKey: "portfolio_spotify_last_played_v3",
    fallbackArt: "assets/favicon.png",
  };

  const FEATURED = { id: null, name: "Starboy", artists: "The Weeknd", art: null, url: null };

  const $ = (id) => document.getElementById(id);
  const el = {
    widget: $("spotify-widget"),
    dot: $("spotify-status-indicator"),
    label: $("spotify-status-label"),
    timeTag: $("spotify-time-tag"),
    title: $("spotify-title"),
    artist: $("spotify-artist"),
    art: $("spotify-art"),
  };
  if (!el.widget) return;

  const st = {
    data: null,        // last payload from the Worker
    receivedAt: 0,     // local time when it arrived
    failures: 0,
    pollTimer: null,
    tickTimer: null,
    controller: null,
    loadingTimedOut: false,
    lastSaveKey: "",
    lastSaveAt: 0,
  };

  /* ---------- progress bar (created once) ---------- */
  const reduceMotion = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
  const css = document.createElement("style");
  css.textContent = `
    .sp-progress{display:none;margin-top:8px}
    .sp-progress.on{display:block}
    .sp-progress-track{height:3px;border-radius:3px;background:rgba(127,127,127,.28);overflow:hidden}
    .sp-progress-bar{height:100%;width:0;background:#1db954;border-radius:3px;${reduceMotion ? "" : "transition:width 1s linear;"}}
    .sp-progress-time{display:flex;justify-content:space-between;margin-top:3px;font-size:10px;opacity:.65;font-variant-numeric:tabular-nums}
  `;
  document.head.appendChild(css);

  const prog = document.createElement("div");
  prog.className = "sp-progress";
  prog.innerHTML =
    '<div class="sp-progress-track"><div class="sp-progress-bar"></div></div>' +
    '<div class="sp-progress-time"><span class="sp-pos">0:00</span><span class="sp-dur">0:00</span></div>';
  (el.artist || el.title || el.widget).insertAdjacentElement(el.artist || el.title ? "afterend" : "beforeend", prog);
  const progBar = prog.querySelector(".sp-progress-bar");
  const progPos = prog.querySelector(".sp-pos");
  const progDur = prog.querySelector(".sp-dur");

  /* ---------- helpers ---------- */
  const mmss = (ms) => {
    const s = Math.max(0, Math.floor(ms / 1000));
    return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
  };

  function relTime(iso) {
    const t = Date.parse(iso);
    if (!t) return "Recently";
    const m = Math.floor((Date.now() - t) / 60000);
    if (m < 1) return "Just now";
    if (m < 60) return m + "m ago";
    const h = Math.floor(m / 60);
    if (h < 24) return h + "h ago";
    const d = Math.floor(h / 24);
    return d === 1 ? "Yesterday" : d + "d ago";
  }

  const loadCache = () => {
    try { return JSON.parse(localStorage.getItem(CONFIG.cacheKey)); } catch { return null; }
  };
  const saveCache = (track, playedAt) => {
    try { localStorage.setItem(CONFIG.cacheKey, JSON.stringify({ track, playedAt })); } catch {}
  };

  /* ---------- what should the widget show right now? ---------- */
  function currentView() {
    const d = st.data;
    if (d && (d.state === "playing" || d.state === "paused") && d.track) {
      let pos = d.progressMs || 0;
      if (d.state === "playing") pos += Date.now() - st.receivedAt;
      pos = Math.min(pos, d.durationMs || pos);
      return { mode: d.state, track: d.track, pos, dur: d.durationMs || 0 };
    }
    if (d && d.state === "recent" && d.track) return { mode: "recent", track: d.track, playedAt: d.playedAt };
    const c = loadCache();
    if (c && c.track) return { mode: "recent", track: c.track, playedAt: c.playedAt };
    if (!d && !st.loadingTimedOut) return { mode: "loading" };
    return { mode: "featured", track: FEATURED };
  }

  /* ---------- drawing ---------- */
  let shownTrackKey = null;

  function render() {
    const v = currentView();

    // status text + classes
    const labels = {
      loading: "Connecting to Spotify...",
      playing: "Listening on Spotify",
      paused: "Paused",
      recent: "Recently Played",
      featured: "Featured Track",
    };
    el.label && (el.label.textContent = labels[v.mode]);
    for (const node of [el.widget, el.dot]) {
      if (!node) continue;
      node.classList.toggle("playing", v.mode === "playing");
      node.classList.toggle("recent", v.mode === "recent" || v.mode === "paused");
    }
    if (el.timeTag) el.timeTag.textContent = v.mode === "recent" && v.playedAt ? "\u2022 " + relTime(v.playedAt) : "";

    // track info (only touch the DOM when the track changes)
    if (v.track) {
      const key = (v.track.id || v.track.name) + "|" + (v.track.art || "");
      if (key !== shownTrackKey) {
        shownTrackKey = key;
        if (el.title) {
          el.title.textContent = v.track.name;
          el.title.href = v.track.url ||
            "https://open.spotify.com/search/" + encodeURIComponent(v.track.name + " " + v.track.artists);
          el.title.target = "_blank";
          el.title.rel = "noopener noreferrer";
        }
        if (el.artist) el.artist.textContent = v.track.artists;
        if (el.art) {
          el.art.onerror = () => { el.art.onerror = null; el.art.src = CONFIG.fallbackArt; };
          el.art.src = v.track.art || CONFIG.fallbackArt;
        }
      }
    }

    // progress bar
    const showBar = v.mode === "playing" || v.mode === "paused";
    prog.classList.toggle("on", showBar);
    if (showBar && v.dur) {
      progBar.style.width = Math.min(100, (v.pos / v.dur) * 100).toFixed(2) + "%";
      progPos.textContent = mmss(v.pos);
      progDur.textContent = mmss(v.dur);
    }
  }

  /* ---------- talking to the Worker ---------- */
  async function poll() {
    clearTimeout(st.pollTimer);
    if (document.hidden) return;

    st.controller && st.controller.abort();
    const controller = (st.controller = new AbortController());
    const timeout = setTimeout(() => controller.abort(), CONFIG.requestTimeoutMs);

    try {
      const res = await fetch(CONFIG.workerUrl, { signal: controller.signal, cache: "no-store" });
      if (!res.ok) throw new Error("HTTP " + res.status);
      const data = await res.json();
      if (data.error) throw new Error(data.error);

      st.failures = 0;
      st.data = data;
      st.receivedAt = Date.now();

      // remember the latest track (at most every 30 s per track)
      if (data.track && (data.state === "playing" || data.state === "paused" || data.state === "recent")) {
        const key = data.track.id || data.track.name;
        if (key !== st.lastSaveKey || Date.now() - st.lastSaveAt > 30000) {
          saveCache(data.track, data.state === "recent" ? data.playedAt : new Date().toISOString());
          st.lastSaveKey = key;
          st.lastSaveAt = Date.now();
        }
      }
      render();
      scheduleNext();
    } catch (err) {
      if (controller.signal.aborted && document.hidden) return; // we cancelled it ourselves
      st.failures++;
      console.warn("[Spotify] Worker request failed:", err.message);
      if (st.failures >= 3) { st.data = null; st.loadingTimedOut = true; } // fall back to cached track
      render();
      st.pollTimer = setTimeout(poll, Math.min(CONFIG.retryMs * 2 ** (st.failures - 1), 60000));
    } finally {
      clearTimeout(timeout);
    }
  }

  function scheduleNext() {
    const d = st.data;
    let ms = CONFIG.pollIdleMs;
    if (d && d.state === "playing") {
      // poll sooner when the song is about to end so the next track appears right away
      const remaining = (d.durationMs || 0) - (d.progressMs || 0) - (Date.now() - st.receivedAt);
      ms = Math.min(CONFIG.pollPlayingMs, Math.max(1500, remaining + 800));
    } else if (d && d.state === "paused") {
      ms = CONFIG.pollPausedMs;
    }
    st.pollTimer = setTimeout(poll, ms);
  }

  /* ---------- lifecycle ---------- */
  function start() {
    clearInterval(st.tickTimer);
    st.tickTimer = setInterval(render, 1000); // moves the progress bar and "x min ago" with no network
    poll();
  }
  function stop() {
    clearTimeout(st.pollTimer);
    clearInterval(st.tickTimer);
    st.controller && st.controller.abort();
  }

  document.addEventListener("visibilitychange", () => (document.hidden ? stop() : start()));
  window.addEventListener("online", () => { if (!document.hidden) { st.failures = 0; poll(); } });

  render(); // instant first paint from cache, or "Connecting..."
  setTimeout(() => { st.loadingTimedOut = true; if (!st.data) render(); }, CONFIG.loadingMaxMs);
  if (!document.hidden) start();
})();
