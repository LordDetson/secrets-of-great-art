const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const fs = require('node:fs/promises');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');

const assets = path.resolve(__dirname, '../app/src/main/assets');
const mime = {
  '.js': 'application/javascript', '.css': 'text/css', '.jpg': 'image/jpeg', '.html': 'text/html', '.ogg': 'audio/ogg'
};
const sleepUntil = async (probe, retryDuringNavigation = false) => {
  for (let attempt = 0; attempt < 100; attempt++) {
    try {
      const result = await probe();
      if (result) return result;
    } catch (error) {
      if (!retryDuringNavigation || error.code !== undefined) throw error;
    }
    await delay(50);
  }
  throw new Error('Timed out waiting for the browser.');
};

function devtoolsPort(profile, read = fs.readFile) {
  return sleepUntil(async () => {
    let contents;
    try {
      contents = await read(path.join(profile, 'DevToolsActivePort'), 'utf8');
    } catch (error) {
      if (error.code === 'ENOENT' || error.code === 'EBUSY') return null;
      throw error;
    }
    const active = /^(\d{1,5})\r?\n\/devtools\/browser\/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\s*$/i.exec(contents);
    const port = active ? Number(active[1]) : 0;
    return port > 0 && port <= 65535 ? port : null;
  });
}

function staticServer() {
  return http.createServer(async (request, response) => {
    const name = new URL(request.url, 'http://localhost').pathname;
    if (!/^\/(?:[a-z-]+\.[a-z]+|art\/(?:[a-z]+|nga-[0-9]+)\.jpg|audio\/(?:[a-z]+|music\/(?:0[1-9]|10))\.ogg)$/.test(name)) {
      response.writeHead(404).end();
      return;
    }
    try {
      const file = await fs.readFile(path.join(assets, name));
      response.writeHead(200, { 'Content-Type': mime[path.extname(name)] }).end(file);
    } catch {
      response.writeHead(404).end();
    }
  });
}

async function connect(target) {
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  await once(socket, 'open');
  const failures = [];
  let sequence = 0;
  const requests = new Map();
  socket.addEventListener('message', ({ data }) => {
    const message = JSON.parse(data);
    if (message.method === 'Runtime.exceptionThrown') {
      failures.push(message.params.exceptionDetails.exception?.description || message.params.exceptionDetails.text);
    } else if (requests.has(message.id)) {
      const { resolve, reject } = requests.get(message.id);
      requests.delete(message.id);
      if (message.error) reject(new Error(message.error.message));
      else resolve(message.result);
    }
  });
  const call = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++sequence;
    requests.set(id, { resolve, reject });
    socket.send(JSON.stringify({ id, method, params }));
  });
  const evaluate = async (expression) => {
    const result = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    assert.equal(result.exceptionDetails, undefined, result.exceptionDetails?.exception?.description);
    return result.result.value;
  };
  return { socket, call, evaluate, failures };
}

