/* eslint-disable -- ES5, runs on the TV as it is */
/**
 * Lets a phone on the same network edit the whitelist.
 *
 * The app opens a session (a Luna subscription) while its setup screen is
 * shown. Only during that time an HTTP server runs, and only a phone that has
 * the code shown on the TV gets answers. The app keeps the whitelist.
 *
 * Runs on the TV's own Node.js, 0.12 on webOS 3: ES5 only, no dependencies.
 */
var crypto = require('crypto');
var fs = require('fs');
var http = require('http');
var os = require('os');
var path = require('path');
var url = require('url');
var Service = require('webos-service');
var youtube = require('./youtube');

var FIRST_PORT = 8790;
var PORTS_TO_TRY = 10;
var MAX_BODY = 10000;
var MAX_CHANNELS = 200;
var MAX_FAILURES = 10;
var MAX_MINUTES = 1440;
var FETCH_TIMEOUT = 12000;
var CHANNEL_ID = /^UC[\w-]{22}$/;
var AVATAR_URL =
  /^https:\/\/[\w.-]+\.(?:ggpht|googleusercontent)\.com\/[^\s"'<>]+$/;

var service = new Service('vn.youtubewhitelist.setup.service');
var page = fs.readFileSync(path.join(__dirname, 'phone.html'));

/** The open session, or null. */
var session = null;

function HttpError(status, message) {
  this.status = status;
  this.message = message;
}

function toChannel(value) {
  if (!value || !CHANNEL_ID.test(value.id)) return null;
  var name = typeof value.name === 'string' ? value.name.trim() : '';
  if (!name) return null;
  var channel = { id: value.id, name: name.slice(0, 200) };
  if (AVATAR_URL.test(value.avatar)) channel.avatar = value.avatar;
  return channel;
}

function toChannels(list) {
  return Array.isArray(list)
    ? list.map(toChannel).filter(Boolean).slice(0, MAX_CHANNELS)
    : [];
}

function toMinutes(value) {
  var minutes = Number(value);
  return minutes >= 1 && minutes <= MAX_MINUTES ? Math.round(minutes) : 0;
}

function toState(value) {
  var state = {
    mode: value && value.mode === 'whitelist' ? 'whitelist' : 'original',
    channels: toChannels(value && value.channels)
  };
  var limit = value && value.limit;
  if (limit && toMinutes(limit.minutes)) {
    state.limit = { minutes: toMinutes(limit.minutes) };
    var extra = limit.extra;
    if (extra && typeof extra.day === 'string' && toMinutes(extra.minutes)) {
      state.limit.extra = {
        day: extra.day,
        minutes: toMinutes(extra.minutes)
      };
    }
  }
  var pin = value && value.pin;
  if (pin && typeof pin.salt === 'string' && typeof pin.hash === 'string') {
    state.pin = { salt: pin.salt, hash: pin.hash };
  }
  return state;
}

function randomCode() {
  var number = crypto.randomBytes(4).readUInt32BE(0) % 1000000;
  return ('00000' + number).slice(-6);
}

function hashPin(pin, salt) {
  return crypto.pbkdf2Sync(pin, salt, 10000, 32, 'sha256').toString('hex');
}

function getAddresses() {
  var found = [];
  try {
    var interfaces = os.networkInterfaces();
    Object.keys(interfaces).forEach(function (name) {
      interfaces[name].forEach(function (item) {
        if (item.family === 'IPv4' && !item.internal) found.push(item.address);
      });
    });
  } catch (err) {
    console.error('Could not read the addresses of the TV', err);
  }
  return found;
}

function sendEvent(name, data) {
  if (!session) return;
  var payload = data || {};
  payload.returnValue = true;
  payload.event = name;
  session.message.respond(payload);
}

function sendState() {
  sendEvent('state', { state: session.state });
}

function checkAccess(request) {
  if (session.failures >= MAX_FAILURES) {
    throw new HttpError(429, 'locked');
  }
  if (request.headers['x-code'] !== session.code) {
    session.failures++;
    throw new HttpError(401, 'code');
  }
  var pin = session.state.pin;
  if (!pin) return;
  var given = String(request.headers['x-pin'] || '');
  if (!given) throw new HttpError(403, 'pin');
  if (hashPin(given, pin.salt) !== pin.hash) {
    session.failures++;
    throw new HttpError(403, 'pin-wrong');
  }
}

/** Minutes given today on top of the daily ones. */
function getExtra() {
  var extra = session.state.limit && session.state.limit.extra;
  return extra && extra.day === session.today ? extra.minutes : 0;
}

function describeState() {
  return {
    minutes: session.state.limit ? session.state.limit.minutes : 0,
    extra: getExtra(),
    mode: session.state.mode,
    channels: session.state.channels,
    hasPin: !!session.state.pin
  };
}

var actions = {
  mode: function (body) {
    session.state.mode = body.mode === 'whitelist' ? 'whitelist' : 'original';
  },
  add: function (body) {
    var channel = toChannel(body);
    if (!channel) throw new HttpError(400, 'channel');
    var others = session.state.channels.filter(function (other) {
      return other.id !== channel.id;
    });
    if (others.length >= MAX_CHANNELS) throw new HttpError(400, 'full');
    session.state.channels = others.concat([channel]);
  },
  remove: function (body) {
    session.state.channels = session.state.channels.filter(function (other) {
      return other.id !== body.id;
    });
  },
  limit: function (body) {
    if (!body.minutes) {
      delete session.state.limit;
      return;
    }
    var minutes = toMinutes(body.minutes);
    if (!minutes) throw new HttpError(400, 'minutes');
    var limit = session.state.limit || (session.state.limit = {});
    limit.minutes = minutes;
  },
  extra: function (body) {
    var minutes = toMinutes(body.minutes);
    if (!minutes || !session.state.limit) throw new HttpError(400, 'minutes');
    session.state.limit.extra = {
      day: session.today,
      minutes: Math.min(getExtra() + minutes, MAX_MINUTES)
    };
  },
  open: function () {
    sendEvent('open');
  },
  pin: function (body) {
    if (!body.pin) {
      delete session.state.pin;
      return;
    }
    if (!/^\d{4,8}$/.test(body.pin)) throw new HttpError(400, 'pin-format');
    var salt = crypto.randomBytes(16).toString('hex');
    session.state.pin = { salt: salt, hash: hashPin(body.pin, salt) };
  }
};

function sendJson(response, status, data) {
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  response.end(JSON.stringify(data));
}

function sendError(response, err) {
  if (!(err instanceof HttpError)) console.error(err);
  sendJson(response, err.status || 500, {
    error: err instanceof HttpError ? err.message : 'internal'
  });
}

function readBody(request, callback) {
  var chunks = [];
  var size = 0;
  request.on('data', function (chunk) {
    size += chunk.length;
    if (size <= MAX_BODY) chunks.push(chunk);
  });
  request.on('end', function () {
    var body;
    try {
      if (size > MAX_BODY) throw new Error('too long');
      body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      if (!body || typeof body !== 'object') throw new Error('no object');
    } catch (err) {
      callback(new HttpError(400, 'body: ' + err.message));
      return;
    }
    callback(null, body);
  });
}

/** Has the app make a request that failed here; its browser may manage. */
function fetchInApp(request, callback) {
  if (!session) {
    callback(new Error('closed'));
    return;
  }
  var fetches = session.fetches;
  var id = String(++session.lastFetch);
  var timer = setTimeout(function () {
    finish(new Error('the app did not answer'));
  }, FETCH_TIMEOUT);

  function finish(err, text) {
    clearTimeout(timer);
    delete fetches[id];
    callback(err, text);
  }

  fetches[id] = finish;
  sendEvent('fetch', {
    id: id,
    method: request.method,
    url: request.url,
    body: request.body
  });
}

function search(query, response) {
  youtube.findChannels(query, fetchInApp, function (err, results) {
    if (err) {
      console.error('Search failed:', err);
      sendError(response, new HttpError(502, 'youtube'));
    } else {
      sendJson(response, 200, { results: toChannels(results) });
    }
  });
}

function handleApi(request, response, target) {
  if (!session) throw new HttpError(503, 'closed');
  checkAccess(request);

  if (request.method === 'GET' && target.pathname === '/api/state') {
    if (!session.connected) {
      session.connected = true;
      sendEvent('connected');
    }
    sendJson(response, 200, describeState());
    return;
  }

  if (request.method === 'GET' && target.pathname === '/api/search') {
    var query = String(target.query.q || '').trim();
    if (!query || query.length > 300) throw new HttpError(400, 'query');
    search(query, response);
    return;
  }

  var name = target.pathname.replace('/api/', '');
  if (
    request.method !== 'POST' ||
    !Object.prototype.hasOwnProperty.call(actions, name)
  ) {
    throw new HttpError(404, 'unknown');
  }

  readBody(request, function (err, body) {
    try {
      if (err) throw err;
      // The session may have ended while the body came in.
      if (!session) throw new HttpError(503, 'closed');
      actions[name](body);
      if (name !== 'open') sendState();
      sendJson(response, 200, describeState());
    } catch (error) {
      sendError(response, error);
    }
  });
}

function handleRequest(request, response) {
  try {
    var target = url.parse(request.url, true);
    if (target.pathname.indexOf('/api/') === 0) {
      handleApi(request, response, target);
    } else if (request.method === 'GET' && target.pathname === '/') {
      response.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        'Referrer-Policy': 'no-referrer',
        'X-Frame-Options': 'DENY'
      });
      response.end(page);
    } else {
      sendJson(response, 404, { error: 'unknown' });
    }
  } catch (err) {
    sendError(response, err);
  }
}

