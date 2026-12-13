import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { getConfig } from './config.js';
import { sendDiscordNotification } from './discord.js';
import { loadState, saveState } from './state.js';
import { fetchChannelActivity } from './youtube.js';

/**
 * Runs a single check cycle: seeds existing uploads on first run,
 * then sends Discord notifications for new videos, Shorts, and active livestreams.
 */
export async function checkOnce(config, deps = {}) {
  const fetchImpl = deps.fetchImpl || fetch;
  const notifyImpl = deps.notifyImpl || sendDiscordNotification;
  const loadStateImpl = deps.loadStateImpl || loadState;
  const saveStateImpl = deps.saveStateImpl || saveState;
  const fetchActivityImpl = deps.fetchActivityImpl || fetchChannelActivity;

  const state = loadStateImpl(config.stateFile);
  const seenSet = new Set(state.seenVideoIds);
  const liveSet = new Set(state.notifiedLiveIds);

  const { items, activeLive } = await fetchActivityImpl(config, seenSet, fetchImpl);
  const sent = [];

  // Notify immediately if the channel is currently live and we haven't notified this stream yet
  if (activeLive && config.notifyLive && !liveSet.has(activeLive.id)) {
    await notifyImpl(config.discordWebhookUrl, activeLive, config.pingContent, fetchImpl);
    liveSet.add(activeLive.id);
    seenSet.add(activeLive.id);
    sent.push(activeLive);
  }

  if (!state.initialized) {
    // Seed existing items on the very first run so Discord isn't spammed with old videos
    for (const item of items) {
      seenSet.add(item.id);
    }
    state.initialized = true;
    state.seenVideoIds = [...seenSet];
    state.notifiedLiveIds = [...liveSet];
    saveStateImpl(config.stateFile, state);
    return { initializedNow: true, sent };
  }

  // Process oldest-to-newest so multiple uploads arrive in chronological order
  const ordered = [...items].reverse();
  for (const item of ordered) {
    if (seenSet.has(item.id) || liveSet.has(item.id)) {
      continue;
    }

    if (item.type === 'live_vod') {
      seenSet.add(item.id);
      continue;
    }

    const shouldNotify =
      (item.type === 'video' && config.notifyVideos) ||
      (item.type === 'short' && config.notifyShorts);

    if (shouldNotify) {
      await notifyImpl(config.discordWebhookUrl, item, config.pingContent, fetchImpl);
      sent.push(item);
    }

    seenSet.add(item.id);
  }

  state.seenVideoIds = [...seenSet];
  state.notifiedLiveIds = [...liveSet];
  saveStateImpl(config.stateFile, state);

  return { initializedNow: false, sent };
}

async function sendTestNotification(config) {
  const sampleItem = {
    id: 'test-notification',
    type: 'video',
    title: 'Test Notification — YouTube to Discord is connected!',
    channelTitle: 'Your YouTube Channel',
    url: `https://www.youtube.com/channel/${config.youtubeChannelId || ''}`,
    publishedAt: new Date().toISOString(),
  };

  await sendDiscordNotification(config.discordWebhookUrl, sampleItem, config.pingContent);
  console.log('Test notification sent to Discord successfully.');
}

async function main() {
  const args = new Set(process.argv.slice(2));

  if (args.has('--test-webhook')) {
    const config = getConfig({ requireYouTube: false });
    await sendTestNotification(config);
    return;
  }

  const config = getConfig({ requireYouTube: true });
  const modeLabel = config.youtubeApiKey ? 'YouTube Data API v3' : 'RSS + /live (no API key)';
  console.log(`Starting YouTube -> Discord notifier [${modeLabel}] for channel ${config.youtubeChannelId}`);

  if (args.has('--once')) {
    const result = await checkOnce(config);
    if (result.initializedNow) {
      console.log('Initial run complete: seeded existing uploads into state.json.');
    }
    console.log(`Check complete. Sent ${result.sent.length} notification(s).`);
    return;
  }

  const runLoopCycle = async () => {
    try {
      const result = await checkOnce(config);
      if (result.initializedNow) {
        console.log('Initial run complete: seeded existing uploads into state.json.');
      }
      if (result.sent.length > 0) {
        for (const item of result.sent) {
          console.log(`[${new Date().toISOString()}] Notified (${item.type}): ${item.title}`);
        }
      }
    } catch (error) {
      console.error(`[${new Date().toISOString()}] Check error:`, error.message);
    }
  };

  await runLoopCycle();
  setInterval(runLoopCycle, config.pollIntervalSeconds * 1000);
}

const isDirectRun = Boolean(
  process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
);
if (isDirectRun) {
  main().catch((err) => {
    console.error('Fatal error:', err.message);
    process.exitCode = 1;
  });
}
