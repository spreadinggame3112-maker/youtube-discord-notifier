const REQUEST_TIMEOUT_MS = 12000;

function decodeXmlEntities(text) {
  return text
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'");
}

/**
 * Derives system playlist IDs from a YouTube UC... channel ID.
 */
export function channelIdToPlaylists(channelId) {
  const suffix = channelId.slice(2);
  return {
    uploads: `UU${suffix}`,
    shorts: `UUSH${suffix}`,
    live: `UULV${suffix}`,
  };
}

/**
 * Parses YouTube Atom RSS XML into normalized upload entries.
 */
export function parseRssFeed(xml) {
  const entries = [];
  const entryRegex = /<entry>([\s\S]*?)<\/entry>/g;
  let match;

  while ((match = entryRegex.exec(xml)) !== null) {
    const block = match[1];
    const videoId = block.match(/<yt:videoId>([^<]+)<\/yt:videoId>/)?.[1]?.trim();
    const rawTitle = block.match(/<title>([\s\S]*?)<\/title>/)?.[1]?.trim();
    const publishedAt = block.match(/<published>([^<]+)<\/published>/)?.[1]?.trim();
    const rawAuthor = block.match(/<author>\s*<name>([\s\S]*?)<\/name>/)?.[1]?.trim();
    const linkHref = block.match(/<link[^>]*href="([^"]+)"/)?.[1]?.trim();

    if (!videoId || !rawTitle) continue;

    entries.push({
      id: videoId,
      title: decodeXmlEntities(rawTitle),
      channelTitle: rawAuthor ? decodeXmlEntities(rawAuthor) : 'YouTube',
      publishedAt: publishedAt || new Date().toISOString(),
      url: linkHref || `https://www.youtube.com/watch?v=${videoId}`,
      thumbnailUrl: `https://i.ytimg.com/vi/${videoId}/maxresdefault.jpg`,
    });
  }

  return entries;
}

/**
 * Parses ISO 8601 duration (e.g. PT59S, PT2M10S) into total seconds.
 */
export function parseIsoDurationSeconds(isoDuration) {
  if (!isoDuration) return null;
  const match = isoDuration.match(/^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/);
  if (!match) return null;

  const hours = Number.parseInt(match[1] || '0', 10);
  const minutes = Number.parseInt(match[2] || '0', 10);
  const seconds = Number.parseInt(match[3] || '0', 10);
  return hours * 3600 + minutes * 60 + seconds;
}

/**
 * Checks whether a video ID is a YouTube Short by probing /shorts/<id> without following redirects.
 * YouTube returns HTTP 200 for Shorts and HTTP 303 (redirect to /watch?v=) for standard videos.
 */
export async function isYouTubeShort(videoId, fetchImpl = fetch) {
  try {
    const response = await fetchImpl(`https://www.youtube.com/shorts/${videoId}`, {
      method: 'HEAD',
      redirect: 'manual',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    return response.status === 200;
  } catch {
    return false;
  }
}

function decodeJsonString(raw) {
  try {
    return JSON.parse(`"${raw}"`);
  } catch {
    return raw;
  }
}

/**
 * Checks the channel's /live page when no YouTube Data API key is configured.
 * Returns an active live item if currently streaming, otherwise null.
 */
export async function checkLiveWithoutApiKey(channelId, fetchImpl = fetch) {
  const response = await fetchImpl(`https://www.youtube.com/channel/${channelId}/live`, {
    headers: {
      'Accept-Language': 'en-US,en;q=0.9',
      'User-Agent': 'Mozilla/5.0 (compatible; YouTubeDiscordNotifier/1.0)',
    },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });

  if (!response.ok) return null;
  const html = await response.text();

  const isLiveNow = html.includes('"isLiveNow":true') || html.includes('"isLive":true');
  if (!isLiveNow) return null;

  const canonical = html.match(/<link rel="canonical" href="https:\/\/www\.youtube\.com\/watch\?v=([^"&]+)"/);
  const vdVideoId = html.match(/"videoDetails":\{[^}]*"videoId":"([^"]+)"/);
  const videoId = canonical?.[1] || vdVideoId?.[1];
  if (!videoId) return null;

  const ogTitle = html.match(/<meta property="og:title" content="([^"]+)"/);
  const vdTitle = html.match(/"videoDetails":\{[^}]*"title":"((?:[^"\\]|\\.)*)"/);
  const docTitle = html.match(/<title>([\s\S]*?) - YouTube<\/title>/);

  let title = 'Live Stream';
  if (ogTitle) {
    title = decodeXmlEntities(ogTitle[1]);
  } else if (vdTitle) {
    title = decodeJsonString(vdTitle[1]);
  } else if (docTitle) {
    title = decodeXmlEntities(docTitle[1].trim());
  }

  const channelMatch =
    html.match(/"ownerChannelName":"((?:[^"\\]|\\.)*)"/) ||
    html.match(/"author":"((?:[^"\\]|\\.)*)"/);

  return {
    id: videoId,
    type: 'live',
    title,
    channelTitle: channelMatch ? decodeJsonString(channelMatch[1]) : 'YouTube',
    url: `https://www.youtube.com/watch?v=${videoId}`,
    thumbnailUrl: `https://i.ytimg.com/vi/${videoId}/maxresdefault.jpg`,
    publishedAt: new Date().toISOString(),
  };
}

/**
 * Fetches recent uploads and active livestreams without a YouTube API key.
 */