function listen(server, port, callback) {
  function onError(err) {
    if (err.code === 'EADDRINUSE' && port < FIRST_PORT + PORTS_TO_TRY) {
      listen(server, port + 1, callback);
    } else {
      callback(err);
    }
  }
  server.once('error', onError);
  server.listen(port, '0.0.0.0', function () {
    server.removeListener('error', onError);
    callback(null, port);
  });
}

function endSession(message) {
  if (!session) return;
  // A cancelled message is a new object with the token of the first one.
  if (message && message.uniqueToken !== session.message.uniqueToken) return;
  var ended = session;
  session = null;
  Object.keys(ended.fetches).forEach(function (id) {
    ended.fetches[id](new Error('closed'));
  });
  ended.sockets.forEach(function (socket) {
    // Lets a last answer out before the connection goes.
    socket.end();
    socket.unref();
  });
  try {
    ended.server.close();
  } catch (err) {
    console.info('The server was not listening:', err.message);
  }
}

function startSession(message) {
  endSession();

  var payload = message.payload || {};
  var server = http.createServer(handleRequest);
  var started = {
    message: message,
    server: server,
    sockets: [],
    code: randomCode(),
    failures: 0,
    connected: false,
    state: toState(payload.state),
    // The day on the TV: this process may have another time zone.
    today: String(payload.today),
    fetches: {},
    lastFetch: 0
  };
  session = started;

  server.on('connection', function (socket) {
    started.sockets.push(socket);
    socket.on('close', function () {
      started.sockets.splice(started.sockets.indexOf(socket), 1);
    });
  });

  listen(server, FIRST_PORT, function (err, port) {
    if (session !== started) {
      if (!err) server.close();
      return;
    }
    if (err) {
      message.respond({ returnValue: false, errorText: String(err) });
      endSession(message);
      return;
    }
    sendEvent('ready', {
      port: port,
      addresses: getAddresses(),
      code: started.code
    });
  });
}

var sessionMethod = service.register('session');
sessionMethod.on('request', startSession);
sessionMethod.on('cancel', endSession);

service.register('answer', function (message) {
  var payload = message.payload || {};
  var finish = session && session.fetches[payload.id];
  if (finish) {
    if (payload.error) finish(new Error(payload.error));
    else finish(null, String(payload.text));
  }
  message.respond({ returnValue: true });
});
