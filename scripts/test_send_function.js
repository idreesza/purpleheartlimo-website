'use strict';

// Tests api/send.ts (compiled on the fly with esbuild) with a fake Resend.
const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const esbuild = require('esbuild');

const source = fs.readFileSync(path.join(__dirname, '..', 'api', 'send.ts'), 'utf8');
const { code } = esbuild.transformSync(source, { loader: 'ts', format: 'cjs', target: 'node20' });
const mod = { exports: {} };
new Function('module', 'exports', 'process', 'fetch', 'console', code)(
  mod, mod.exports, process, (...a) => globalThis.__fetch(...a), { error() {} });
const { POST, validate } = mod.exports;

const ENV = { RESEND_API_KEY: 're_test', NOTIFY_TO: 'office@example.com', NOTIFY_FROM: 'Site <site@example.com>' };

function request(body, headers = {}) {
  return new Request('https://purpleheartlimo.com/api/send', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

function withResend(status = 200) {
  const sent = [];
  globalThis.__fetch = async (url, init) => {
    sent.push({ url, auth: init.headers.Authorization, body: JSON.parse(init.body) });
    return { ok: status === 200, status };
  };
  Object.assign(process.env, ENV);
  delete process.env.NOTIFY_CC;
  return sent;
}

test('emails the office and confirms to the visitor', async () => {
  const sent = withResend();
  process.env.NOTIFY_CC = 'a@example.com, b@example.com';
  const res = await POST(request({
    from_name: 'Ana Ruiz', phone: '(214) 555-0100', email: 'ana@example.com',
    service: 'airport', flight: 'AA 1234', pickup: 'DFW', dropoff: '—', website: '',
  }));
  assert.equal(res.status, 200);
  assert.equal((await res.json()).success, true);
  assert.equal(sent.length, 2);
  assert.equal(sent[0].url, 'https://api.resend.com/emails');
  assert.equal(sent[0].auth, 'Bearer re_test');
  assert.deepEqual(sent[0].body.to, ['office@example.com']);
  assert.deepEqual(sent[0].body.cc, ['a@example.com', 'b@example.com']);
  assert.equal(sent[0].body.reply_to, 'ana@example.com');
  assert.match(sent[0].body.text, /Flight number: AA 1234/);
  assert.doesNotMatch(sent[0].body.text, /Drop-off/);
  assert.deepEqual(sent[1].body.to, ['ana@example.com']);
  assert.match(sent[1].body.subject, /We received your request/);
});

test('no visitor email means no confirmation; Spanish pages get Spanish', async () => {
  let sent = withResend();
  await POST(request({ name: 'Ana', phone: '2145550100' }));
  assert.equal(sent.length, 1);
  sent = withResend();
  await POST(request({ name: 'Ana', email: 'ana@example.com', lang: 'es' }));
  assert.match(sent[1].body.subject, /Recibimos/);
});

test('honeypot is accepted silently and nothing is sent', async () => {
  for (const trap of ['website', 'bk-website', 'fax']) {
    const sent = withResend();
    const res = await POST(request({ name: 'Bot', phone: '2145550100', [trap]: 'x' }));
    assert.equal(res.status, 200);
    assert.equal(sent.length, 0);
  }
});

test('validation errors are 400 and send nothing', async () => {
  for (const body of [{}, { phone: '2145550100' }, { name: 'A' },
    { name: 'A', email: 'nope' }, { name: 'A', phone: 'call me' }, [1]]) {
    const sent = withResend();
    const res = await POST(request(body));
    assert.equal(res.status, 400, JSON.stringify(body));
    assert.equal(sent.length, 0);
  }
  withResend();
  assert.equal((await POST(request('{bad'))).status, 400);
  assert.equal((await POST(new Request('https://x/api/send', { method: 'POST', body: 'a=b' }))).status, 415);
});

test('a Resend failure or missing configuration is an error, never success', async () => {
  withResend(500);
  assert.equal((await POST(request({ name: 'A', phone: '2145550100' }))).status, 502);
  const sent = withResend();
  delete process.env.RESEND_API_KEY;
  assert.equal((await POST(request({ name: 'A', phone: '2145550100' }))).status, 503);
  assert.equal(sent.length, 0);
});

test('old contact payload and HTML are normalized safely', () => {
  const r = validate({ first_name: 'Ana', last_name: 'Ruiz', phone: '2145550100',
    pickup_address: 'A', pickup_date: '2026-01-01', notes: '<b>hi</b>', flightNumber: 'UA9' });
  assert.equal(r.fields.name, 'Ana Ruiz');
  assert.equal(r.fields.pickup, 'A');
  assert.equal(r.fields.date, '2026-01-01');
  assert.equal(r.fields.flight, 'UA9');
  const html = mod.exports.buildNotification(r.fields).html;
  assert.match(html, /&lt;b&gt;hi&lt;\/b&gt;/);
});
