/** Tests the built scripts in out/, in a stand-in for the browser. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const read = (name) =>
  fs.readFileSync(new URL(`../out/app/${name}`, import.meta.url), 'utf8');
const bundle = fs.readFileSync(
  new URL('../out/bundles/main.js', import.meta.url),
  'utf8'
);

const GOOD = `UC${'a'.repeat(22)}`;
const OTHER = `UC${'c'.repeat(22)}`;
const videoId = (n) => `v${n}`.padEnd(11, '0');

const tile = (n, channel) => ({
  tileRenderer: {
    onSelectCommand: { watchEndpoint: { videoId: videoId(n) } },
    metadata: {
      tileMetadataRenderer: {
        title: { simpleText: `Video ${n}` },
        lines: [
          {
            lineRenderer: {
              items: [
                { lineItemRenderer: { text: { runs: [{ text: channel }] } } }
              ]
            }
          }
        ]
      }
    }
  }
});
const shelf = (items) => ({
  shelfRenderer: { content: { horizontalListRenderer: { items } } }
});
const browsePage = (shelves) => ({
  contents: {
    tvBrowseRenderer: {
      content: {
        tvSurfaceContentRenderer: {
          content: { sectionListRenderer: { contents: shelves } }
        }
      }
    }
  }
});
const player = (channelId, author) => ({
  videoDetails: { videoId: videoId(1), channelId, author },
  playabilityStatus: { status: 'OK' },
  streamingData: { formats: [] }
});

const END = '/*whitelist end*/\n';

/** Runs a script as a page of the app would, and gives its window. */
function open(code, { mode, rows, limit, watched, launchParams } = {}) {
  const stored = {};
  if (mode) {
    stored['ytaf-whitelist'] = JSON.stringify({
      mode,
      limit,
      channels: [{ id: GOOD, name: 'Good Kids' }]
    });
  }
  if (rows) stored['ytaf-whitelist-rows'] = JSON.stringify(rows);
  if (watched) stored['ytaf-watch-time'] = JSON.stringify(watched);
  const storage = {
    getItem: (key) => stored[key] ?? null,
    setItem: (key, value) => (stored[key] = value),
    removeItem: (key) => delete stored[key]
  };
  const element = () => ({
    style: {},
    children: [],
    appendChild(child) {
      this.children.push(child);
    },
    removeChild() {},
    addEventListener() {},
    classList: { contains: () => false }
  });
  const context = vm.createContext({
    MutationObserver: class {
      observe() {}
      disconnect() {}
    },
    console: { info() {}, warn() {}, error() {}, log() {}, debug() {} },
    setTimeout: () => 0,
    clearTimeout() {},
    setInterval: () => 0,
    localStorage: storage,
    sessionStorage: storage,
    location: { hash: '#/', pathname: '/tv', search: '', href: '' },
    history: { replaceState() {} },
    performance: { getEntriesByType: () => [] },
    name: '',
    launchParams,
    addEventListener() {},
    document: {
      body: element(),
      createElement: element,
      createTextNode: element,
      querySelector: () => null,
      querySelectorAll: () => [],
      addEventListener() {}
    }
  });
  context.window = context;
  vm.runInContext(code, context);
  context.stored = stored;
  const getText = ({ textContent = '', children }) =>
    textContent + children.map(getText).join(' ');
  context.isLocked = () => /Hết giờ xem/.test(getText(context.document.body));
  /** What YouTube's code gets for a response. */
  context.receive = (response) => {
    context.text = JSON.stringify(response);
    return JSON.parse(
      vm.runInContext('JSON.stringify(JSON.parse(text))', context)
    );
  };
  return context;
}

const rows = {
  [GOOD]: {
    time: Date.now(),
    videos: [1, 2, 3].map((n) => ({
      id: videoId(n),
      title: `Video ${n}`,
      info: '',
      length: '',
      image: ''
    })),
    token: 'TOKEN'
  }
};

test('original mode changes nothing', () => {
  const page = open(bundle);
  const home = browsePage([shelf([tile(1, 'Other')])]);
  assert.deepEqual(page.receive(home), home);
  const video = player(OTHER, 'Other');
  assert.deepEqual(page.receive(video), video);
});

test('only listed channels play', () => {
  const page = open(bundle, { mode: 'whitelist' });
  assert.ok(page.receive(player(GOOD, 'Good Kids')).streamingData);
  // The name doesn't count when there is an ID.
  const refused = page.receive(player(OTHER, 'Good Kids'));
  assert.equal(refused.playabilityStatus.status, 'UNPLAYABLE');
  assert.equal(refused.streamingData, undefined);
});

