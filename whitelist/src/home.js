/* global window */
/**
 * The home page of the whitelist mode: one row of videos per listed channel,
 * instead of YouTube's recommendations.
 *
 * YouTube asks for its home page once and expects the answer right away, so
 * the rows come from a cache that is renewed in the background.
 */
import {
  getState,
  isWhitelistMode,
  normalizeName,
  parseUnfiltered,
  readTile,
  setRows,
  textOf
} from './filter.js';

const STORAGE_KEY = 'ytaf-whitelist-rows';
const OLD_STORAGE_KEY = 'ytaf-whitelist-home';
const RELOADED_KEY = 'ytaf-whitelist-reloaded';
const MAX_AGE = 60 * 60 * 1000;
const PARALLEL_REQUESTS = 3;
// With many channels, the later ones get short rows: drawing thousands of
// videos at once is too much for a TV.
const MAX_VIDEOS = 1500;
const SHORT_ROW = 20;

/**
 * What is kept of a video; its tile is made from this.
 * @typedef {{
 *   id: string, title: string, info: string, length: string, image: string
 * }} Video
 */
/**
 * @typedef {{
 *   time: number,
 *   videos: Video[],
 *   token?: string,
 *   later?: Video[]
 * }} Row `token` gets the videos after these, `later` are those got since
 */

/** Asks YouTube for a page as its TV app does. */
async function fetchPage(browseId) {
  const config = window.ytcfg?.d?.();
  const client = config?.INNERTUBE_CONTEXT?.client;
  if (!client) throw new Error('TV client config not found');

  const response = await fetch('/youtubei/v1/browse?prettyPrint=false', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-YouTube-Client-Name': String(config.INNERTUBE_CONTEXT_CLIENT_NAME),
      'X-YouTube-Client-Version': String(client.clientVersion)
    },
    body: JSON.stringify({ context: { client }, browseId })
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return parseUnfiltered(await response.text());
}

/** @type {Record<string, Row>} */
let cache = loadCache();

function loadCache() {
  try {
    window.localStorage.removeItem(OLD_STORAGE_KEY);
    return parseUnfiltered(window.localStorage.getItem(STORAGE_KEY)) || {};
  } catch (err) {
    console.warn('[whitelist] Could not read the cached rows:', err);
    return {};
  }
}

function saveCache() {
  const kept = {};
  for (const { id } of getState().channels) {
    if (!cache[id]) continue;
    const { time, videos, token } = cache[id];
    kept[id] = { time, videos, token };
  }
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(kept));
  } catch (err) {
    // Storage is full. YouTube needs the room more than this cache does.
    window.localStorage.removeItem(STORAGE_KEY);
    console.warn('[whitelist] Could not cache the rows:', err);
  }
}

function collectTiles(node, found = [], depth = 0) {
  if (!node || typeof node !== 'object' || depth > 25) return found;
  if (node.tileRenderer || node.lockupViewModel) {
    if (readTile(node)?.videoId) found.push(node);
    return found;
  }
  for (const key in node) collectTiles(node[key], found, depth + 1);
  return found;
}

/** Finds the token for the next part of a list. */
function findToken(node, depth = 0) {
  if (!node || typeof node !== 'object' || depth > 25) return undefined;
  const token =
    node.nextContinuationData?.continuation ||
    node.continuationItemRenderer?.continuationEndpoint?.continuationCommand
      ?.token;
  if (token) return token;
  for (const key in node) {
    const found = findToken(node[key], depth + 1);
    if (found) return found;
  }
  return undefined;
}

