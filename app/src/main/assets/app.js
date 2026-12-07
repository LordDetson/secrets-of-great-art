(() => {
  'use strict';

  const content = globalThis.GAME_CONTENT;
  const englishContent = globalThis.GAME_CONTENT_EN;
  const game = globalThis.LetterGame;
  const root = document.getElementById('app');
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const completedBoardHold = 500;
  let storage;
  try {
    storage = window.localStorage;
  } catch {
    // The Android build keeps settings in native storage.
  }
  const language = globalThis.LetterI18n.createSettings(globalThis.LetterLanguage, storage,
    navigator.languages?.[0] || navigator.language);
  let ui = language.strings;
  const audioSettings = globalThis.LetterAudio.createSettings(globalThis.LetterProgress, storage);
  const sound = globalThis.LetterAudio.start(audioSettings.value, content.music || []);
  if (globalThis.LetterProgress) storage = game.nativeStorage(globalThis.LetterProgress, storage);
  const session = game.createSession(content, storage);
  let view = 'home';
  let boards;
  let dialog;
  let priorFocus;
  let settingsOpener;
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

  function localizedEpisode(chapter) {
    return language.language === 'en' ? englishContent.scenes[chapter.id] : chapter;
  }

  function localizedItem(name) {
    return language.language === 'en' ? englishContent.itemNames[name] : name;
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
    showDialog(ui.transitionError, element('p', '', ui.transitionHelp), [
        button(ui.cancel, goHome),
        button(ui.retry, () => {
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
    showDialog(ui.progressError, element('p', '', ui.progressHelp), [
      button(ui.cancel, dismissDialog),
      button(ui.retry, () => keepProgress(write, proceed), 'primary')
    ]);
  }

  function dismissDialog() {
    if (!dialog) return;
    clearInterval(trackUpdateTimer);
    dialog.remove();
    dialog = null;
    if (priorFocus instanceof HTMLElement) priorFocus.focus();
  }

  function showDialog(title, body, actions, onDismiss = dismissDialog, initialFocus) {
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
    const focusable = panel.querySelectorAll('button:not(:disabled), a[href], select:not(:disabled)');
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
    (initialFocus || panel.querySelector('button:not(:disabled)')).focus();
  }

  function confirmRestart() {
    showDialog(ui.restartQuestion, element('p', '', ui.restartWarning), [
      button(ui.cancel, dismissDialog),
      button(ui.restart, () => keepProgress(session.restart, () => switchTo('journal')), 'primary')
    ]);
  }

  function credits() {
    const artwork = element('ul');
    for (const chapter of content.episodes) {
      const item = element('li', '', localizedEpisode(chapter).credit || chapter.credit);
      if (chapter.source) item.append(element('span', 'credit-url', chapter.source));
      artwork.append(item);
    }
    const note = element('p', '', ui.artworkNote);
    const music = element('ul');
    for (const { title, source, artist } of content.music || []) {
      const track = element('li', '', language.language === 'ru' ? `${artist} · «${title}»` : `${artist} · “${title}”`);
      track.append(element('span', 'credit-url', source));
      music.append(track);
    }
    const license = element('p', '', ui.musicLicense);
    license.append(element('span', 'credit-url', 'https://creativecommons.org/licenses/by/4.0/'));
    const edits = element('p', '', ui.musicEdits);
    const source = element('p');
    source.append(link(ui.source, 'https://github.com/LordDetson/secrets-of-great-art'));
    const body = element('div', 'dialog-content');
    body.append(element('h3', '', ui.openSource), element('p', '', ui.sourceLicense), source,
      element('h3', '', ui.music), music, license, edits,
      element('h3', '', ui.artwork), artwork, note);
    showDialog(ui.about, body, [button(ui.close, dismissDialog)]);
  }

  function feedback() {
    const address = 'babanin.dima@gmail.com';
    const route = `mailto:${address}?game-action=`;
    const locale = `&lang=${language.language}`;
    const index = session.state.episode;
    const scene = session.hasSave && Number.isInteger(index) && index >= 0 && index < content.episodes.length
      ? `&scene=${index + 1}` : '';
    const body = element('div', 'dialog-content');
    const actions = element('div', 'feedback-actions');
    actions.append(link(ui.leaveFeedback, route + 'feedback' + locale, 'button'),
      link(ui.reportBug, route + 'bug' + locale + scene, 'button'));
    body.append(actions, element('p', '', ui.mailFallback), element('p', 'feedback-address', address));
    showDialog(ui.feedback, body, [button(ui.close, dismissDialog)]);
  }

  function settings(focusLanguage = false) {
    const body = element('div', 'dialog-content');
    const currentTrack = element('p', 'current-track');
    currentTrack.setAttribute('aria-live', 'polite');
    function updateTrack() {
      const track = sound.getCurrentTrack();
      const text = track ? `${track.title} · ${track.artist}` : ui.musicPaused;
      if (currentTrack.textContent !== text) {
        currentTrack.textContent = text;
        currentTrack.classList.toggle('playing', Boolean(track));
      }
    }

    const status = element('p', 'settings-status');
    status.setAttribute('role', 'status');
    for (const [key, name] of [['music', ui.music], ['effects', ui.effects]]) {
      const row = element('div', 'setting-row');
      const control = button('', toggle, 'audio-switch', name);
      control.setAttribute('role', 'switch');
      function update() {
        const enabled = audioSettings.value[key];
        control.textContent = enabled ? ui.on : ui.off;
        control.setAttribute('aria-checked', String(enabled));
      }
      function toggle() {
        if (audioSettings.set(key, !audioSettings.value[key])) {
          sound.applySettings(audioSettings.value);
          update();
          updateTrack();
          status.textContent = '';
        } else {
          status.textContent = ui.settingsError;
        }
      }
      update();
      row.append(element('span', '', name), control);
      body.append(row);
      if (key === 'music') body.append(currentTrack);
    }
    const row = element('label', 'setting-row');
    const select = element('select', 'button language-select');
    for (const [value, name] of [['auto', ui.automatic], ['ru', 'Русский'], ['en', 'English']]) {
      const option = element('option', '', name);
      option.value = value;
      if (value !== 'auto') option.lang = value;
      select.append(option);
    }
    select.value = language.preference;
    select.addEventListener('change', () => {
      if (!language.set(select.value)) {
        select.value = language.preference;
        status.textContent = ui.settingsError;
        return;
      }
      render();
      settingsOpener.focus();
      settings(true);
    });
    row.append(element('span', '', ui.language), select);
    body.append(row, status);
    updateTrack();
    showDialog(ui.settings, body, [button(ui.close, dismissDialog)], dismissDialog, focusLanguage ? select : undefined);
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
    artwork.append(img, element('figcaption', '', localizedEpisode(chapter).credit || chapter.credit));
    section.append(copy, artwork);
    return section;
  }

  function home() {
    const text = language.language === 'en' ? englishContent : content;
    const controls = [button(session.hasSave ? ui.resume : ui.start, start, 'primary')];
    if (session.hasSave) controls.push(button(ui.restart, confirmRestart));
    settingsOpener = button(ui.settings, () => settings());
    controls.push(settingsOpener, button(ui.about, credits), button(ui.feedback, feedback),
      link(ui.support, `https://lorddetson.github.io/?lang=${language.language}`, 'button'));
    return editorial({
      label: text.subtitle,
      heading: text.title,
      prose: text.intro,
      chapter: content.episodes[0],
      controls
    });
  }

  function journal() {
    const index = session.state.episode;
    const chapter = Math.floor(index / 10);
    const chapters = language.language === 'en' ? englishContent.chapters : content.chapters;
    const scene = localizedEpisode(episode());
    const location = chapters
      ? `${chapters[chapter]} · ${ui.scene(index % 10 + 1)}`
      : '';
    return editorial({
      label: ui.journal(chapter + 1, chapters?.length || 1),
      heading: scene.title,
      location,
      prose: scene.journal,
      chapter: episode(),
      controls: [
        button(episode().changes ? ui.compare : ui.openArtwork, openBoard, 'primary'),
        button(ui.menu, () => switchTo('home'))
      ]
    });
  }

  function epilogue() {
    return editorial({
      label: ui.epilogue,
      heading: ui.epilogueTitle,
      prose: language.language === 'en' ? englishContent.epilogue : content.epilogue,
      chapter: episode(),
      controls: [button(ui.menu, () => switchTo('home'), 'primary'), button(ui.about, credits)]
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
      const row = element('li', 'target-row', localizedItem(item.name));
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
    const title = localizedEpisode(chapter).title;
    const compare = Boolean(chapter.changes);
    const allItems = chapter.targets || chapter.changes;
    const panel = element('section', compare ? 'play compare' : 'play');
    panel.setAttribute('aria-label', title);
    const boardGrid = element('div', 'boards');
    const instructions = element('p', compare ? 'sr-only' : 'instructions');
    instructions.id = 'board-instructions';
    const progress = element('p', 'progress');
    const targets = compare ? null : element('ul', 'targets');
    const feedback = element('p', 'sr-only');
    feedback.setAttribute('aria-live', 'polite');
    const hint = button('?', () => boards.hint(game.hintTarget(content, session.state)), 'icon', ui.hint);
    const menu = button('‹', () => switchTo('home'), 'icon', ui.menu);

    const canvases = [];
    for (const label of compare ? [ui.original, ui.copy] : [title]) {
      const figure = element('figure', 'board');
      const canvas = element('canvas');
      canvas.setAttribute('role', 'img');
      canvas.setAttribute('aria-label', label);
      canvas.setAttribute('aria-describedby', instructions.id);
      canvases.push(canvas);
      figure.append(canvas);
      boardGrid.append(figure);
    }

    function showProgress(foundId) {
      const state = session.state;
      const finished = game.isFinished(content, state);
      progress.textContent = ui.found(state.found.length, allItems.length);
      if (targets) updateTargets(targets, game.visibleTargets(content, state), foundId, panel);
      const instruction = language.language === 'en' ? englishContent.instructions[chapter.instructions] : chapter.instructions;
      instructions.textContent = finished ? ui.finished : instruction;
      hint.disabled = finished;
    }

    if (compare) {
      const header = element('header', 'compare-top');
      header.append(menu, progress, hint);
      panel.append(header, boardGrid, instructions);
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
        feedback.textContent = ui.foundItem(localizedItem(match.name));
        showProgress(id);
        boards.draw();
        scheduleCompletion();
      });
    }

    boards = globalThis.LetterBoards.createBoards(canvases, chapter, () => session.state.found, onTap, () => {
      const message = ui.imageError;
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
    ui = language.strings;
    document.documentElement.lang = language.language;
    document.title = language.language === 'en' ? englishContent.title : content.title;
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
