const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const turn = () => new Promise(resolve => setImmediate(resolve));
const script = path.join(__dirname, '../app/src/main/assets/audio.js');
if (fs.existsSync(script)) require(script);

function fakeContext(initial = 'suspended') {
  const started = [];
  const requests = [];
  const gains = [];
  const context = {
    state: initial,
    currentTime: 0,
    destination: {},
    addEventListener(_type, listener) { this.stateChanged = listener; },
    createGain() {
      const curves = [];
      const node = {
        curves,
        connected: false,
        gain: {
          value: 1,
          setValueCurveAtTime(values, at, duration) {
            if (context.renderDelay !== undefined) {
              at = Math.max(at, context.currentTime + context.renderDelay);
              if (curves.some(curve => at < curve.at + curve.duration && curve.at < at + duration)) {
                throw new DOMException('Overlapping gain curves', 'NotSupportedError');
              }
            }
            curves.push({ values, at, duration });
          }
        },
        connect() { this.connected = true; },
        disconnect() { this.disconnected = true; }
      };
      gains.push(node);
      return node;
    },
    createBufferSource() {
      return {
        connect(node) { this.output = node; },
        disconnect() { this.disconnected = true; },
        stop() { requests.push(`stop-${this.buffer.name}`); },
        start(at = 0) {
          if (context.rejectStart === this.buffer.name) throw new Error('Source rejected');
          started.push({ name: this.buffer.name, loop: Boolean(this.loop), at, source: this });
        }
      };
    },
    resume() {
      requests.push('resume');
      if (this.blockResume) return Promise.reject(new Error('Autoplay denied'));
      this.state = 'running';
      this.stateChanged();
      return Promise.resolve();
    },
    suspend() {
      requests.push('suspend');
      this.state = 'suspended';
      this.stateChanged();
      return Promise.resolve();
    }
  };
  return { context, started, requests, gains };
}

const tracks = (...names) => names.map(name => ({ asset: name, title: name, artist: 'Scott Buckley' }));

test('one continuous playlist survives several foreground pauses without duplicate sources', async () => {
  const { context, started, requests } = fakeContext();
  assert.equal(typeof globalThis.LetterAudio?.createSound, 'function');
  const playlist = LetterAudio.createPlaylist(context, tracks('first', 'second'), async name => ({ name, duration: 7 }));
  const sound = LetterAudio.createSound(context, async name => ({ name }), true, undefined, playlist);
  await turn();
  sound.setForeground(false);
  assert.equal(context.state, 'suspended');
  await turn();
  sound.play('page');
  sound.unlock();
  assert.equal(context.state, 'suspended');
  sound.setForeground(true);
  sound.unlock();
  sound.setForeground(false);
  sound.setForeground(true);
  await turn();
  assert.deepEqual(started.map(source => source.name), ['first', 'second']);
  assert.ok(started.every(source => !source.loop));
  assert.equal(requests.filter(request => request === 'suspend').length, 2);
});

test('a direct unlock and delayed decode each deliver a pending confirmed cue once', async () => {
  const { context, started, requests } = fakeContext();
  context.blockResume = true;
  assert.equal(typeof globalThis.LetterAudio?.createSound, 'function');
  let loadPage;
  const page = new Promise(resolve => { loadPage = resolve; });
  const sound = LetterAudio.createSound(context, name => name === 'page' ? page : Promise.resolve({ name }));
  await turn();
  assert.deepEqual(started, []);
  context.blockResume = false;
  const before = requests.length;
  sound.unlock();
  assert.equal(requests.length, before + 1);
  sound.play('page');
  sound.play('found');
  assert.deepEqual(started.map(source => source.name), ['found']);
  loadPage({ name: 'page' });
  await turn();
  assert.deepEqual(started.map(source => source.name), ['found', 'page']);
  sound.play('found');
  assert.deepEqual(started.map(source => source.name), ['found', 'page', 'found']);
});

