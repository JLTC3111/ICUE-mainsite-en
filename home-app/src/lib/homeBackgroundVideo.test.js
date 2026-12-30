import assert from 'node:assert/strict';
import test from 'node:test';
import { FILE_SERVER } from '../../../shared/site-routes/fileServer.js';

let fixtureId = 0;

const loadedTo = end => ({ length: 1, start: () => 0, end: () => end });

async function createFixture(t, { play, readyState = 2 } = {}) {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] });
  t.mock.method(console, 'log', () => {});
  t.mock.method(console, 'warn', () => {});
  const idleTasks = new Map();
  const standbyVideos = [];
  let idleId = 0;

  class Video extends EventTarget {
    attributes = new Map();
    style = {};
    isConnected = true;
    paused = true;
    readyState = readyState;
    currentTime = 0;
    duration = 30;
    buffered = loadedTo(30);
    playCalls = 0;
    loads = 0;
    setAttribute(key, value) { this.attributes.set(key, String(value)); }
    getAttribute(key) { return this.attributes.get(key) ?? null; }
    removeAttribute(key) { this.attributes.delete(key); }
    get id() { return this.getAttribute('id') || ''; }
    set id(value) { this.setAttribute('id', value); }
    get src() { return this.getAttribute('src') || ''; }
    set src(value) { this.setAttribute('src', value); }
    get currentSrc() { return this.src; }
    querySelectorAll() { return []; }
    load() { this.loads += 1; }
    pause() { this.paused = true; }
    play() {
      this.playCalls += 1;
      if (play) return play(this);
      this.paused = false;
      return Promise.resolve();
    }
    after(el) { standbyVideos.push(el); }
    remove() { standbyVideos.splice(standbyVideos.indexOf(this), 1); }
  }

  const video = new Video();
  video.id = 'bgVideo';
  const document = Object.assign(new EventTarget(), {
    hidden: false,
    documentElement: new Video(),
    querySelector: () => ({}),
    getElementById: id => [video, ...standbyVideos].find(el => el.id === id) ?? null,
    createElement: () => new Video(),
  });
  let intersectionCallback;
  class IntersectionObserver {
    constructor(callback) { intersectionCallback = callback; }
    observe() {}
    disconnect() { intersectionCallback = null; }
  }
  const window = Object.assign(new EventTarget(), {
    matchMedia: () => ({ matches: false }),
    requestIdleCallback: callback => {
      idleTasks.set(++idleId, callback);
      return idleId;
    },
    cancelIdleCallback: id => idleTasks.delete(id),
  });
  const storage = () => {
    const values = new Map();
    return { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, String(value)) };
  };
  const globals = { IntersectionObserver, window, document, navigator: {}, localStorage: storage(), sessionStorage: storage() };
  const descriptors = Object.fromEntries(Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  for (const [key, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  }
  const { default: manager } = await import(`./homeBackgroundVideo.js?fixture=${++fixtureId}`);
  t.after(() => {
    manager.destroy();
    for (const [key, descriptor] of Object.entries(descriptors)) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  });
  const runIdleTasks = () => {
    const tasks = [...idleTasks.values()];
    idleTasks.clear();
    tasks.forEach(callback => callback());
  };
  return { manager, video, document, window, idleTasks, runIdleTasks, standbyVideos, intersect: visible => intersectionCallback?.([{ isIntersecting: visible }]) };
}

test('turning video off cancels queued preloads and resize work', async t => {
  const { manager, video, window, idleTasks, standbyVideos } = await createFixture(t);
  manager.init();
  assert.ok(video.src);
  video.dispatchEvent(new Event('playing'));
  assert.equal(idleTasks.size, 1);
  window.dispatchEvent(new Event('resize'));
  manager.setEnabled(false);
  for (const callback of idleTasks.values()) callback();
  t.mock.timers.tick(2000);
  assert.equal(video.src, '');
  assert.equal(idleTasks.size, 0);
  assert.equal(standbyVideos.length, 0);
  assert.equal(video.playCalls, 1);
});

test('a play rejection after leaving Home cannot access the detached video', async t => {
  let rejectPlay;
  const { manager, video } = await createFixture(t, {
    play: () => new Promise((resolve, reject) => { rejectPlay = reject; }),
  });
  manager.init();
  manager.destroy();
  rejectPlay(new Error('autoplay blocked'));
  await Promise.resolve();
  t.mock.timers.tick(2000);
  assert.equal(video.playCalls, 1);
  assert.equal(video.src, '');
});

test('a queued autoplay retry is cancelled when video is turned off', async t => {
  const { manager, video } = await createFixture(t, {
    play: () => Promise.reject(new Error('autoplay blocked')),
  });
  manager.init();
  await Promise.resolve();
  manager.setEnabled(false);
  t.mock.timers.tick(2000);
  assert.equal(video.playCalls, 1);
});

test('a rejected promise from a previous activation cannot retry the new video', async t => {
  let rejectPlay;
  const { manager, video } = await createFixture(t, {
    play: el => el.playCalls === 1
      ? new Promise((resolve, reject) => { rejectPlay = reject; })
      : Promise.resolve(),
  });
  manager.init();
  manager.init();
  rejectPlay(new Error('old autoplay blocked'));
  await Promise.resolve();
  t.mock.timers.tick(200);
  assert.equal(video.playCalls, 2);
});

test('loading completion and retry timers do not resume video in a hidden tab', async t => {
  const { manager, video, document } = await createFixture(t, { readyState: 0 });
  manager.init();
  document.hidden = true;
  video.dispatchEvent(new Event('canplay'));
  t.mock.timers.tick(1500);
  assert.equal(video.playCalls, 0);
  document.hidden = false;
  document.dispatchEvent(new Event('visibilitychange'));
  assert.equal(video.playCalls, 1);
});

test('leaving Home removes pending media event listeners', async t => {
  const { manager, video } = await createFixture(t, { readyState: 0 });
  manager.init();
  manager.destroy();
  video.dispatchEvent(new Event('loadedmetadata'));
  video.dispatchEvent(new Event('canplay'));
  t.mock.timers.tick(2000);
  assert.equal(video.playCalls, 0);
});

test('reconnect reloads failed home video and preserves playback position', async t => {
  const { manager, video, window, document } = await createFixture(t);
  manager.init(); video.currentTime = 12; video.dispatchEvent(new Event('stalled'));
  document.hidden = true; document.dispatchEvent(new Event('visibilitychange'));
  const before = video.loads; window.dispatchEvent(new Event('online')); assert.equal(video.loads, before);
  document.hidden = false; document.dispatchEvent(new Event('visibilitychange')); assert.equal(video.loads, before + 1);
  video.currentTime = 0; video.dispatchEvent(new Event('loadedmetadata')); assert.equal(video.currentTime, 12);
});
test('reconnect respects the home video toggle and removes its recovery listeners', async t => {
  const { manager, video, window } = await createFixture(t);
  manager.init(); video.dispatchEvent(new Event('stalled')); manager.setEnabled(false);
  const before = video.loads; window.dispatchEvent(new Event('online')); assert.equal(video.loads, before); assert.equal(video.src, '');
});

test('reconnect defers failed offscreen video until the hero becomes visible', async t => {
  const { manager, video, window, intersect } = await createFixture(t);
  manager.init(); video.currentTime = 9;
  video.dispatchEvent(new Event('stalled')); intersect(false);
  const before = video.loads; const plays = video.playCalls;
  window.dispatchEvent(new Event('online'));
  assert.equal(video.loads, before); assert.equal(video.playCalls, plays);
  intersect(true); assert.equal(video.loads, before + 1);
  video.currentTime = 0; video.dispatchEvent(new Event('loadedmetadata'));
  assert.equal(video.currentTime, 9);
});

test('offscreen autoplay retries and idle preloads cannot restart the hero', async t => {
  const { manager, video, idleTasks, standbyVideos, intersect } = await createFixture(t, {
    play: () => Promise.reject(new Error('interrupted')),
  });
  manager.init(); await Promise.resolve();
  video.dispatchEvent(new Event('playing')); intersect(false);
  for (const callback of idleTasks.values()) callback();
  t.mock.timers.tick(2000);
  assert.equal(video.playCalls, 1); assert.equal(standbyVideos.length, 0);
});

test('restoring from back-forward cache recovers failed media without changing the playlist', async t => {
  const { manager, video, window } = await createFixture(t);
  manager.init(); const src = video.src; const before = video.loads;
  video.dispatchEvent(new Event('stalled'));
  window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }));
  assert.equal(video.loads, before + 1); assert.equal(video.src, src);
});

