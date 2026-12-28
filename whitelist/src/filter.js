/* global window */
/**
 * Whitelist mode: only the channels in the list are shown and played.
 * In the other mode, "original", nothing in the app changes.
 *
 * The mode is closed: YouTube is reduced to the videos of the listed channels.
 * The home page is made of them, the menu has only Home, search is gone, and
 * beside a video there are only others of its channel.
 *
 * Two layers keep other channels out:
 * 1. Tiles are removed from the lists. Most tiles carry only the channel's
 *    name, so this layer matches by name (or by ID when the tile has one).
 * 2. The player response carries the real channel ID. A channel that isn't
 *    listed is marked unplayable there, however the video was opened.
 */

import { WHITELIST_HASH, WHITELIST_NAME } from './handover.js';

const STORAGE_KEY = 'ytaf-whitelist';
const CHANNEL_ID = /^UC[\w-]{22}$/;
const HOME_IDS = ['FEtopics', 'FEwhat_to_watch'];
// Channels, playlists and the entries of the menu. Not simply all pages, or
// signing in might stop working.
const CLOSED_PAGES =
  /^(?:UC|VL|FEtopics_|FEsubscriptions|FElibrary|FEhistory|FEmy_|FEshorts)/;
const MAX_DEPTH = 25;
const MAX_REMEMBERED = 500;

/** @typedef {{ id: string, name: string }} Channel */
/**
 * Minutes a day, and what a phone added for one day. See watch-time.js.
 * @typedef {{
 *   minutes: number,
 *   extra?: { day: string, minutes: number },
 *   pin?: { salt: string, hash: string }
 * }} Limit
 */
/**
 * @typedef {{
 *   mode: 'original' | 'whitelist',
 *   channels: Channel[],
 *   limit?: Limit,
 *   time?: number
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

/** @returns {Limit | undefined} */
function toLimit(value) {
  const minutes = Number(value?.minutes);
  if (!(minutes > 0)) return undefined;
  const { extra, pin } = value;
  return {
    minutes,
    extra:
      typeof extra?.day === 'string' && extra.minutes > 0
        ? { day: extra.day, minutes: Number(extra.minutes) }
        : undefined,
    pin:
      typeof pin?.salt === 'string' && typeof pin.hash === 'string'
        ? { salt: pin.salt, hash: pin.hash }
        : undefined
  };
}

/**
 * Checks a list that came from outside.
 * @returns {WhitelistState | null}
 */
