const test = require('node:test');
const assert = require('node:assert/strict');
require('../app/src/main/assets/game.js');
const game = globalThis.LetterGame;

const targets = Array.from({ length: 7 }, (_, index) => ({
  id: `item-${index}`, name: `Item ${index}`, x: 0.1 * (index + 1), y: 0.2, radius: 0.04
}));
const changes = Array.from({ length: 5 }, (_, index) => ({
  id: `change-${index}`, name: `Change ${index}`, x: 0.12 * (index + 1), y: 0.6,
  polygon: [[0.12 * (index + 1) - 0.03, 0.58], [0.12 * (index + 1) + 0.03, 0.58], [0.12 * (index + 1), 0.62]]
}));
const content = { episodes: [
  { id: 'bedroom', targets },
  { id: 'flowers', targets },
  { id: 'courtyard', changes }
] };
const fallback = () => ({ episode: 0, screen: 'journal', found: [], complete: false });
const initial = () => (game.fresh || fallback)();
const open = (state) => (game.openEpisode || (() => state))(state);
const find = (state, item) => (game.findTarget || (() => state))(content, state, item.x, item.y, 1);
const all = (state, items) => items.reduce(find, state);

test('new game starts in the first journal, and opening enters its board', () => {
  const state = initial();
  assert.deepEqual(state, fallback());
  assert.equal(open(state).screen, 'board');
});

test('search offers four ordered names and replaces a found name immediately', () => {
  const state = open(initial());
  const visible = game.visibleTargets || (() => []);
  assert.deepEqual(visible(content, state).map(item => item.id), targets.slice(0, 4).map(item => item.id));
  assert.deepEqual(visible(content, find(state, targets[1])).map(item => item.id),
    [targets[0], targets[2], targets[3], targets[4]].map(item => item.id));
  assert.deepEqual(visible(content, all(state, targets.slice(0, 5))).map(item => item.id),
    targets.slice(5).map(item => item.id));
});

test('wrong, unavailable, repeated and out-of-art taps are free', () => {
  const state = open(initial());
  assert.equal(find(state, { x: 0.81, y: 0.81 }), state);
  assert.equal(find(state, targets[4]), state);
  assert.equal(find(state, { x: -0.02, y: 0.2 }), state);
  const found = find(state, targets[0]);
  assert.deepEqual(found.found, [targets[0].id]);
  assert.equal(find(found, targets[0]), found);
});

test('hints always point to a remaining eligible item and preserve partial progress', () => {
  const state = find(open(initial()), targets[0]);
  const hint = (game.hintTarget || (() => null))(content, state);
  assert.equal(hint?.id, targets[1].id);
  assert.deepEqual(state.found, [targets[0].id]);
});

test('all seven finds are required before the next journal unlocks', () => {
  const state = open(initial());
  const next = game.nextEpisode || (() => state);
  const partial = all(state, targets.slice(0, 6));
  assert.equal(next(content, partial), partial);
  const finished = find(partial, targets[6]);
  assert.equal(finished.screen, 'board');
  assert.deepEqual(next(content, finished), { episode: 1, screen: 'journal', found: [], complete: false });
});

test('both flowers and comparison gate the ending, and it survives reload', () => {
  const next = game.nextEpisode || ((_, state) => state);
  const afterBedroom = next(content, all(open(initial()), targets));
  const afterFlowers = next(content, all(open(afterBedroom), targets));
  assert.equal(afterFlowers.episode, 2);
  const compare = open(afterFlowers);
  const visible = game.visibleTargets || (() => []);
  assert.equal(visible(content, compare).length, 5);
  const partial = all(compare, [changes[4], changes[0], changes[2], changes[1]]);
  assert.equal(next(content, partial), partial);
  const ending = next(content, find(partial, changes[3]));
  assert.equal(ending.screen, 'epilogue');
  assert.equal(ending.complete, true);
  assert.deepEqual(game.restore(content, JSON.stringify(ending)), ending);
});

