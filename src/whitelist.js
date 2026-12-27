/**
 * Whitelist mode: only the channels in the list are shown and played.
 * In the other mode, "original", nothing in the app changes.
 *
 * Two layers:
 * 1. Tiles are removed from the lists. Most tiles carry only the channel's
 *    name, so this layer matches by name (or by ID when the tile has one).
 * 2. The player response carries the real channel ID. A channel that isn't
 *    listed is marked unplayable there, however the video was opened.
 */

import { WHITELIST_HASH as HASH_PREFIX } from './utils';

const STORAGE_KEY = 'ytaf-whitelist';
const CHANNEL_ID = /^UC[\w-]{22}$/;
const HOME_IDS = ['FEtopics', 'FEwhat_to_watch'];
const MAX_DEPTH = 25;
const MAX_REMEMBERED = 500;

/** @typedef {{ id: string, name: string }} Channel */
/**
 * @typedef {{
 *   mode: 'original' | 'whitelist',
 *   channels: Channel[]
 * }} WhitelistState
 */

/** Unlike JSON.parse, never filtered. */
export const parseUnfiltered = JSON.parse;

export function normalizeName(name) {
  return String(name || '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/** @returns {WhitelistState} */
function loadState() {
  try {
    const stored = parseUnfiltered(window.localStorage.getItem(STORAGE_KEY));
    if (stored && Array.isArray(stored.channels)) return stored;
  } catch (err) {
    console.warn('[whitelist] Could not read the stored list:', err);
  }
  return { mode: 'original', channels: [] };
}

/**
 * The list that index.js puts in the URL when the setup app opens this one.
 * Taken out before YouTube's own code runs.
 */
function takeStateFromUrl() {
  const { hash, pathname, search } = window.location;
  const at = hash.indexOf(HASH_PREFIX);
  if (at !== 0) return null;
  window.history.replaceState(null, '', `${pathname}${search}#/`);
  try {
    return toState(
      parseUnfiltered(decodeURIComponent(hash.slice(HASH_PREFIX.length)))
    );
  } catch (err) {
    console.warn('[whitelist] Could not read the list in the URL:', err);
    return null;
  }
}

/**
 * Checks a list that came from outside.
 * @returns {WhitelistState | null}
 */
export function toState(value) {
  if (!value || !Array.isArray(value.channels)) return null;
  return {
    mode: value.mode === 'whitelist' ? 'whitelist' : 'original',
    channels: value.channels.filter(
      (channel) =>
        CHANNEL_ID.test(channel?.id) && typeof channel.name === 'string'
    )
  };
}

let state = loadState();
let ids = new Set();
let names = new Set();

function buildIndex() {
  ids = new Set(state.channels.map(({ id }) => id));
  names = new Set(state.channels.map(({ name }) => normalizeName(name)));
}
buildIndex();

export function getState() {
  return state;
}

/** @param {WhitelistState} next */
export function setState(next) {
  state = next;
  buildIndex();
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch (err) {
    console.warn('[whitelist] Could not save the list:', err);
  }
}

const stateFromUrl = takeStateFromUrl();
if (stateFromUrl) setState(stateFromUrl);

export function isWhitelistMode() {
  return state.mode === 'whitelist';
}

function isListed({ id, name }) {
  return id ? ids.has(id) : !!name && names.has(normalizeName(name));
}

/** Channels of the videos seen so far, by video ID. */
const channelOfVideo = new Map();

function rememberVideo(videoId, channel) {
  if (!videoId) return;
  if (channelOfVideo.size >= MAX_REMEMBERED) {
    channelOfVideo.delete(channelOfVideo.keys().next().value);
  }
  channelOfVideo.set(videoId, channel);
}

function textOf(text) {
  if (!text) return '';
  if (typeof text === 'string') return text;
  if (typeof text.simpleText === 'string') return text.simpleText;
  if (typeof text.content === 'string') return text.content;
  if (Array.isArray(text.runs)) {
    return text.runs.map((run) => run?.text || '').join('');
  }
  return '';
}

function findChannelId(node, depth = 0) {
  if (!node || typeof node !== 'object' || depth > 12) return undefined;
  const browseId = node.browseEndpoint?.browseId;
  if (CHANNEL_ID.test(browseId)) return browseId;
  for (const key in node) {
    const id = findChannelId(node[key], depth + 1);
    if (id) return id;
  }
  return undefined;
}

/**
 * Reads the parts of a tile the filter needs. Returns null for anything that
 * isn't a video, playlist or channel (buttons, topics, settings…).
 */
export function readTile(item) {
  const tile = item?.tileRenderer;
  if (tile) {
    const select = tile.onSelectCommand || {};
    const meta = tile.metadata?.tileMetadataRenderer;
    const browseId = select.browseEndpoint?.browseId;

    if (CHANNEL_ID.test(browseId)) {
      return { channel: { id: browseId, name: textOf(meta?.title) } };
    }

    const watch = select.watchEndpoint || select.reelWatchEndpoint;
    const isPlaylist = tile.contentType === 'TILE_CONTENT_TYPE_PLAYLIST';
    if (!watch && !isPlaylist) return null;

    const line = meta?.lines?.[0]?.lineRenderer?.items?.[0]?.lineItemRenderer;
    return {
      videoId: watch?.videoId,
      watchEndpoint: select.watchEndpoint,
      channel: {
        id: findChannelId(tile.onLongPressCommand),
        name: textOf(line?.text)
      }
    };
  }

  const lockup = item?.lockupViewModel;
  if (lockup) {
    const type = lockup.contentType;
    const meta = lockup.metadata?.lockupMetadataViewModel;
    if (type === 'LOCKUP_CONTENT_TYPE_CHANNEL') {
      return {
        channel: {
          id: CHANNEL_ID.test(lockup.contentId) ? lockup.contentId : undefined,
          name: textOf(meta?.title)
        }
      };
    }
    if (!/_(?:VIDEO|SHORT|PLAYLIST)$/.test(type)) return null;

    const rows = meta?.metadata?.contentMetadataViewModel?.metadataRows;
    const command = lockup.rendererContext?.commandContext;
    return {
      videoId: /_PLAYLIST$/.test(type) ? undefined : lockup.contentId,
      watchEndpoint: command?.onTap?.innertubeCommand?.watchEndpoint,
      channel: {
        id: findChannelId(command?.onLongPress),
        name: textOf(rows?.[0]?.metadataParts?.[0]?.text)
      }
    };
  }

  return null;
}

/** True for a shelf that lost all its tiles to the filter. */
function isEmptiedShelf(elm, emptied) {
  const content = elm?.shelfRenderer?.content;
  const items =
    content?.horizontalListRenderer?.items || content?.gridRenderer?.items;
  return !!items && emptied.has(items);
}

/**
 * Filters every list of tiles below `node`, in place.
 * @param {{ emptied: Set<unknown[]>, permitted: any[] }} result
 */
function filterLists(node, result, depth = 0) {
  if (!node || typeof node !== 'object' || depth > MAX_DEPTH) return;

  if (!Array.isArray(node)) {
    for (const key in node) filterLists(node[key], result, depth + 1);
    return;
  }

  let kept = 0;
  const { length } = node;
  for (const elm of node) {
    const tile = readTile(elm);
    let keep;

    if (tile) {
      const known = tile.videoId && channelOfVideo.get(tile.videoId);
      // The player's answer is better than what the tile says.
      const channel = known?.id ? known : tile.channel;
      if (!known) rememberVideo(tile.videoId, channel);

      keep = isListed(channel);
      if (keep && tile.watchEndpoint) result.permitted.push(tile.watchEndpoint);
    } else {
      filterLists(elm, result, depth + 1);
      keep = !isEmptiedShelf(elm, result.emptied);
    }

    if (keep) node[kept++] = elm;
  }

  if (kept < length) {
    node.length = kept;
    if (!kept) result.emptied.add(node);
  }
}

/** Points autoplay at a permitted video, or removes it. */
function filterAutoplay(response, permitted) {
  const holder = response.contents?.singleColumnWatchNextResults?.autoplay;
  if (!holder?.autoplay) return;

  const endpoints = [];
  (function collect(node, depth) {
    if (!node || typeof node !== 'object' || depth > MAX_DEPTH) return;
    if (node.watchEndpoint?.videoId) endpoints.push(node);
    for (const key in node) collect(node[key], depth + 1);
  })(holder.autoplay, 0);

  for (const node of endpoints) {
    const channel = channelOfVideo.get(node.watchEndpoint.videoId);
    // A video of an unknown channel isn't permitted either.
    if (isListed(channel || {})) continue;

    if (!permitted.length) {
      delete response.contents.singleColumnWatchNextResults.autoplay;
      return;
    }
    node.watchEndpoint = permitted[0];
  }
}

function getBrowseId(response) {
  for (const { params } of response.responseContext?.serviceTrackingParams ||
    []) {
    for (const { key, value } of params || []) {
      if (key === 'browse_id') return value;
    }
  }
  return undefined;
}

function isHomePage(response) {
  const browseId = getBrowseId(response);
  if (browseId) return HOME_IDS.includes(browseId);
  return /^(?:#\/?(?:\?.*)?)?$/.test(window.location.hash);
}

/**
 * Videos on a channel's own page may not repeat the channel's name, so they
 * could all be removed. Leave the pages of listed channels alone; the player
 * check still applies to anything opened from there.
 */
function isListedChannelPage(response, surface) {
  if (surface) {
    const browseId = getBrowseId(response);
    if (browseId) return ids.has(browseId);
    const header = surface.header;
    const title = textOf(header?.channelHeaderRenderer?.title || header?.title);
    if (title) return names.has(normalizeName(title));
  }

  const page = /^#\/(?:browse|channel)\b.*[?&]c=(UC[\w-]{22})/.exec(
    window.location.hash
  );
  return !!page && ids.has(page[1]);
}

function checkPlayerResponse(response) {
  const details = response?.videoDetails;
  if (!details || !response.playabilityStatus) return;

  const channel = { id: details.channelId, name: details.author };
  rememberVideo(details.videoId, channel);
  if (!isWhitelistMode() || isListed(channel)) return;

  console.info('[whitelist] Refused', details.videoId, channel);
  response.playabilityStatus = {
    status: 'UNPLAYABLE',
    reason: 'Kênh này chưa được duyệt'
  };
  delete response.streamingData;
}

/** @type {() => unknown[]} */
let getHomeShelves = () => [];

/** Sets where the rows of the whitelist home page come from. */
export function setHomeShelves(getShelves) {
  getHomeShelves = getShelves;
}

/** Filters a parsed response in place. Never throws. */
export function filterResponse(r) {
  try {
    filterParts(r);
  } catch (err) {
    // Never break the app over a layout change on YouTube's side.
    console.warn('[whitelist] Failed to filter a response:', err);
  }
}

function filterParts(r) {
  if (!r || typeof r !== 'object') return;

  checkPlayerResponse(r);
  checkPlayerResponse(r.playerResponse);
  if (Array.isArray(r)) {
    for (const part of r) checkPlayerResponse(part?.playerResponse);
  }

  if (!isWhitelistMode()) return;

  const surface =
    r.contents?.tvBrowseRenderer?.content?.tvSurfaceContentRenderer;
  const home = surface?.content?.sectionListRenderer;
  if (home?.contents && isHomePage(r)) {
    const shelves = getHomeShelves();
    if (shelves.length) {
      home.contents = shelves;
      delete home.continuations;
      return;
    }
  }

  const roots = [
    r.contents,
    r.continuationContents,
    r.onResponseReceivedActions,
    r.onResponseReceivedCommands
  ].filter(Boolean);
  if (!roots.length || isListedChannelPage(r, surface)) return;

  const result = { emptied: new Set(), permitted: [] };
  for (const root of roots) filterLists(root, result);
  filterAutoplay(r, result.permitted);
}

const nextParse = JSON.parse;
JSON.parse = function () {
  const r = nextParse.apply(this, arguments);
  filterResponse(r);
  return r;
};
