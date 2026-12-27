/** Looks channels up on YouTube, for the whitelist. */
import { CHANNEL_ID, parseUnfiltered, textOf } from './whitelist.js';

// The web client answers with more about a channel than the TV client.
const WEB_CLIENT = { clientName: 'WEB', clientVersion: '2.20261203.03.00' };
const ONLY_CHANNELS = 'EgIQAg==';
const MAX_RESULTS = 15;

function getTvConfig() {
  return window.ytcfg?.d?.() || window.yt?.config_;
}

async function request(url, init) {
  const response = await fetch(url, init);
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  return parseUnfiltered(await response.text());
}

function post(endpoint, client, headers, body) {
  return request(`/youtubei/v1/${endpoint}?prettyPrint=false`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify({ context: { client }, ...body })
  });
}

function postAsWeb(endpoint, body) {
  // Names come in the language of the TV, as they do on its tiles.
  const { hl = 'vi', gl = 'VN' } =
    getTvConfig()?.INNERTUBE_CONTEXT?.client || {};
  return post(endpoint, { ...WEB_CLIENT, hl, gl }, {}, body);
}

/** A channel's page as the TV app gets it. */
export function fetchTvChannelPage(channelId) {
  const config = getTvConfig();
  const client = config?.INNERTUBE_CONTEXT?.client;
  if (!client) return Promise.reject(new Error('TV client config not found'));
  return post(
    'browse',
    client,
    {
      'X-YouTube-Client-Name': String(config.INNERTUBE_CONTEXT_CLIENT_NAME),
      'X-YouTube-Client-Version': String(client.clientVersion)
    },
    { browseId: channelId }
  );
}

function pickAvatar(thumbnails) {
  const url = thumbnails?.[thumbnails.length - 1]?.url;
  if (typeof url !== 'string') return undefined;
  return url.indexOf('//') === 0 ? `https:${url}` : url;
}

function toChannel(id, name, thumbnails) {
  const channel = { id, name };
  const avatar = pickAvatar(thumbnails);
  if (avatar) channel.avatar = avatar;
  return channel;
}

/** Collects every channel in a response. */
export function collectChannels(node, found = [], depth = 0) {
  if (!node || typeof node !== 'object' || depth > 30) return found;

  const channel = node.channelRenderer;
  if (channel && CHANNEL_ID.test(channel.channelId)) {
    found.push(
      toChannel(
        channel.channelId,
        textOf(channel.title),
        channel.thumbnail?.thumbnails
      )
    );
    return found;
  }

  const lockup = node.lockupViewModel;
  if (lockup && CHANNEL_ID.test(lockup.contentId)) {
    const meta = lockup.metadata?.lockupMetadataViewModel;
    found.push(toChannel(lockup.contentId, textOf(meta?.title)));
    return found;
  }

  for (const key in node) collectChannels(node[key], found, depth + 1);
  return found;
}

async function getChannel(id) {
  const page = await postAsWeb('browse', { browseId: id });
  const meta = page.metadata?.channelMetadataRenderer;
  if (!meta?.title) return [];
  return [toChannel(id, meta.title, meta.avatar?.thumbnails)];
}

async function resolveUrl(url) {
  const { endpoint } = await postAsWeb('navigation/resolve_url', { url });
  const id = endpoint?.browseEndpoint?.browseId;
  return CHANNEL_ID.test(id) ? getChannel(id) : [];
}

async function getChannelOfVideo(videoId) {
  const url = `https://www.youtube.com/watch?v=${videoId}`;
  const video = await request(
    `/oembed?format=json&url=${encodeURIComponent(url)}`
  );
  return video.author_url ? resolveUrl(video.author_url) : [];
}

/**
 * Finds channels by name, handle, ID, or the link of a channel or a video.
 */
export async function findChannels(query) {
  const text = query.trim();

  const id = /(?:^|\/channel\/)(UC[\w-]{22})(?![\w-])/.exec(text);
  if (id) return getChannel(id[1]);

  if (/^@\S+$/.test(text)) {
    return resolveUrl(`https://www.youtube.com/${text}`);
  }

  if (
    /^(?:https?:\/\/)?(?:[\w-]+\.)*(?:youtube\.com|youtu\.be)\//i.test(text)
  ) {
    const video =
      /(?:youtu\.be\/|[?&]v=|\/(?:shorts|live|embed)\/)([\w-]{11})/.exec(text);
    if (video) return getChannelOfVideo(video[1]);

    const path = /\.com(\/(?:@|c\/|user\/)[^/?#\s]+)/i.exec(text);
    return path ? resolveUrl(`https://www.youtube.com${path[1]}`) : [];
  }

  const page = await postAsWeb('search', {
    query: text,
    params: ONLY_CHANNELS
  });
  return collectChannels(page).slice(0, MAX_RESULTS);
}
