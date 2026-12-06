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
  const context = {
    state: initial,
    currentTime: 0,
    destination: {},
    addEventListener(_type, listener) { this.stateChanged = listener; },
    createGain() { return { gain: { value: 1 }, connect() {} }; },
    createBufferSource() {
      return {
        connect() {}, disconnect() {},
        stop() { requests.push(`stop-${this.buffer.name}`); },
        start() { started.push({ name: this.buffer.name, loop: Boolean(this.loop) }); }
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
  return { context, started, requests };
}

test('one continuous playlist survives several foreground pauses without duplicate sources', async () => {
  const { context, started, requests } = fakeContext();
  assert.equal(typeof globalThis.LetterAudio?.createSound, 'function');
  const playlist = LetterAudio.createPlaylist(context, ['first', 'second'], async name => ({ name, duration: 7 }));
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
  assert.deepEqual(started, [{ name: 'first', loop: false }, { name: 'second', loop: false }]);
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

test('playlist joins scheduled tracks at exact AudioContext times with only current and next requested', async () => {
  const starts = [];
  const requests = [];
  const gain = { gain: { value: 1 }, connect() {} };
  const context = {
    state: 'running', currentTime: 9, destination: {},
    createGain: () => gain,
    createBufferSource() {
      return { connect() {}, disconnect() {}, start(at) { starts.push({ at, source: this }); } };
    }
  };
  assert.equal(typeof LetterAudio.createPlaylist, 'function');
  const playlist = LetterAudio.createPlaylist(context, ['one', 'two', 'three'], async file => {
    requests.push(file);
    return { file, duration: 7 };
  });
  playlist.ensure();
  await turn();
  assert.deepEqual(requests, ['one', 'two']);
  assert.equal(starts[1].at, starts[0].at + 7);
  playlist.setEnabled(false);
  assert.equal(gain.gain.value, 0);
  playlist.setEnabled(true);
  assert.ok(gain.gain.value > 0);
  context.currentTime = starts[1].at;
  starts[0].source.onended();
  await turn();
  assert.deepEqual(requests, ['one', 'two', 'three']);
  assert.equal(starts[2].at, starts[1].at + 7);
  context.currentTime = starts[2].at;
  starts[1].source.onended();
  await turn();
  assert.equal(starts[3].source.buffer.file, 'one');
  assert.equal(starts[3].at, starts[2].at + 7);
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
