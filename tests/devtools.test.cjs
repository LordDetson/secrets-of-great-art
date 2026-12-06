const test = require('node:test');
const assert = require('node:assert/strict');
const { devtoolsPort } = require('./browser-smoke.cjs');

test('DevTools port polling waits for unlocked and complete port-file contents', async () => {
  const contents = [
    Object.assign(new Error('Missing file'), { code: 'ENOENT' }),
    Object.assign(new Error('Browser is writing the file'), { code: 'EBUSY' }),
    '47324\n/devtools/browser/d7',
    '47324\n/devtools/browser/d7e18bc0-b97c-4cc7-9128-63198b472f44'
  ];
  assert.equal(typeof devtoolsPort, 'function');
  const port = await devtoolsPort('temporary profile', async () => {
    const next = contents.shift();
    if (next instanceof Error) throw next;
    return next;
  });
  assert.equal(port, 47324);
  assert.equal(contents.length, 0);
});

test('DevTools port polling surfaces unexpected I/O errors', async () => {
  const denied = Object.assign(new Error('Permission denied'), { code: 'EACCES' });
  assert.equal(typeof devtoolsPort, 'function');
  await assert.rejects(devtoolsPort('temporary profile', async () => { throw denied; }), denied);
});
