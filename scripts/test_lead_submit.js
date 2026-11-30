'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');

function loadWith(root) {
  const factory = require('../js/lead-submit.js');
  delete require.cache[require.resolve('../js/lead-submit.js')];
  // The module returns the function built for globalThis; rebuild for `root`.
  const source = fs.readFileSync(path.join(ROOT, 'js/lead-submit.js'), 'utf8');
  const module = { exports: {} };
  new Function('module', 'globalThis', source)(module, root);
  return module.exports || factory;
}

function fakeMailer(result) {
  const sent = [];
  return {
    sent,
    submit: (payload) => { sent.push(payload); return result; }
  };
}

const body = (o) => ({ method: 'POST', body: JSON.stringify(o) });

test('passes the form payload to /api/send and reports success', async () => {
  const mailer = fakeMailer(Promise.resolve({ status: 200, result: { success: true, message: 'Thanks' } }));
  const send = loadWith({ PHLBookingEmail: mailer, location: { pathname: '/limo-service-dallas-tx/' } });
  const res = await send('/api/send', body({
    name: 'Ana Ruiz', phone: '2145550100', message: 'Airport run', city: 'Dallas', flightNumber: 'AA1'
  }));
  assert.equal(res.ok, true);
  assert.deepEqual(await res.json(), { success: true, message: 'Thanks' });
  const data = mailer.sent[0];
  assert.equal(data.name, 'Ana Ruiz');
  assert.equal(data.city, 'Dallas');
  assert.equal(data.flightNumber, 'AA1');
  assert.match(data.source, /limo-service-dallas-tx/);
});

test('reports failure with the server message', async () => {
  const send = loadWith({ PHLBookingEmail: fakeMailer(Promise.reject(new Error('Bad phone'))) });
  const res = await send('/api/send', body({ name: 'A' }));
  assert.equal(res.ok, false);
  assert.equal((await res.json()).error, 'Bad phone');
});

test('missing name or missing mailer is an error, not a false success', async () => {
  const send = loadWith({ PHLBookingEmail: fakeMailer(Promise.resolve({})) });
  assert.equal((await send('/api/send', body({ phone: '1' }))).ok, false);
  const noMailer = loadWith({});
  assert.equal((await noMailer('/api/send', body({ name: 'A' }))).ok, false);
});

test('every page posting a lead loads booking-email.js and lead-submit.js', () => {
  const skip = new Set(['exports', 'reports', 'compiled-static', 'dist', 'node_modules', 'attached_assets', '.git']);
  const pages = [];
  (function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (skip.has(entry.name) || entry.name.startsWith('.')) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith('.html')) pages.push(full);
    }
  })(ROOT);
  const bad = [];
  for (const page of pages) {
    const html = fs.readFileSync(page, 'utf8');
    const rel = path.relative(ROOT, page).split(path.sep).join('/');
    if (html.includes('PHLLeadFetch(') &&
        !(html.includes('src="/js/booking-email.js"') && html.includes('src="/js/lead-submit.js"'))) {
      bad.push(rel + ': missing scripts');
    }
    if (/\.netlify\/functions|emailjs/i.test(html)) {
      bad.push(rel + ': uses a removed backend or EmailJS');
    }
  }
  assert.deepEqual(bad, []);
});
