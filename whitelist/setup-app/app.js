/* eslint-disable -- ES5, runs on the TV as it is */
/**
 * Shows how to connect a phone, keeps the whitelist, and hands it to the
 * YouTube app when that is opened from here.
 *
 * It is an app of its own because the YouTube app has to run in the `netcast`
 * mode of webOS, in which an app can't call any service.
 *
 * Runs unbundled from Chromium 38 (webOS 3) on: ES5 only.
 */
(function () {
  var YOUTUBE_APP = 'youtube.leanback.v4';
  var SERVICE = 'luna://vn.youtubewhitelist.setup.service/';
  var STORAGE_KEY = 'whitelist';
  var OK_KEY = 13;
  var BACK_KEY = 461;

  var content = document.getElementById('content');
  var state = loadState();
  var session = null;
  var connection = null;
  var connected = false;
  var problem = '';
  // Bridges must stay referenced, or their answers get lost.
  var bridges = [];

  function loadState() {
    try {
      var stored = JSON.parse(localStorage.getItem(STORAGE_KEY));
      if (stored && Array.isArray(stored.channels)) return stored;
    } catch (err) {
      console.warn('Could not read the stored list', err);
    }
    return { mode: 'original', channels: [] };
  }

  /** As getDay() in src/watch-time.js. */
  function getDay() {
    var date = new Date();
    function twoDigits(number) {
      return ('0' + number).slice(-2);
    }
    return [
      date.getFullYear(),
      twoDigits(date.getMonth() + 1),
      twoDigits(date.getDate())
    ].join('-');
  }

  function callLuna(uri, params, onAnswer, isSubscription) {
    var Bridge = window.PalmServiceBridge || window.WebOSServiceBridge;
    if (!Bridge) return null;
    var bridge = new Bridge();
    bridges.push(bridge);
    function release() {
      var index = bridges.indexOf(bridge);
      if (index !== -1) bridges.splice(index, 1);
    }
    bridge.onservicecallback = function (text) {
      if (!isSubscription) release();
      if (onAnswer) onAnswer(JSON.parse(text));
    };
    bridge.call(uri, JSON.stringify(params));
    return {
      cancel: function () {
        release();
        bridge.cancel();
      }
    };
  }

  function add(tag, text, className) {
    var elm = document.createElement(tag);
    elm.textContent = text;
    if (className) elm.className = className;
    content.appendChild(elm);
    return elm;
  }

  function addQrCode(text) {
    var code = window.qrcode(0, 'M');
    code.addData(text);
    code.make();
    var count = code.getModuleCount();
    var margin = 4;
    var scale = 12;
    var canvas = document.createElement('canvas');
    canvas.width = canvas.height = (count + 2 * margin) * scale;
    var context = canvas.getContext('2d');
    context.fillStyle = 'white';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.fillStyle = 'black';
    for (var row = 0; row < count; row++) {
      for (var col = 0; col < count; col++) {
        if (!code.isDark(row, col)) continue;
        context.fillRect(
          (col + margin) * scale,
          (row + margin) * scale,
          scale,
          scale
        );
      }
    }
    content.appendChild(canvas);
  }

  function render() {
    content.textContent = '';
    var hasList = state.mode === 'whitelist' && state.channels.length > 0;
    document.querySelector('h1').textContent = hasList
      ? 'Đã có ' + state.channels.length + ' kênh, bấm OK để xem'
      : 'Chọn kênh bằng điện thoại';
    if (problem) {
      add('p', problem);
    } else if (connection) {
      var address = 'http://' + connection.address + ':' + connection.port;
      addQrCode(address + '/#' + connection.code);
      if (hasList) {
        add('p', 'Chỉ quét lại khi muốn đổi kênh hoặc giờ xem.');
      } else {
        add('p', 'Dùng điện thoại chung Wi-Fi với TV để quét mã QR.');
      }
      add('p', 'Hoặc mở ' + address + ' rồi nhập mã:');
      add('p', connection.code, 'code');
      if (connected) add('p', 'Đã kết nối điện thoại.');
    } else {
      add('p', 'Đang chuẩn bị…');
    }
    add(
      'p',
      state.mode === 'whitelist'
        ? 'Chế độ: chỉ kênh được duyệt (' + state.channels.length + ' kênh)'
        : 'Chế độ: YouTube AdFree gốc'
    );
    if (state.limit) {
      add('p', 'Giờ xem: ' + state.limit.minutes + ' phút mỗi ngày');
    }
    add('button', 'Mở YouTube').onclick = openYouTube;
    add(
      'p',
      hasList
        ? 'Lần sau có thể mở thẳng YouTube AdFree, danh sách vẫn được giữ.'
        : 'Bấm OK trên remote để áp dụng và mở YouTube.',
      'dim'
    );
  }

  function fail(text) {
    problem = text;
    render();
  }

  /** The list for the YouTube app: only what it needs. */
  function openYouTube() {
    var whitelist = {
      // Tells a new list from one the YouTube app has already.
      time: Date.now(),
      mode: state.mode,
      channels: state.channels.map(function (channel) {
        return { id: channel.id, name: channel.name };
      })
    };
    if (state.limit) {
      whitelist.limit = {
        minutes: state.limit.minutes,
        extra: state.limit.extra,
        // Its hash, to give more time with the remote.
        pin: state.pin
      };
    }
    callLuna(
      'luna://com.webos.applicationManager/launch',
      { id: YOUTUBE_APP, params: { ytafWhitelist: whitelist } },
      function (answer) {
        if (answer.returnValue === false) {
          fail(
            'Không mở được YouTube AdFree Whitelist. Hãy cài hoặc cập nhật app đó trong Homebrew Channel. (' +
              (answer.errorText || answer.errorCode) +
              ')'
          );
        }
      }
    );
  }

  /** YouTube lookups the service could not make itself. */
  function fetchForService(message) {
    var xhr = new XMLHttpRequest();
    function answer(result) {
      result.id = message.id;
      callLuna(SERVICE + 'answer', result);
    }
    xhr.open(message.method, message.url);
    xhr.timeout = 10000;
    if (message.body) xhr.setRequestHeader('Content-Type', 'application/json');
    xhr.onload = function () {
      if (xhr.status === 200) answer({ text: xhr.responseText });
      else answer({ error: 'HTTP ' + xhr.status });
    };
    xhr.onerror = xhr.ontimeout = function () {
      answer({ error: 'no connection' });
    };
    xhr.send(message.body || null);
  }

  function handleEvent(message) {
    if (!session) return;
    if (message.event === 'ready') {
      if (message.addresses.length) {
        connection = {
          address: message.addresses[0],
          port: message.port,
          code: message.code
        };
        render();
      } else {
        fail('Không tìm thấy địa chỉ mạng của TV. Hãy kiểm tra Wi-Fi.');
      }
    } else if (message.event === 'connected') {
      connected = true;
      render();
    } else if (message.event === 'state') {
      state = message.state;
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
      render();
    } else if (message.event === 'fetch') {
      fetchForService(message);
    } else if (message.event === 'open') {
      openYouTube();
    } else {
      fail(
        'Không mở được dịch vụ thiết lập (' +
          (message.errorText || 'không rõ lỗi') +
          ').'
      );
    }
  }

  function start() {
    if (session) return;
    connection = null;
    connected = false;
    problem = '';
    session = callLuna(
      SERVICE + 'session',
      { subscribe: true, state: state, today: getDay() },
      handleEvent,
      true
    );
    if (session) render();
    else fail('TV này không cho ứng dụng gọi dịch vụ thiết lập.');
  }

  function stop() {
    if (session) session.cancel();
    session = null;
  }

  document.addEventListener('keydown', function (evt) {
    if (evt.keyCode === OK_KEY) {
      evt.preventDefault();
      openYouTube();
    } else if (evt.keyCode === BACK_KEY) {
      stop();
      window.close();
    }
  });

  // Phones can only connect while this screen is shown.
  document.addEventListener('visibilitychange', function () {
    if (document.hidden) stop();
    else start();
  });

  start();
})();