/** @returns {Video} */
function toVideo(item) {
  const { videoId } = readTile(item);
  let title, info, overlays, images;

  if (item.tileRenderer) {
    const { header, metadata } = item.tileRenderer;
    const meta = metadata?.tileMetadataRenderer;
    title = textOf(meta?.title);
    // The first line is the channel's name.
    info = (meta?.lines || [])
      .slice(1)
      .map(({ lineRenderer }) =>
        (lineRenderer?.items || [])
          .map(({ lineItemRenderer }) => textOf(lineItemRenderer?.text))
          .join('')
      )
      .join(' ');
    overlays = header?.tileHeaderRenderer?.thumbnailOverlays;
    images = header?.tileHeaderRenderer?.thumbnail?.thumbnails;
  } else {
    const meta = item.lockupViewModel.metadata?.lockupMetadataViewModel;
    title = textOf(meta?.title);
    info = (
      meta?.metadata?.contentMetadataViewModel?.metadataRows?.slice(1) || []
    )
      .map(({ metadataParts }) =>
        (metadataParts || []).map(({ text }) => textOf(text)).join(' • ')
      )
      .join(' ');
    images =
      item.lockupViewModel.contentImage?.thumbnailViewModel?.image?.sources;
  }

  const status = (overlays || [])
    .map((overlay) => overlay.thumbnailOverlayTimeStatusRenderer)
    .find(Boolean);
  return {
    id: videoId,
    title,
    info,
    length: textOf(status?.text),
    image: images?.[images.length - 1]?.url || ''
  };
}

