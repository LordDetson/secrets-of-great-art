const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const assets = path.join(__dirname, '../app/src/main/assets');
require(path.join(assets, 'gallery-content.js'));
require(path.join(assets, 'content.js'));
require(path.join(assets, 'content-en.js'));
const russian = globalThis.GAME_CONTENT;
const english = globalThis.GAME_CONTENT_EN;

function assertEnglish(value, label) {
  assert.equal(typeof value, 'string', label);
  assert.equal(value, value.trim(), label);
  assert.match(value, /[a-z]{2,}/i, label);
  assert.doesNotMatch(value, /\p{Script=Cyrillic}/u, label);
}

function assertEnglishParagraphs(values, originals, label) {
  assert.ok(Array.isArray(values), label);
  assert.equal(values.length, originals.length, label);
  for (const [index, value] of values.entries()) {
    const paragraph = `${label}, paragraph ${index + 1}`;
    assertEnglish(value, paragraph);
    assert.match(value, /(?:\b[a-z]+\b\W+){4}/i, paragraph);
    assert.match(value, /[.!?][”"]?$/, paragraph);
  }
}

test('English exhibition title, introduction and conclusion match the narrative structure', () => {
  assert.deepEqual(Object.keys(english).sort(), [
    'chapters', 'epilogue', 'instructions', 'intro', 'itemNames', 'scenes', 'subtitle', 'title'
  ]);
  assert.equal(english.title, 'Secrets of Great Art');
  assertEnglish(english.subtitle, 'subtitle');
  assertEnglishParagraphs(english.intro, russian.intro, 'introduction');
  assertEnglishParagraphs(english.epilogue, russian.epilogue, 'conclusion');
  assert.match(english.intro[0], /\bYulia\b/);
  assert.match(english.epilogue[0], /\bMaria Sokolova\b/);
  assert.ok(Array.isArray(english.chapters));
  assert.equal(english.chapters.length, russian.chapters.length);
  assert.equal(new Set(english.chapters).size, 10);
  for (const [index, chapter] of english.chapters.entries()) {
    assertEnglish(chapter, `chapter ${index + 1}`);
  }
});

test('all 100 scene IDs have distinct English titles and preserve all 103 journal paragraphs', () => {
  const sceneIds = russian.episodes.map(episode => episode.id);
  assert.deepEqual(Object.keys(english.scenes).sort(), sceneIds.sort());
  const titles = new Set();
  const paragraphs = new Set();
  for (const episode of russian.episodes) {
    const scene = english.scenes[episode.id];
    assert.deepEqual(Object.keys(scene).sort(), Object.hasOwn(scene, 'credit')
      ? ['credit', 'journal', 'title'] : ['journal', 'title'], episode.id);
    assertEnglish(scene.title, episode.id);
    assertEnglishParagraphs(scene.journal, episode.journal, episode.id);
    titles.add(scene.title);
    for (const paragraph of scene.journal) paragraphs.add(paragraph);
  }
  assert.equal(titles.size, 100);
  assert.equal(paragraphs.size, 103);
});

test('only the three starting scenes override the canonical artwork credits', () => {
  const overrides = Object.entries(english.scenes)
    .filter(([, scene]) => Object.hasOwn(scene, 'credit'));
  assert.deepEqual(Object.fromEntries(overrides.map(([id, scene]) => [id, scene.credit])), {
    bedroom: 'Pieter de Hooch · The Bedroom, 1658–1660 · National Gallery of Art, Washington · 1942.9.33',
    flowers: 'Jan Davidsz de Heem · Vase of Flowers, c. 1660 · National Gallery of Art, Washington · 1961.6.1',
    courtyard: 'Pieter de Hooch · A Dutch Courtyard, 1658–1660 · National Gallery of Art, Washington · 1937.1.56'
  });
});

test('English instructions and clues cover the exact Russian labels used in every puzzle', () => {
  const instructions = [...new Set(russian.episodes.map(episode => episode.instructions))];
  const items = russian.episodes.flatMap(episode => episode.targets || episode.changes);
  const names = [...new Set(items.map(item => item.name))];
  assert.equal(instructions.length, 4);
  assert.equal(items.length, 1000);
  assert.equal(names.length, 35);
  assert.deepEqual(Object.keys(english.instructions).sort(), instructions.sort());
  assert.deepEqual(Object.keys(english.itemNames).sort(), names.sort());
  for (const [original, value] of Object.entries(english.instructions)) assertEnglish(value, original);
  for (const [original, value] of Object.entries(english.itemNames)) assertEnglish(value, original);
  assert.notEqual(english.itemNames['Пёстрая бабочка'], english.itemNames['Рыжая бабочка']);
});

test('English clues preserve the ring type, what Yulia turns and where the stop is marked', () => {
  assert.equal(english.itemNames['Перстень'], 'Gemstone ring');
  assert.match(english.scenes['nga-53123'].journal[0], /^Yulia turns the armchair in the old drawing to compare/);
  assert.match(english.scenes['nga-46135'].journal[0], /^In the margin beside the seated figures, a small mark indicates a stop\./);
});
