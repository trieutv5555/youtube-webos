/* global window, document */
/** What YouTube shows, and whether somebody is using the remote. */

let lastInput = 0;
['keydown', 'wheel', 'mousedown'].forEach((type) => {
  window.addEventListener(
    type,
    () => {
      lastInput = Date.now();
    },
    true
  );
});

/** @returns {number} when the remote was last used, 0 for not yet */
export function getLastInput() {
  return lastInput;
}

/** Resolves once the remote hasn't been used for that long. */
export function waitForQuiet(duration) {
  return new Promise((resolve) => {
    (function check() {
      const left = lastInput + duration - Date.now();
      // More is left only when the clock was set back.
      if (left > 0 && left <= duration) setTimeout(check, left);
      else resolve();
    })();
  });
}

export function isHomeShown() {
  return (
    /^#?\/?$/.test(window.location.hash) &&
    document.body.classList.contains('WEB_PAGE_TYPE_BROWSE')
  );
}

/** The object that runs YouTube's commands, once its code is there. */
export function findCommandRunner() {
  for (const key in window._yttv) {
    const instance = window._yttv[key]?.instance;
    if (typeof instance?.resolveCommand === 'function') return instance;
  }
  return null;
}

/** Has YouTube load the page it shows again, without starting anew. */
export function reloadPage(runner) {
  runner.resolveCommand({ signalAction: { signal: 'SOFT_RELOAD_PAGE' } });
}