function toVideos(items) {
  const seen = new Set();
  return items.map(toVideo).filter(({ id }) => {
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}

function createLine(text) {
  return {
    lineRenderer: { items: [{ lineItemRenderer: { text: toText(text) } }] }
  };
}

function toText(text) {
  return { runs: [{ text }] };
}

/** @param {Video} video */
function createTile(channel, { id, title, info, length, image }) {
  const url = image || `https://i.ytimg.com/vi/${id}/mqdefault.jpg`;
  return {
    tileRenderer: {
      style: 'TILE_STYLE_YTLR_DEFAULT',
      contentType: 'TILE_CONTENT_TYPE_VIDEO',
      contentId: id,
      header: {
        tileHeaderRenderer: {
          thumbnail: { thumbnails: [{ url, width: 320, height: 180 }] },
          thumbnailOverlays: length
            ? [
                {
                  thumbnailOverlayTimeStatusRenderer: {
                    text: toText(length),
                    style: 'DEFAULT'
                  }
                }
              ]
            : []
        }
      },
      metadata: {
        tileMetadataRenderer: {
          title: toText(title),
          lines: [channel.name, info].filter(Boolean).map(createLine)
        }
      },
      onSelectCommand: { watchEndpoint: { videoId: id } }
    }
  };
}

/** @returns {Promise<Row | null>} */
async function fetchPlaylist(playlistId) {
  try {
    const { contents } = await fetchPage(`VL${playlistId}`);
    const videos = toVideos(collectTiles(contents));
    if (!videos.length) return null;
    return { time: Date.now(), videos, token: findToken(contents) };
  } catch (err) {
    console.warn('[whitelist] Could not load playlist', playlistId, err);
    return null;
  }
}

/**
 * All uploads of a channel are in a playlist that has the channel's ID, but
 * for the start: UULF without Shorts and streams, UU with them.
 */
async function fetchUploads({ id }) {
  const rest = id.slice(2);
  return (
    (await fetchPlaylist(`UULF${rest}`)) || (await fetchPlaylist(`UU${rest}`))
  );
}

/** The videos on a channel's page; it shows those of other channels too. */
async function fetchFromChannelPage(channel) {
  const page = await fetchPage(channel.id);
  const own = collectTiles(page.contents).filter((item) => {
    const { id, name } = readTile(item).channel;
    return id
      ? id === channel.id
      : normalizeName(name) === normalizeName(channel.name);
  });
  return { time: Date.now(), videos: toVideos(own) };
}

async function refreshChannel(channel) {
  try {
    const row =
      (await fetchUploads(channel)) || (await fetchFromChannelPage(channel));
    if (row.videos.length) cache[channel.id] = row;
    else console.warn('[whitelist] No videos found for', channel.name);
  } catch (err) {
    console.warn('[whitelist] Could not load', channel.name, err);
  }
}

function countRows() {
  return getState().channels.filter(({ id }) => cache[id]).length;
}

/** Loads the rows that are missing or old. */
export async function refreshHome() {
  const now = Date.now();
  const queue = getState().channels.filter(
    ({ id }) => !(cache[id] && now - cache[id].time < MAX_AGE)
  );
  if (!queue.length) return;

  const work = async () => {
    const channel = queue.shift();
    if (!channel) return;
    await refreshChannel(channel);
    await work();
  };
  await Promise.all(Array.from({ length: PARALLEL_REQUESTS }, work));
  saveCache();
}

function createShelf(channel, videos, token) {
  const list = {
    items: videos.map((video) => createTile(channel, video)),
    visibleItemCount: 3,
    collapsedItemCount: 3
  };
  if (token) {
    list.continuations = [{ nextContinuationData: { continuation: token } }];
  }
  return {
    shelfRenderer: {
      headerRenderer: {
        shelfHeaderRenderer: {
          avatarLockup: {
            avatarLockupRenderer: {
              title: toText(channel.name),
              size: 'AVATAR_LOCKUP_SIZE_SMALL'
            }
          }
        }
      },
      content: { horizontalListRenderer: list },
      tvhtml5Style: { effects: { enlarge: true } }
    }
  };
}

setRows({
  getHomeShelves() {
    let left = MAX_VIDEOS;
    return getState()
      .channels.filter(({ id }) => cache[id])
      .map((channel) => {
        const { videos, token } = cache[channel.id];
        // The token goes on after the last video, so not after a cut.
        if (videos.length > left) {
          return createShelf(channel, videos.slice(0, SHORT_ROW));
        }
        left -= videos.length;
        return createShelf(channel, videos, token);
      });
  },

  /**
   * The app asks for more of a row with the playlist's token, and gets a part
   * of a playlist. Makes that a part of a row.
   */
  continueRow(list) {
    const items = collectTiles(list.contents);
    const videos = toVideos(items);
    const name = items.length && normalizeName(readTile(items[0]).channel.name);
    const channel = getState().channels.find(
      (other) => normalizeName(other.name) === name
    ) || { id: '', name: items.length ? readTile(items[0]).channel.name : '' };

    const row = cache[channel.id];
    if (row) row.later = (row.later || []).concat(videos);

    const shelf = createShelf(channel, videos, findToken(list));
    return shelf.shelfRenderer.content.horizontalListRenderer;
  },

  /** The channel's videos from the one after `exceptVideoId` on. */
  getChannelShelf(channelId, exceptVideoId) {
    const channel = getState().channels.find(({ id }) => id === channelId);
    const row = cache[channelId];
    if (!channel || !row) return null;

    const videos = row.videos.concat(row.later || []);
    const at = videos.findIndex(({ id }) => id === exceptVideoId);
    const others = videos
      .slice(at + 1)
      .concat(at === -1 ? [] : videos.slice(0, at));
    return others.length ? createShelf(channel, others.slice(0, 100)) : null;
  }
});

/** Waits for the page's config, which YouTube sets while it loads. */
function refreshWhenReady(triesLeft) {
  if (window.ytcfg?.d?.()?.INNERTUBE_CONTEXT || !triesLeft) {
    const before = countRows();
    refreshHome().then(() => {
      // The home page came before the rows did. Only once per start.
      if (before || !countRows() || !/^#?\/?$/.test(window.location.hash))
        return;
      if (window.sessionStorage.getItem(RELOADED_KEY)) return;
      window.sessionStorage.setItem(RELOADED_KEY, '1');
      window.location.reload();
    });
  } else {
    setTimeout(refreshWhenReady, 1000, triesLeft - 1);
  }
}

if (isWhitelistMode()) refreshWhenReady(30);
