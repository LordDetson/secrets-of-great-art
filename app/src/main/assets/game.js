(() => {
  'use strict';

  const SAVE_KEY = 'letter-under-frame.progress.v1';
  const SAVE_VERSION = 2;
  const fresh = () => ({ episode: 0, screen: 'journal', found: [], complete: false });
  const entry = (content, state) => content.episodes[state.episode];
  const items = (content, state) => {
    const episode = entry(content, state);
    return episode.targets || episode.changes;
  };
  const isFinished = (content, state) => state.found.length === items(content, state).length;

  function visibleTargets(content, state) {
    const remaining = items(content, state).filter(item => !state.found.includes(item.id));
    return entry(content, state).targets ? remaining.slice(0, 4) : remaining;
  }

  function openEpisode(state) {
    return state.screen === 'journal' ? { ...state, screen: 'board' } : state;
  }

  function nextEpisode(content, state) {
    if (state.screen !== 'board' || !isFinished(content, state)) return state;
    if (state.episode === content.episodes.length - 1) {
      return { ...state, screen: 'epilogue', complete: true };
    }
    return { ...fresh(), episode: state.episode + 1 };
  }

  function insidePolygon(polygon, x, y) {
    let inside = false;
    for (let index = 0, previous = polygon.length - 1; index < polygon.length; previous = index++) {
      const [ax, ay] = polygon[previous];
      const [bx, by] = polygon[index];
      const cross = (x - ax) * (by - ay) - (y - ay) * (bx - ax);
      if (Math.abs(cross) < 1e-10 && x >= Math.min(ax, bx) && x <= Math.max(ax, bx)
          && y >= Math.min(ay, by) && y <= Math.max(ay, by)) {
        return true;
      }
      if ((ay > y) !== (by > y) && x < (bx - ax) * (y - ay) / (by - ay) + ax) {
        inside = !inside;
      }
    }
    return inside;
  }

  function hitTarget(item, x, y, imageHeightOverWidth) {
    const prop = item.prop || (item.effect?.type === 'prop' && item.effect.prop);
    if (prop?.occluders?.some(polygon => insidePolygon(polygon, x, y))) return false;
    if (item.polygon) return insidePolygon(item.polygon, x, y);
    return Math.hypot(x - item.x, (y - item.y) * imageHeightOverWidth) <= item.radius;
  }

  function findTarget(content, state, x, y, imageHeightOverWidth) {
    if (state.screen !== 'board' || !(x >= 0 && x <= 1 && y >= 0 && y <= 1)) return state;
    let target;
    let closest = Infinity;
    for (const item of visibleTargets(content, state)) {
      if (!hitTarget(item, x, y, imageHeightOverWidth)) continue;
      const distance = Math.hypot(x - item.x, (y - item.y) * imageHeightOverWidth);
      if (distance < closest) {
        target = item;
        closest = distance;
      }
    }
    return target ? { ...state, found: [...state.found, target.id] } : state;
  }

  function hintTarget(content, state) {
    return state.screen === 'board' ? visibleTargets(content, state)[0] : undefined;
  }

  function readSave(content, raw) {
    try {
      const state = JSON.parse(raw);
      if (!state || !Number.isInteger(state.episode) || state.episode < 0
          || state.episode >= content.episodes.length || !Array.isArray(state.found)
          || !['journal', 'board', 'epilogue'].includes(state.screen)
          || state.complete !== (state.screen === 'epilogue')
          || (state.version !== undefined && state.version !== SAVE_VERSION)) return null;
      const legacy = state.version === undefined && content.legacyTargetIds;
      const chapter = entry(content, state);
      const eligible = legacy ? legacy[state.episode] : items(content, state).map(item => item.id);
      if (!eligible || (state.screen === 'journal' && state.found.length)) return null;
      const finalEpisode = (legacy || content.episodes).length - 1;
      if (state.complete && (state.episode !== finalEpisode || state.found.length !== eligible.length)) {
        return null;
      }
      const found = [];
      for (const id of state.found) {
        const remaining = eligible.filter(candidate => !found.includes(candidate));
        if (!(chapter.targets ? remaining.slice(0, 4) : remaining).includes(id)) return null;
        found.push(id);
      }
      const migrated = legacy && state.screen !== 'journal' && found.length === eligible.length
        ? { ...fresh(), episode: state.episode + 1 }
        : { episode: state.episode, screen: state.screen, found, complete: state.complete };
      return { state: migrated, needsWrite: state.version !== SAVE_VERSION };
    } catch {
      return null;
    }
  }

  function restore(content, raw) {
    return readSave(content, raw)?.state || fresh();
  }

  function createSession(content, storage) {
    let state = fresh();
    let hasSave = false;
    let needsWrite = false;
    try {
      const saved = readSave(content, storage.getItem(SAVE_KEY));
      if (saved) {
        state = saved.state;
        hasSave = true;
        needsWrite = saved.needsWrite;
      }
    } catch {
      // Fall back to the opening journal when a saved state cannot be read.
    }
    function update(next) {
      if (next === state && hasSave && !needsWrite && !storage.movePending) return true;
      try {
        storage.setItem(SAVE_KEY, JSON.stringify({ version: SAVE_VERSION, ...next }));
      } catch {
        return false;
      }
      state = next;
      hasSave = true;
      needsWrite = false;
      return true;
    }
    return {
      get state() { return state; },
      get hasSave() { return hasSave; },
      update,
      restart: () => update(fresh())
    };
  }

  function nativeStorage(bridge, previousStorage) {
    let movePending = false;
    return {
      get movePending() { return movePending; },
      getItem(key) {
        const saved = bridge.load();
        if (saved != null || !previousStorage) {
          movePending = false;
          return saved;
        }
        const previous = previousStorage.getItem(key);
        movePending = previous != null;
        return previous;
      },
      setItem(_key, payload) {
        if (bridge.commit(payload) !== true) throw new Error('Progress commit failed.');
        movePending = false;
      }
    };
  }

  const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

  function artRect(width, height, imageWidth, imageHeight, pose, horizontalAlignment = 0.5) {
    const scale = Math.min(width / imageWidth, height / imageHeight);
    const fitWidth = imageWidth * scale;
    const artWidth = fitWidth * pose.zoom;
    const artHeight = imageHeight * scale * pose.zoom;
    return {
      left: (width - fitWidth) * horizontalAlignment + fitWidth / 2 - pose.x * artWidth,
      top: height / 2 - pose.y * artHeight,
      width: artWidth, height: artHeight
    };
  }

  function toArt(x, y, area) {
    return { x: (x - area.left) / area.width, y: (y - area.top) / area.height };
  }

  function anchorPose(point, x, y, area, zoom) {
    return {
      zoom,
      x: clamp(point.x - (x - area.left - area.width / 2) / (area.width * zoom), 0, 1),
      y: clamp(point.y - (y - area.top - area.height / 2) / (area.height * zoom), 0, 1)
    };
  }

  globalThis.LetterGame = {
    fresh, visibleTargets, openEpisode, nextEpisode, hitTarget, findTarget, hintTarget, isFinished,
    restore, createSession, nativeStorage, clamp, artRect, toArt, anchorPose
  };
})();
