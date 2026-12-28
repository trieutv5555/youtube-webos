/* global document, MutationObserver */
/**
 * Shows the minutes left in the corner. While a video is on, only together
 * with the controls of the player.
 */

const WARN_AT = 5;
// The same sign as in src/watch.js of YouTube AdFree: when the controls are
// hidden, the player itself has the focus.
const PLAYER = 'ytlr-watch-default';
const FOCUS = 'hybridnavfocusable';

const label = document.createElement('div');
label.style.cssText =
  'position:fixed;top:1.6vw;right:2vw;z-index:1200;padding:0.4vw 1vw;border-radius:0.6vw;background:rgba(0,0,0,0.75);font-family:sans-serif;font-size:1.5vw;line-height:1.4;pointer-events:none';

let player = null;
let observer = null;
let minutes = 0;

function isPlayerBare() {
  const { classList } = document.body;
  if (
    !classList.contains('WEB_PAGE_TYPE_WATCH') &&
    !classList.contains('WEB_PAGE_TYPE_SHORTS')
  ) {
    return false;
  }
  if (player) return player.getAttribute(FOCUS) === 'true';
  // Without that sign, at least it shows when paused.
  const video = document.querySelector('video');
  return !video || !video.paused;
}

function paint() {
  label.style.display = minutes && !isPlayerBare() ? 'block' : 'none';
}

/** YouTube makes a new player now and then. */
function watchPlayer() {
  const current = document.querySelector(PLAYER);
  if (current === player) return;
  player = current;
  if (observer) observer.disconnect();
  observer = new MutationObserver(paint);
  observer.observe(document.body, {
    attributes: true,
    attributeFilter: ['class']
  });
  if (player) {
    observer.observe(player, { attributes: true, attributeFilter: [FOCUS] });
  }
}

/** @param {number} left minutes, or 0 to show nothing */
export function showTimeLeft(left) {
  if (!document.body) return;
  if (left !== minutes) {
    minutes = left;
    label.textContent = `Còn ${minutes} phút`;
    label.style.color = minutes <= WARN_AT ? '#ffc46b' : '#fff';
  }
  if (minutes) {
    if (!label.parentNode) document.body.appendChild(label);
    // Below the clock of YouTube AdFree, when that is on.
    label.style.top = document.querySelector('.webOs-watch') ? '5vw' : '1.6vw';
    watchPlayer();
  }
  paint();
}
