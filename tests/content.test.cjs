const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const assets = path.join(__dirname, '../app/src/main/assets');
require(path.join(assets, 'game.js'));
require(path.join(assets, 'props.js'));
const expansion = path.join(assets, 'gallery-content.js');
if (fs.existsSync(expansion)) require(expansion);
require(path.join(assets, 'content.js'));
const game = globalThis.LetterGame;
const content = globalThis.GAME_CONTENT;
const inArt = value => value >= 0 && value <= 1;
const pointsInArt = points => points.length >= 3 && points.every(point => point.length === 2 && point.every(inArt));

function jpegAspect(bytes) {
  for (let offset = 2; offset + 8 < bytes.length;) {
    assert.equal(bytes[offset], 0xff);
    const marker = bytes[offset + 1];
    if ([0xc0, 0xc1, 0xc2].includes(marker)) {
      return bytes.readUInt16BE(offset + 5) / bytes.readUInt16BE(offset + 7);
    }
    offset += 2 + bytes.readUInt16BE(offset + 2);
  }
  throw new Error('JPEG dimensions are missing.');
}

test('shipped chapters have artwork, credits and unique eligible points in the source artwork', () => {
  assert.equal(content.episodes.length, 100);
  assert.equal(content.chapters.length, 10);
  assert.equal(content.music.length, 10);
  assert.deepEqual(content.episodes.slice(0, 3).map(chapter => chapter.id), ['bedroom', 'flowers', 'courtyard']);
  assert.deepEqual(content.episodes.map(chapter => Boolean(chapter.changes)),
    Array.from({ length: 100 }, (_, index) => index < 96 ? index % 3 === 2 : index === 99));
  assert.equal(new Set(content.episodes.map(chapter => chapter.id)).size, 100);
  assert.equal(new Set(content.episodes.map(chapter => chapter.workId)).size, 100);
  assert.deepEqual(content.legacyTargetIds, [
    ['frame', 'table-jug', 'ball', 'letter', 'lion', 'key', 'pot'],
    ['butterfly', 'rose', 'snail', 'wheat', 'peas', 'berries', 'wing'],
    ['tower', 'shutter', 'coat', 'brick', 'apron']
  ]);
  for (const [index, track] of content.music.entries()) {
    assert.equal(track.asset, `audio/music/${String(index + 1).padStart(2, '0')}.ogg`);
    assert.equal(track.artist, 'Scott Buckley');
    assert.equal(new URL(track.source).hostname, 'www.scottbuckley.com.au');
    assert.equal(fs.readFileSync(path.join(assets, track.asset)).toString('ascii', 0, 4), 'OggS');
  }
  for (const chapter of content.episodes) {
    assert.ok(chapter.credit.length && chapter.journal.length && chapter.source && chapter.workId);
    assert.equal(new URL(chapter.source).hostname, 'www.nga.gov');
    const sourcePath = new URL(chapter.source).pathname;
    const sourceId = /^\/artworks\/(\d+)(?:-|$)/.exec(sourcePath)?.[1]
      || /^\/collection\/art-object-page\.(\d+)\.html$/.exec(sourcePath)?.[1];
    assert.equal(sourceId, String(chapter.workId), chapter.id);
    assert.match(chapter.image, /^art\/(?:bedroom|courtyard|flowers|nga-\d+)\.jpg$/);
    const bytes = fs.readFileSync(path.join(assets, chapter.image));
    assert.deepEqual([...bytes.subarray(0, 3)], [0xff, 0xd8, 0xff], chapter.image);
    const targets = chapter.targets || chapter.changes;
    assert.ok(targets.length >= 10, chapter.id);
    assert.equal(new Set(targets.map(item => item.id)).size, targets.length);
    for (const item of targets) {
      assert.ok(item.name.length && inArt(item.x) && inArt(item.y) && (item.radius > 0 || item.polygon), item.id);
      if (item.polygon) assert.ok(pointsInArt(item.polygon), item.id);
      if (chapter.changes) {
        assert.ok(['color', 'clone', 'prop'].includes(item.effect?.type), item.id);
        if (item.effect.type === 'clone') assert.ok(inArt(item.effect.sourceX) && inArt(item.effect.sourceY), item.id);
        if (item.effect.type === 'color') assert.ok(/^#[0-9a-f]{6}$/i.test(item.effect.color) && inArt(item.effect.alpha), item.id);
      }
      const prop = item.prop || item.effect?.prop;
      if (prop) {
        assert.ok(LetterProps.kinds.includes(prop.kind), item.id);
        assert.ok(prop.anchor.length === 2 && prop.anchor.every(inArt) && prop.width > 0 && prop.width <= .2, item.id);
        assert.ok(Number.isFinite(prop.rotation) && /^#[0-9a-f]{6}$/i.test(prop.tint), item.id);
        assert.ok(prop.occluders.length && prop.occluders.every(pointsInArt), item.id);
      }
    }
  }
});

test('all shipped target centers can be found after reopening a session between every action', () => {
  let save = null;
  const storage = {
    getItem: () => save,
    setItem: (_, value) => {
      assert.ok(value.length < 4096);
      assert.equal(JSON.parse(value).version, 2);
      save = value;
    }
  };
  const resume = () => game.createSession(content, storage);
  for (const [index, chapter] of content.episodes.entries()) {
    const aspect = jpegAspect(fs.readFileSync(path.join(assets, chapter.image)));
    const session = resume();
    assert.equal(session.state.screen, 'journal');
    assert.equal(session.state.episode, index);
    session.update(game.openEpisode(session.state));
    for (const target of chapter.targets || chapter.changes) {
      const current = resume();
      current.update(game.findTarget(content, current.state, target.x, target.y, aspect));
      assert.equal(current.state.found.at(-1), target.id);
    }
    const finished = resume();
    assert.ok(game.isFinished(content, finished.state));
    finished.update(game.nextEpisode(content, finished.state));
  }
  assert.ok(resume().state.complete);
  assert.equal(resume().state.screen, 'epilogue');
});

test('the journal names Yulia and search clues identify content without sharing its coordinates', () => {
  const prose = [content.intro, content.epilogue, ...content.episodes.map(chapter => chapter.journal)].flat().join(' ');
  assert.match(prose, /Юля/);
  assert.doesNotMatch(prose, /Вер[аыоуе]/);
  const searchNames = content.episodes.flatMap(chapter => (chapter.targets || []).map(item => item.name));
  assert.doesNotMatch(searchNames.join(' '), /\b(?:left|right)\b|слева|справа|вверху|внизу|над дверью|на столе|на полу|на стуле/);
  assert.deepEqual(searchNames.filter(name => /бабочка/.test(name)), ['Пёстрая бабочка', 'Рыжая бабочка']);
});

test('the bedroom key cannot award another item while it is unlisted', () => {
  const bedroom = content.episodes[0];
  const aspect = jpegAspect(fs.readFileSync(path.join(assets, bedroom.image)));
  const key = bedroom.targets.find(item => item.id === 'key');
  const frame = bedroom.targets.find(item => item.id === 'frame');
  const opening = game.openEpisode(game.fresh());
  const afterFrame = game.findTarget(content, opening, frame.x, frame.y, aspect);
  assert.deepEqual(afterFrame.found, ['frame']);
  for (const state of [opening, afterFrame]) {
    assert.ok(!game.visibleTargets(content, state).some(item => item.id === 'key'));
    assert.equal(game.findTarget(content, state, key.x, key.y, aspect), state);
  }
});
