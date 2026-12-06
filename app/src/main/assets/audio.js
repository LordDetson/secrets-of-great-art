(() => {
  'use strict';

  const musicVolume = 0.45;
  const volume = { page: 0.84, found: 0.77 };
  const cueLifetimes = { page: 450, found: 550 };
  const maxPendingCues = 8;
  const silent = { play() {}, unlock() {}, setForeground() {}, clearPending() {}, applySettings() {} };
  const settingsKey = 'letter-under-frame.audio';

  function createSettings(bridge, storage) {
    const native = typeof bridge?.loadAudioSettings === 'function' && typeof bridge?.commitAudioSettings === 'function';
    const flags = { music: 1, effects: 2 };
    let bits = 3;
    try {
      const saved = native ? bridge.loadAudioSettings() : storage.getItem(settingsKey);
      if (/^[0-3]$/.test(String(saved))) bits = Number(saved);
    } catch {
      // Start with both settings enabled if preferences cannot be read.
    }
    return {
      get value() { return { music: Boolean(bits & flags.music), effects: Boolean(bits & flags.effects) }; },
      set(name, enabled) {
        const flag = flags[name];
        const updated = enabled ? bits | flag : bits & ~flag;
        if (updated === bits) return true;
        try {
          if (native) {
            if (bridge.commitAudioSettings(updated) !== true) return false;
          } else storage.setItem(settingsKey, String(updated));
        } catch {
          return false;
        }
        bits = updated;
        return true;
      }
    };
  }

  function createPlaylist(context, assets, load) {
    const output = context.createGain();
    output.gain.value = musicVolume;
    output.connect(context.destination);
    const failed = new Set();
    let current;
    let next;

    function fetchSlot(index) {
      const slot = { index };
      Promise.resolve().then(() => load(assets[index], true)).then(buffer => {
        if (!(buffer.duration > 0)) throw new Error('Empty music segment.');
        slot.buffer = buffer;
        ensure();
      }).catch(() => {
        failed.add(slot.index);
        ensure();
      });
      return slot;
    }

    function following(index) {
      for (let offset = 1; offset <= assets.length; offset++) {
        const candidate = (index + offset) % assets.length;
        if (!failed.has(candidate)) return fetchSlot(candidate);
      }
      return null;
    }

    function schedule(slot, time) {
      if (!slot?.buffer) return;
      const source = context.createBufferSource();
      source.buffer = slot.buffer;
      source.connect(output);
      const when = Math.max(time, context.currentTime);
      slot.end = when + slot.buffer.duration;
      slot.buffer = null;
      source.onended = () => {
        source.onended = null;
        source.disconnect();
        if (slot !== current) return;
        current = next;
        next = null;
        ensure();
      };
      source.start(when);
    }

    function ensure() {
      if (!assets.length || context.state !== 'running') return;
      if (!current) current = following(-1);
      else if (failed.has(current.index)) current = following(current.index);
      if (!current) return;
      schedule(current, context.currentTime + 0.04);
      if (current.end === undefined) return;
      if (!next || failed.has(next.index)) next = following(next?.index ?? current.index);
      schedule(next, current.end);
    }

    return { ensure, setEnabled: enabled => { output.gain.value = enabled ? musicVolume : 0; } };
  }

  function createSound(context, load, initiallyForeground = true, now = () => performance.now(), playlist) {
    const buffers = {};
    const effects = new Set();
    let pending = [];
    let foreground = initiallyForeground;
    let effectsEnabled = true;
    let suspending = false;
    let cueTimer;

    function startSource(name) {
      if (!foreground || context.state !== 'running' || !buffers[name]) return;
      try {
        const source = context.createBufferSource();
        const gain = context.createGain();
        source.buffer = buffers[name];
        gain.gain.value = volume[name];
        source.connect(gain);
        gain.connect(context.destination);
        source.start();
        effects.add(source);
        source.onended = () => effects.delete(source);
      } catch {
        // Audio output can become unavailable between requesting and starting a source.
      }
    }

    function flush() {
      clearTimeout(cueTimer);
      if (!foreground || !effectsEnabled) return;
      const currentTime = now();
      let nextDeadline = Infinity;
      pending = pending.filter(({ name, expires }) => {
        if (expires <= currentTime) return false;
        if (context.state === 'running' && buffers[name]) {
          startSource(name);
          return false;
        }
        nextDeadline = Math.min(nextDeadline, expires);
        return true;
      });
      if (pending.length) cueTimer = setTimeout(flush, Math.ceil(nextDeadline - currentTime));
    }

    function play(name) {
      if (!foreground || !effectsEnabled || !cueLifetimes[name]) return;
      if (pending.length === maxPendingCues) pending.shift();
      pending.push({ name, expires: now() + cueLifetimes[name] });
      flush();
    }

    function clearPending() {
      pending.length = 0;
      clearTimeout(cueTimer);
    }

    function stopEffects() {
      clearPending();
      for (const effect of effects) {
        try { effect.stop(); } catch { /* The effect may already have ended. */ }
      }
      effects.clear();
    }

    function applySettings(value) {
      playlist?.setEnabled(value.music);
      effectsEnabled = value.effects;
      if (!effectsEnabled) stopEffects();
    }

    function onStateChange() {
      if (foreground) {
        playlist?.ensure();
        flush();
      }
      else if (context.state === 'running') pause();
    }

    function unlock() {
      if (!foreground) return;
      if (context.state === 'running') {
        onStateChange();
        return;
      }
      try {
        context.resume().then(onStateChange, () => {});
      } catch {
        // A denied autoplay request can be retried on a later trusted gesture.
      }
    }

    function pause() {
      if (context.state !== 'running' || suspending) return;
      suspending = true;
      const resumeIfForeground = () => {
        suspending = false;
        if (foreground) unlock();
      };
      try {
        context.suspend().then(() => {
          resumeIfForeground();
          if (!foreground && context.state === 'running') pause();
        }, resumeIfForeground);
      } catch {
        resumeIfForeground();
      }
    }

    function setForeground(visible) {
      if (foreground === visible) return;
      foreground = visible;
      if (visible) unlock();
      else {
        stopEffects();
        pause();
      }
    }

    context.addEventListener('statechange', onStateChange);
    for (const name of Object.keys(volume)) {
      Promise.resolve().then(() => load(name)).then(buffer => {
        buffers[name] = buffer;
        flush();
      }).catch(() => {});
    }
    unlock();
    return { play, unlock, setForeground, clearPending, applySettings };
  }

  function createLoader(context, OfflineContext, request = fetch) {
    return async (asset, music = false) => {
      let decoder = context;
      if (music) {
        if (!OfflineContext) throw new Error('Offline audio decoding unavailable.');
        decoder = new OfflineContext(2, 1, 24000);
      }
      const response = await request(asset);
      if (!response.ok) throw new Error('Audio asset unavailable.');
      return decoder.decodeAudioData(await response.arrayBuffer());
    };
  }

  function start(settings, tracks) {
    const Context = globalThis.AudioContext || globalThis.webkitAudioContext;
    if (!Context) return silent;
    try {
      const context = new Context();
      const OfflineContext = globalThis.OfflineAudioContext || globalThis.webkitOfflineAudioContext;
      const load = createLoader(context, OfflineContext);
      const playlist = createPlaylist(context, tracks.map(track => track.asset), load);
      let nativeForeground = true;
      let pageVisible = true;
      const sound = createSound(context, name => load(`audio/${name}.ogg`), !document.hidden, undefined, playlist);
      sound.applySettings(settings);
      const sync = () => sound.setForeground(nativeForeground && pageVisible && !document.hidden);
      globalThis.setGalleryAudioForeground = visible => {
        nativeForeground = visible;
        sync();
      };
      const unlock = event => {
        if (event.isTrusted) sound.unlock();
      };
      document.addEventListener('pointerdown', unlock, true);
      document.addEventListener('keydown', unlock, true);
      document.addEventListener('visibilitychange', sync);
      window.addEventListener('pagehide', () => { pageVisible = false; sync(); });
      window.addEventListener('pageshow', () => { pageVisible = true; sync(); });
      return sound;
    } catch {
      return silent;
    }
  }

  globalThis.LetterAudio = { createSound, createLoader, createPlaylist, createSettings, start };
})();
