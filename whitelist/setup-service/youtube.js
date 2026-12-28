/* eslint-disable -- ES5, runs on the TV as it is */
/**
 * Finds channels on YouTube. ES5 only, for Node.js 0.12.
 */
var dns = require('dns');
var fs = require('fs');
var https = require('https');
var path = require('path');

var HOST = 'www.youtube.com';
var CLIENT = {
  clientName: 'WEB',
  clientVersion: '2.20261203.03.00',
  hl: 'vi',
  gl: 'VN'
};
var ONLY_CHANNELS = 'EgIQAg==';
var USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36';
var CHANNEL_ID = /^UC[\w-]{22}$/;
var MAX_RESULTS = 15;
var TIMEOUT = 10000;

// The certificates that come with an old Node.js lack those of Google.
var certificates = fs
  .readFileSync(path.join(__dirname, 'google-ca.pem'), 'utf8')
  .match(/-----BEGIN[\s\S]+?END CERTIFICATE-----/g);

function sendRequest(request, callback) {
  var done = false;
  function finish(err, text) {
    if (done) return;
    done = true;
    clearTimeout(timer);
    callback(err, text);
  }
  var timer = setTimeout(function () {
    finish(new Error('YouTube did not answer in time'));
  }, TIMEOUT);

  // IPv4: many homes have IPv6 that leads nowhere, and Node.js does not retry.
  dns.lookup(HOST, 4, function (err, address) {
    if (err) {
      finish(err);
      return;
    }
    var body = request.body ? new Buffer(request.body, 'utf8') : null;
    var headers = {
      Host: HOST,
      'User-Agent': USER_AGENT,
      'Accept-Language': 'vi'
    };
    if (body) {
      headers['Content-Type'] = 'application/json';
      headers['Content-Length'] = body.length;
      headers.Origin = 'https://' + HOST;
    }
    var outgoing = https.request(
      {
        hostname: address,
        servername: HOST,
        port: 443,
        method: request.method,
        path: request.url.replace('https://' + HOST, ''),
        headers: headers,
        ca: certificates,
        agent: false
      },
      function (response) {
        var chunks = [];
        response.on('data', function (chunk) {
          chunks.push(chunk);
        });
        response.on('error', finish);
        response.on('end', function () {
          if (response.statusCode !== 200) {
            finish(new Error('HTTP ' + response.statusCode));
          } else {
            finish(null, Buffer.concat(chunks).toString('utf8'));
          }
        });
      }
    );
    outgoing.on('error', finish);
    outgoing.end(body);
  });
}

function textOf(text) {
  if (!text) return '';
  if (typeof text === 'string') return text;
  if (text.simpleText || text.content) return text.simpleText || text.content;
  return (text.runs || [])
    .map(function (run) {
      return run.text;
    })
    .join('');
}

/** Follows a path of keys; undefined when a part is missing. */
function get(node, keys) {
  return keys.split('.').reduce(function (value, key) {
    return value === undefined || value === null ? undefined : value[key];
  }, node);
}

function toChannel(id, name, thumbnails) {
  var channel = { id: id, name: name };
  var last = thumbnails && thumbnails[thumbnails.length - 1];
  if (last && last.url) channel.avatar = last.url.replace(/^\/\//, 'https://');
  return channel;
}

/** Collects every channel in a search response. */
function collectChannels(node, found, depth) {
  if (!node || typeof node !== 'object' || depth > 30) return found;

  var channel = node.channelRenderer;
  var lockup = node.lockupViewModel;
  if (channel && CHANNEL_ID.test(channel.channelId)) {
    found.push(
      toChannel(
        channel.channelId,
        textOf(channel.title),
        get(channel, 'thumbnail.thumbnails')
      )
    );
  } else if (lockup && CHANNEL_ID.test(lockup.contentId)) {
    found.push(
      toChannel(
        lockup.contentId,
        textOf(get(lockup, 'metadata.lockupMetadataViewModel.title'))
      )
    );
  } else {
    Object.keys(node).forEach(function (key) {
      collectChannels(node[key], found, depth + 1);
    });
  }
  return found;
}

/**
 * Finds channels by name, handle, ID, or the link of a channel or a video.
 * `fetchElsewhere` gets the requests that can't be made from here.
 */
exports.findChannels = function (query, fetchElsewhere, callback) {
  function load(request, next) {
    function parse(err, text) {
      if (err) {
        callback(err);
        return;
      }
      var data;
      try {
        data = JSON.parse(text);
      } catch (parseError) {
        callback(parseError);
        return;
      }
      next(data);
    }

    sendRequest(request, function (err, text) {
      if (!err) {
        parse(null, text);
        return;
      }
      console.error('Request failed, asking the app:', err);
      fetchElsewhere(request, parse);
    });
  }

  function post(endpoint, body, next) {
    body.context = { client: CLIENT };
    load(
      {
        method: 'POST',
        url:
          'https://' + HOST + '/youtubei/v1/' + endpoint + '?prettyPrint=false',
        body: JSON.stringify(body)
      },
      next
    );
  }

  function getChannel(id) {
    post('browse', { browseId: id }, function (page) {
      var meta = get(page, 'metadata.channelMetadataRenderer');
      callback(
        null,
        meta && meta.title
          ? [toChannel(id, meta.title, get(meta, 'avatar.thumbnails'))]
          : []
      );
    });
  }

  function resolveUrl(url) {
    post('navigation/resolve_url', { url: url }, function (answer) {
      var id = get(answer, 'endpoint.browseEndpoint.browseId');
      if (CHANNEL_ID.test(id)) getChannel(id);
      else callback(null, []);
    });
  }

  function getChannelOfVideo(videoId) {
    var url = 'https://' + HOST + '/watch?v=' + videoId;
    load(
      {
        method: 'GET',
        url:
          'https://' +
          HOST +
          '/oembed?format=json&url=' +
          encodeURIComponent(url)
      },
      function (video) {
        if (video.author_url) resolveUrl(video.author_url);
        else callback(null, []);
      }
    );
  }

  var text = query.trim();
  var id = /(?:^|\/channel\/)(UC[\w-]{22})(?![\w-])/.exec(text);
  if (id) {
    getChannel(id[1]);
  } else if (/^@\S+$/.test(text)) {
    resolveUrl('https://' + HOST + '/' + text);
  } else if (
    /^(?:https?:\/\/)?(?:[\w-]+\.)*(?:youtube\.com|youtu\.be)\//i.test(text)
  ) {
    var video =
      /(?:youtu\.be\/|[?&]v=|\/(?:shorts|live|embed)\/)([\w-]{11})/.exec(text);
    var channel = /\.com(\/(?:@|c\/|user\/)[^/?#\s]+)/i.exec(text);
    if (video) getChannelOfVideo(video[1]);
    else if (channel) resolveUrl('https://' + HOST + channel[1]);
    else callback(null, []);
  } else {
    post('search', { query: text, params: ONLY_CHANNELS }, function (page) {
      callback(null, collectChannels(page, [], 0).slice(0, MAX_RESULTS));
    });
  }
};
