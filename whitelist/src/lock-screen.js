/* global window, document */
/** Covers YouTube when the time is up. A parent can give more with the PIN. */

const KEYS = [
  ['1', '2', '3'],
  ['4', '5', '6'],
  ['7', '8', '9'],
  ['Xoá', '0', 'OK']
];
const CHOICES = [
  [10, 15],
  [30, 60]
];
const MAX_DIGITS = 8;
// So that nobody else gets to choose after the parent has left.
const CHOICE_WAIT = 30000;

const LEFT = 37;
const UP = 38;
const RIGHT = 39;
const DOWN = 40;
const ENTER = 13;

const COVER =
  'position:fixed;top:0;right:0;bottom:0;left:0;z-index:2147483647;display:flex;align-items:center;justify-content:center;background:#121212;color:#fff;font-family:sans-serif;font-size:2vw;line-height:1.4';
const BUTTON =
  'display:inline-block;box-sizing:border-box;margin:0.4vw;padding:0.8vw 0;border-radius:0.6vw;text-align:center;font-size:2vw;cursor:pointer;';

let lock = null;

export function isLocked() {
  return !!lock;
}

function add(parent, text, css) {
  const elm = document.createElement('div');
  elm.textContent = text;
  elm.style.cssText = css;
  parent.appendChild(elm);
  return elm;
}

/** Shows a grid of buttons, for the arrows of the remote and its pointer. */
function showButtons(rows, width, toText, onPress) {
  const { panel } = lock;
  panel.textContent = '';
  lock.row = 0;
  lock.column = 0;
  lock.press = () => onPress(rows[lock.row][lock.column]);
  lock.buttons = rows.map((row, rowIndex) => {
    const line = add(panel, '', '');
    return row.map((value, column) => {
      const button = add(line, toText(value), `${BUTTON}width:${width}vw`);
      const select = () => {
        lock.row = rowIndex;
        lock.column = column;
        paint();
      };
      button.addEventListener('mouseover', select);
      button.addEventListener('click', () => {
        select();
        lock.press();
      });
      return button;
    });
  });
  paint();
}

function paint() {
  lock.buttons.forEach((row, rowIndex) => {
    row.forEach((button, column) => {
      const isSelected = rowIndex === lock.row && column === lock.column;
      button.style.background = isSelected ? '#fff' : '#333';
      button.style.color = isSelected ? '#121212' : '#fff';
    });
  });
}

function paintDigits() {
  lock.dots.textContent = lock.digits.replace(/./g, '●') || '–';
}

function askPin() {
  lock.digits = '';
  lock.isAsking = true;
  lock.prompt.textContent = 'Phụ huynh nhập PIN để cho xem thêm';
  paintDigits();
  showButtons(KEYS, 7, String, pressKey);
}

function askMinutes() {
  const current = lock;
  lock.isAsking = false;
  lock.prompt.textContent = 'Cho xem thêm bao lâu?';
  lock.dots.textContent = '';
  lock.message.textContent = '';
  showButtons(
    CHOICES,
    11,
    (minutes) => `${minutes} phút`,
    (minutes) => current.giveMore(minutes)
  );
  current.timer = setTimeout(() => {
    if (lock === current) askPin();
  }, CHOICE_WAIT);
}

function pressKey(key) {
  if (lock.isChecking) return;
  lock.message.textContent = '';
  if (key === 'OK') {
    if (!lock.digits) return;
    const current = lock;
    lock.isChecking = true;
    lock.checkPin(lock.digits).then((problem) => {
      // It may be gone by now, as with a new day.
      if (lock !== current) return;
      lock.isChecking = false;
      if (!problem) {
        askMinutes();
        return;
      }
      lock.message.textContent = problem;
      lock.digits = '';
      paintDigits();
    });
    return;
  }
  if (key === 'Xoá') lock.digits = lock.digits.slice(0, -1);
  else if (lock.digits.length < MAX_DIGITS) lock.digits += key;
  paintDigits();
}

function move(rows, columns) {
  const { buttons } = lock;
  lock.row = (lock.row + rows + buttons.length) % buttons.length;
  const { length } = buttons[lock.row];
  lock.column = (lock.column + columns + length) % length;
  paint();
}

function handleKey(keyCode) {
  if (!lock.buttons) return;
  if (keyCode === LEFT) move(0, -1);
  else if (keyCode === RIGHT) move(0, 1);
  else if (keyCode === UP) move(-1, 0);
  else if (keyCode === DOWN) move(1, 0);
  else if (keyCode === ENTER) lock.press();
  else if (lock.isAsking) {
    // The number keys, of the remote or of a keyboard's number pad.
    const digit = keyCode >= 96 ? keyCode - 96 : keyCode - 48;
    if (digit >= 0 && digit <= 9) pressKey(String(digit));
  }
}

/**
 * @param {{
 *   watched: number,
 *   checkPin?: (pin: string) => Promise<string>,
 *   giveMore: (minutes: number) => void
 * }} options without `checkPin`, more can only be given from a phone
 */
export function showLock({ watched, checkPin, giveMore }) {
  const cover = add(document.body, '', COVER);
  const text = add(cover, '', 'width:38vw;margin-right:6vw');
  add(text, 'Hết giờ xem hôm nay', 'font-size:3.6vw;font-weight:bold');
  add(
    text,
    `Hôm nay đã xem ${watched} phút. Mai xem tiếp nhé!`,
    'margin:1vw 0'
  );
  add(
    text,
    'Phụ huynh có thể cho xem thêm bằng điện thoại: mở app YouTube Whitelist trên TV rồi quét mã QR.',
    'margin-top:2vw;color:#b4b4b4;font-size:1.6vw'
  );
  add(
    text,
    'Bấm nút Home trên remote để thoát.',
    'margin-top:1vw;color:#b4b4b4;font-size:1.6vw'
  );
  lock = { cover, checkPin, giveMore };
  if (!checkPin) return;

  const side = add(cover, '', 'width:26vw;text-align:center');
  lock.prompt = add(side, '', '');
  lock.dots = add(side, '', 'height:3vw;letter-spacing:0.5vw');
  lock.panel = add(side, '', '');
  lock.message = add(side, '', 'height:6vw;margin-top:1vw;color:#ff9a92');
  askPin();
}

export function hideLock() {
  clearTimeout(lock.timer);
  document.body.removeChild(lock.cover);
  lock = null;
}

function onKey(evt) {
  if (!lock) return;
  evt.preventDefault();
  evt.stopImmediatePropagation();
  if (evt.type === 'keydown') handleKey(evt.keyCode);
}
['keydown', 'keypress', 'keyup'].forEach((type) => {
  window.addEventListener(type, onKey, true);
});