test('delayed resume plays one pending effect, while expired, backgrounded and abandoned cues stay silent', async () => {
  const { context, started } = fakeContext();
  let time = 0;
  const resume = context.resume.bind(context);
  context.resume = () => Promise.resolve();
  const sound = LetterAudio.createSound(context, async name => ({ name }), true, () => time);
  await turn();
  sound.play('found');
  await resume();
  assert.deepEqual(started.map(source => source.name), ['found']);
  await context.suspend();
  sound.play('found');
  time += 2000;
  await resume();
  await context.suspend();
  sound.play('found');
  sound.clearPending();
  await resume();
  await context.suspend();
  sound.play('found');
  sound.setForeground(false);
  sound.setForeground(true);
  await resume();
  assert.deepEqual(started.map(source => source.name), ['found']);
});

test('only long playlist files are decoded by a 24 kHz offline context', async () => {
  const recorded = [];
  const context = { decodeAudioData(bytes) { recorded.push(['live', bytes]); return bytes; } };
  class OfflineContext {
    constructor(channels, frames, rate) { recorded.push(['offline context', channels, frames, rate]); }
    decodeAudioData(bytes) { recorded.push(['offline', bytes]); return bytes; }
  }
  const request = async url => ({ ok: true, arrayBuffer: async () => url });
  assert.equal(typeof LetterAudio.createLoader, 'function');
  const load = LetterAudio.createLoader(context, OfflineContext, request);
  await load('audio/page.ogg');
  await load('audio/found.ogg');
  await load('audio/music/01.ogg', true);
  assert.deepEqual(recorded, [
    ['live', 'audio/page.ogg'], ['live', 'audio/found.ogg'],
    ['offline context', 2, 1, 24000], ['offline', 'audio/music/01.ogg']
  ]);
});

test('gallery playback fails gracefully without an offline decoder while effects can still load', async () => {
  const context = { decodeAudioData: bytes => bytes };
  const request = async url => ({ ok: true, arrayBuffer: async () => url });
  assert.equal(typeof LetterAudio.createLoader, 'function');
  const load = LetterAudio.createLoader(context, undefined, request);
  await assert.rejects(load('audio/music/01.ogg', true), /Offline audio decoding unavailable/);
  assert.equal(await load('audio/page.ogg'), 'audio/page.ogg');
});

test('playlist uses a six-second equal-power fade and two slots with metadata switching at the midpoint', async () => {
  const { context, started, gains } = fakeContext('running');
  context.currentTime = 9;
  const requests = [];
  const catalog = tracks('one', 'two', 'three');
  const playlist = LetterAudio.createPlaylist(context, catalog, async file => {
    requests.push(file);
    return { name: file, duration: 30 };
  }, () => 0.99);
  playlist.ensure();
  await turn();
  assert.deepEqual(requests, ['one', 'two']);
  const [outgoing, incoming] = started;
  assert.equal(incoming.at, outgoing.at + 24);
  assert.equal(playlist.getCurrentTrack(), null);
  const [fadeOut] = outgoing.source.output.curves;
  const [fadeIn] = incoming.source.output.curves;
  assert.equal(fadeOut.at, incoming.at);
  assert.equal(fadeIn.at, incoming.at);
  assert.equal(fadeOut.duration, 6);
  assert.equal(fadeIn.duration, 6);
  assert.deepEqual([fadeOut.values[0], fadeOut.values.at(-1), fadeIn.values[0], fadeIn.values.at(-1)], [1, 0, 0, 1]);
  assert.ok(fadeOut.values.every((value, i) => Math.abs(value ** 2 + fadeIn.values[i] ** 2 - 1) < 1e-6));
  context.currentTime = incoming.at + 2.99;
  assert.equal(playlist.getCurrentTrack(), catalog[0]);
  context.currentTime = incoming.at + 3;
  assert.equal(playlist.getCurrentTrack(), catalog[1]);
  playlist.setEnabled(false);
  assert.equal(gains[0].gain.value, 0);
  assert.equal(playlist.getCurrentTrack(), null);
  playlist.setEnabled(true);
  assert.ok(gains[0].gain.value > 0);
  assert.equal(playlist.getCurrentTrack(), catalog[1]);
  context.state = 'suspended';
  assert.equal(playlist.getCurrentTrack(), null);
  context.state = 'running';
  assert.deepEqual(requests, ['one', 'two']);
  context.currentTime = outgoing.at + 30;
  outgoing.source.onended();
  await turn();
  assert.ok(outgoing.source.disconnected);
  assert.ok(outgoing.source.output.disconnected);
  assert.deepEqual(requests, ['one', 'two', 'three']);
  assert.equal(started[2].at, incoming.at + 24);
});