test('re-enabling the same playlist item restores its source', async t => {
  const { manager, video } = await createFixture(t);
  sessionStorage.setItem('home_bg_video_index', '0'); manager.init(); const src = video.src;
  manager.setEnabled(false); sessionStorage.setItem('home_bg_video_index', '0');
  manager.setEnabled(true); assert.equal(video.src, src); assert.ok(video.src);
});

test('recovery and resize respect reduced motion and data saver', async t => {
  const { manager, video, window } = await createFixture(t);
  manager.init(); const loads = video.loads; const plays = video.playCalls;
  window.matchMedia = query => ({ matches: query === '(prefers-reduced-motion: reduce)' });
  window.dispatchEvent(new Event('online')); window.dispatchEvent(new Event('resize')); t.mock.timers.tick(300);
  assert.equal(video.loads, loads); assert.equal(video.playCalls, plays);
  window.matchMedia = () => ({ matches: false }); navigator.connection = { saveData: true };
  window.dispatchEvent(new Event('online')); assert.equal(video.playCalls, plays);
});

test('mobile landscape uses the existing English mobile video assets', async t => {
  const { manager, video, window } = await createFixture(t);
  window.matchMedia = query => ({ matches: query.includes('(pointer: coarse)') });
  manager.init(); assert.match(video.src, /\/en\/bgVideos\/home_bg_[1-4]_mobile\.mp4(#t=[\d.]+)?$/);
});

// Starts on the first clip with the second one already loaded behind it.
async function createPreloadedFixture(t, options) {
  const fixture = await createFixture(t, options);
  sessionStorage.setItem('home_bg_video_index', '3');
  fixture.manager.init();
  fixture.video.dispatchEvent(new Event('playing'));
  fixture.runIdleTasks();
  const [standby] = fixture.standbyVideos;
  const reachEnd = () => {
    fixture.video.currentTime = 29.2;
    fixture.video.dispatchEvent(new Event('timeupdate'));
  };
  const moveStandby = () => {
    standby.currentTime += 0.04;
    standby.dispatchEvent(new Event('timeupdate'));
  };
  return { ...fixture, standby, reachEnd, moveStandby, current: () => fixture.document.getElementById('bgVideo') };
}

test('the next clip loads behind the current one, once the current one has loaded', async t => {
  const { manager, video, idleTasks, runIdleTasks, standbyVideos } = await createFixture(t);
  sessionStorage.setItem('home_bg_video_index', '3');
  video.buffered = loadedTo(12);
  manager.init();
  video.dispatchEvent(new Event('playing'));
  assert.equal(idleTasks.size, 0);
  video.buffered = loadedTo(30);
  video.dispatchEvent(new Event('timeupdate'));
  runIdleTasks();
  const [standby] = standbyVideos;
  assert.equal(standby.src, `${FILE_SERVER}/bgVideos/home_bg_2_720.mp4`);
  assert.equal(standby.preload, 'auto');
  assert.equal(standby.getAttribute('autoplay'), null);
  assert.equal(standby.style.zIndex, '0');
  assert.equal(standby.playCalls, 0);
});

test('the current clip keeps playing until the next one moves, then the players swap', async t => {
  const { video, standby, reachEnd, moveStandby, runIdleTasks, current } = await createPreloadedFixture(t);
  const loads = video.loads;
  reachEnd();
  assert.equal(standby.playCalls, 1);
  standby.dispatchEvent(new Event('playing'));
  standby.dispatchEvent(new Event('timeupdate'));
  assert.equal(current(), video);
  assert.equal(video.paused, false);
  moveStandby();
  assert.equal(current(), standby);
  assert.equal(standby.style.zIndex, '');
  assert.equal(video.style.zIndex, '0');
  assert.equal(video.loads, loads);
  assert.equal(sessionStorage.getItem('home_bg_video_index'), '1');
  moveStandby(); runIdleTasks();
  assert.match(video.src, /home_bg_3_720\.mp4/);
  assert.equal(video.getAttribute('autoplay'), null);
});

test('a clip that has not loaded by the end is started without blanking the current one', async t => {
  const { manager, video, standbyVideos } = await createFixture(t);
  sessionStorage.setItem('home_bg_video_index', '3');
  video.buffered = loadedTo(29.3);
  manager.init(); video.currentTime = 29.2;
  const loads = video.loads;
  video.dispatchEvent(new Event('timeupdate'));
  assert.equal(standbyVideos[0].src, `${FILE_SERVER}/bgVideos/home_bg_2_720.mp4`);
  assert.equal(standbyVideos[0].playCalls, 1);
  assert.equal(video.loads, loads);
});

for (const [name, leave, comeBack] of [
  ['hiding the tab', f => { f.document.hidden = true; f.document.dispatchEvent(new Event('visibilitychange')); },
    f => { f.document.hidden = false; f.document.dispatchEvent(new Event('visibilitychange')); }],
  ['scrolling past the hero', f => f.intersect(false), f => f.intersect(true)],
]) {
  test(`${name} during a switch stops both clips, and coming back finishes it`, async t => {
    const f = await createPreloadedFixture(t);
    f.reachEnd(); leave(f);
    assert.equal(f.video.paused, true); assert.equal(f.standby.paused, true);
    f.moveStandby(); t.mock.timers.tick(6000);
    assert.equal(f.current(), f.video); assert.equal(f.standby.playCalls, 1);
    comeBack(f);
    assert.equal(f.video.paused, false);
    f.reachEnd(); f.moveStandby();
    assert.equal(f.current(), f.standby);
  });
}

test('turning video off during a switch removes the second player', async t => {
  const { manager, video, standby, standbyVideos, reachEnd, moveStandby, current } = await createPreloadedFixture(t);
  reachEnd(); manager.setEnabled(false);
  moveStandby(); t.mock.timers.tick(6000);
  assert.equal(standbyVideos.length, 0);
  assert.equal(standby.src, ''); assert.equal(standby.paused, true);
  assert.equal(current(), video); assert.equal(video.src, '');
});

test('a next clip that fails to preload is loaded in the current player without retry loops', async t => {
  const { video, standby, reachEnd, idleTasks, current } = await createPreloadedFixture(t);
  standby.dispatchEvent(new Event('error'));
  video.dispatchEvent(new Event('timeupdate'));
  assert.equal(idleTasks.size, 0);
  reachEnd();
  assert.equal(current(), video);
  assert.equal(video.src, `${FILE_SERVER}/bgVideos/home_bg_2_720.mp4`);
  assert.equal(standby.playCalls, 0);
});

test('a next clip that never starts still takes over after five seconds', async t => {
  const { standby, reachEnd, current, video } = await createPreloadedFixture(t);
  reachEnd(); t.mock.timers.tick(4999);
  assert.equal(current(), video);
  t.mock.timers.tick(1);
  assert.equal(current(), standby);
});

test('changing to the phone layout drops the preloaded desktop clip', async t => {
  const { window, video, standby, runIdleTasks } = await createPreloadedFixture(t);
  window.matchMedia = query => ({ matches: query.includes('(max-width: 768px)') });
  window.dispatchEvent(new Event('resize')); t.mock.timers.tick(300);
  assert.equal(video.src, `${FILE_SERVER}/en/bgVideos/home_bg_1_mobile.mp4`);
  assert.equal(standby.src, '');
  video.dispatchEvent(new Event('playing')); runIdleTasks();
  assert.equal(standby.src, `${FILE_SERVER}/en/bgVideos/home_bg_2_mobile.mp4`);
});
