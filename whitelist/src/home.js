/* global window, document */
/**
 * The home page of the whitelist mode: one row of videos per listed channel,
 * instead of YouTube's recommendations.
 *
 * YouTube asks for its home page once and expects the answer right away, so
 * the rows come from a cache that is renewed in the background.
 *
 * Reading the videos of one channel stops everything else for a moment, on a
 * TV up to some tenths of a second. So that is done for one channel at a time,
 * and only while nobody uses the remote.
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
import {
  findCommandRunner,
  getLastInput,
  isHomeShown,
  reloadPage,
  waitForQuiet
} from './page.js';

const STORAGE_KEY = 'ytaf-whitelist-rows';
const OLD_STORAGE_KEY = 'ytaf-whitelist-home';
const RELOADED_KEY = 'ytaf-whitelist-reloaded';
const MAX_AGE = 60 * 60 * 1000;
const CHECK_EVERY = 60 * 1000;
const RETRY_AFTER = 10 * 60 * 1000;
const PARALLEL_REQUESTS = 3;
// Without the remote for that long, somebody isn't scrolling at the moment.
const QUIET = 2000;
// And for that long, nobody is choosing a video.
const IDLE = 60 * 1000;
// Tiles are about that wide. Larger images only take longer to draw.
const IMAGE_WIDTH = 480;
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

/**
 * Asks YouTube for a page as its TV app does.
 * @param {() => Promise<void>} wait for a good moment to read the answer
 */
async function fetchPage(browseId, wait) {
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
  const text = await response.text();
  await wait();
  return parseUnfiltered(text);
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

/** The smallest image that fills a tile, or else the largest. */
function pickImage(images = []) {
  const bySize = images.slice().sort((a, b) => a.width - b.width);
  const image =
    bySize.find(({ width }) => width >= IMAGE_WIDTH) ||
    images[images.length - 1];
  return image?.url || '';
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
    image: pickImage(images)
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
async function fetchPlaylist(playlistId, wait) {
  try {
    const { contents } = await fetchPage(`VL${playlistId}`, wait);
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
async function fetchUploads({ id }, wait) {
  const rest = id.slice(2);
  return (
    (await fetchPlaylist(`UULF${rest}`, wait)) ||
    (await fetchPlaylist(`UU${rest}`, wait))
  );
}

/** The videos on a channel's page; it shows those of other channels too. */
async function fetchFromChannelPage(channel, wait) {
  const page = await fetchPage(channel.id, wait);
  const own = collectTiles(page.contents).filter((item) => {
    const { id, name } = readTile(item).channel;
    return id
      ? id === channel.id
      : normalizeName(name) === normalizeName(channel.name);
  });
  return { time: Date.now(), videos: toVideos(own) };
}

/** Whether there are videos that the home page doesn't show yet. */
let hasNews = false;
/** When a channel was last asked for, by its ID. */
const asked = {};

async function refreshChannel(channel, wait) {
  asked[channel.id] = Date.now();
  try {
    const row =
      (await fetchUploads(channel, wait)) ||
      (await fetchFromChannelPage(channel, wait));
    if (row.videos.length) {
      const newest = cache[channel.id]?.videos[0]?.id;
      if (row.videos[0].id !== newest) hasNews = true;
      cache[channel.id] = row;
    } else console.warn('[whitelist] No videos found for', channel.name);
  } catch (err) {
    console.warn('[whitelist] Could not load', channel.name, err);
  }
}

function countRows() {
  return getState().channels.filter(({ id }) => cache[id]).length;
}

/** Loads the rows that are missing or old, as fast as possible. */
export function refreshHome() {
  return refreshRows(PARALLEL_REQUESTS, () => Promise.resolve(), 0);
}

async function refreshRows(parallel, wait, retryAfter) {
  const now = Date.now();
  const queue = getState().channels.filter(
    ({ id }) =>
      !(cache[id] && now - cache[id].time < MAX_AGE) &&
      !(now - asked[id] < retryAfter)
  );
  if (!queue.length) return;

  const work = async () => {
    const channel = queue.shift();
    if (!channel) return;
    await refreshChannel(channel, wait);
    await work();
  };
  await Promise.all(Array.from({ length: parallel }, work));
  await wait();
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
    hasNews = false;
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

let isRefreshing = false;
/** When the app was opened, or brought back. */
let openedAt = Date.now();

/** Draws the home page again if there are new videos. */
function showNews() {
  const runner = hasNews && isHomeShown() && findCommandRunner();
  if (!runner) return;
  console.info('[whitelist] Showing new videos');
  hasNews = false;
  reloadPage(runner);
}

/** Renews old rows without getting in the way of somebody who is scrolling. */
function refreshQuietly() {
  if (isRefreshing || document.hidden || !isWhitelistMode()) return;
  isRefreshing = true;
  const done = () => {
    isRefreshing = false;
    // Showing them goes back to the top, so not while somebody is choosing.
    const lastInput = getLastInput();
    if (lastInput < openedAt || Date.now() - lastInput > IDLE) showNews();
  };
  refreshRows(1, () => waitForQuiet(QUIET), RETRY_AFTER).then(done, done);
}

/** The home page came before there were any rows. Only once per start. */
function reloadWithFirstRows() {
  if (!countRows() || !/^#?\/?$/.test(window.location.hash)) return;
  if (window.sessionStorage.getItem(RELOADED_KEY)) return;
  window.sessionStorage.setItem(RELOADED_KEY, '1');
  window.location.reload();
}

/** Waits for the page's config, which YouTube sets while it loads. */
function refreshWhenReady(triesLeft) {
  if (!window.ytcfg?.d?.()?.INNERTUBE_CONTEXT && triesLeft) {
    setTimeout(refreshWhenReady, 1000, triesLeft - 1);
    return;
  }
  if (countRows()) refreshQuietly();
  else refreshHome().then(reloadWithFirstRows);
  // Also for a TV that was asleep with the app open.
  setInterval(refreshQuietly, CHECK_EVERY);
}

if (isWhitelistMode()) {
  refreshWhenReady(30);

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return;
    openedAt = Date.now();
    refreshQuietly();
  });

  window.addEventListener('hashchange', ({ oldURL }) => {
    // Back from a video. The page is drawn a moment later.
    if (/#\/watch\b/.test(oldURL)) setTimeout(showNews, 500);
  });
}
