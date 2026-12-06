(() => {
  'use strict';

  const content = globalThis.GAME_CONTENT;
  const game = globalThis.LetterGame;
  const root = document.getElementById('app');
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const completedBoardHold = 500;
  let storage;
  try {
    storage = window.localStorage;
  } catch {
    // The Android build uses app-private native storage.
  }
  const audioSettings = globalThis.LetterAudio.createSettings(globalThis.LetterProgress, storage);
  const sound = globalThis.LetterAudio.start(audioSettings.value, content.music || []);
  if (globalThis.LetterProgress) storage = game.nativeStorage(globalThis.LetterProgress, storage);
  const session = game.createSession(content, storage);
  let view = 'home';
  let boards;
  let dialog;
  let priorFocus;
  let pageTurn;
  let dismissActiveDialog;
  let trackUpdateTimer;
  let completion;
  let nativeForeground = true;
  let pageVisible = true;

  function element(tag, className = '', value = '') {
    const node = document.createElement(tag);
    if (className) node.className = className;
    node.textContent = value;
    return node;
  }

  function button(label, action, decoration = '', accessibleLabel = '') {
    const control = element('button', `button ${decoration}`, label);
    control.type = 'button';
    if (accessibleLabel) {
      control.setAttribute('aria-label', accessibleLabel);
      control.title = accessibleLabel;
    }
    control.addEventListener('click', action);
    return control;
  }

  function link(label, url, className = '') {
    const anchor = element('a', className, label);
    anchor.setAttribute('href', url);
    return anchor;
  }

  function episode() {
    return content.episodes[session.state.episode];
  }

  function switchTo(nextView, preserveCues = false) {
    if (completion) clearTimeout(completion.timer);
    completion = null;
    if (!preserveCues) sound.clearPending();
    if (pageTurn) {
      pageTurn.animation.cancel();
      pageTurn = null;
      root.classList.remove('turning');
    }
    view = nextView;
    render();
  }

  function canAnimate() {
    return !reducedMotion.matches && typeof root.animate === 'function';
  }

  async function turnPage(destination, rustle = false) {
    if (rustle) sound.play('page');
    if (!canAnimate()) {
      switchTo(destination, true);
      return;
    }
    const departing = root.firstElementChild;
    root.classList.add('turning');
    departing.inert = true;
    const turn = { animation: departing.animate([{ opacity: 1 }, { opacity: 0 }],
      { duration: 155, easing: 'ease-in', fill: 'both' }) };
    pageTurn = turn;
    try {
      await turn.animation.finished;
      if (pageTurn !== turn) return;
      view = destination;
      render();
      const arriving = root.firstElementChild;
      arriving.inert = true;
      turn.animation = arriving.animate([{ opacity: 0 }, { opacity: 1 }],
        { duration: 185, easing: 'ease-out' });
      await turn.animation.finished;
      arriving.inert = false;
    } catch {
      // Leaving for the menu cancels the transition and replaces the animated view.
    } finally {
      if (pageTurn === turn) {
        pageTurn = null;
        root.classList.remove('turning');
      }
    }
  }

  function openBoard() {
    if (view !== 'journal' || pageTurn || dialog) return;
    const next = game.openEpisode(session.state);
    if (next !== session.state) keepProgress(() => session.update(next), () => turnPage('board', true));
  }

  function start() {
    keepProgress(() => session.update(session.state), () => switchTo(session.state.screen));
  }

  function inForeground() {
    return nativeForeground && pageVisible && !document.hidden;
  }

  function commitCompletion(task) {
    if (completion !== task || view !== 'board' || task.state !== session.state
        || !inForeground() || dialog) return;
    const next = game.nextEpisode(content, task.state);
    if (session.update(next)) {
      completion = null;
      turnPage(next.screen);
      return;
    }
    const goHome = () => switchTo('home');
    showDialog('Не удалось сохранить переход',
      element('p', '', 'Все находки сохранены. Повторите переход или вернитесь в меню.'), [
        button('Отмена', goHome),
        button('Повторить', () => {
          if (!inForeground()) return;
          dismissDialog();
          commitCompletion(task);
        }, 'primary')
      ], goHome);
  }

  function syncCompletion() {
    const task = completion;
    if (!task) return;
    if (!inForeground() || dialog) {
      if (task.timer !== null) {
        clearTimeout(task.timer);
        task.timer = null;
        task.remaining = Math.max(0, task.deadline - performance.now());
      }
      return;
    }
    if (task.timer !== null) return;
    task.deadline = performance.now() + task.remaining;
    task.timer = setTimeout(() => {
      task.timer = null;
      task.remaining = 0;
      commitCompletion(task);
    }, task.remaining);
  }

  function scheduleCompletion() {
    if (completion || dialog || !game.isFinished(content, session.state)) return;
    completion = { state: session.state, remaining: completedBoardHold, timer: null };
    syncCompletion();
  }

  function keepProgress(write, proceed) {
    if (write()) {
      dismissDialog();
      proceed();
      return;
    }
    showDialog('Не удалось сохранить прогресс', element('p', '', 'Повторите попытку. Прежнее сохранение доступно.'), [
      button('Отмена', dismissDialog),
      button('Повторить', () => keepProgress(write, proceed), 'primary')
    ]);
  }

  function dismissDialog() {
    if (!dialog) return;
    clearInterval(trackUpdateTimer);
    dialog.remove();
    dialog = null;
    if (priorFocus instanceof HTMLElement) priorFocus.focus();
  }

  function showDialog(title, body, actions, onDismiss = dismissDialog) {
    dismissDialog();
    priorFocus = document.activeElement;
    dialog = element('div', 'backdrop');
    dismissActiveDialog = onDismiss;
    const panel = element('section', 'dialog');
    const heading = element('h2', '', title);
    heading.id = 'dialog-title';
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-modal', 'true');
    panel.setAttribute('aria-labelledby', heading.id);
    const bar = element('div', 'dialog-actions');
    bar.append(...actions);
    panel.append(heading, body, bar);
    dialog.append(panel);
    let pressedBackdrop = false;
    dialog.addEventListener('pointerdown', event => { pressedBackdrop = event.target === dialog; });
    dialog.addEventListener('click', event => {
      if (pressedBackdrop && event.target === dialog) onDismiss();
      pressedBackdrop = false;
    });
    const focusable = panel.querySelectorAll('button:not(:disabled), a[href]');
    dialog.addEventListener('keydown', event => {
      if (event.key !== 'Tab') return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if ((event.shiftKey && document.activeElement === first) || (!event.shiftKey && document.activeElement === last)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      }
    });
    root.append(dialog);
    panel.querySelector('button:not(:disabled)').focus();
  }

  function confirmRestart() {
    showDialog('Начать заново?', element('p', '', 'Текущий прогресс будет стёрт.'), [
      button('Отмена', dismissDialog),
      button('Начать заново', () => keepProgress(session.restart, () => switchTo('journal')), 'primary')
    ]);
  }

  function credits() {
    const artwork = element('ul');
    for (const chapter of content.episodes) {
      const item = element('li', '', chapter.credit);
      if (chapter.source) item.append(element('span', 'credit-url', chapter.source));
      artwork.append(item);
    }
    const note = element('p', '', 'Репродукции из открытой коллекции музея. Письмо и ключ нарисованы для игры.');
    const music = element('ul');
    for (const { title, source, artist } of content.music || []) {
      const track = element('li', '', `${artist} · «${title}»`);
      track.append(element('span', 'credit-url', source));
      music.append(track);
    }
    const license = element('p', '', 'Лицензия музыки · CC BY 4.0');
    license.append(element('span', 'credit-url', 'https://creativecommons.org/licenses/by/4.0/'));
    const edits = element('p', '', 'Записи обрезаны, выровнены по громкости и преобразованы в Ogg Vorbis. В игре композиции сменяют друг друга плавно.');
    const source = element('p');
    source.append(link('Исходный код на GitHub', 'https://github.com/LordDetson/secrets-of-great-art'));
    const body = element('div', 'dialog-content');
    body.append(element('h3', '', 'Игра с открытым исходным кодом'),
      element('p', '', 'Исходный код распространяется по лицензии GNU GPL версии 3 или более поздней.'), source,
      element('h3', '', 'Музыка'), music, license, edits,
      element('h3', '', 'Иллюстрации'), artwork, note);
    showDialog('Об игре', body, [button('Закрыть', dismissDialog)]);
  }

  function settings() {
    const body = element('div', 'dialog-content');
    const currentTrack = element('p', 'current-track');
    currentTrack.setAttribute('aria-live', 'polite');
    function updateTrack() {
      const track = sound.getCurrentTrack();
      const text = track ? `${track.title} · ${track.artist}` : 'Музыка не играет';
      if (currentTrack.textContent !== text) {
        currentTrack.textContent = text;
        currentTrack.classList.toggle('playing', Boolean(track));
      }
    }

    const status = element('p', 'settings-status');
    status.setAttribute('role', 'status');
    for (const [key, name] of [['music', 'Музыка'], ['effects', 'Звуки']]) {
      const row = element('div', 'setting-row');
      const control = button('', toggle, 'audio-switch', name);
      control.setAttribute('role', 'switch');
      function update() {
        const enabled = audioSettings.value[key];
        control.textContent = enabled ? 'Вкл.' : 'Выкл.';
        control.setAttribute('aria-checked', String(enabled));
      }
      function toggle() {
        if (audioSettings.set(key, !audioSettings.value[key])) {
          sound.applySettings(audioSettings.value);
          update();
          updateTrack();
          status.textContent = '';
        } else {
          status.textContent = 'Не удалось сохранить настройку. Повторите попытку.';
        }
      }
      update();
      row.append(element('span', '', name), control);
      body.append(row);
      if (key === 'music') body.append(currentTrack);
    }
    body.append(status);
    updateTrack();
    showDialog('Настройки', body, [button('Закрыть', dismissDialog)]);
    trackUpdateTimer = setInterval(updateTrack, 100);
  }

  function editorial({ label, heading, location, prose, chapter, controls }) {
    const section = element('section', `editorial ${view}`);
    const copy = element('div', 'editorial-copy');
    const scroll = element('div', 'copy-scroll');
    scroll.append(element('p', 'eyebrow', label), element('h1', '', heading));
    if (location) scroll.append(element('p', 'journal-location', location));
    for (const paragraph of [].concat(prose)) scroll.append(element('p', '', paragraph));
    const actions = element('div', 'editorial-actions');
    actions.append(...controls);
    copy.append(scroll, actions);

    const artwork = element('figure', 'editorial-image');
    const img = element('img');
    img.src = chapter.image;
    img.alt = '';
    artwork.append(img, element('figcaption', '', chapter.credit));
    section.append(copy, artwork);
    return section;
  }

  function home() {
    const controls = [button(session.hasSave ? 'Продолжить' : 'Начать', start, 'primary')];
    if (session.hasSave) controls.push(button('Начать заново', confirmRestart));
    controls.push(button('Настройки', settings), button('Об игре', credits),
      link('Поддержать автора', 'https://lorddetson.github.io/?lang=ru', 'button'));
    return editorial({
      label: content.subtitle,
      heading: content.title,
      prose: content.intro,
      chapter: content.episodes[0],
      controls
    });
  }

  function journal() {
    const index = session.state.episode;
    const chapter = Math.floor(index / 10);
    const location = content.chapters
      ? `${content.chapters[chapter]} · Сцена ${index % 10 + 1} из 10`
      : '';
    return editorial({
      label: `Дневник Юли · Глава ${chapter + 1} из ${content.chapters?.length || 1}`,
      heading: episode().title,
      location,
      prose: episode().journal,
      chapter: episode(),
      controls: [
        button(episode().changes ? 'Сравнить картины' : 'Открыть картину', openBoard, 'primary'),
        button('В меню', () => switchTo('home'))
      ]
    });
  }

  function epilogue() {
    return editorial({
      label: 'Эпилог',
      heading: 'Имя в альбоме',
      prose: content.epilogue,
      chapter: episode(),
      controls: [button('В меню', () => switchTo('home'), 'primary'), button('Об игре', credits)]
    });
  }

  function exitRow(row, position, panel) {
    const copy = element('div', 'target-row target-exit', row.textContent);
    copy.dataset.targetId = row.dataset.targetId;
    copy.setAttribute('aria-hidden', 'true');
    copy.style.left = `${position.left}px`;
    copy.style.top = `${position.top}px`;
    copy.style.width = `${position.width}px`;
    copy.style.height = `${position.height}px`;
    panel.append(copy);
    const slide = copy.animate([
      { opacity: 1, transform: 'translateX(0)' },
      { opacity: 0, transform: `translateX(${-position.right - 12}px)` }
    ], { duration: 245, easing: 'ease-in', fill: 'forwards' });
    slide.finished.then(() => copy.remove(), () => copy.remove());
  }

  function updateTargets(list, items, foundId, panel) {
    const existing = new Map(Array.from(list.children, row => [row.dataset.targetId, row]));
    const geometry = new Map();
    if (foundId && canAnimate()) {
      for (const [id, row] of existing) {
        geometry.set(id, row.getBoundingClientRect());
        row.getAnimations().forEach(animation => animation.cancel());
      }
      const departing = geometry.get(foundId);
      const clip = list.parentElement.getBoundingClientRect();
      if (departing && departing.top >= clip.top && departing.bottom <= clip.bottom) {
        exitRow(existing.get(foundId), departing, panel);
      }
    }
    const rows = items.map(item => {
      if (existing.has(item.id)) return existing.get(item.id);
      const row = element('li', 'target-row', item.name);
      row.dataset.targetId = item.id;
      return row;
    });
    list.replaceChildren(...rows);
    list.hidden = rows.length === 0;
    for (const row of rows) {
      const previous = geometry.get(row.dataset.targetId);
      if (previous) {
        const distance = previous.top - row.getBoundingClientRect().top;
        if (distance) row.animate([{ transform: `translateY(${distance}px)` }, { transform: 'none' }],
          { duration: 125, delay: 200, fill: 'backwards', easing: 'ease-out' });
      } else if (geometry.size) {
        row.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 110, delay: 225, fill: 'backwards' });
      }
    }
  }

  function board() {
    const chapter = episode();
    const compare = Boolean(chapter.changes);
    const allItems = chapter.targets || chapter.changes;
    const panel = element('section', compare ? 'play compare' : 'play');
    panel.setAttribute('aria-label', chapter.title);
    const boardGrid = element('div', 'boards');
    const instructions = element('p', 'instructions');
    const progress = element('p', 'progress');
    const targets = compare ? null : element('ul', 'targets');
    const feedback = element('p', 'sr-only');
    feedback.setAttribute('aria-live', 'polite');
    const hint = button('?', () => boards.hint(game.hintTarget(content, session.state)), 'icon', 'Подсказка');
    const menu = button('‹', () => switchTo('home'), 'icon', 'В меню');

    const canvases = [];
    for (const label of compare ? ['Оригинал', 'Рабочая копия'] : ['']) {
      const figure = element('figure', 'board');
      const canvas = element('canvas');
      canvas.setAttribute('role', 'img');
      canvas.setAttribute('aria-label', label || chapter.title);
      canvases.push(canvas);
      figure.append(canvas);
      boardGrid.append(figure);
    }

    function showProgress(foundId) {
      const state = session.state;
      const finished = game.isFinished(content, state);
      progress.textContent = `Найдено ${state.found.length} из ${allItems.length}`;
      if (targets) updateTargets(targets, game.visibleTargets(content, state), foundId, panel);
      instructions.textContent = finished ? 'Все детали найдены.' : chapter.instructions;
      hint.disabled = finished;
    }

    if (compare) {
      const header = element('header', 'compare-top');
      header.append(menu, progress, hint);
      panel.append(header, boardGrid);
    } else {
      const rail = element('aside', 'play-rail');
      const info = element('div', 'rail-info');
      info.append(instructions, targets);
      rail.append(menu, progress, info, hint);
      panel.append(rail, boardGrid);
    }
    panel.append(feedback);
    root.append(panel);
    showProgress();

    function onTap(x, y, imageHeightOverWidth) {
      if (dialog || pageTurn) return;
      const before = session.state;
      const changed = game.findTarget(content, before, x, y, imageHeightOverWidth);
      if (before === changed) return;
      const id = changed.found[changed.found.length - 1];
      const match = allItems.find(item => item.id === id);
      keepProgress(() => session.update(changed), () => {
        sound.play('found');
        feedback.textContent = `Найдено — ${match.name}`;
        showProgress(id);
        boards.draw();
        scheduleCompletion();
      });
    }

    boards = globalThis.LetterBoards.createBoards(canvases, chapter, () => session.state.found, onTap, () => {
      const message = 'Не удалось открыть картину. Вернитесь в меню и откройте её снова.';
      if (compare) {
        const status = element('p', 'board-error');
        status.setAttribute('role', 'status');
        boardGrid.append(status);
        status.textContent = message;
      } else {
        instructions.textContent = message;
      }
    });
    scheduleCompletion();
  }

  function render() {
    dismissDialog();
    if (boards) {
      boards.dispose();
      boards = null;
    }
    root.replaceChildren();
    if (view === 'board') board();
    else root.append(({ home, journal, epilogue })[view]());
  }

  globalThis.leaveForHome = () => {
    if (dialog) {
      dismissActiveDialog();
      return true;
    }
    if (view === 'home') return false;
    switchTo('home');
    return true;
  };
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape') globalThis.leaveForHome();
  });
  globalThis.setGalleryGameForeground = visible => {
    nativeForeground = visible;
    syncCompletion();
  };
  document.addEventListener('visibilitychange', syncCompletion);
  window.addEventListener('pagehide', () => { pageVisible = false; syncCompletion(); });
  window.addEventListener('pageshow', () => { pageVisible = true; syncCompletion(); });
  render();
})();
