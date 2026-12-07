const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const app = fs.readFileSync(require.resolve('../app/src/main/assets/app.js'), 'utf8');
const path = require('node:path');

function renderHome(hasSave, {
  locale = 'ru-RU', nativeLocale, preferences = new Map(), episode = 0, rejectLanguage = false, screen = 'epilogue'
} = {}) {
  const document = { addEventListener() {}, documentElement: {} };
  class Element {
    children = [];
    attributes = {};
    events = {};
    dataset = {};
    classList = { toggle() {} };

    constructor(tag) { this.tag = tag; }
    setAttribute(name, value) { this.attributes[name] = value; }
    addEventListener(name, handler) { this.events[name] = handler; }
    focus() { document.activeElement = this; }
    click() { this.events.click(); }
    append(...children) { this.children.push(...children); }
    replaceChildren(...children) { this.children = children; }
    remove() { root.children.splice(root.children.indexOf(this), 1); }
    descendants() { return this.children.flatMap(child => [child, ...child.descendants()]); }
    querySelectorAll(selector) {
      return this.descendants().filter(node => selector.includes('button') && node.tag === 'button' && !node.disabled
        || selector.includes('a[href]') && node.tag === 'a' && node.attributes.href
        || selector.includes('select') && node.tag === 'select');
    }
    querySelector(selector) { return this.querySelectorAll(selector)[0]; }
  }
  const root = new Element('main');
  document.createElement = tag => new Element(tag);
  document.getElementById = () => root;
  let state = { episode, screen, found: [] };
  const bridge = nativeLocale === undefined ? undefined : {
    deviceLanguage: () => nativeLocale,
    load: () => preferences.get('language') ?? null,
    commit(language) {
      if (rejectLanguage) return false;
      preferences.set('language', language);
      return true;
    }
  };
  const audio = { music: false, effects: true };
  const items = [{ id: 'key', name: 'Ключ' }];
  const episodes = Array.from({ length: 100 }, (_, i) => ({ id: 'scene-' + i, credit: 'Artwork credit' }));
  Object.assign(episodes[0], { targets: items, instructions: 'Найдите ключ' });
  Object.assign(episodes[1], { changes: items, instructions: 'Найдите отличие' });
  let simulateFind;
  let simulateImageError;
  let progressWrites = 0;
  const context = vm.createContext({
    document, HTMLElement: Element, setInterval() {}, clearInterval,
    navigator: { languages: [locale, 'ru-RU'], language: locale },
    window: {
      matchMedia: () => ({ matches: true }), addEventListener() {},
      localStorage: {
        getItem: key => preferences.get(key) ?? null,
        setItem: (key, value) => preferences.set(key, value)
      }
    },
    LetterLanguage: bridge,
    GAME_CONTENT: {
      title: 'Секреты великого искусства', chapters: ['Русская глава'],
      episodes
    },
    GAME_CONTENT_EN: {
      title: 'Secrets of Great Art', chapters: ['English chapter'],
      scenes: {
        'scene-0': { title: 'English journal title', journal: ['English prose'], credit: 'English art' },
        'scene-1': { title: 'English comparison title' }
      },
      instructions: { 'Найдите ключ': 'Find the key', 'Найдите отличие': 'Find the difference' },
      itemNames: { 'Ключ': 'Key' }
    },
    LetterGame: {
      createSession: () => ({
        hasSave,
        get state() { return state; },
        update(next) { state = next; progressWrites++; return true; }
      }),
      openEpisode: previous => ({ ...previous, screen: 'board' }),
      isFinished: () => false,
      visibleTargets: (_, current) => items.filter(item => !current.found.includes(item.id)),
      findTarget: (_, current) => ({ ...current, found: ['key'] })
    },
    LetterBoards: {
      createBoards(_, chapter, _found, onTap, onError) {
        assert.equal(chapter, episodes[state.episode]);
        simulateFind = onTap;
        simulateImageError = onError;
        return { draw() {} };
      }
    },
    LetterAudio: {
      createSettings: () => ({ value: audio }),
      start: () => ({ clearPending() {}, play() {}, getCurrentTrack: () => null })
    }
  });
  const i18nPath = path.join(__dirname, '../app/src/main/assets/i18n.js');
  if (fs.existsSync(i18nPath)) vm.runInContext(fs.readFileSync(i18nPath, 'utf8'), context);
  vm.runInContext(app, context);
  return {
    root, document, back: context.leaveForHome, audio, get state() { return state; },
    progressWrites: () => progressWrites, find: () => simulateFind(), imageError: () => simulateImageError(),
    byText: label => root.descendants().find(node => node.textContent === label)
  };
}

