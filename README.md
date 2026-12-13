# YouTube to Discord Notifier

Automatically sends a Discord notification (with `@everyone` ping) whenever your YouTube channel:
- Uploads a **Video**
- Posts a **YouTube Short**
- Goes **Live**

Works out of the box with **zero npm dependencies** on Node.js 18+.

---

## 1. Grab Your Two Required Values

### A. Discord Webhook URL
1. Open your Discord server → **Server Settings** → **Integrations** → **Webhooks**.
2. Click **New Webhook**, pick the channel where notifications should appear, and click **Copy Webhook URL**.

### B. YouTube Channel ID (`UC...`)
1. Go to your YouTube channel page.
2. Click **More / About** → **Share channel** → **Copy channel ID** (it starts with `UC`).

---

## 2. Configure `.env`

1. Copy `.env.example` to `.env`:
   ```powershell
   Copy-Item .env.example .env
   ```
2. Open `.env` and fill in:
   - `DISCORD_WEBHOOK_URL` — your copied Discord Webhook URL
   - `YOUTUBE_CHANNEL_ID` — your `UC...` channel ID
   - `YOUTUBE_API_KEY` *(optional)* — leave blank to use the free zero-key RSS + `/live` mode, or add a free YouTube Data API v3 key for the most reliable livestream detection (uses only ~2–3 quota units per check out of 10,000 free daily units).

---

## 3. Test & Run Locally (Windows)

Test your Discord webhook immediately:
```powershell
npm run test-webhook
```

Run once (on the very first run, it saves your existing videos to `state.json` so it won't spam old uploads):
```powershell
npm run once
```

Run continuously (checks every 60 seconds by default):
```powershell
npm start
```

---

## 4. Optional: Run 24/7 for Free with GitHub Actions

If you don't want to leave your PC running, push this folder to a private or public GitHub repo:
1. In your GitHub repo, go to **Settings → Secrets and variables → Actions**.
2. Add repository secrets:
   - `DISCORD_WEBHOOK_URL`
   - `YOUTUBE_CHANNEL_ID`
   - `YOUTUBE_API_KEY` *(optional)*
3. Enable Actions in your repo — the included workflow at `.github/workflows/youtube-notify.yml` runs every 5 minutes and saves `state.json` automatically via GitHub Actions cache.
