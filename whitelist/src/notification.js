/* global document */
const SHOWN_FOR = 4000;

/** Shows a text in the corner for a moment. */
export function showNotification(text, duration = SHOWN_FOR) {
  const elm = document.createElement('div');
  elm.textContent = text;
  elm.style.cssText =
    'position:fixed;right:20px;bottom:20px;z-index:1300;padding:20px 28px;border-radius:10px;background:rgba(0,0,0,0.85);color:#fff;font-size:24px';
  document.body.appendChild(elm);
  setTimeout(() => document.body.removeChild(elm), duration);
}