async function play(client, url) {
  const { call, evaluate } = client;
  const click = label => evaluate(
    `Array.from(document.querySelectorAll('button')).find(button => button.textContent === ${JSON.stringify(label)}).click()`);
  const supportLink = () => evaluate(`(() => {
    const link = document.querySelector('.home .editorial-actions a');
    const box = link?.getBoundingClientRect();
    return link && [link.textContent, link.getAttribute('href'), link.hasAttribute('target'),
      link.matches('.button:not(.primary)'), box.width >= 48 && box.height >= 48
        && box.left >= 0 && box.top >= 0 && box.right <= innerWidth && box.bottom <= innerHeight];
  })()`);
  const expectedSupport = ['Поддержать автора', 'https://lorddetson.github.io/?lang=ru', false, true, true];
  const verifyAboutLink = async () => {
    assert.deepEqual(await evaluate(`(() => {
      const body = document.querySelector('.dialog-content');
      const link = body.querySelector('a');
      return link && [link.textContent, link.getAttribute('href'), link.hasAttribute('target'),
        Boolean(link.compareDocumentPosition(body.querySelector('ul')) & Node.DOCUMENT_POSITION_FOLLOWING),
        body.textContent.includes('Игра с открытым исходным кодом'),
        body.textContent.includes('GNU GPL версии 3 или более поздней')];
    })()`), ['Исходный код на GitHub', 'https://github.com/LordDetson/secrets-of-great-art',
      false, true, true, true]);
  };
  const tab = async (modifiers = 0) => {
    for (const type of ['keyDown', 'keyUp']) {
      await call('Input.dispatchKeyEvent', { type, key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, modifiers });
    }
  };
  const focused = () => evaluate('document.activeElement.textContent');
  const chooseLanguage = value => evaluate(`(() => {
    const select = document.querySelector('.language-select');
    select.value = ${JSON.stringify(value)};
    select.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  const feedbackLinks = () => evaluate(`(() => {
    const links = Array.from(document.querySelectorAll('.feedback-actions a'),
      link => [link.textContent, link.getAttribute('href')]);
    const address = document.querySelector('.feedback-address');
    return [links, address.textContent, getComputedStyle(address).userSelect];
  })()`);
  const heading = () => evaluate('document.querySelector("h1")?.textContent');
  const progress = () => evaluate('document.querySelector(".progress").textContent');
  const saved = () => evaluate('JSON.parse(localStorage.getItem("mock-native-progress"))');
  const cues = name => evaluate(`globalThis.audioEvents.filter(item => item === ${JSON.stringify(name)}).length`);
  const waitImage = ([imageWidth, imageHeight]) => sleepUntil(() => evaluate(
    `!document.querySelector('#app.turning') && document.querySelectorAll('canvas').length > 0
      && Array.from(document.querySelectorAll('canvas')).every(canvas => {
      const art = LetterGame.artRect(canvas.width, canvas.height, ${imageWidth}, ${imageHeight}, {x:.5, y:.5, zoom:1});
      const pixel = canvas.getContext('2d').getImageData(art.left + art.width / 2, art.top + art.height / 2, 1, 1).data;
      return pixel[3] === 255;
    })`));
  const boardCenters = () => evaluate(`Array.from(document.querySelectorAll('canvas')).map(canvas => {
    const box = canvas.getBoundingClientRect();
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  })`);
  const bitmapSizes = () => evaluate(
    `Array.from(document.querySelectorAll('canvas')).map(canvas => canvas.toDataURL().length)`);

  await call('Runtime.enable');
  await call('Page.enable');
  await call('Page.addScriptToEvaluateOnNewDocument', { source: `
    globalThis.audioEvents = [];
    globalThis.audioStarts = {};
    globalThis.decodedAudio = [];
    globalThis.audioGains = [];
    globalThis.testAudioClockReads = 0;
    const encodedSounds = new WeakMap();
    const decodedSounds = new WeakMap();
    const load = globalThis.fetch;
    globalThis.fetch = async (...args) => {
      const response = await load(...args);
      if (!/\\.ogg$/.test(args[0])) return response;
      const name = args[0].split('/').pop().split('.')[0];
      return {
        ok: response.ok,
        async arrayBuffer() {
          const bytes = await response.arrayBuffer();
          encodedSounds.set(bytes, name);
          return bytes;
        }
      };
    };
    globalThis.AudioContext = class extends AudioContext {
      constructor() {
        super();
        globalThis.testAudioContext = this;
      }
      get currentTime() {
        globalThis.testAudioClockReads++;
        return globalThis.testAudioTime ?? super.currentTime;
      }
      async decodeAudioData(bytes) {
        const sound = await super.decodeAudioData(bytes);
        const name = encodedSounds.get(bytes);
        decodedSounds.set(sound, name);
        globalThis.decodedAudio.push({ name, type: 'live', sampleRate: sound.sampleRate, duration: sound.duration });
        return sound;
      }
      createBufferSource() {
        const source = super.createBufferSource();
        const start = source.start.bind(source);
        source.start = (...args) => {
          start(...args);
          const name = decodedSounds.get(source.buffer);
          globalThis.audioEvents.push(name);
          globalThis.audioStarts[name] = args[0];
        };
        return source;
      }
      createGain() {
        const gain = super.createGain();
        globalThis.audioGains.push(gain);
        return gain;
      }
    };
    globalThis.OfflineAudioContext = class extends OfflineAudioContext {
      async decodeAudioData(bytes) {
        const sound = await super.decodeAudioData(bytes);
        const name = encodedSounds.get(bytes);
        decodedSounds.set(sound, name);
        globalThis.decodedAudio.push({ name, type: 'offline', sampleRate: sound.sampleRate, duration: sound.duration });
        return sound;
      }
    };
    globalThis.rejectProgressCommit = false;
    globalThis.rejectAudioSettingsCommit = false;
    globalThis.rejectDestinationCommit = false;
    globalThis.testCommits = [];
    globalThis.LetterLanguage = {
      deviceLanguage: () => 'ru-BY',
      load: () => localStorage.getItem('mock-native-language'),
      commit(language) {
        localStorage.setItem('mock-native-language', language);
        return true;
      }
    };
    globalThis.LetterProgress = {
      load: () => localStorage.getItem('mock-native-progress'),
      loadAudioSettings: () => Number(localStorage.getItem('mock-native-audio') ?? 3),
      commitAudioSettings(flags) {
        if (globalThis.rejectAudioSettingsCommit) return false;
        localStorage.setItem('mock-native-audio', String(flags));
        return true;
      },
      commit(payload) {
        const state = JSON.parse(payload);
        const rejected = globalThis.rejectProgressCommit
          || (globalThis.rejectDestinationCommit && state.episode === 1 && state.screen === 'journal');
        globalThis.testCommits.push({ state, rejected });
        if (rejected) return false;
        localStorage.setItem('mock-native-progress', payload);
        return true;
      }
    };
  ` });
  await call('Emulation.setDeviceMetricsOverride', { width: 780, height: 350, deviceScaleFactor: 2, mobile: true });
  await call('Emulation.setTouchEmulationEnabled', { enabled: true });
  await call('Page.navigate', { url });
  await sleepUntil(heading, true);
  assert.equal(await heading(), 'Секреты великого искусства');
  assert.equal(await evaluate('GAME_CONTENT.episodes.length'), 100);
  assert.equal(await evaluate('GAME_CONTENT.chapters.length'), 10);
  assert.deepEqual(await supportLink(), expectedSupport);
  const recipient = 'mailto:babanin.dima@gmail.com?game-action=';
  await click('Обратная связь');
  assert.deepEqual(await feedbackLinks(), [[
    ['Оставить отзыв', recipient + 'feedback&lang=ru'], ['Сообщить об ошибке', recipient + 'bug&lang=ru']
  ], 'babanin.dima@gmail.com', 'text']);
  await click('Закрыть');
  await click('Настройки');
  await chooseLanguage('en');
  assert.equal(await heading(), 'Secrets of Great Art');
  assert.equal(await evaluate('document.documentElement.lang'), 'en');
  assert.equal(await evaluate('document.activeElement === document.querySelector(".language-select")'), true);
  await tab();
  assert.equal(await focused(), 'Close');
  await tab();
  assert.equal(await evaluate('document.activeElement.getAttribute("aria-label")'), 'Music');
  await evaluate('leaveForHome()');
  assert.equal(await focused(), 'Settings');
  assert.deepEqual(await supportLink(), ['Support the author', 'https://lorddetson.github.io/?lang=en', false, true, true]);
  await call('Page.reload');
  await sleepUntil(async () => (await heading()) === 'Secrets of Great Art');
  await click('Settings');
  await chooseLanguage('auto');
  await click('Закрыть');
  assert.equal(await heading(), 'Секреты великого искусства');
  await evaluate(`Array.from(document.querySelectorAll('button')).find(button => button.textContent === 'Об игре').focus()`);
  await click('Об игре');
  await verifyAboutLink();
  assert.equal(await focused(), 'Закрыть');
  await tab();
  assert.equal(await focused(), 'Исходный код на GitHub');
  await tab();
  assert.equal(await focused(), 'Закрыть');
  await tab(8);
  assert.equal(await focused(), 'Исходный код на GitHub');
  await tab(8);
  assert.equal(await focused(), 'Закрыть');
  const credits = await evaluate(`(() => {
    const body = document.querySelector('.dialog-content');
    body.scrollTop = body.scrollHeight;
    const close = document.querySelector('.dialog-actions button').getBoundingClientRect();
    return { text: body.textContent, scrollable: body.scrollTop > 0 && close.bottom <= innerHeight,
      selectable: Array.from(body.querySelectorAll('.credit-url')).every(link =>
        ['text', 'all'].includes(getComputedStyle(link).userSelect)) };
  })()`);
  assert.ok(credits.scrollable && credits.selectable);
  for (const value of ['First Snow', 'Eidolon', 'Hiraeth', 'Scott Buckley', 'CC BY 4.0',
    'https://www.scottbuckley.com.au/library/first-snow/', 'https://www.scottbuckley.com.au/library/eidolon/',
    'https://www.scottbuckley.com.au/library/hiraeth/', 'https://creativecommons.org/licenses/by/4.0/']) {
    assert.ok(credits.text.includes(value), value);
  }
  await click('Закрыть');
  assert.equal(await focused(), 'Об игре');
  await sleepUntil(() => evaluate('globalThis.decodedAudio.length === 4 && globalThis.audioEvents.length === 2'));
  const decoded = await evaluate('Object.fromEntries(globalThis.decodedAudio.map(item => [item.name, item]))');
  const second = await evaluate('audioEvents[1]');
  assert.match(second, /^(0[2-9]|10)$/);
  assert.deepEqual(Object.keys(decoded).sort(), ['01', second, 'found', 'page']);
  assert.equal(decoded['01'].type, 'offline');
  assert.equal(decoded['01'].sampleRate, 24000);
  assert.ok(decoded['01'].duration >= 100);
  assert.equal(decoded[second].type, 'offline');
  assert.equal(decoded[second].sampleRate, 24000);
  assert.equal(decoded.page.type, 'live');
  assert.equal(decoded.found.type, 'live');
  assert.equal(await cues('01'), 1);
  assert.equal(await cues(second), 1);
  await evaluate('setGalleryAudioForeground(false)');
  await sleepUntil(() => evaluate('globalThis.testAudioContext.state === "suspended"'));
  await evaluate('setGalleryAudioForeground(true)');
  await sleepUntil(() => evaluate('globalThis.testAudioContext.state === "running"'));
  assert.equal(await cues('01'), 1);
  assert.equal(await cues(second), 1);
  const toggle = label => evaluate(`document.querySelector('[role=switch][aria-label="${label}"]').click()`);
  const enabled = label => evaluate(`document.querySelector('[role=switch][aria-label="${label}"]').getAttribute('aria-checked') === 'true'`);
  const nowPlaying = () => evaluate('document.querySelector(".current-track").textContent');
  const secondTitle = await evaluate(`GAME_CONTENT.music.find(track => track.asset.endsWith('/${second}.ogg')).title`);
  await click('Настройки');
  assert.equal(await enabled('Музыка'), true);
  assert.equal(await enabled('Звуки'), true);
  await sleepUntil(async () => (await nowPlaying()) === 'First Snow · Scott Buckley');
  assert.equal(await evaluate('getComputedStyle(document.querySelector(".current-track")).userSelect'), 'text');
  const clockReads = await evaluate(`(() => {
    globalThis.testAudioTime = audioStarts['${second}'] + 2.9;
    return globalThis.testAudioClockReads;
  })()`);
  await sleepUntil(() => evaluate(`globalThis.testAudioClockReads > ${clockReads}`));
  assert.equal(await nowPlaying(), 'First Snow · Scott Buckley');
  await evaluate(`globalThis.testAudioTime = audioStarts['${second}'] + 3`);
  await sleepUntil(async () => (await nowPlaying()) === `${secondTitle} · Scott Buckley`);
  await evaluate('globalThis.rejectAudioSettingsCommit = true');
  await toggle('Музыка');
  assert.equal(await enabled('Музыка'), true);
  assert.ok(await evaluate('document.querySelector(".settings-status").textContent.includes("Не удалось сохранить")'));
  assert.equal(await nowPlaying(), `${secondTitle} · Scott Buckley`);
  await evaluate('globalThis.rejectAudioSettingsCommit = false');
  await toggle('Музыка');
  assert.equal(await evaluate('audioGains[0].gain.value'), 0);
  assert.equal(await enabled('Звуки'), true);
  assert.equal(await nowPlaying(), 'Музыка не играет');
  await toggle('Музыка');
  assert.equal(await nowPlaying(), `${secondTitle} · Scott Buckley`);
  await evaluate('delete globalThis.testAudioTime');
  await toggle('Музыка');
  await click('Закрыть');
  await call('Page.reload');
  await sleepUntil(heading, true);
  await click('Настройки');
  assert.equal(await enabled('Музыка'), false);
  assert.equal(await enabled('Звуки'), true);
  assert.equal(await nowPlaying(), 'Музыка не играет');
  await toggle('Звуки');
  assert.equal(await enabled('Музыка'), false);
  await toggle('Музыка');
  assert.ok(await evaluate('audioGains[0].gain.value') > 0);
  assert.equal(await enabled('Звуки'), false);
  await toggle('Звуки');
  await click('Закрыть');
  await sleepUntil(() => evaluate('globalThis.decodedAudio.length === 4'));

  assert.deepEqual(await evaluate(`(() => {
    const canvas = document.createElement('canvas');
    const art = document.createElement('canvas');
    canvas.width = canvas.height = art.width = art.height = 140;
    const ctx = canvas.getContext('2d');
    const background = art.getContext('2d');
    background.fillStyle = '#283642';
    background.fillRect(0, 0, 140, 140);
    const box = {left:0, top:0, width:140, height:140};
    return LetterProps.kinds.filter(kind => {
      ctx.drawImage(art, 0, 0);
      LetterProps.draw(ctx, {kind, anchor:[.5,.5], width:.7, tint:'#997a54',
        occluders:[[[.5,.1],[.94,.1],[.94,.94],[.5,.94]]]}, box, art);
      const pixels = ctx.getImageData(0, 0, 140, 140).data;
      let drawn = false;
      for (let y = 16; y < 130; y++) {
        for (let x = 0; x < 130; x++) {
          if (pixels[(y * 140 + x) * 4] === 40) continue;
          if (x >= 71) return true;
          drawn = true;
        }
      }
      return !drawn;
    });
  })()`), [], 'all original prop shapes draw visible ink and are concealed by artwork on the masked side');
  assert.equal(await evaluate('typeof globalThis.LetterProgress?.commit'), 'function');
  await evaluate('globalThis.rejectProgressCommit = true');
  await click('Начать');
  assert.equal(await heading(), 'Секреты великого искусства');
  assert.equal(await evaluate('document.querySelector(".dialog h2").textContent'), 'Не удалось сохранить прогресс');
  await evaluate('globalThis.rejectProgressCommit = false');
  await click('Повторить');

  const dimensions = [[1500, 1288], [1500, 1848], [1500, 1738]];
  const names = await evaluate('GAME_CONTENT.episodes.slice(0, 4).map(episode => episode.title)');
  const loadHome = async () => {
    await call('Page.reload');
    await sleepUntil(() => evaluate('document.querySelector("h1")?.textContent === "Секреты великого искусства"'), true);
  };
  const imageSize = index => evaluate(`new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve([image.naturalWidth, image.naturalHeight]);
    image.onerror = reject;
    image.src = GAME_CONTENT.episodes[${index}].image;
  })`);
  const saveBoard = (index, missing) => evaluate(`(() => {
    const episode = GAME_CONTENT.episodes[${index}];
    const items = (episode.targets || episode.changes).slice(0, (episode.targets || episode.changes).length - ${missing});
    localStorage.setItem('mock-native-progress', JSON.stringify({
      version: 2, episode: ${index}, screen: 'board', found: items.map(item => item.id), complete: false
    }));
  })()`);
  async function tap(item, panel, size) {
    const location = await evaluate(`(() => {
      const rect = document.querySelectorAll('canvas')[${panel}].getBoundingClientRect();
      const art = LetterGame.artRect(rect.width, rect.height, ${size[0]}, ${size[1]}, {x:.5, y:.5, zoom:1});
      return { x: rect.x + art.left + ${item.x} * art.width, y: rect.y + art.top + ${item.y} * art.height };
    })()`);
    await call('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [location] });
    await call('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  }

  for (const [index, title] of names.slice(0, 3).entries()) {
    assert.equal(await heading(), title);
    assert.match(await evaluate('document.querySelector(".eyebrow").textContent'), /Дневник Юли/);
    const compare = index === 2;
    const open = compare ? 'Сравнить картины' : 'Открыть картину';
    const foundBeforeChapter = await cues('found');
    if (compare) {
      await call('Emulation.setDeviceMetricsOverride', { width: 515, height: 240, deviceScaleFactor: 2, mobile: true });
    }
    if (index === 0) {
      await evaluate('globalThis.rejectProgressCommit = true');
      await click(open);
      assert.equal(await heading(), title);
      assert.equal(await cues('page'), 0);
      assert.equal(await evaluate('Boolean(document.querySelector("#app.turning"))'), false);
      await evaluate('globalThis.rejectProgressCommit = false');
      await click('Повторить');
      assert.equal(await evaluate('Boolean(document.querySelector("#app.turning .journal"))'), true);
      await click(open);
    } else if (index === 1) {
      await call('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
      assert.equal(await evaluate(`(() => {
        Array.from(document.querySelectorAll('button')).find(button => button.textContent === ${JSON.stringify(open)}).click();
        return Boolean(document.querySelector('.play')) && !document.querySelector('#app.turning');
      })()`), true);
    } else {
      await call('Emulation.setEmulatedMedia', { features: [] });
      await click(open);
    }
    await waitImage(dimensions[index]);
    assert.equal(await cues('page'), index + 1);
    assert.equal(await evaluate('document.querySelectorAll(".play button").length'), 2);
    assert.equal(await evaluate(`(() => {
      const board = document.querySelector('.boards').getBoundingClientRect();
      const menu = document.querySelector('.play button[aria-label="В меню"]');
      const hint = document.querySelector('.play button[aria-label="Подсказка"]');
      if (!menu || !hint || hint.textContent.trim() !== '?') return false;
      const top = menu.getBoundingClientRect();
      const help = hint.getBoundingClientRect();
      const touchSize = [menu, hint].every(button =>
        button.getBoundingClientRect().width >= 48 && button.getBoundingClientRect().height >= 48);
      if (!touchSize || top.left > 8 || top.top > 8) return false;
      if (${compare}) {
        const header = document.querySelector('.play header');
        const score = document.querySelector('.play .progress');
        const topBox = header.getBoundingClientRect();
        const scoreBox = score.getBoundingClientRect();
        const canvases = Array.from(document.querySelectorAll('.board canvas'), canvas => canvas.getBoundingClientRect());
        return !document.querySelector('.play h1, .play footer, .play .instructions')
          && header.contains(menu) && header.contains(hint) && header.contains(score)
          && header.getBoundingClientRect().bottom <= board.top + 1
          && topBox.height >= 48 && topBox.height <= 53 && Math.abs(help.top - top.top) < 1
          && innerWidth - help.right <= 8 && Math.abs(scoreBox.left + scoreBox.width / 2 - innerWidth / 2) <= 1
          && score.textContent === 'Найдено 0 из 10' && board.bottom >= innerHeight - 2
          && canvases.length === 2 && canvases[0].right < canvases[1].left
          && document.querySelectorAll('.board figcaption').length === 0
          && document.querySelector('canvas[aria-label="Оригинал"]') !== null
          && document.querySelector('canvas[aria-label="Рабочая копия"]') !== null
          && document.getElementById(document.querySelector('canvas').getAttribute('aria-describedby'))
            .textContent === GAME_CONTENT.episodes[2].instructions;
      }
      const rail = document.querySelector('.play-rail').getBoundingClientRect();
      return !document.querySelector('.play h1') && !hint.closest('.rail-info')
        && help.left <= 8 && innerHeight - help.bottom <= 8
        && rail.right <= board.left + 1 && board.top <= 1 && innerHeight - board.bottom <= 1;
    })()`), true);
    if (!compare) {
      assert.equal(await evaluate(`(() => {
        const canvas = document.querySelector('.board canvas');
        const ctx = canvas.getContext('2d');
        const alpha = (x, y) => ctx.getImageData(x, y, 1, 1).data[3];
        const middle = Math.floor(canvas.height / 2);
        const art = LetterGame.artRect(canvas.width, canvas.height, ${dimensions[index][0]}, ${dimensions[index][1]},
          {x:.5, y:.5, zoom:1});
        return alpha(1, middle) === 0 && alpha(canvas.width - 3, middle) === 0
          && alpha(art.left + 3, middle) === 255 && alpha(art.left + art.width - 3, middle) === 255;
      })()`), true);
    }
    const items = await evaluate(`GAME_CONTENT.episodes[${index}].${compare ? 'changes' : 'targets'}`);
    assert.equal(await progress(), `Найдено 0 из ${items.length}`);
    await evaluate('document.querySelector(".play button[aria-label=Подсказка]").click()');
    assert.equal(await progress(), `Найдено 0 из ${items.length}`);
    await tap({ x: .5, y: .98 }, 0, dimensions[index]);
    assert.equal(await progress(), `Найдено 0 из ${items.length}`);
    assert.equal(await cues('found'), foundBeforeChapter);
    if (compare) {
      assert.equal(await evaluate(`(() => {
        const [left, right] = Array.from(document.querySelectorAll('canvas'));
        return left.toDataURL() !== right.toDataURL();
      })()`), true, 'the two rendered artworks contain distinct pixels');
      const [left, right] = await boardCenters();
      const before = await bitmapSizes();
      const pair = spread => [{ id: 0, x: left.x - spread, y: left.y }, { id: 1, x: left.x + spread, y: left.y }];
      await call('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: pair(24) });
      await call('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: pair(55) });
      await call('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      const zoomed = await bitmapSizes();
      assert.notEqual(zoomed[0], before[0]);
      assert.notEqual(zoomed[1], before[1]);
      assert.equal(await progress(), `Найдено 0 из ${items.length}`);

      await call('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [right] });
      await call('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: right.x + 30, y: right.y + 24 }] });
      await call('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      const panned = await bitmapSizes();
      assert.notEqual(panned[0], zoomed[0]);
      assert.notEqual(panned[1], zoomed[1]);
      assert.equal(await progress(), `Найдено 0 из ${items.length}`);

      await evaluate('document.querySelector(".play button[aria-label=Подсказка]").click()');
      await call('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [right] });
      await call('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      assert.equal(await progress(), `Найдено 1 из ${items.length}`, 'the zoomed hint recentered both boards');
      await call('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: pair(55) });
      await call('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: pair(18) });
      await call('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      console.log('Comparison pinch, pan and hint recenter synchronized both panels.');
    }
    for (const [count, item] of items.entries()) {
      if (compare && count === 0) continue;
      if (index === 0 && count === 0) await evaluate('globalThis.rejectProgressCommit = true');
      if (index === 0 && count === items.length - 1) {
        await evaluate('globalThis.rejectDestinationCommit = true; globalThis.rejectProgressCommit = true');
      }
      await tap(item, compare ? count % 2 : 0, dimensions[index]);
      if (index === 0 && count === 0) {
        assert.equal(await progress(), `Найдено 0 из ${items.length}`);
        assert.equal(await evaluate('JSON.parse(localStorage.getItem("mock-native-progress")).found.length'), 0);
        assert.equal(await evaluate('document.querySelector(".dialog h2").textContent'), 'Не удалось сохранить прогресс');
        assert.equal(await cues('found'), foundBeforeChapter);
        await evaluate('globalThis.rejectProgressCommit = false');
        await click('Повторить');
        assert.equal(await evaluate(`(() => {
          const exiting = document.querySelector('.target-exit');
          const last = exiting?.getAnimations()[0].effect.getKeyframes().at(-1);
          return exiting?.getAttribute('aria-hidden') === 'true'
            && getComputedStyle(exiting).pointerEvents === 'none'
            && parseFloat(last.transform.slice('translateX('.length)) + parseFloat(exiting.style.left)
              + parseFloat(exiting.style.width) < 0
            && !document.querySelector('.targets [data-target-id="${item.id}"]');
        })()`), true);
        await tap(item, 0, dimensions[index]);
        assert.equal(await progress(), `Найдено 1 из ${items.length}`);
        console.log('Failed native save kept the durable score and retry confirmed the target.');
      }
      if (index === 0 && count === items.length - 1) {
        assert.equal(await progress(), `Найдено ${count} из ${items.length}`);
        assert.equal(await cues('found'), foundBeforeChapter + count);
        await delay(590);
        assert.equal((await saved()).found.length, count);
        await evaluate('globalThis.rejectProgressCommit = false');
        await click('Повторить');
      }
      assert.equal(await progress(), `Найдено ${count + 1} из ${items.length}`, item.id);
      assert.equal(await cues('found'), foundBeforeChapter + count + 1);
      if (index === 0 && count === 1) {
        assert.equal(await evaluate('document.querySelectorAll(".target-exit").length'), 2);
      }
      if (index === 1) assert.equal(await evaluate('document.querySelectorAll(".target-exit").length'), 0);
    }
    if (index === 0) {
      assert.equal(await evaluate('Boolean(document.querySelector(".target-exit")) && document.querySelector(".targets").hidden'), true);
      assert.equal((await saved()).found.length, items.length);
      assert.equal(await evaluate('typeof setGalleryGameForeground'), 'function');
      await evaluate('setGalleryGameForeground(false)');
      await delay(620);
      assert.equal(await progress(), `Найдено ${items.length} из ${items.length}`);
      assert.equal(await evaluate('testCommits.filter(item => item.state.episode === 1).length'), 0);
      await evaluate('setGalleryGameForeground(true)');
      await sleepUntil(() => evaluate('document.querySelectorAll(".target-exit").length === 0'));
      await sleepUntil(() => evaluate('Boolean(document.querySelector(".dialog"))'));
      assert.equal((await saved()).screen, 'board');
      assert.equal(await cues('found'), foundBeforeChapter + items.length);
      assert.equal(await cues('page'), 1);
      assert.equal(await evaluate('testCommits.filter(item => item.state.episode === 1 && item.rejected).length'), 1);
      await evaluate('globalThis.rejectDestinationCommit = false');
      await click('Повторить');
      assert.equal((await saved()).episode, 1);
      assert.equal(await evaluate('Boolean(document.querySelector("#app.turning .play"))'), true);
      console.log('Accepted final find survives a paused hold and destination save retry without replaying either effect.');
    } else if (index === 1) {
      await evaluate(`globalThis.usedReducedMotionFade = false;
        new MutationObserver(() => {
          if (document.querySelector('#app.turning')) globalThis.usedReducedMotionFade = true;
        }).observe(document.querySelector('#app'), { attributes: true, attributeFilter: ['class'] });`);
    } else {
      assert.equal((await saved()).screen, 'board');
      assert.equal((await saved()).found.length, items.length);
      await sleepUntil(() => evaluate('JSON.parse(localStorage.getItem("mock-native-progress")).episode === 3'));
      assert.equal(await evaluate('Boolean(document.querySelector("#app.turning"))'), true);
      assert.equal(await cues('01'), 1);
      assert.equal(await cues('page'), 3);
      assert.equal(await cues('found'), await evaluate('GAME_CONTENT.episodes.slice(0, 3).reduce((sum, item) => sum + (item.targets || item.changes).length, 0)'));
      await loadHome();
      await click('Продолжить');
    }
    console.log(`Chapter ${index + 1}: ${items.length} taps, hint and wrong tap passed.`);
    const destination = names[index + 1] || 'Имя в альбоме';
    await sleepUntil(() => evaluate(`document.querySelector("h1")?.textContent === ${JSON.stringify(destination)}
      && !document.querySelector("#app.turning")`));
    if (index === 1) assert.equal(await evaluate('globalThis.usedReducedMotionFade'), false);
  }
  assert.equal(await heading(), names[3]);
  assert.match(await evaluate('document.querySelector(".journal-location").textContent'), /Сцена 4 из 10/);
  const generatedSize = await imageSize(3);
  const generated = await evaluate('GAME_CONTENT.episodes[3].targets');
  await click('Открыть картину');
  await waitImage(generatedSize);
  await tap(generated[0], 0, generatedSize);
  assert.deepEqual((await saved()).found, [generated[0].id]);

  await saveBoard(9, 0);
  await loadHome();
  await click('Продолжить');
  await sleepUntil(() => evaluate('document.querySelector(".eyebrow")?.textContent.includes("Глава 2 из 10")'));
  assert.match(await evaluate('document.querySelector(".journal-location").textContent'), /Сцена 1 из 10/);
  assert.equal((await saved()).episode, 10);

  await saveBoard(99, 1);
  await loadHome();
  const finalSize = await imageSize(99);
  const finalClue = await evaluate('GAME_CONTENT.episodes[99].changes.at(-1)');
  await click('Продолжить');
  await waitImage(finalSize);
  await tap(finalClue, 1, finalSize);
  await sleepUntil(() => evaluate('document.querySelector("h1")?.textContent === "Имя в альбоме"'));
  assert.equal(await heading(), 'Имя в альбоме');
  await click('Об игре');
  await verifyAboutLink();
  await click('Закрыть');
  assert.equal((await saved()).episode, 99);
  await loadHome();
  await call('Emulation.setDeviceMetricsOverride', { width: 560, height: 260, deviceScaleFactor: 2, mobile: true });
  const compactHome = await evaluate(`(() => {
    const actions = document.querySelector('.home .editorial-actions');
    const bounds = Array.from(actions.children, child => child.getBoundingClientRect());
    return {
      count: bounds.length,
      rows: new Set(bounds.map(rect => rect.top)).size,
      visible: bounds.every(rect => rect.width >= 48 && rect.height >= 48
        && rect.left >= 0 && rect.right <= innerWidth && rect.top >= 0 && rect.bottom <= innerHeight)
    };
  })()`);
  assert.deepEqual(compactHome, { count: 6, rows: 3, visible: true }, 'saved Russian home at 560 × 260');
  await call('Emulation.setDeviceMetricsOverride', { width: 520, height: 270, deviceScaleFactor: 2, mobile: true });
  assert.deepEqual(await supportLink(), expectedSupport);
  await click('Настройки');
  await chooseLanguage('en');
  assert.ok(await evaluate(`(() => {
    const control = document.querySelector('.language-select').getBoundingClientRect();
    return control.height >= 48 && control.top >= 0 && control.bottom <= innerHeight;
  })()`));
  await click('Close');
  await click('Feedback');
  assert.deepEqual(await feedbackLinks(), [[
    ['Leave feedback', recipient + 'feedback&lang=en'], ['Report a bug', recipient + 'bug&lang=en&scene=100']
  ], 'babanin.dima@gmail.com', 'text']);
  await click('Close');
  await click('Settings');
  await chooseLanguage('auto');
  await click('Закрыть');
  await call('Emulation.setDeviceMetricsOverride', { width: 780, height: 350, deviceScaleFactor: 2, mobile: true });
  await click('Продолжить');
  assert.equal(await heading(), 'Имя в альбоме');
  await click('В меню');
  await click('Начать заново');
  await click('Отмена');
  await click('Продолжить');
  assert.equal(await heading(), 'Имя в альбоме');
  await click('В меню');
  await click('Начать заново');
  await evaluate('document.querySelector(".dialog .primary").click()');
  assert.equal(await heading(), names[0]);

  await saveBoard(0, 0);
  await loadHome();
  await evaluate(`globalThis.testHidden = true;
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => globalThis.testHidden });
    document.dispatchEvent(new Event('visibilitychange')); `);
  await click('Продолжить');
  await delay(620);
  assert.equal((await saved()).screen, 'board');
  await evaluate('globalThis.testHidden = false; document.dispatchEvent(new Event("visibilitychange"));');
  await evaluate(`document.querySelector('.play button[aria-label="В меню"]').click()`);
  await delay(620);
  assert.equal(await heading(), 'Секреты великого искусства');
  assert.equal((await saved()).screen, 'board');
  await evaluate('globalThis.rejectDestinationCommit = true');
  await click('Продолжить');
  await sleepUntil(() => evaluate('Boolean(document.querySelector(".dialog"))'));
  await evaluate('leaveForHome()');
  assert.equal(await heading(), 'Секреты великого искусства');
  assert.equal((await saved()).found.length, await evaluate('GAME_CONTENT.episodes[0].targets.length'));
  await click('Продолжить');
  await sleepUntil(() => evaluate('Boolean(document.querySelector(".dialog"))'));
  await call('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 9, y: 9 }] });
  await call('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  assert.equal(await heading(), 'Секреты великого искусства');
  await click('Продолжить');
  await sleepUntil(() => evaluate('Boolean(document.querySelector(".dialog"))'));
  await click('Отмена');
  assert.equal(await heading(), 'Секреты великого искусства');
  await evaluate('globalThis.rejectDestinationCommit = false');
  await click('Продолжить');
  await sleepUntil(() => evaluate(`document.querySelector("h1")?.textContent === ${JSON.stringify(names[1])}`));
  assert.equal(await cues('found'), 0);
  assert.equal(await cues('page'), 0);
  assert.equal(await evaluate('testCommits.filter(item => item.state.episode === 1 && !item.rejected).length'), 1);
  await evaluate(`localStorage.setItem('mock-native-progress', JSON.stringify({
    episode: 2, screen: 'epilogue', found: GAME_CONTENT.legacyTargetIds[2], complete: true
  }));`);
  await loadHome();
  await click('Продолжить');
  assert.equal(await heading(), names[3]);
  assert.deepEqual(await saved(), { version: 2, episode: 3, found: [], screen: 'journal', complete: false });
  await evaluate(`localStorage.setItem('mock-native-progress',
    JSON.stringify({ episode: 2, screen: 'board', found: [], complete: false }));`);
  await call('Page.reload');
  await sleepUntil(() => evaluate('document.querySelector("h1")?.textContent === "Секреты великого искусства"'), true);
  await evaluate(`globalThis.Image = class extends Image {
    set src(value) {
      if (value === GAME_CONTENT.episodes[2].image) queueMicrotask(() => this.onerror(new Event('error')));
      else super.src = value;
    }
  };`);
  await click('Продолжить');
  assert.match(await evaluate('document.querySelector(".play.compare [role=status]").textContent'),
    /Не удалось открыть картину/);
  assert.deepEqual(client.failures, []);
  console.log('Generated scene, chapter two, episode 100, old epilogue migration, and the final autosave all passed.');
  console.log('Comparison image-load failure remains visible and announced without a healthy-state footer.');
}

async function main() {
  assert.ok(process.env.CHROME_BIN, 'Set CHROME_BIN to a Chromium browser executable.');
  const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'letter-browser-'));
  const server = staticServer().listen(0, '127.0.0.1');
  const browser = spawn(process.env.CHROME_BIN, [
    '--headless', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--remote-debugging-port=0',
    '--autoplay-policy=no-user-gesture-required', '--mute-audio',
    `--user-data-dir=${profile}`, 'about:blank'
  ], { stdio: 'ignore', windowsHide: true });
  let client;
  try {
    await once(server, 'listening');
    const port = await devtoolsPort(profile);
    const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    client = await connect(targets.find(target => target.type === 'page'));
    await play(client, `http://127.0.0.1:${server.address().port}/index.html`);
  } finally {
    client?.socket.close();
    browser.kill();
    if (browser.exitCode === null && browser.signalCode === null) await once(browser, 'exit');
    server.close();
    await fs.rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}

module.exports = { devtoolsPort };

if (require.main === module) {
  main().catch(error => {
    console.error(error);
    process.exitCode = 1;
  });
}