test('fresh builds pin the opener, shuffle both kinds of rounds and avoid adjacent boundary repeats', async () => {
  const catalog = tracks(...['First Snow', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J']);
  async function playRounds(random) {
    const { context, started } = fakeContext('running');
    const playlist = LetterAudio.createPlaylist(context, catalog, async name => ({ name, duration: 30 }), random);
    playlist.ensure();
    await turn();
    for (let i = 0; i < 28; i++) {
      context.currentTime = started[i].at + 30;
      started[i].source.onended();
      await turn();
    }
    return started.map(source => source.name);
  }
  const order = await playRounds(() => 0);
  assert.equal(order[0], 'First Snow');
  assert.equal(order[1], 'C');
  assert.equal(order[9], 'B');
  assert.equal(order[10], 'C');
  const allNames = catalog.map(track => track.asset).sort();
  for (let start = 0; start < order.length; start += 10) {
    assert.deepEqual(order.slice(start, start + 10).sort(), allNames);
    if (start) assert.notEqual(order[start], order[start - 1]);
  }
  const anotherOrder = await playRounds(() => 0.99);
  assert.equal(anotherOrder[0], 'First Snow');
  assert.notDeepEqual(anotherOrder.slice(1, 10), order.slice(1, 10));
});

test('failed fetch, empty track and rejected source are skipped and the only survivor can repeat', async () => {
  const { context, started } = fakeContext('running');
  const requests = [];
  const catalog = tracks('missing', 'survivor', 'empty', 'rejected');
  context.rejectStart = 'rejected';
  const playlist = LetterAudio.createPlaylist(context, catalog, async name => {
    requests.push(name);
    if (name === 'missing') throw new Error('Missing asset');
    return { name, duration: name === 'empty' ? 0 : 20 };
  }, () => 0.99);
  playlist.ensure();
  await turn();
  assert.deepEqual(requests, ['missing', 'survivor', 'empty', 'rejected', 'survivor']);
  assert.deepEqual(started.map(source => source.name), ['survivor', 'survivor']);
  assert.deepEqual(started[0].source.output.curves.map(curve => curve.at), [started[1].at]);
  context.currentTime = started[0].at + 20;
  started[0].source.onended();
  await turn();
  assert.deepEqual(requests, ['missing', 'survivor', 'empty', 'rejected', 'survivor', 'survivor']);
  assert.equal(playlist.getCurrentTrack(), catalog[1]);
});

test('boundary recovery tries an alternate live track when a candidate fails', async () => {
  const { context, started } = fakeContext('running');
  const requests = [];
  const catalog = tracks('one', 'two', 'three');
  let draws = 0;
  const playlist = LetterAudio.createPlaylist(context, catalog, async name => {
    if (name === 'two' && requests.includes(name)) {
      requests.push(name);
      throw new Error('Asset became unavailable');
    }
    requests.push(name);
    return { name, duration: 30 };
  }, () => draws++ === 0 ? 0.99 : 0);
  playlist.ensure();
  await turn();
  for (let i = 0; i < 2; i++) {
    context.currentTime = started[i].at + 30;
    started[i].source.onended();
    await turn();
  }
  assert.deepEqual(requests, ['one', 'two', 'three', 'two', 'one']);
  assert.deepEqual(started.map(source => source.name), ['one', 'two', 'three', 'one']);
});

test('exhausting unavailable music makes no repeated requests and leaves cues available', async () => {
  const { context, started } = fakeContext('running');
  const requests = [];
  const playlist = LetterAudio.createPlaylist(context, tracks('one', 'two'), async name => {
    requests.push(name);
    throw new Error('Unavailable');
  });
  const sound = LetterAudio.createSound(context, async name => ({ name }), true, undefined, playlist);
  await turn();
  sound.unlock();
  sound.play('page');
  await turn();
  assert.deepEqual(requests, ['one', 'two']);
  assert.deepEqual(started.map(source => source.name), ['page']);
  assert.equal(sound.getCurrentTrack(), null);
});

test('a late decode shortens the fade and a later gap resumes without a fade', async () => {
  const { context, started } = fakeContext('running');
  const pending = new Map();
  const catalog = tracks('one', 'two', 'three');
  const playlist = LetterAudio.createPlaylist(context, catalog, name => new Promise(resolve => {
    pending.set(name, duration => resolve({ name, duration }));
  }), () => 0.99);
  playlist.ensure();
  await turn();
  pending.get('one')(30);
  await turn();
  context.currentTime = started[0].at + 29.875;
  pending.get('two')(0.5);
  await turn();
  const [outgoing, incoming] = started;
  assert.equal(incoming.at, outgoing.at + 29.875);
  assert.equal(incoming.source.output.curves[0].duration, 0.125);
  context.currentTime = outgoing.at + 30;
  outgoing.source.onended();
  await turn();
  context.currentTime = incoming.at + 1;
  assert.equal(playlist.getCurrentTrack(), null);
  pending.get('three')(20);
  await turn();
  assert.equal(started[2].at, context.currentTime);
  assert.deepEqual(started[2].source.output.curves, []);
  assert.equal(playlist.getCurrentTrack(), catalog[2]);
});

test('very short tracks have nonoverlapping gain curves and can recover delayed end callbacks', async () => {
  const { context, started } = fakeContext('running');
  const catalog = tracks('one', 'two', 'three');
  const playlist = LetterAudio.createPlaylist(context, catalog, async name => ({ name, duration: 0.125 }), () => 0.99);
  playlist.ensure();
  await turn();
  const [first, second] = started;
  assert.equal(first.source.output.curves[0].duration, 0.0625);
  context.currentTime = first.at + 0.125;
  first.source.onended();
  await turn();
  const third = started[2];
  assert.equal(third.at, second.at + 0.0625);
  const [secondFadeIn, secondFadeOut] = second.source.output.curves;
  assert.equal(secondFadeIn.at + secondFadeIn.duration, secondFadeOut.at);

  context.currentTime = third.at + 0.125;
  third.source.onended();
  second.source.onended();
  await turn();
  assert.equal(started[3].at, context.currentTime);
  const [fourth, fifth] = started.slice(3);
  assert.ok(fifth, 'the recovered track must have a scheduled successor');
  assert.deepEqual(fourth.source.output.curves.map(curve => curve.at), [fifth.at]);
  context.currentTime = fourth.at + 0.125;
  fourth.source.onended();
  await turn();
  assert.equal(started[5].at, fifth.at + 0.0625);
});

test('a late clamped fade recovers at the predecessor end and schedules the following track once', async () => {
  const { context, started, requests } = fakeContext('running');
  context.renderDelay = 0.005;
  const catalog = tracks('A', 'B', 'C', 'D');
  const pending = new Map();
  const playlist = LetterAudio.createPlaylist(context, catalog, name => new Promise(resolve => {
    pending.set(name, duration => resolve({ name, duration }));
  }), () => 0.99);
  playlist.ensure();
  await turn();
  pending.get('A')(0.125);
  await turn();
  context.currentTime = 0.105;
  pending.get('B')(0.12);
  await turn();
  const [first, second] = started;
  const secondEnd = second.at + 0.12;
  assert.ok(second.source.output.curves[0].at > second.at);
  context.renderDelay = 0;
  context.currentTime = 0.167;
  first.source.onended();
  await turn();
  pending.get('C')(0.125);
  await turn();

  const [abandoned, third] = started.slice(2);
  assert.equal(abandoned.name, 'C');
  assert.ok(abandoned.source.disconnected);
  assert.ok(abandoned.source.output.disconnected);
  assert.equal(abandoned.source.output.connected, false, 'the abandoned gain must never reach the music output');
  assert.equal(abandoned.source.onended, undefined);
  assert.deepEqual(requests, ['stop-C']);
  assert.equal(third.name, 'C');
  assert.equal(third.at, secondEnd);
  assert.equal(third.source.output.connected, true);
  assert.equal(third.source.output.gain.value, 1);
  assert.deepEqual(third.source.output.curves, []);
  assert.equal(second.source.output.curves.length, 1);
  playlist.ensure();
  playlist.ensure();
  assert.equal(started.length, 4);
  assert.equal(playlist.getCurrentTrack(), catalog[1]);
  context.currentTime = secondEnd;
  assert.equal(playlist.getCurrentTrack(), catalog[2]);
  second.source.onended();
  await turn();

  context.currentTime = third.at + 0.1;
  pending.get('D')(0.125);
  await turn();
  const fourth = started[4];
  assert.equal(fourth.name, 'D');
  assert.equal(fourth.at, context.currentTime);
  const overlap = third.at + 0.125 - fourth.at;
  assert.equal(fourth.source.output.curves[0].duration, overlap);
  assert.equal(playlist.getCurrentTrack(), catalog[2]);
  context.currentTime = fourth.at + overlap / 2;
  assert.equal(playlist.getCurrentTrack(), catalog[3]);
  playlist.ensure();
  assert.equal(started.length, 5);
});

test('background and stored music off hide metadata without restarting the loaded opener', async () => {
  const { context, started } = fakeContext('running');
  const catalog = tracks('First Snow', 'Eidolon');
  const playlist = LetterAudio.createPlaylist(context, catalog, async name => ({ name, duration: 30 }));
  const sound = LetterAudio.createSound(context, async name => ({ name }), true, undefined, playlist);
  sound.applySettings({ music: false, effects: true });
  await turn();
  context.currentTime = started[0].at + 1;
  assert.equal(sound.getCurrentTrack(), null);
  sound.applySettings({ music: true, effects: true });
  assert.equal(sound.getCurrentTrack(), catalog[0]);
  context.suspend = () => Promise.resolve();
  sound.setForeground(false);
  assert.equal(context.state, 'running');
  assert.equal(sound.getCurrentTrack(), null);
  sound.setForeground(true);
  assert.equal(sound.getCurrentTrack(), catalog[0]);
  assert.deepEqual(started.map(source => source.name), ['First Snow', 'Eidolon']);
});

test('music and effects settings persist independently and failed saves do not change either setting', () => {
  let durable = 3;
  const bridge = {
    loadAudioSettings: () => durable,
    commitAudioSettings(flags) {
      if (flags === 0) return false;
      durable = flags;
      return true;
    }
  };
  assert.equal(typeof LetterAudio.createSettings, 'function');
  const settings = LetterAudio.createSettings(bridge);
  assert.equal(settings.set('music', false), true);
  assert.deepEqual(settings.value, { music: false, effects: true });
  assert.equal(settings.set('effects', false), false);
  assert.deepEqual(LetterAudio.createSettings(bridge).value, { music: false, effects: true });
  assert.equal(settings.set('music', true), true);
  assert.equal(settings.set('effects', false), true);
  assert.deepEqual(LetterAudio.createSettings(bridge).value, { music: true, effects: false });
});

test('disabling effects stops playing cues and drops pending ones without changing the music flag', async () => {
  const { context, started, requests } = fakeContext('running');
  const changes = [];
  let resolvePage;
  const page = new Promise(resolve => { resolvePage = resolve; });
  const sound = LetterAudio.createSound(context, name => name === 'page' ? page : Promise.resolve({ name }),
    true, undefined, { ensure() {}, setEnabled(enabled) { changes.push(enabled); } });
  await turn();
  sound.play('found');
  sound.play('page');
  sound.applySettings({ music: true, effects: false });
  assert.deepEqual(requests, ['stop-found']);
  resolvePage({ name: 'page' });
  await turn();
  sound.play('found');
  assert.equal(started.length, 1);
  sound.applySettings({ music: false, effects: true });
  sound.play('found');
  assert.deepEqual(changes, [true, false]);
  assert.deepEqual(started.map(source => source.name), ['found', 'found']);
});
