/* global window, document, MutationObserver */
/**
 * Applies the whitelist to the first home page as well.
 *
 * The TV injects this script about three seconds after the page starts. By
 * then an inline script of YouTube's has asked for the home page and parsed it
 * with the native JSON.parse, so the hook in filter.js never sees it. The
 * answer waits in `window.pendingEarlyBrowse` until the app takes it.
 *
 * When the page comes from the cache, the home page may even be drawn before
 * this script runs. Then YouTube is told to load it again.
 *
 * Both found by aktiwers (webosbrew/youtube-webos#488) and foxi69.
 */
import { filterResponse, isWhitelistMode } from './filter.js';

function wasHomeRequested() {
  return window.performance
    .getEntriesByType('resource')
    .some(({ name }) => name.includes('/youtubei/v1/browse'));
}

/** The object that runs YouTube's commands, once its code is there. */
function findCommandRunner() {
  for (const key in window._yttv) {
    const instance = window._yttv[key]?.instance;
    if (typeof instance?.resolveCommand === 'function') return instance;
  }
  return null;
}

function reloadDrawnHome() {
  const runner = findCommandRunner();
  if (!runner) {
    setTimeout(reloadDrawnHome, 50);
    return;
  }
  const observer = new MutationObserver(check);

  function check() {
    // Set on <body> once a page is drawn.
    const page = /WEB_PAGE_TYPE_\w+/.exec(document.body.className);
    if (!page) return;
    observer.disconnect();
    if (page[0] !== 'WEB_PAGE_TYPE_BROWSE') return;
    console.info('[whitelist] Loading the home page again');
    runner.resolveCommand({ signalAction: { signal: 'SOFT_RELOAD_PAGE' } });
  }

  observer.observe(document.body, {
    attributes: true,
    attributeFilter: ['class']
  });
  check();
}

if (isWhitelistMode()) {
  const pending = window.pendingEarlyBrowse;
  if (typeof pending?.then === 'function') {
    pending.then(
      (early) => {
        filterResponse(early?.response);
        console.info('[whitelist] Filtered the first home page');
      },
      (err) => console.info('[whitelist] No first home page:', err)
    );
  } else if (wasHomeRequested()) {
    reloadDrawnHome();
  }
}
