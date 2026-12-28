/* global window, document */
/**
 * Limits how long videos play each day. Counts only while one plays, and locks
 * the screen when the time is up, until the next day or until a parent gives
 * more: with the PIN here, or from a phone through the setup app.
 */
import { getState, parseUnfiltered } from './filter.js';
import { hideLock, isLocked, showLock } from './lock-screen.js';
import { showNotification } from './notification.js';
import { showTimeLeft } from './time-label.js';

const STORAGE_KEY = 'ytaf-watch-time';
const TICK = 1000;
// More has passed only when the TV was asleep.
const MAX_STEP = 5000;
const SAVE_EVERY = 5000;
const WARN_AT = 5 * 60000;
const MAX_FAILURES = 5;
const FAILURE_WAIT = 5 * 60000;

/**
 * `used` in milliseconds, `extra` in minutes, given with the PIN here.
 * @typedef {{ day: string, used: number, extra: number, failures: number,
 *   blockedUntil: number }} WatchTime
 */

export function getDay(date = new Date()) {
  const twoDigits = (number) => `0${number}`.slice(-2);
  return `${date.getFullYear()}-${twoDigits(date.getMonth() + 1)}-${twoDigits(date.getDate())}`;
}

/** @returns {WatchTime} */
function load() {
  try {
    const stored = parseUnfiltered(window.localStorage.getItem(STORAGE_KEY));
    if (stored?.day) return stored;
  } catch (err) {
    console.warn('[whitelist] Could not read the time watched:', err);
  }
  return { day: '', used: 0, extra: 0, failures: 0, blockedUntil: 0 };
}

let watched = load();

function save() {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(watched));
  } catch (err) {
    console.warn('[whitelist] Could not save the time watched:', err);
  }
}

/** Starts anew each day. A clock that isn't set yet is behind: no new day. */
function checkDay() {
  const day = getDay();
  if (day <= watched.day) return;
  watched = { ...watched, day, used: 0, extra: 0 };
  save();
}

/** @returns {number} minutes for today, or 0 when there is no limit */
function getAllowed() {
  const { limit } = getState();
  if (!limit?.minutes) return 0;
  const fromPhone = limit.extra?.day === watched.day ? limit.extra.minutes : 0;
  return limit.minutes + fromPhone + watched.extra;
}

function getTimeLeft() {
  return Math.max(0, getAllowed() * 60000 - watched.used);
}

/** @returns {string} for the options of YouTube AdFree */
export function describeTime() {
  if (!getAllowed()) return 'không giới hạn giờ';
  return `hôm nay còn ${Math.ceil(getTimeLeft() / 60000)}/${getAllowed()} phút`;
}

const getVideos = () =>
  Array.prototype.slice.call(document.querySelectorAll('video'));
const isPlaying = (video) => !video.paused && !video.ended;

let stopped = [];

function stopVideos() {
  getVideos()
    .filter(isPlaying)
    .forEach((video) => {
      video.pause();
      if (stopped.indexOf(video) === -1) stopped.push(video);
    });
}

function resumeVideos() {
  const videos = stopped;
  stopped = [];
  videos
    .filter((video) => document.contains(video))
    .forEach((video) => {
      const started = video.play();
      if (started) started.catch(() => {});
    });
}

const toBytes = (text) =>
  Uint8Array.from(text.split('').map((char) => char.charCodeAt(0)));

/** The same as hashPin() of the setup service. */
function hashPin(pin, salt) {
  const { subtle } = window.crypto;
  return subtle
    .importKey('raw', toBytes(pin), { name: 'PBKDF2' }, false, ['deriveBits'])
    .then((key) =>
      subtle.deriveBits(
        {
          name: 'PBKDF2',
          salt: toBytes(salt),
          iterations: 10000,
          hash: { name: 'SHA-256' }
        },
        key,
        256
      )
    )
    .then((bits) =>
      Array.prototype.map
        .call(new Uint8Array(bits), (byte) => `0${byte.toString(16)}`.slice(-2))
        .join('')
    );
}

/** @returns {Promise<string>} what is wrong, or nothing */
function checkPin(given) {
  const wait = watched.blockedUntil - Date.now();
  // A wait longer than that comes from a clock that was wrong.
  if (wait > 0 && wait <= FAILURE_WAIT) {
    return Promise.resolve(
      `Nhập sai nhiều lần. Thử lại sau ${Math.ceil(wait / 60000)} phút.`
    );
  }
  const { pin } = getState().limit;
  return hashPin(given, pin.salt).then(
    (hash) => {
      const isRight = hash === pin.hash;
      watched.failures = isRight ? 0 : watched.failures + 1;
      if (watched.failures >= MAX_FAILURES) {
        watched.failures = 0;
        watched.blockedUntil = Date.now() + FAILURE_WAIT;
      }
      save();
      return isRight ? '' : 'PIN không đúng.';
    },
    (err) => {
      console.error('[whitelist] Could not check the PIN:', err);
      return 'TV này không kiểm tra được PIN. Hãy gia hạn bằng điện thoại.';
    }
  );
}

function giveMore(minutes) {
  watched.extra += minutes;
  save();
  update();
  showNotification(`Được xem thêm ${minutes} phút`);
}

/** Locks or unlocks the screen, as the time and the settings are now. */
export function update() {
  checkDay();
  const isOver = getAllowed() > 0 && getTimeLeft() === 0;
  if (isOver) {
    if (!isLocked() && document.body) {
      showLock({
        watched: Math.round(watched.used / 60000),
        checkPin: getState().limit.pin && checkPin,
        giveMore
      });
    }
    stopVideos();
  } else if (isLocked()) {
    hideLock();
    resumeVideos();
  }
  showTimeLeft(isOver ? 0 : Math.ceil(getTimeLeft() / 60000));
}

let last = Date.now();
let unsaved = 0;

function tick() {
  const now = Date.now();
  const step = Math.min(Math.max(0, now - last), MAX_STEP);
  last = now;

  if (getAllowed() && !isLocked() && getVideos().some(isPlaying)) {
    const before = getTimeLeft();
    watched.used += step;
    unsaved += step;
    const after = getTimeLeft();
    if (unsaved >= SAVE_EVERY || !after) {
      unsaved = 0;
      save();
    }
    if (before > WARN_AT && after <= WARN_AT) {
      showNotification('Còn 5 phút nữa là hết giờ xem', 10000);
    }
  }
  update();
}

update();
setInterval(tick, TICK);
// Later, as the page may have no body yet.
setTimeout(() => {
  if (getTimeLeft()) {
    showNotification(
      `Hôm nay còn xem được ${Math.ceil(getTimeLeft() / 60000)} phút`
    );
  }
}, TICK);

// Between two ticks, YouTube may start a video behind the lock.
document.addEventListener(
  'play',
  () => {
    if (isLocked()) stopVideos();
  },
  true
);
