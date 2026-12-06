(() => {
  'use strict';

  const musicVolume = 0.45;
  const maxCrossfade = 6;
  const fadeIn = Float32Array.from({ length: 129 }, (_, index) => Math.sin(index * Math.PI / 256));
  const fadeOut = fadeIn.slice().reverse();
  const volume = { page: 0.84, found: 0.77 };
  const cueLifetimes = { page: 450, found: 550 };
  const maxPendingCues = 8;
  const silent = { play() {}, unlock() {}, setForeground() {}, clearPending() {}, applySettings() {}, getCurrentTrack: () => null };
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

  function createPlaylist(context, tracks, load, random = Math.random) {
    const output = context.createGain();
    output.gain.value = musicVolume;
    output.connect(context.destination);
    const failed = new Set();
    let remaining = [];
    let firstRound = true;
    let lastStarted;
    let enabled = true;
    let current;
    let next;

    function chooseTrack() {
      if (!remaining.length) {
        remaining = tracks.map((_, index) => index).filter(index => !failed.has(index));
        const first = firstRound ? 1 : 0;
        firstRound = false;
        for (let index = remaining.length - 1; index > first; index--) {
          const other = first + Math.floor(random() * (index - first + 1));
          [remaining[index], remaining[other]] = [remaining[other], remaining[index]];
        }
      }
      if (remaining[0] === lastStarted && remaining.length > 1) {
        const alternate = 1 + Math.floor(random() * (remaining.length - 1));
        [remaining[0], remaining[alternate]] = [remaining[alternate], remaining[0]];
      }
      return remaining.shift();
    }

    function discard(slot) {
      failed.add(slot.index);
      if (slot === current) current = null;
      if (slot === next) next = null;
      ensure();
    }

    function fetchSlot() {
      const index = chooseTrack();
      if (index === undefined) return null;
      const slot = { index };
      Promise.resolve().then(() => load(tracks[index].asset, true)).then(buffer => {
        if (!Number.isFinite(buffer?.duration) || buffer.duration <= 0) {
          discard(slot);
          return;
        }
        slot.buffer = buffer;
        ensure();
      }, () => discard(slot));
      return slot;
    }

    function schedule(slot, previous, crossfade = true) {
      const { duration } = slot.buffer;
      const now = context.currentTime;
      let start = now + (lastStarted === undefined ? 0.04 : 0);
      let overlap = 0;
      if (previous && now < previous.end) {
        const fadeLength = crossfade ? Math.min(maxCrossfade, previous.duration / 2, duration / 2) : 0;
        start = Math.max(now, previous.fadeInEnd, previous.end - fadeLength);
        overlap = previous.end - start;
      }
      let source;
      let gain;
      let schedulingFade = false;
      let started = false;
      try {
        source = context.createBufferSource();
        gain = context.createGain();
        source.buffer = slot.buffer;
        source.connect(gain);
        if (overlap > 0) {
          schedulingFade = true;
          gain.gain.setValueCurveAtTime(fadeIn, start, overlap);
          schedulingFade = false;
        }
        source.start(start);
        started = true;
        if (overlap > 0) {
          schedulingFade = true;
          previous.gain.gain.setValueCurveAtTime(fadeOut, start, overlap);
          schedulingFade = false;
        }
        gain.connect(output);
      } catch {
        source?.disconnect();
        gain?.disconnect();
        if (started) {
          try { source.stop(); } catch { /* The disconnected source cannot play. */ }
        }
        // The audio engine can clamp a late curve into the next fade window.
        if (schedulingFade) return schedule(slot, previous, false);
        discard(slot);
        return false;
      }
      Object.assign(slot, {
        start, duration, gain, end: start + duration,
        fadeInEnd: start + overlap, displayFrom: start + overlap / 2, buffer: null
      });
      lastStarted = slot.index;
      source.onended = () => {
        source.onended = null;
        source.disconnect();
        gain.disconnect();
        slot.ended = true;
        if (slot !== current) return;
        current = next?.ended ? null : next;
        next = null;
        ensure();
      };
      return true;
    }

    function ensure() {
      if (context.state !== 'running') return;
      if (!current) current = fetchSlot();
      if (!current) return;
      if (current.buffer && !schedule(current)) return;
      if (current.end === undefined) return;
      if (!next) next = fetchSlot();
      if (next?.buffer) schedule(next, current);
    }

    function getCurrentTrack() {
      if (!enabled || context.state !== 'running') return null;
      const now = context.currentTime;
      const active = now >= next?.displayFrom ? next : current;
      return now >= active?.start && now < active.end ? tracks[active.index] : null;
    }

    function setEnabled(value) {
      enabled = value;
      output.gain.value = enabled ? musicVolume : 0;
    }

    return { ensure, getCurrentTrack, setEnabled };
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

    function getCurrentTrack() {
      return foreground ? playlist?.getCurrentTrack() ?? null : null;
    }

    context.addEventListener('statechange', onStateChange);
    for (const name of Object.keys(volume)) {
      Promise.resolve().then(() => load(name)).then(buffer => {
        buffers[name] = buffer;
        flush();
      }).catch(() => {});
    }
    unlock();
    return { play, unlock, setForeground, clearPending, applySettings, getCurrentTrack };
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
      const playlist = createPlaylist(context, tracks, load);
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