for (const hasSave of [false, true]) {
  test(`home with ${hasSave ? 'saved' : 'fresh'} progress offers the exact support link`, () => {
    const { root } = renderHome(hasSave);
    const controls = root.descendants().find(node => node.className === 'editorial-actions');
    const [link] = controls.children.filter(node => node.tag === 'a');
    assert.ok(link, 'The menu must offer a native support anchor.');
    assert.equal(link.textContent, 'Поддержать автора');
    assert.equal(link.attributes.href, 'https://lorddetson.github.io/?lang=ru');
    assert.equal(link.attributes.target, undefined);
    assert.match(link.className, /\bbutton\b/);
    assert.doesNotMatch(link.className, /\bprimary\b/);
  });
}

test('Settings focuses Music first and preserves keyboard wrapping and opener focus', () => {
  const { root, document, back } = renderHome(true);
  const opener = root.descendants().find(node => node.textContent === 'Настройки');
  opener.focus();
  opener.click();
  const dialog = root.children.at(-1);
  const music = dialog.descendants().find(node => node.attributes['aria-label'] === 'Музыка');
  const close = dialog.descendants().find(node => node.textContent === 'Закрыть');
  assert.equal(document.activeElement, music, 'Settings must initially focus the Music toggle.');
  dialog.events.keydown({ key: 'Tab', shiftKey: true, preventDefault() {} });
  assert.equal(document.activeElement, close);
  dialog.events.keydown({ key: 'Tab', shiftKey: false, preventDefault() {} });
  assert.equal(document.activeElement, music);
  assert.equal(back(), true);
  assert.equal(document.activeElement, opener);
});

for (const view of ['home', 'epilogue']) {
  test(`About from ${view} places the repository before credits and keeps keyboard focus in the dialog`, () => {
    const { root, document, back } = renderHome(true);
    const byText = label => root.descendants().find(node => node.textContent === label);
    if (view === 'epilogue') byText('Продолжить').click();
    const opener = byText('Об игре');
    opener.focus();
    opener.click();
    const dialog = root.children.at(-1);
    const nodes = dialog.descendants();
    const link = byText('Исходный код на GitHub');
    assert.ok(link, 'About must offer a native source repository anchor.');
    assert.equal(link.tag, 'a');
    assert.equal(link.attributes.href, 'https://github.com/LordDetson/secrets-of-great-art');
    assert.equal(link.attributes.target, undefined);
    assert.ok(nodes.indexOf(link) < nodes.findIndex(node => node.tag === 'ul'));
    assert.ok(byText('Игра с открытым исходным кодом'));
    assert.ok(nodes.some(node => node.textContent.includes('GNU GPL версии 3 или более поздней')));
    const close = byText('Закрыть');
    assert.equal(document.activeElement, close);
    const tab = shiftKey => {
      let prevented = false;
      dialog.events.keydown({ key: 'Tab', shiftKey, preventDefault: () => { prevented = true; } });
      return prevented;
    };
    assert.equal(tab(false), true);
    assert.equal(document.activeElement, link);
    assert.equal(tab(true), true);
    assert.equal(document.activeElement, close);
    assert.equal(back(), true);
    assert.equal(document.activeElement, opener);
    assert.equal(root.children.length, 1);
  });
}

test('the first phone locale selects the game language and only Russian locales default to Russian', () => {
  for (const [locale, nativeLocale, expected] of [
    ['ru-BY', undefined, 'ru'], ['en-US', undefined, 'en'], ['de-DE', undefined, 'en'],
    ['en-GB', 'ru-Cyrl-KZ', 'ru'], ['ru-RU', 'fr-FR', 'en']
  ]) {
    const { document, byText } = renderHome(true, { locale, nativeLocale });
    assert.equal(document.documentElement.lang, expected, JSON.stringify({ locale, nativeLocale }));
    assert.equal(document.title, expected === 'ru' ? 'Секреты великого искусства' : 'Secrets of Great Art');
    const support = byText(expected === 'ru' ? 'Поддержать автора' : 'Support the author');
    assert.equal(support.attributes.href, `https://lorddetson.github.io/?lang=${expected}`);
  }
});

