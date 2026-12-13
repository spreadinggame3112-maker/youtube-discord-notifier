import fs from 'node:fs';
import path from 'node:path';

/**
 * Parses a .env file into key-value pairs without overwriting existing process.env vars.
 */
export function loadDotEnv(envPath = path.resolve(process.cwd(), '.env')) {
  if (!fs.existsSync(envPath)) return;

  const content = fs.readFileSync(envPath, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;

    const eqIndex = line.indexOf('=');
    if (eqIndex === -1) continue;

    const key = line.slice(0, eqIndex).trim();
    let value = line.slice(eqIndex + 1).trim();

    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }

    if (!(key in process.env)) {
      process.env[key] = value;
    }
  }
}

function parseBoolean(value, fallback) {
  if (value === undefined || value === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(String(value).trim().toLowerCase());
}

/**
 * Validates and returns the runtime configuration.
 */
export function getConfig({ requireYouTube = true } = {}) {
  loadDotEnv();

  const discordWebhookUrl = (process.env.DISCORD_WEBHOOK_URL || '').trim();
  const youtubeChannelId = (process.env.YOUTUBE_CHANNEL_ID || '').trim();
  const youtubeApiKey = (process.env.YOUTUBE_API_KEY || '').trim();
  const pingContent = process.env.PING_CONTENT ?? '@everyone';
  const pollIntervalSeconds = Math.max(
    15,
    Number.parseInt(process.env.POLL_INTERVAL_SECONDS || '60', 10) || 60
  );
  const stateFile = path.resolve(process.cwd(), process.env.STATE_FILE || './state.json');

  const notifyVideos = parseBoolean(process.env.NOTIFY_VIDEOS, true);
  const notifyShorts = parseBoolean(process.env.NOTIFY_SHORTS, true);
  const notifyLive = parseBoolean(process.env.NOTIFY_LIVE, true);

  if (!discordWebhookUrl || discordWebhookUrl.includes('YOUR_WEBHOOK_ID')) {
    throw new Error('Missing DISCORD_WEBHOOK_URL in .env or environment variables.');
  }

  if (requireYouTube && (!youtubeChannelId || youtubeChannelId.startsWith('UCxxxx'))) {
    throw new Error('Missing YOUTUBE_CHANNEL_ID in .env or environment variables (starts with UC...).');
  }

  if (requireYouTube && !youtubeChannelId.startsWith('UC')) {
    throw new Error(
      `Invalid YOUTUBE_CHANNEL_ID "${youtubeChannelId}". It should start with "UC" (find it via Channel -> More -> Share channel -> Copy channel ID).`
    );
  }

  return {
    discordWebhookUrl,
    youtubeChannelId,
    youtubeApiKey,
    pingContent,
    pollIntervalSeconds,
    stateFile,
    notifyVideos,
    notifyShorts,
    notifyLive,
  };
}
