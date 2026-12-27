/**
 * The setup screen of the whitelist. It only shows how to connect a phone:
 * changes are made there, so nobody can switch the mode with the remote.
 */
import './whitelist-setup.css';
import qrcode from 'qrcode-generator';
import { getRecentChannels, getState, setState } from './whitelist.js';
import { refreshHome } from './whitelist-home.js';
import { findChannels } from './youtube-lookup.js';

const SERVICE = 'luna://youtube.leanback.v4.service/';
const GREEN_KEYS = [404, 172];
const BACK_KEYS = [27, 461];
const MAX_WAIT_FOR_HOME = 10000;

/** Bridges must stay referenced, or their answers get lost. */
const bridges = new Set();

function callLuna(uri, params, onAnswer, isSubscription) {
  const bridge = new window.PalmServiceBridge();
  bridges.add(bridge);
  bridge.onservicecallback = (text) => {
    if (!isSubscription) bridges.delete(bridge);
    if (onAnswer) onAnswer(JSON.parse(text));
  };
  bridge.call(uri, JSON.stringify(params));
  return () => {
    bridges.delete(bridge);
    bridge.cancel();
  };
}

/** The address of the TV, from the system, if the service can't tell. */
function getTvAddress(callback) {
  callLuna('luna://com.palm.connectionmanager/getStatus', {}, (status) => {
    const link = [status.wired, status.wifi].find((item) => item?.ipAddress);
    callback(link?.ipAddress);
  });
}

const panel = document.createElement('div');
panel.className = 'ytaf-ui-container ytaf-setup';
panel.style.display = 'none';
panel.setAttribute('tabindex', '0');
document.body.appendChild(panel);

let cancelSession = null;
let stateBefore = '';
let connection = null;
let connected = false;

function addText(text, className) {
  const elm = document.createElement('p');
  elm.textContent = text;
  if (className) elm.className = className;
  panel.appendChild(elm);
}

function addQrCode(text) {
  const code = qrcode(0, 'M');
  code.addData(text);
  code.make();

  const count = code.getModuleCount();
  const margin = 4;
  const scale = 12;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = (count + 2 * margin) * scale;
  const context = canvas.getContext('2d');
  context.fillStyle = 'white';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = 'black';
  for (let row = 0; row < count; row++) {
    for (let col = 0; col < count; col++) {
      if (code.isDark(row, col)) {
        const x = (col + margin) * scale;
        const y = (row + margin) * scale;
        context.fillRect(x, y, scale, scale);
      }
    }
  }
  panel.appendChild(canvas);
}

function render(error) {
  while (panel.firstChild) panel.removeChild(panel.firstChild);

  const heading = document.createElement('h1');
  heading.textContent = 'Thiết lập bằng điện thoại';
  panel.appendChild(heading);

  if (error) {
    addText(error);
  } else if (connection) {
    const { address, port, code } = connection;
    addQrCode(`http://${address}:${port}/#${code}`);
    addText('Dùng điện thoại chung Wi-Fi với TV để quét mã QR.');
    addText(`Hoặc mở http://${address}:${port} rồi nhập mã:`);
    addText(code, 'ytaf-setup-code');
    if (connected) addText('Đã kết nối điện thoại.');
  } else {
    addText('Đang chuẩn bị…');
  }

  const { mode, channels } = getState();
  addText(
    mode === 'whitelist'
      ? `Chế độ hiện tại: chỉ kênh được duyệt (${channels.length} kênh)`
      : 'Chế độ hiện tại: YouTube AdFree gốc'
  );
  addText('Bấm Back khi xong. Ứng dụng sẽ tự tải lại.', 'ytaf-setup-small');
}

function answerSearch({ id, query }) {
  findChannels(query).then(
    (results) => callLuna(`${SERVICE}answer`, { id, results }),
    (err) => {
      console.warn('[whitelist] Search failed:', err);
      callLuna(`${SERVICE}answer`, { id, error: true });
    }
  );
}

function handleEvent(message) {
  // The screen may have been closed while the answer was on its way.
  if (!cancelSession) return;

  switch (message.event) {
    case 'ready': {
      const { port, code } = message;
      const connect = (address) => {
        if (!cancelSession) return;
        if (address) {
          connection = { address, port, code };
          render();
        } else {
          render('Không tìm thấy địa chỉ mạng của TV. Hãy kiểm tra Wi-Fi.');
        }
      };
      if (message.addresses.length) connect(message.addresses[0]);
      else getTvAddress(connect);
      break;
    }
    case 'connected':
      connected = true;
      render();
      break;
    case 'state':
      setState(message.state);
      render();
      break;
    case 'search':
      answerSearch(message);
      break;
    default:
      console.warn('[whitelist] The setup service failed:', message);
      render(
        `Không mở được dịch vụ thiết lập (${message.errorText || 'không rõ lỗi'}).`
      );
  }
}

function show() {
  window.ytaf_showOptionsPanel(false);
  panel.style.display = 'block';
  panel.focus();
  stateBefore = JSON.stringify(getState());
  connection = null;
  connected = false;

  if (typeof window.PalmServiceBridge !== 'function') {
    render('TV này không cho ứng dụng gọi dịch vụ thiết lập.');
    return;
  }
  render();
  cancelSession = callLuna(
    `${SERVICE}session`,
    { subscribe: true, state: getState(), recent: getRecentChannels() },
    handleEvent,
    true
  );
}

function reloadApp() {
  window.location.hash = '#/';
  window.location.reload();
}

function hide() {
  if (panel.style.display === 'none') return;
  if (cancelSession) cancelSession();
  cancelSession = null;

  if (JSON.stringify(getState()) === stateBefore) {
    panel.style.display = 'none';
    panel.blur();
    return;
  }

  while (panel.childNodes.length > 1) panel.removeChild(panel.lastChild);
  addText('Đang áp dụng…');
  if (getState().mode === 'whitelist') {
    // The home page is made of these, so have them ready.
    setTimeout(reloadApp, MAX_WAIT_FOR_HOME);
    refreshHome().then(reloadApp, reloadApp);
  } else {
    reloadApp();
  }
}

// On window, to come before the handlers of ui.js and YouTube.
window.addEventListener(
  'keydown',
  (evt) => {
    if (panel.style.display === 'none') return;
    if (BACK_KEYS.includes(evt.keyCode) || GREEN_KEYS.includes(evt.charCode)) {
      hide();
    }
    evt.preventDefault();
    evt.stopPropagation();
  },
  true
);

const openButton = document.createElement('button');
openButton.className = 'ytaf-setup-open';
openButton.textContent = 'Whitelist';
openButton.addEventListener('click', show);

const optionsPanel = document.querySelector(
  '.ytaf-ui-container:not(.ytaf-setup)'
);
optionsPanel.insertBefore(openButton, optionsPanel.children[1] || null);
