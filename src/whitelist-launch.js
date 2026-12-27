/** Takes the list from the setup app, and says where to change it. */
import { showNotification } from './ui.js';
import { isWhitelistMode, setState, toState } from './whitelist.js';
import { refreshHome } from './whitelist-home.js';

const MAX_WAIT_FOR_HOME = 10000;

function reloadApp() {
  window.location.hash = '#/';
  window.location.reload();
}

/**
 * A launch by the setup app while this app was already open. Listened for here
 * because userScript.ts only gets to its own listener once the player is there.
 */
function handleRelaunch(evt) {
  const state = toState(evt.detail?.ytafWhitelist);
  if (!state) return;
  evt.stopImmediatePropagation();

  setState(state);
  showNotification('Đang áp dụng danh sách kênh…');
  if (isWhitelistMode()) {
    // The home page is made of these, so have them ready.
    setTimeout(reloadApp, MAX_WAIT_FOR_HOME);
    refreshHome().then(reloadApp, reloadApp);
  } else {
    reloadApp();
  }
}

document.addEventListener('webOSRelaunch', handleRelaunch, true);

const note = document.createElement('div');
note.className = 'ytaf-ui-sponsor';
note.textContent = `${
  isWhitelistMode() ? 'Chỉ kênh được duyệt' : 'YouTube AdFree gốc'
} - mở app YouTube Whitelist trên TV để đổi`;
document.querySelector('.ytaf-ui-container').appendChild(note);
