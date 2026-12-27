/*global __YTAF_VERSION__*/
/** Applies the list the setup app sends, and shows which one is in use. */
import { showNotification } from './ui.js';
import {
  getState,
  isWhitelistMode,
  receiveList,
  startedWithList
} from './whitelist.js';
import { refreshHome } from './whitelist-home.js';

const MAX_WAIT_FOR_HOME = 10000;

function reloadApp() {
  window.location.hash = '#/';
  window.location.reload();
}

function describeList() {
  return isWhitelistMode()
    ? `chỉ ${getState().channels.length} kênh được duyệt`
    : 'YouTube AdFree gốc';
}

/** @returns {boolean} whether there was a new list */
function applyNewList(detail) {
  if (!receiveList(detail)) return false;

  updateNote();
  showNotification(`Đang áp dụng: ${describeList()}`);
  if (isWhitelistMode()) {
    // The home page is made of these, so have them ready.
    setTimeout(reloadApp, MAX_WAIT_FOR_HOME);
    refreshHome().then(reloadApp, reloadApp);
  } else {
    reloadApp();
  }
  return true;
}

// Listened for here because userScript.ts only gets to its own listener once
// the player is there.
document.addEventListener(
  'webOSRelaunch',
  (evt) => {
    if (applyNewList(evt.detail)) evt.stopImmediatePropagation();
  },
  true
);

// In case the TV brings the app to the front without that event.
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) {
    applyNewList();
    setTimeout(applyNewList, 1000);
  }
});

const note = document.createElement('div');
note.className = 'ytaf-ui-sponsor';
document.querySelector('.ytaf-ui-container').appendChild(note);

function updateNote() {
  const { time } = getState();
  const received = time
    ? `nhận lúc ${new Date(time).toLocaleString('vi-VN')}`
    : 'chưa nhận danh sách nào';
  note.textContent = `Bản ${__YTAF_VERSION__} - ${describeList()} (${received}). Mở app YouTube Whitelist để đổi.`;
}

updateNote();
if (startedWithList) showNotification(`Đã áp dụng: ${describeList()}`);
