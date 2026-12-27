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
  setRows
} from './whitelist.js';

const STORAGE_KEY = 'ytaf-whitelist-home';
const RELOADED_KEY = 'ytaf-whitelist-reloaded';
const MAX_AGE = 60 * 60 * 1000;
const MAX_TILES = 20;
const MAX_CACHED_CHANNELS = 40;
const PARALLEL_REQUESTS = 3;

// What a tile needs to be drawn and opened. Without its menu, which leads to
// other places.
const TILE_KEYS = [
  'contentId',
  'contentType',
  'header',
  'metadata',
  'onSelectCommand',
  'style'
];

/** A channel's page as the TV app gets it. */
async function fetchChannelPage(channelId) {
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
    body: JSON.stringify({ context: { client }, browseId: channelId })
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return parseUnfiltered(await response.text());
}

/** @type {Record<string, { time: number, tiles: unknown[] }>} */
let cache = loadCache();

function loadCache() {
  try {
    return parseUnfiltered(window.localStorage.getItem(STORAGE_KEY)) || {};
  } catch (err) {
    console.warn('[whitelist] Could not read the cached rows:', err);
    return {};
  }
}

function saveCache() {
  const kept = {};
  for (const { id } of getState().channels.slice(0, MAX_CACHED_CHANNELS)) {
    if (cache[id]) kept[id] = cache[id];
  }
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(kept));
  } catch (err) {
    // Storage is full. YouTube needs the room more than this cache does.
    window.localStorage.removeItem(STORAGE_KEY);
    console.warn('[whitelist] Could not cache the rows:', err);
  }
}

function collectVideos(node, found = [], depth = 0) {
  if (!node || typeof node !== 'object' || depth > 25) return found;
  if (node.tileRenderer || node.lockupViewModel) {
    if (readTile(node)?.watchEndpoint) found.push(node);
    return found;
  }
  for (const key in node) collectVideos(node[key], found, depth + 1);
  return found;
}

function trimTile(item) {
  if (!item.tileRenderer) return item;
  const tile = {};
  for (const key of TILE_KEYS) {
    if (item.tileRenderer[key] !== undefined)
      tile[key] = item.tileRenderer[key];
  }
  return { tileRenderer: tile };
}

/** The channel's own videos; its page shows those of other channels too. */
export function pickTiles(page, channel) {
  const seen = new Set();
  const videos = collectVideos(page.contents).filter((item) => {
    const { videoId } = readTile(item);
    if (seen.has(videoId)) return false;
    seen.add(videoId);
    return true;
  });

  const own = videos.filter((item) => {
    const { id, name } = readTile(item).channel;
    return id
      ? id === channel.id
      : normalizeName(name) === normalizeName(channel.name);
  });
  return own.slice(0, MAX_TILES).map(trimTile);
}

async function refreshChannel(channel) {
  try {
    const tiles = pickTiles(await fetchChannelPage(channel.id), channel);
    if (tiles.length) cache[channel.id] = { time: Date.now(), tiles };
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

function createShelf(channel, tiles) {
  return {
    shelfRenderer: {
      headerRenderer: {
        shelfHeaderRenderer: {
          avatarLockup: {
            avatarLockupRenderer: {
              title: { runs: [{ text: channel.name }] },
              size: 'AVATAR_LOCKUP_SIZE_SMALL'
            }
          }
        }
      },
      content: {
        horizontalListRenderer: {
          items: tiles,
          visibleItemCount: 3,
          collapsedItemCount: 3
        }
      },
      tvhtml5Style: { effects: { enlarge: true } }
    }
  };
}

/** YouTube may change what it is given. */
function copy(value) {
  return parseUnfiltered(JSON.stringify(value));
}

setRows({
  getHomeShelves: () =>
    copy(
      getState()
        .channels.filter(({ id }) => cache[id])
        .map((channel) => createShelf(channel, cache[channel.id].tiles))
    ),

  /** The channel's videos from the one after `exceptVideoId` on. */
  getChannelShelf(id, exceptVideoId) {
    const channel = getState().channels.find((other) => other.id === id);
    const tiles = cache[id]?.tiles;
    if (!channel || !tiles) return null;

    const at = tiles.findIndex(
      (item) => readTile(item).videoId === exceptVideoId
    );
    const others = tiles
      .slice(at + 1)
      .concat(at === -1 ? [] : tiles.slice(0, at));
    return others.length ? copy(createShelf(channel, others)) : null;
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
