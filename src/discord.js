const TYPE_META = {
  live: {
    label: 'LIVE NOW',
    color: 0xff0000,
    actionText: 'is live on YouTube right now!',
  },
  short: {
    label: 'NEW SHORT',
    color: 0xff4e45,
    actionText: 'just posted a new YouTube Short!',
  },
  video: {
    label: 'NEW VIDEO',
    color: 0x5865f2,
    actionText: 'just uploaded a new YouTube video!',
  },
};

/**
 * Builds the Discord webhook JSON payload for a YouTube item.
 */
export function buildDiscordPayload(item, pingContent = '@everyone') {
  const meta = TYPE_META[item.type] || TYPE_META.video;
  const author = item.channelTitle || 'YouTube Channel';
  const prefix = pingContent ? `${pingContent} ` : '';
  const content = `${prefix}**${author}** ${meta.actionText}\n${item.url}`;

  const allowedMentions = {};
  if (pingContent.includes('@everyone') || pingContent.includes('@here')) {
    allowedMentions.parse = ['everyone'];
  }

  return {
    content,
    allowed_mentions: allowedMentions,
    embeds: [
      {
        title: item.title,
        url: item.url,
        color: meta.color,
        author: {
          name: `${meta.label} • ${author}`,
        },
        image: item.thumbnailUrl ? { url: item.thumbnailUrl } : undefined,
        timestamp: item.publishedAt || new Date().toISOString(),
        footer: {
          text: 'YouTube Notification',
        },
      },
    ],
  };
}

/**
 * Sends a notification to the Discord webhook, respecting rate limits (HTTP 429).
 */
export async function sendDiscordNotification(webhookUrl, item, pingContent = '@everyone', fetchImpl = fetch) {
  const payload = buildDiscordPayload(item, pingContent);

  for (let attempt = 0; attempt < 3; attempt++) {
    const response = await fetchImpl(webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });

    if (response.ok) {
      return;
    }

    if (response.status === 429) {
      const retryData = await response.json().catch(() => ({}));
      const waitMs = Math.ceil((retryData.retry_after || 2) * 1000);
      await new Promise((resolve) => setTimeout(resolve, waitMs));
      continue;
    }

    const errorBody = await response.text().catch(() => '');
    throw new Error(`Discord webhook failed (${response.status}): ${errorBody}`);
  }

  throw new Error('Discord webhook failed after rate-limit retries.');
}
