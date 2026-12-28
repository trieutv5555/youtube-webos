/* global window, document */
/*global __VERSION__*/
/** Applies the list the setup app sends, and shows which one is in use. */
import {
  getState,
  isWhitelistMode,
  receiveList,
  startedWithList
} from './filter.js';
import { refreshHome } from './home.js';
import { showNotification } from './notification.js';
import { describeTime, update as updateTime } from './watch-time.js';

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

/** What YouTube has to be loaded again for. */
function getShown() {
  const { mode, channels } = getState();
  return JSON.stringify([mode, mode === 'whitelist' && channels]);
}

/** @returns {boolean} whether there was a new list */
function applyNewList(detail) {
  const before = getShown();
  if (!receiveList(detail)) return false;

  updateTime();
  updateNote();
  if (getShown() === before) {
    showNotification(`Đang áp dụng: ${describeList()}, ${describeTime()}`);
    return true;
  }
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

/** Adds the note to the options of YouTube AdFree, if they are still there. */
function addNote(triesLeft) {
  const options = document.querySelector('.ytaf-ui-container');
  if (options) options.appendChild(note);
  else if (triesLeft) setTimeout(addNote, 1000, triesLeft - 1);
}

function updateNote() {
  const { time } = getState();
  const received = time
    ? `nhận lúc ${new Date(time).toLocaleString('vi-VN')}`
    : 'chưa nhận danh sách nào';
  note.textContent = `Bản ${__VERSION__} - ${describeList()}, ${describeTime()} (${received}). Mở app YouTube Whitelist để đổi.`;
}

updateNote();
setInterval(updateNote, 10000);
addNote(30);
if (startedWithList) showNotification(`Đã áp dụng: ${describeList()}`);
