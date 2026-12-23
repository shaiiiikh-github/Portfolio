# Live Spotify widget: setup guide

How it works: your site (spotify-live.js) asks your Cloudflare Worker every ~5 seconds. The Worker keeps your Spotify
secrets, asks Spotify what is playing, and sends back a small answer. The progress bar moves by itself between checks,
and the page checks again just before a song ends so the next track shows up quickly.
There is no Lanyard, Discord or Last.fm anymore.

## 0. Check first: Spotify Premium
Spotify now requires the owner of a developer app to have an active Premium subscription. If Premium lapses, the app stops working.
If you don't have Premium, this method won't work and you'd need to keep Lanyard/Last.fm.

## 1. Create the Spotify app
1. Go to https://developer.spotify.com/dashboard and click **Create app**.
2. Name: anything (e.g. "Portfolio Now Playing"). Choose **Web API**.
3. Redirect URI: `http://127.0.0.1:8888/callback` (type exactly this, then click Add).
4. Save. Open the app **Settings** and copy the **Client ID**. Click **View client secret** and copy that too.

## 2. Get your refresh token (one time, on your computer)
1. Install Node.js 18+ if you don't have it.
2. In the folder with these files run: `node get-refresh-token.mjs`
3. Paste the Client ID and Client Secret when asked.
4. Open the link it prints, click **Agree**, and go back to the terminal.
5. Copy the refresh token it prints. Never put it in your website code or commit it to GitHub.

## 3. Deploy the Worker
1. In the same folder run `npx wrangler login` (opens your browser; a free Cloudflare account is enough).
2. Save the three secrets (paste each value when asked):
   - `npx wrangler secret put SPOTIFY_CLIENT_ID`
   - `npx wrangler secret put SPOTIFY_CLIENT_SECRET`
   - `npx wrangler secret put SPOTIFY_REFRESH_TOKEN`
3. Run `npx wrangler deploy`. It prints a URL like `https://spotify-now-playing.<your-name>.workers.dev`.
4. Test it: open `<that URL>/now-playing` in your browser. You should see JSON with a `state` field (`playing`, `paused`, `recent` or `idle`).
5. Check `ALLOWED_ORIGINS` in `wrangler.toml`. It must list the exact addresses your site is served from.
   It already has `https://shaiiiikh-github.github.io` and `https://shabbir.runs-on.dev`. Redeploy after any change.

## 4. Connect the website
1. Copy `spotify-live.js` into your portfolio repo root.
2. Open it and set `workerUrl` to `https://spotify-now-playing.<your-name>.workers.dev/now-playing`.
3. In `index.html`, add this after your existing script tag: `<script src="spotify-live.js" defer></script>`
4. Remove the old Lanyard + Last.fm engine from `script.js`, or both will fight over the widget.
   You can paste this prompt into Antigravity:

```
In script.js, delete the entire old Spotify widget engine: SPOTIFY_CONFIG, the localStorage cache helpers,
the Lanyard WebSocket and REST code, the Last.fm polling, resolveSpotifyView(), the 10s UI ticker, and the
related visibilitychange/online handlers. Keep everything unrelated to Spotify unchanged. I am replacing it with
spotify-live.js, which is already included in index.html. Don't touch the HTML ids (#spotify-widget etc.).
Also remove my Last.fm API key and username from the repo. Show me a summary of what you removed.
```

5. Push to GitHub, wait a minute, and open your site with Spotify playing.

## 5. If something doesn't work
| Symptom | Likely cause | Fix |
|---|---|---|
| Stuck on "Connecting..." then "Featured Track" | Wrong `workerUrl`, or the Origin isn't allowed | Open DevTools > Network. A 403 means fix `ALLOWED_ORIGINS`; a failed request means fix the URL |
| Console says `reauthorize` | Refresh token revoked (password change or app access removed) | Repeat step 2, then `npx wrangler secret put SPOTIFY_REFRESH_TOKEN` |
| Worker returns 502 | Spotify error or Premium lapsed | Check Premium, then `npx wrangler tail` for details |
| Shows "Recently Played" while you listen | Private session on, or an ad is playing | Turn off private session; ads count as nothing playing |
| Old widget behaviour still appears | Old engine still in `script.js` | Do step 4.4 |

## Things to know
- **"Live" means polling.** Spotify has no push feed for this. Updates arrive within about 5 seconds, which looks live because the bar runs smoothly in between.
- **Private sessions** hide what you play. Turn them off if you want the widget to work.
- **Only you can use the app** (5-user limit). That's fine, because the Worker only ever reads your account.
- **Free tier:** the Worker shares one Spotify call between visitors for about 2.5 seconds, so traffic stays tiny.