function toState(value) {
  if (!value || !Array.isArray(value.channels)) return null;
  return {
    // When the setup app sent it.
    time: Number(value.time) || 0,
    mode: value.mode === 'whitelist' ? 'whitelist' : 'original',
    limit: toLimit(value.limit),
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

function parseList(text) {
  try {
    return parseUnfiltered(text);
  } catch (err) {
    console.warn('[whitelist] Could not read a list:', err);
    return null;
  }
}

/**
 * Takes the list the setup app gave with the launch, if it is a new one.
 *
 * It can come by several ways, as not all of them work on all TVs: in the
 * launch event, in `window.launchParams`, which webOS sets in every page of the
 * app, and in the window's name and the URL's hash, set by start.js.
 * @param {unknown} [detail] of a launch event
 * @returns {boolean} whether there was a new list
 */
export function receiveList(detail) {
  const lists = [];
  const addParams = (params) => {
    const parsed = typeof params === 'string' ? parseList(params) : params;
    lists.push(parsed?.ytafWhitelist);
  };

  if (detail) addParams(detail);
  if (window.launchParams) addParams(window.launchParams);

  if (window.name.indexOf(WHITELIST_NAME) === 0) {
    lists.push(parseList(window.name.slice(WHITELIST_NAME.length)));
    window.name = '';
  }

  const { hash, pathname, search } = window.location;
  if (hash.indexOf(WHITELIST_HASH) === 0) {
    window.history.replaceState(null, '', `${pathname}${search}#/`);
    try {
      lists.push(
        parseList(decodeURIComponent(hash.slice(WHITELIST_HASH.length)))
      );
    } catch (err) {
      console.warn('[whitelist] Could not decode the hash:', err);
    }
  }

  // `launchParams` stays the same until the next launch, so go by the time.
  const newest = lists
    .map(toState)
    .filter((list) => list && list.time > (state.time || 0))
    .sort((a, b) => b.time - a.time)[0];
  if (!newest) return false;
  setState(newest);
  return true;
}

/** Whether this page was opened with a new list. */
export const startedWithList = receiveList();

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

export function textOf(text) {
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
 * @param {Set<unknown[]>} emptied Gets the lists that had only other channels
 */
function filterLists(node, emptied, depth = 0) {
  if (!node || typeof node !== 'object' || depth > MAX_DEPTH) return;

  if (!Array.isArray(node)) {
    for (const key in node) filterLists(node[key], emptied, depth + 1);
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
    } else {
      filterLists(elm, emptied, depth + 1);
      keep = !isEmptiedShelf(elm, emptied);
    }

    if (keep) node[kept++] = elm;
  }

  if (kept < length) {
    node.length = kept;
    if (!kept) emptied.add(node);
  }
}

/** Points autoplay at a permitted video, or removes it. */
function filterAutoplay(results, next) {
  const endpoints = [];
  (function collect(node, depth) {
    if (!node || typeof node !== 'object' || depth > MAX_DEPTH) return;
    if (node.watchEndpoint?.videoId) endpoints.push(node);
    for (const key in node) collect(node[key], depth + 1);
  })(results.autoplay, 0);

  for (const node of endpoints) {
    const channel = channelOfVideo.get(node.watchEndpoint.videoId);
    // A video of an unknown channel isn't permitted either.
    if (isListed(channel || {})) continue;

    if (!next) {
      delete results.autoplay;
      return;
    }
    node.watchEndpoint = next;
  }
}

/** The ID of the channel whose video a watch page is about. */
function getWatchedChannelId(response, results) {
  const parts = results.results?.results?.contents || [];
  for (const part of parts) {
    for (const item of part.itemSectionRenderer?.contents || []) {
      const owner = item.videoMetadataRenderer?.owner?.videoOwnerRenderer;
      const id = owner?.navigationEndpoint?.browseEndpoint?.browseId;
      if (id) return id;
    }
  }
  return channelOfVideo.get(getWatchedVideoId(response))?.id;
}

function getWatchedVideoId(response) {
  return (
    response.currentVideoEndpoint?.watchEndpoint?.videoId ||
    /^#\/watch\b.*[?&]v=([\w-]{11})/.exec(window.location.hash)?.[1]
  );
}

/** Leaves only other videos of the same channel beside a video. */
function filterWatchPage(response, results) {
  const videoId = getWatchedVideoId(response);
  const shelf = rows.getChannelShelf(
    getWatchedChannelId(response, results),
    videoId
  );
  if (shelf && results.pivot) {
    results.pivot = { sectionListRenderer: { contents: [shelf] } };
  } else {
    delete results.pivot;
  }

  const tiles = shelf?.shelfRenderer.content.horizontalListRenderer.items || [];
  filterAutoplay(results, tiles[0] && readTile(tiles[0]).watchEndpoint);
}

/** Leaves only Home in the menu on the left. */
function filterGuide(items) {
  for (const { guideSectionRenderer: section } of items) {
    if (!section?.items) continue;
    section.items = section.items.filter(({ guideEntryRenderer: entry }) =>
      HOME_IDS.includes(entry?.navigationEndpoint?.browseEndpoint?.browseId)
    );
  }
  return items.filter(
    ({ guideSectionRenderer: section }) => !section || section.items?.length
  );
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

function getOpenChannelId() {
  return /^#\/(?:browse|channel)\b.*[?&]c=(UC[\w-]{22})/.exec(
    window.location.hash
  )?.[1];
}

function isListedChannelPage(response, surface) {
  const browseId = surface && getBrowseId(response);
  if (browseId) return ids.has(browseId);

  const header = surface?.header;
  const title = textOf(header?.channelHeaderRenderer?.title || header?.title);
  if (title) return names.has(normalizeName(title));
  return ids.has(getOpenChannelId());
}

/** Whether any tile below `node` says it is of a listed channel. */
function hasListedTile(node, depth = 0) {
  if (!node || typeof node !== 'object' || depth > MAX_DEPTH) return false;
  const tile = readTile(node);
  if (tile) return isListed(tile.channel);
  for (const key in node) {
    if (hasListedTile(node[key], depth + 1)) return true;
  }
  return false;
}

function checkPlayerResponse(response) {
  const details = response?.videoDetails;
  if (!details || !response.playabilityStatus) return;

  const channel = { id: details.channelId, name: details.author };
  rememberVideo(details.videoId, channel);
  if (!isWhitelistMode()) return;

  // Suggestions drawn over the end of the video.
  delete response.endscreen;
  delete response.cards;
  if (isListed(channel)) return;

  console.info('[whitelist] Refused', details.videoId, channel);
  response.playabilityStatus = {
    status: 'UNPLAYABLE',
    reason: 'Kênh này chưa được duyệt'
  };
  delete response.streamingData;
}

/**
 * The rows made in home.js.
 * @type {{
 *   getHomeShelves: () => any[],
 *   continueRow: (list: any) => any,
 *   getChannelShelf: (id?: string, exceptVideoId?: string) => any
 * }}
 */
let rows = {
  getHomeShelves: () => [],
  continueRow: () => ({ items: [] }),
  getChannelShelf: () => null
};

export function setRows(source) {
  rows = source;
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

  if (Array.isArray(r.items) && r.items[0]?.guideSectionRenderer) {
    r.items = filterGuide(r.items);
    return;
  }

  const watchPage = r.contents?.singleColumnWatchNextResults;
  if (watchPage) {
    filterWatchPage(r, watchPage);
    return;
  }

  // Pages of playlists are closed, so only the rows of the home page ask for
  // more of one.
  const more = r.continuationContents?.playlistVideoListContinuation;
  if (more) {
    r.continuationContents = {
      horizontalListContinuation: rows.continueRow(more)
    };
    return;
  }

  // Search results.
  if (r.contents?.sectionListRenderer) {
    r.contents.sectionListRenderer = { contents: [] };
    return;
  }

  const surface =
    r.contents?.tvBrowseRenderer?.content?.tvSurfaceContentRenderer;
  const isChannelPage = isListedChannelPage(r, surface);
  const list = surface?.content?.sectionListRenderer;
  if (list?.contents && !isChannelPage) {
    // The home page. Any other page that can still be reached looks like it.
    const shelves = rows.getHomeShelves();
    if (shelves.length) {
      list.contents = shelves;
      delete list.continuations;
      return;
    }
  }

  const roots = [
    r.contents,
    r.continuationContents,
    r.onResponseReceivedActions,
    r.onResponseReceivedCommands
  ].filter(Boolean);
  // A channel's page also shows videos of others. If its own don't say whose
  // they are, there is no telling them apart: the player check has to do.
  if (isChannelPage && !hasListedTile(roots)) return;

  const emptied = new Set();
  for (const root of roots) filterLists(root, emptied);
}

const nextParse = JSON.parse;
JSON.parse = function () {
  const r = nextParse.apply(this, arguments);
  filterResponse(r);
  return r;
};

/** Goes home from the search page and from pages of other channels. */
function checkRoute() {
  if (!isWhitelistMode()) return;
  const { hash } = window.location;
  const page = /^#\/(?:browse|channel)\b.*[?&]c=([\w-]+)/.exec(hash)?.[1];
  const isClosed =
    /^#\/search\b/.test(hash) || (CLOSED_PAGES.test(page) && !ids.has(page));
  if (isClosed) window.location.hash = '#/';
}

window.addEventListener('hashchange', checkRoute);
checkRoute();
