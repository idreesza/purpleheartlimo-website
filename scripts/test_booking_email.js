'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { buildTemplateParams, sendBookingEmail, endpoint } = require('../js/booking-email.js');

const trip = {
  name: 'Jordan Zaatreh',
  phone: '512-555-0100',
  email: 'rider@example.com',
  service: 'hourly',
  pickup: 'Austin-Bergstrom International Airport',
  dropoff: '(Hourly — see stops)',
  date: '2026-07-12',
  time: '8:30 PM',
  vehicle: 'Executive Sprinter',
  flight: 'AA123',
  notes: '=== BOOKING REQUEST ===\nPASSENGERS: 7',
  passengers: '7',
  stops: 'Downtown → Hotel',
  endDate: '2026-07-13',
  endTime: '12:30 AM',
  quote: '$480',
  specialRequests: 'Child seat',
  source: 'Booking Page'
};

function fakeFetch(status, body) {
  const calls = [];
  const fn = async (url, init) => {
    calls.push({ url, init, body: JSON.parse(init.body) });
    return { ok: status === 200, status, json: async () => body };
  };
  fn.calls = calls;
  return fn;
}

test('builds one complete payload and never carries recipients', () => {
  const payload = buildTemplateParams(trip);
  assert.equal(payload.to_email, undefined);
  for (const field of ['from_name', 'phone', 'email', 'service', 'pickup', 'dropoff',
    'date', 'time', 'vehicle', 'flight', 'notes', 'source', 'passengers', 'stops',
    'end_date', 'end_time', 'quote', 'special_requests']) {
    assert.ok(Object.prototype.hasOwnProperty.call(payload, field), `missing ${field}`);
  }
  assert.equal(payload.flight, 'AA123');
  assert.equal(payload.special_requests, 'Child seat');
});

test('posts once to /api/send and resolves only on success', async () => {
  const fetch = fakeFetch(200, { success: true, message: 'ok' });
  const result = await sendBookingEmail(buildTemplateParams(trip), { fetch });
  assert.equal(endpoint, '/api/send');
  assert.equal(result.status, 200);
  assert.equal(fetch.calls.length, 1);
  assert.equal(fetch.calls[0].url, '/api/send');
  assert.equal(fetch.calls[0].init.method, 'POST');
  assert.equal(fetch.calls[0].body.from_name, 'Jordan Zaatreh');
  assert.equal(fetch.calls[0].body.website, '');
});

test('rejects a failed response with the server message', async () => {
  const fetch = fakeFetch(400, { error: 'Please enter your name.' });
  await assert.rejects(sendBookingEmail(buildTemplateParams(trip), { fetch }), /enter your name/);
  assert.equal(fetch.calls.length, 1);
});

test('keeps an optional email field safe when omitted', () => {
  assert.equal(buildTemplateParams({ ...trip, email: '' }).email, '—');
});