test('polygons and natural-pixel circles use normalized intrinsic coordinates', () => {
  const hit = game.hitTarget || (() => false);
  assert.equal(hit(changes[0], 0.12, 0.6, 1), true);
  assert.equal(hit(changes[0], 0.146, 0.609, 1), false);
  assert.equal(hit(targets[0], 0.1, 0.221, 1.8), true);
  assert.equal(hit(targets[0], 0.1, 0.226, 1.8), false);
});

test('shared zoom projects art points consistently across different board sizes', () => {
  const pose = { x: 0.62, y: 0.41, zoom: 2.4 };
  const rect = game.artRect || (() => ({ left: 0, top: 0, width: 0, height: 0 }));
  const toArt = game.toArt || (() => ({}));
  for (const [width, height] of [[420, 290], [372, 264]]) {
    const area = rect(width, height, 1500, 1738, pose);
    assert.equal(area.height, height * 2.4);
    const point = toArt(width / 2, height / 2, area);
    assert.ok(Math.abs(point.x - pose.x) < 1e-10);
    assert.ok(Math.abs(point.y - pose.y) < 1e-10);
  }
});

test('zoom keeps a chosen art point under the pointer and the reset fits the whole image', () => {
  const area = (game.artRect || (() => ({})))(330, 260, 1500, 1288, { x: 0.5, y: 0.5, zoom: 1 });
  assert.equal(area.height, 260);
  assert.ok(area.width < 330);
  const point = { x: 0.62, y: 0.39 };
  const screenX = area.left + point.x * area.width;
  const screenY = area.top + point.y * area.height;
  const pose = game.anchorPose(point, screenX, screenY, area, 2);
  const zoomed = game.artRect(330, 260, 1500, 1288, pose);
  const actual = game.toArt(screenX, screenY, zoomed);
  assert.ok(Math.abs(actual.x - point.x) < 1e-10);
  assert.ok(Math.abs(actual.y - point.y) < 1e-10);
});

test('a search board uses its full fitted picture from the safe left edge', () => {
  const pose = { x: 0.5, y: 0.5, zoom: 1 };
  const area = game.artRect(520, 350, 1500, 1848, pose, 0);
  assert.equal(area.left, 0);
  assert.equal(area.top, 0);
  assert.equal(area.height, 350);
  assert.ok(Math.abs(area.width / area.height - 1500 / 1848) < 1e-10);
  const point = { x: 0.6, y: 0.45 };
  const viewX = area.left + point.x * area.width;
  const viewY = area.top + point.y * area.height;
  const zoom = game.anchorPose(point, viewX, viewY, area, 2);
  const after = game.toArt(viewX, viewY, game.artRect(520, 350, 1500, 1848, zoom, 0));
  assert.ok(Math.abs(after.x - point.x) < 1e-10 && Math.abs(after.y - point.y) < 1e-10);
});

test('restore recovers partial valid saves and rejects corrupt or forged completion', () => {
  const restore = game.restore || (() => fallback());
  const state = find(open(initial()), targets[0]);
  assert.equal(state.found.length, 1);
  assert.deepEqual(restore(content, JSON.stringify(state)), state);
  for (const save of ['{', 'null', '{}', JSON.stringify({ ...state, episode: 999 }),
    JSON.stringify({ ...state, found: ['invalid'] }), JSON.stringify({ ...state, found: [...state.found, ...state.found] }),
    JSON.stringify({ ...state, screen: 'epilogue', complete: true })]) {
    assert.deepEqual(restore(content, save), fallback());
  }
});

test('restart writes the starting state in one update and discards prior progress', () => {
  const writes = [];
  const storage = { getItem: () => null, setItem: (key, value) => writes.push({ key, value }) };
  const session = (game.createSession || (() => ({})))(content, storage);
  assert.equal(typeof session.restart, 'function');
  session.update(find(open(session.state), targets[2]));
  assert.equal(writes.length, 1);
  session.restart();
  assert.equal(writes.length, 2);
  assert.equal(writes[0].key, writes[1].key);
  assert.deepEqual(JSON.parse(writes[1].value), { version: 2, ...fallback() });
});

