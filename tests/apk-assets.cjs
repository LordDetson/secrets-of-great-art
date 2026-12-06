const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const assets = path.resolve(__dirname, '../app/src/main/assets');
const apk = path.resolve(process.argv[2] || path.join(__dirname, '../dist/letter-under-frame.apk'));
const jar = process.env.JAVA_HOME
  ? path.join(process.env.JAVA_HOME, 'bin', process.platform === 'win32' ? 'jar.exe' : 'jar') : 'jar';
const entries = execFileSync(jar, ['tf', path.basename(apk)], {
  cwd: path.dirname(apk), encoding: 'utf8'
}).trim().split(/\r?\n/);
require(path.join(assets, 'gallery-content.js'));
require(path.join(assets, 'content.js'));
for (const chapter of globalThis.GAME_CONTENT.episodes) {
  const asset = `assets/${chapter.image}`;
  assert.ok(entries.includes(asset), `APK is missing the exact entry "${asset}".`);
}
for (const file of ['audio/page.ogg', 'audio/found.ogg', ...globalThis.GAME_CONTENT.music.map(track => track.asset)]) {
  assert.ok(entries.includes(`assets/${file}`), `APK is missing audio file "${file}".`);
  assert.equal(fs.readFileSync(path.join(assets, file)).toString('ascii', 0, 4), 'OggS');
}

function sourceEntries(directory, prefix) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap(item => {
    const asset = `${prefix}/${item.name}`;
    return item.isDirectory() ? sourceEntries(path.join(directory, item.name), asset) : [asset];
  });
}

const expected = sourceEntries(assets, 'assets').sort();
const packaged = entries.filter(entry => entry.startsWith('assets/') && !entry.endsWith('/')).sort();
assert.deepEqual(packaged, expected);
assert.ok(!entries.some(entry => entry.includes('\\')), 'APK entry names must use forward slashes.');
assert.equal(entries.filter(entry => entry === 'LICENSE').length, 1, 'APK must contain exactly one root LICENSE.');
const license = fs.readFileSync(path.resolve(__dirname, '../LICENSE'));
assert.equal(createHash('sha256').update(license).digest('hex'),
  '3972dc9744f6499f0f9b2dbf76696f2ae7ad8af9b23dde66d6af86c9dfb36986',
  'The checkout must contain the canonical GNU GPL v3 text.');
const extracted = fs.mkdtempSync(path.join(os.tmpdir(), 'letter-apk-license-'));
try {
  fs.copyFileSync(apk, path.join(extracted, 'package.apk'));
  execFileSync(jar, ['xf', 'package.apk', 'LICENSE'], { cwd: extracted });
  assert.deepEqual(fs.readFileSync(path.join(extracted, 'LICENSE')), license);
} finally {
  fs.rmSync(extracted, { recursive: true, force: true });
}
console.log(`${expected.length} exact asset paths and the unchanged root LICENSE verified.`);