async function fetchViaRss(channelId, knownSeenIds, fetchImpl = fetch) {
  const rssUrl = `https://www.youtube.com/feeds/videos.xml?channel_id=${encodeURIComponent(channelId)}`;
  const rssResponse = await fetchImpl(rssUrl, {
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });

  if (!rssResponse.ok) {
    throw new Error(`YouTube RSS fetch failed (${rssResponse.status}). Check your YOUTUBE_CHANNEL_ID.`);
  }

  const xml = await rssResponse.text();
  const entries = parseRssFeed(xml);

  const items = [];
  for (const entry of entries.slice(0, 10)) {
    // Only probe /shorts/<id> for items we haven't seen yet to minimize HTTP calls
    let type = 'video';
    if (!knownSeenIds.has(entry.id)) {
      const short = await isYouTubeShort(entry.id, fetchImpl);
      type = short ? 'short' : 'video';
    }
    items.push({
      ...entry,
      type,
      url: type === 'short' ? `https://www.youtube.com/shorts/${entry.id}` : entry.url,
    });
  }

  const activeLive = await checkLiveWithoutApiKey(channelId, fetchImpl).catch(() => null);
  return { items, activeLive };
}

async function fetchPlaylistVideoIds(playlistId, apiKey, fetchImpl) {
  const url = new URL('https://www.googleapis.com/youtube/v3/playlistItems');
  url.searchParams.set('part', 'contentDetails');
  url.searchParams.set('playlistId', playlistId);
  url.searchParams.set('maxResults', '10');
  url.searchParams.set('key', apiKey);

  const response = await fetchImpl(url, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
  if (response.status === 404) return [];
  if (!response.ok) {
    const body = await response.text().catch(() => '');
    throw new Error(`YouTube playlistItems API failed (${response.status}): ${body}`);
  }

  const data = await response.json();
  return (data.items || [])
    .map((item) => item.contentDetails?.videoId)
    .filter(Boolean);
}

/**
 * Fetches recent uploads and active livestreams using YouTube Data API v3 (2-3 quota units/poll).
 */
async function fetchViaDataApi(channelId, apiKey, knownSeenIds, fetchImpl = fetch) {
  const playlists = channelIdToPlaylists(channelId);
  const [uploadIds, livePlaylistIds] = await Promise.all([
    fetchPlaylistVideoIds(playlists.uploads, apiKey, fetchImpl),
    fetchPlaylistVideoIds(playlists.live, apiKey, fetchImpl).catch(() => []),
  ]);

  const combinedIds = [...new Set([...livePlaylistIds.slice(0, 3), ...uploadIds])].slice(0, 15);
  if (combinedIds.length === 0) {
    return { items: [], activeLive: null };
  }

  const url = new URL('https://www.googleapis.com/youtube/v3/videos');
  url.searchParams.set('part', 'snippet,contentDetails,liveStreamingDetails');
  url.searchParams.set('id', combinedIds.join(','));
  url.searchParams.set('key', apiKey);

  const response = await fetchImpl(url, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
  if (!response.ok) {
    const body = await response.text().catch(() => '');
    throw new Error(`YouTube videos API failed (${response.status}): ${body}`);
  }

  const data = await response.json();
  const items = [];
  let activeLive = null;

  for (const video of data.items || []) {
    const id = video.id;
    const snippet = video.snippet || {};
    const liveStatus = snippet.liveBroadcastContent; // 'live' | 'upcoming' | 'none'
    const thumbs = snippet.thumbnails || {};
    const thumbnailUrl =
      thumbs.maxres?.url ||
      thumbs.high?.url ||
      thumbs.medium?.url ||
      `https://i.ytimg.com/vi/${id}/maxresdefault.jpg`;

    const baseItem = {
      id,
      title: snippet.title || 'Untitled',
      channelTitle: snippet.channelTitle || 'YouTube',
      publishedAt: snippet.publishedAt || new Date().toISOString(),
      url: `https://www.youtube.com/watch?v=${id}`,
      thumbnailUrl,
    };

    if (liveStatus === 'live') {
      activeLive = { ...baseItem, type: 'live' };
      continue;
    }

    // Ignore scheduled upcoming streams until they actually go live
    if (liveStatus === 'upcoming') {
      continue;
    }

    // Completed live streams have liveStreamingDetails.actualEndTime; skip re-notifying as uploads
    if (video.liveStreamingDetails?.actualEndTime) {
      items.push({ ...baseItem, type: 'live_vod' });
      continue;
    }

    let type = 'video';
    if (!knownSeenIds.has(id)) {
      const durationSec = parseIsoDurationSeconds(video.contentDetails?.duration);
      const isShort = await isYouTubeShort(id, fetchImpl);
      if (isShort) {
        type = 'short';
      } else if (durationSec !== null && durationSec <= 60 && snippet.title?.toLowerCase().includes('#shorts')) {
        type = 'short';
      }
    }

    items.push({
      ...baseItem,
      type,
      url: type === 'short' ? `https://www.youtube.com/shorts/${id}` : baseItem.url,
    });
  }

  return { items, activeLive };
}

/**
 * Fetches latest channel activity using Data API v3 when YOUTUBE_API_KEY is set,
 * otherwise falls back to the zero-key RSS + /live page mode.
 */
export async function fetchChannelActivity(config, knownSeenIds, fetchImpl = fetch) {
  if (config.youtubeApiKey) {
    return fetchViaDataApi(config.youtubeChannelId, config.youtubeApiKey, knownSeenIds, fetchImpl);
  }
  return fetchViaRss(config.youtubeChannelId, knownSeenIds, fetchImpl);
}
