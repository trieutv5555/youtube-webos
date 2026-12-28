/* global window */
/**
 * Runs before index.js of YouTube AdFree, the page that opens YouTube. When
 * the setup app sent a list, opens YouTube with it, and index.js is skipped.
 */
import { WHITELIST_HASH, WHITELIST_NAME } from './handover.js';

// As in src/utils.js of YouTube AdFree.
const YOUTUBE =
  'https://www.youtube.com/tv?env_forceFullAnimation=1&env_enableWebSpeech=1&env_enableVoice=1';

function getList() {
  try {
    return JSON.parse(window.launchParams || '{}').ytafWhitelist;
  } catch (err) {
    console.warn('[whitelist] Could not read the launch parameters:', err);
    return null;
  }
}

const list = getList();
if (list) {
  const text = JSON.stringify(list);
  window.whitelistStarted = true;
  // YouTube's code may change the hash before ours gets to read it.
  window.name = WHITELIST_NAME + text;
  window.location.href = YOUTUBE + WHITELIST_HASH + encodeURIComponent(text);
}
