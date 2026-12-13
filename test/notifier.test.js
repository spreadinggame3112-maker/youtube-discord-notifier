import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { buildDiscordPayload } from '../src/discord.js';
import { checkOnce } from '../src/index.js';
import { loadState, saveState } from '../src/state.js';
import { channelIdToPlaylists, checkLiveWithoutApiKey, parseIsoDurationSeconds, parseRssFeed } from '../src/youtube.js';

test('channelIdToPlaylists maps UC prefix to UU, UUSH, and UULV', () => {
  const result = channelIdToPlaylists('UCutJqz56653xV2wwSvut_hQ');
  assert.deepEqual(result, {
    uploads: 'UUutJqz56653xV2wwSvut_hQ',
    shorts: 'UUSHutJqz56653xV2wwSvut_hQ',
    live: 'UULVutJqz56653xV2wwSvut_hQ',
  });
});

test('parseRssFeed extracts video entries and decodes XML entities', () => {
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
  <feed xmlns:yt="http://www.youtube.com/xml/schemas/2015">
    <entry>
      <yt:videoId>abc123XYZ</yt:videoId>
      <title>My &amp; First Video &quot;Test&quot;</title>
      <link rel="alternate" href="https://www.youtube.com/watch?v=abc123XYZ"/>
      <author><name>Creator &amp; Co</name></author>
      <published>2026-12-13T10:00:00+00:00</published>
    </entry>
  </feed>`;

  const entries = parseRssFeed(xml);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].id, 'abc123XYZ');
  assert.equal(entries[0].title, 'My & First Video "Test"');
  assert.equal(entries[0].channelTitle, 'Creator & Co');
  assert.equal(entries[0].url, 'https://www.youtube.com/watch?v=abc123XYZ');
});

test('parseIsoDurationSeconds converts ISO 8601 durations', () => {
  assert.equal(parseIsoDurationSeconds('PT45S'), 45);
  assert.equal(parseIsoDurationSeconds('PT1M30S'), 90);
  assert.equal(parseIsoDurationSeconds('PT1H2M3S'), 3723);
  assert.equal(parseIsoDurationSeconds('invalid'), null);
});

test('buildDiscordPayload includes @everyone mention and distinct labels', () => {
  const livePayload = buildDiscordPayload({
    id: 'live1',
    type: 'live',
    title: 'Playing ranked!',
    channelTitle: 'AbhiPlays',
    url: 'https://www.youtube.com/watch?v=live1',
    thumbnailUrl: 'https://i.ytimg.com/vi/live1/maxresdefault.jpg',
  }, '@everyone');

  assert.match(livePayload.content, /^@everyone /);
  assert.deepEqual(livePayload.allowed_mentions, { parse: ['everyone'] });
  assert.equal(livePayload.embeds[0].author.name, 'LIVE NOW • AbhiPlays');

  const shortPayload = buildDiscordPayload({
    id: 'short1',
    type: 'short',
    title: 'Quick tip!',
    channelTitle: 'AbhiPlays',
    url: 'https://www.youtube.com/shorts/short1',
  }, '@everyone');

  assert.equal(shortPayload.embeds[0].author.name, 'NEW SHORT • AbhiPlays');
});

test('checkOnce seeds on first run without spamming old videos, then notifies new video/short/live', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yt-discord-test-'));
  const stateFile = path.join(tmpDir, 'state.json');

  const config = {
    discordWebhookUrl: 'https://discord.com/api/webhooks/1/test',
    youtubeChannelId: 'UCtestchannel123',
    pingContent: '@everyone',
    stateFile,
    notifyVideos: true,
    notifyShorts: true,
    notifyLive: true,
  };

  const sentItems = [];
  const notifyImpl = async (_url, item) => {
    sentItems.push(item);
  };

  // Run 1: initial seed (1 old video, not live)
  const run1 = await checkOnce(config, {
    notifyImpl,
    fetchActivityImpl: async () => ({
      items: [{ id: 'old1', type: 'video', title: 'Old Video', url: 'https://youtu.be/old1' }],
      activeLive: null,
    }),
  });

  assert.equal(run1.initializedNow, true);
  assert.equal(sentItems.length, 0);
  assert.deepEqual(loadState(stateFile).seenVideoIds, ['old1']);

  // Run 2: new Short + new Video + active Live stream
  const run2 = await checkOnce(config, {
    notifyImpl,
    fetchActivityImpl: async () => ({
      items: [
        { id: 'short2', type: 'short', title: 'New Short', url: 'https://youtube.com/shorts/short2' },
        { id: 'vid2', type: 'video', title: 'New Video', url: 'https://youtu.be/vid2' },
        { id: 'old1', type: 'video', title: 'Old Video', url: 'https://youtu.be/old1' },
      ],
      activeLive: { id: 'live99', type: 'live', title: 'Live Stream', url: 'https://youtu.be/live99' },
    }),
  });

  assert.equal(run2.initializedNow, false);
  assert.deepEqual(
    sentItems.map((i) => `${i.type}:${i.id}`),
    ['live:live99', 'video:vid2', 'short:short2']
  );

  // Run 3: same items + live stream finished and appears as live_vod -> no duplicate pings
  const run3 = await checkOnce(config, {
    notifyImpl,
    fetchActivityImpl: async () => ({
      items: [
        { id: 'live99', type: 'video', title: 'Live Stream', url: 'https://youtu.be/live99' },
        { id: 'short2', type: 'short', title: 'New Short', url: 'https://youtube.com/shorts/short2' },
        { id: 'vid2', type: 'video', title: 'New Video', url: 'https://youtu.be/vid2' },
      ],
      activeLive: null,
    }),
  });

  assert.equal(run3.sent.length, 0);
  assert.equal(sentItems.length, 3);

  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('saveState trims history to 200 entries', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yt-discord-trim-'));
  const stateFile = path.join(tmpDir, 'state.json');

  const ids = Array.from({ length: 250 }, (_, i) => `id_${i}`);
  saveState(stateFile, { initialized: true, seenVideoIds: ids, notifiedLiveIds: [] });

  const loaded = loadState(stateFile);
  assert.equal(loaded.seenVideoIds.length, 200);
  assert.equal(loaded.seenVideoIds[0], 'id_50');

  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('checkLiveWithoutApiKey detects videoDetails isLive and author when og:title is absent', async () => {
  const html = `<html><head><link rel="canonical" href="https://www.youtube.com/watch?v=liveXYZ123"><title>ROAD TO DIAMOND | VALORANT LIVE - YouTube</title></head><body><script>var ytInitialPlayerResponse = {"videoDetails":{"videoId":"liveXYZ123","title":"ROAD TO DIAMOND | VALORANT LIVE","isLive":true,"author":"Spreading_Gamez"}};</script></body></html>`;
  const fakeFetch = async () => new Response(html, { status: 200 });

  const live = await checkLiveWithoutApiKey('UCtest123', fakeFetch);
  assert.deepEqual(
    { id: live.id, type: live.type, title: live.title, channelTitle: live.channelTitle },
    { id: 'liveXYZ123', type: 'live', title: 'ROAD TO DIAMOND | VALORANT LIVE', channelTitle: 'Spreading_Gamez' }
  );
});