for (const nativeLocale of [undefined, 'ru-BY']) {
  test(`Settings persists a language override across launches (${nativeLocale ? 'native' : 'web'})`, () => {
    const preferences = new Map();
    const open = () => renderHome(true, { preferences, nativeLocale });
    const { root, document, back, audio, state, progressWrites, byText } = open();
    const opener = byText('Настройки');
    opener.focus();
    opener.click();
    let language = root.children.at(-1).querySelector('select');
    assert.ok(language, 'Settings must show a language control');
    language.value = 'en';
    language.events.change();
    assert.equal(document.documentElement.lang, 'en');
    language = root.children.at(-1).querySelector('select');
    assert.equal(language.value, 'en');
    assert.equal(document.activeElement, language);
    assert.deepEqual(audio, { music: false, effects: true });
    assert.equal(state.episode, 0);
    assert.equal(progressWrites(), 0);
    assert.equal(back(), true);
    assert.equal(document.activeElement, byText('Settings'));
    assert.notEqual(document.activeElement, opener);
    assert.ok(byText('Continue'));
    const reopened = open();
    assert.equal(reopened.document.documentElement.lang, 'en');
    reopened.byText('Settings').click();
    language = reopened.root.children.at(-1).querySelector('select');
    language.value = 'auto';
    language.events.change();
    assert.equal(open().document.documentElement.lang, 'ru');
  });
}

test('a failed native language write keeps the active language and announces the error', () => {
  const { root, document, byText } = renderHome(false, { nativeLocale: 'ru-RU', rejectLanguage: true });
  byText('Настройки').click();
  const language = root.children.at(-1).querySelector('select');
  assert.ok(language, 'Settings must show a language control');
  language.value = 'en';
  language.events.change();
  assert.equal(document.documentElement.lang, 'ru');
  assert.equal(language.value, 'auto');
  assert.ok(root.descendants().some(node =>
    node.attributes.role === 'status' && node.textContent.startsWith('Не удалось сохранить')));
});

test('Feedback routes only preset drafts, with valid durable scene context only for bug reports', () => {
  const address = 'babanin.dima@gmail.com';
  const prefix = 'mailto:' + address;
  for (const [hasSave, episode, locale, expectedScene] of [
    [false, 0, 'en', ''], [true, 0, 'en', '&scene=1'], [true, 99, 'ru', '&scene=100'],
    [true, -1, 'en', ''], [true, 100, 'en', ''], [true, 2.5, 'en', '']
  ]) {
    const { root, document, byText, back } = renderHome(hasSave, { episode, locale });
    const opener = byText(locale === 'ru' ? 'Обратная связь' : 'Feedback');
    assert.ok(opener, 'Home must offer Feedback');
    opener.focus();
    opener.click();
    const dialog = root.children.at(-1);
    assert.ok(dialog.descendants().some(node => node.textContent === address));
    const [feedback, bug] = dialog.descendants().filter(node => node.tag === 'a');
    assert.equal(feedback.textContent, locale === 'ru' ? 'Оставить отзыв' : 'Leave feedback');
    assert.equal(bug.textContent, locale === 'ru' ? 'Сообщить об ошибке' : 'Report a bug');
    assert.equal(feedback.attributes.href, `${prefix}?game-action=feedback&lang=${locale}`);
    assert.equal(bug.attributes.href, `${prefix}?game-action=bug&lang=${locale}${expectedScene}`);
    assert.equal(back(), true);
    assert.equal(document.activeElement, opener);
  }
});

test('English journal, search board, and found announcements use display strings while preserving target IDs', () => {
  const game = renderHome(true, { locale: 'en', screen: 'journal' });
  game.byText('Continue').click();
  for (const text of ['English journal title', 'English prose', 'English art', 'English chapter · Scene 1 of 10']) {
    assert.ok(game.byText(text), text);
  }
  game.byText('Open painting').click();
  assert.ok(game.byText('Find the key'));
  assert.ok(game.byText('Key'));
  assert.ok(game.byText('Found 0 of 1'));
  game.find();
  assert.ok(game.byText('Found 1 of 1'));
  assert.ok(game.byText('Found — Key'));
  assert.deepEqual(Array.from(game.state.found), ['key']);
});

test('English comparison describes both artwork canvases and announces artwork failures', () => {
  const game = renderHome(true, { locale: 'en', screen: 'board', episode: 1 });
  game.byText('Continue').click();
  const canvases = game.root.descendants().filter(node => node.tag === 'canvas');
  assert.deepEqual(canvases.map(canvas => canvas.attributes['aria-label']), ['Original', 'Working copy']);
  const instructions = game.byText('Find the difference');
  assert.ok(instructions);
  assert.ok(canvases.every(canvas => canvas.attributes['aria-describedby'] === instructions.id));
  game.imageError();
  assert.equal(game.byText('Could not open the painting. Return to the menu and open it again.').attributes.role, 'status');
});