test('the home page has the rows of the listed channels', () => {
  const page = open(bundle, { mode: 'whitelist', rows });
  const home = page.receive(browsePage([shelf([tile(9, 'Other')])]));
  const { contents } =
    home.contents.tvBrowseRenderer.content.tvSurfaceContentRenderer.content
      .sectionListRenderer;
  assert.equal(contents.length, 1);
  const list = contents[0].shelfRenderer.content.horizontalListRenderer;
  assert.equal(list.items.length, 3);
  assert.equal(
    list.continuations[0].nextContinuationData.continuation,
    'TOKEN'
  );
});

test('without rows yet, other channels are filtered out', () => {
  const page = open(bundle, { mode: 'whitelist' });
  const home = page.receive(
    browsePage([
      shelf([tile(1, 'Good Kids'), tile(2, 'Other')]),
      shelf([tile(3, 'Other')])
    ])
  );
  const { contents } =
    home.contents.tvBrowseRenderer.content.tvSurfaceContentRenderer.content
      .sectionListRenderer;
  assert.equal(contents.length, 1);
  assert.equal(
    contents[0].shelfRenderer.content.horizontalListRenderer.items.length,
    1
  );
});

test('search is empty and the menu has only Home', () => {
  const page = open(bundle, { mode: 'whitelist' });
  const search = page.receive({
    contents: {
      sectionListRenderer: { contents: [shelf([tile(1, 'Good Kids')])] }
    }
  });
  assert.deepEqual(search.contents.sectionListRenderer.contents, []);

  const entry = (browseId) => ({
    guideEntryRenderer: { navigationEndpoint: { browseEndpoint: { browseId } } }
  });
  const guide = page.receive({
    items: [
      {
        guideSectionRenderer: {
          items: [entry('FEtopics'), entry('FElibrary')]
        }
      }
    ]
  });
  assert.deepEqual(guide.items[0].guideSectionRenderer.items, [
    entry('FEtopics')
  ]);
});

test('a list sent by the setup app reaches YouTube', () => {
  const list = {
    mode: 'whitelist',
    channels: [{ id: GOOD, name: 'Good Kids' }],
    time: 5
  };
  const launchParams = JSON.stringify({ ytafWhitelist: list });
  const start = open(read('index.js'), { launchParams });
  assert.match(start.location.href, /^https:\/\/www\.youtube\.com\/tv\?/);
  assert.match(start.location.href, /#\/\?ytaf_whitelist=/);

  const page = open(bundle, { launchParams });
  assert.equal(JSON.parse(page.stored['ytaf-whitelist']).mode, 'whitelist');
});

test('without a list, YouTube AdFree opens YouTube itself', () => {
  const [own] = read('index.js').split(END);
  const start = open(`${own}\nif(!window.whitelistStarted){started=1}`);
  assert.ok(start.started);
  assert.match(open(read('index.js')).location.href, /youtube\.com\/tv/);
});

test('the whitelist holds when the script of YouTube AdFree fails', () => {
  const [own] = read('webOSUserScripts/userScript.js').split(END);
  const page = open(`${own}\ntry{throw 1}catch(e){}`, { mode: 'whitelist' });
  assert.equal(
    page.receive(player(OTHER, 'Other')).playabilityStatus.status,
    'UNPLAYABLE'
  );
});

test('the screen locks when the time of the day is up', () => {
  const now = new Date();
  const twoDigits = (number) => String(number).padStart(2, '0');
  const today = `${now.getFullYear()}-${twoDigits(now.getMonth() + 1)}-${twoDigits(now.getDate())}`;
  const isLocked = ({ limit, minutes, day = today, extra = 0 }) =>
    open(bundle, {
      mode: 'original',
      limit,
      watched: { day, used: minutes * 60000, extra }
    }).isLocked();
  const limit = { minutes: 30 };

  assert.equal(isLocked({ minutes: 500 }), false);
  assert.equal(isLocked({ limit, minutes: 29 }), false);
  assert.equal(isLocked({ limit, minutes: 30 }), true);
  assert.equal(isLocked({ limit, minutes: 30, day: '2020-01-01' }), false);
  assert.equal(isLocked({ limit, minutes: 30, extra: 10 }), false);

  const more = (day) => ({ ...limit, extra: { day, minutes: 10 } });
  assert.equal(isLocked({ limit: more(today), minutes: 30 }), false);
  assert.equal(isLocked({ limit: more('2020-01-01'), minutes: 30 }), true);
});