test('a failed native commit leaves the last durable state active and can be retried', () => {
  const starting = open(initial());
  let durable = JSON.stringify(starting);
  let writable = false;
  const bridge = {
    load: () => durable,
    commit: (payload) => {
      if (!writable) return false;
      durable = payload;
      return true;
    }
  };
  assert.equal(typeof game.nativeStorage, 'function');
  const session = game.createSession(content, game.nativeStorage(bridge));
  const changed = find(session.state, targets[0]);
  assert.equal(session.update(changed), false);
  assert.deepEqual(session.state, starting);
  assert.deepEqual(JSON.parse(durable), starting);

  writable = true;
  assert.equal(session.update(changed), true);
  assert.deepEqual(session.state, changed);
  assert.deepEqual(game.createSession(content, game.nativeStorage(bridge)).state, changed);

  writable = false;
  assert.equal(session.restart(), false);
  assert.deepEqual(session.state, changed);
  assert.deepEqual(JSON.parse(durable), { version: 2, ...changed });
});

test('first commit and local browser storage failures are explicit', () => {
  const storage = {
    getItem: () => null,
    setItem: () => { throw new Error('Storage unavailable'); }
  };
  const session = game.createSession(content, storage);
  assert.equal(session.update(session.state), false);
  assert.equal(session.hasSave, false);
  assert.deepEqual(session.state, fallback());
});

test('legacy saves migrate only after a successful durable commit and cannot override native progress', () => {
  const legacyState = find(open(initial()), targets[0]);
  const existing = JSON.stringify(legacyState);
  let durable = null;
  let allowWrite = false;
  const bridge = {
    load: () => durable,
    commit: (payload) => {
      if (!allowWrite) return false;
      durable = payload;
      return true;
    }
  };
  const storage = game.nativeStorage(bridge, { getItem: () => existing });
  const pending = game.createSession(content, storage);
  assert.equal(pending.hasSave, true);
  assert.deepEqual(pending.state, legacyState);
  assert.equal(pending.update(pending.state), false);
  assert.equal(durable, null);
  allowWrite = true;
  assert.equal(pending.update(pending.state), true);
  const migrated = game.createSession(content, game.nativeStorage(bridge, { getItem: () => existing }));
  assert.deepEqual(migrated.state, legacyState);
  assert.equal(durable, JSON.stringify({ version: 2, ...legacyState }));
  assert.equal(migrated.update(find(migrated.state, targets[1])), true);
  assert.deepEqual(game.createSession(content, storage).state.found, [targets[0].id, targets[1].id]);
});

test('expanded campaign migrates old solved boards and the former epilogue without invented finds', () => {
  const expanded = {
    legacyTargetIds: [
      targets.slice(0, 5).map(item => item.id),
      targets.slice(0, 5).map(item => item.id),
      changes.slice(0, 3).map(item => item.id)
    ],
    episodes: [...content.episodes, { id: 'fourth', changes }]
  };
  for (const [episode, found] of expanded.legacyTargetIds.entries()) {
    const solved = { episode, screen: 'board', found, complete: false };
    assert.deepEqual(game.restore(expanded, JSON.stringify(solved)), { ...fallback(), episode: episode + 1 });
    assert.deepEqual(game.restore(expanded, JSON.stringify({ version: 2, ...solved })), solved);
    const partial = { ...solved, found: found.slice(0, -1) };
    assert.deepEqual(game.restore(expanded, JSON.stringify(partial)), partial);
  }
  const ending = { episode: 2, screen: 'epilogue', found: expanded.legacyTargetIds[2], complete: true };
  assert.deepEqual(game.restore(expanded, JSON.stringify(ending)), { ...fallback(), episode: 3 });
  assert.deepEqual(game.restore(expanded, JSON.stringify({ ...ending, found: ['forged'] })), fallback());
});

test('prop hits reject the concealed areas of search and comparison glyphs', () => {
  const prop = { kind: 'letter', occluders: [[[.2, .14], [.25, .14], [.25, .26], [.2, .26]]] };
  const target = { x: .2, y: .2, radius: .12 };
  assert.equal(game.hitTarget({ ...target, prop }, .23, .2, 1), false);
  assert.equal(game.hitTarget({ ...target, prop }, .18, .2, 1), true);
  assert.equal(game.hitTarget({ ...target, effect: { type: 'prop', prop } }, .23, .2, 1), false);
});
