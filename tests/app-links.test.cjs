const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const app = fs.readFileSync(require.resolve('../app/src/main/assets/app.js'), 'utf8');

function renderHome(hasSave) {
  const document = { addEventListener() {} };
  class Element {
    children = [];
    attributes = {};
    events = {};
    classList = { toggle() {} };

    constructor(tag) { this.tag = tag; }
    setAttribute(name, value) { this.attributes[name] = value; }
    addEventListener(name, handler) { this.events[name] = handler; }
    focus() { document.activeElement = this; }
    click() { this.events.click(); }
    append(...children) { this.children.push(...children); }
    replaceChildren() { this.children = []; }
    remove() { root.children.splice(root.children.indexOf(this), 1); }
    descendants() { return this.children.flatMap(child => [child, ...child.descendants()]); }
    querySelectorAll(selector) {
      return this.descendants().filter(node => node.tag === 'button' && !node.disabled
        || selector.includes('a[href]') && node.tag === 'a' && node.attributes.href);
    }
    querySelector(selector) { return this.querySelectorAll(selector)[0]; }
  }
  const root = new Element('main');
  document.createElement = tag => new Element(tag);
  document.getElementById = () => root;
  const context = vm.createContext({
    document, HTMLElement: Element, setInterval() {}, clearInterval,
    window: { matchMedia: () => ({ matches: true }), addEventListener() {} },
    GAME_CONTENT: { episodes: [{ credit: 'Artwork credit' }] },
    LetterGame: { createSession: () => ({
      hasSave, state: { episode: 0, screen: 'epilogue' }, update: () => true
    }) },
    LetterAudio: {
      createSettings: () => ({ value: { music: true, effects: true } }),
      start: () => ({ clearPending() {}, getCurrentTrack: () => null })
    }
  });
  vm.runInContext(app, context);
  return { root, document, back: context.leaveForHome };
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
