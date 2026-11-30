/* Purple Heart Limo — send contact/booking-request forms by email.
 *
 * Drop-in replacement for fetch('/api/send', {...}) used by the contact page
 * and the city/service landing pages. It posts the same JSON payload through
 * js/booking-email.js to the /api/send function and resolves with a
 * fetch-like response:
 *   { ok, status, json() -> { success, message } | { error } }
 * so each page's existing success/error handling keeps working unchanged.
 *
 * Requires js/booking-email.js to be loaded on the page.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(typeof globalThis !== 'undefined' ? globalThis : {});
  } else {
    root.PHLLeadFetch = factory(root);
  }
}(typeof self !== 'undefined' ? self : this, function (root) {
  'use strict';

  function response(ok, body, status) {
    return {
      ok: ok,
      status: status || (ok ? 200 : 502),
      json: function () { return Promise.resolve(body); }
    };
  }

  function pageSource() {
    var loc = root.location || {};
    var title = (root.document && root.document.title) || '';
    return 'Website form: ' + (title ? title + ' ' : '') + '(' + (loc.pathname || '') + ')';
  }

  return function PHLLeadFetch(_url, init) {
    var payload = {};
    try {
      payload = JSON.parse((init && init.body) || '{}') || {};
    } catch (_) {
      payload = {};
    }
    if (!payload.name || !String(payload.name).trim()) {
      return Promise.resolve(response(false, { error: 'Missing required field: name' }, 400));
    }
    var mailer = root.PHLBookingEmail;
    if (!mailer || typeof mailer.submit !== 'function') {
      return Promise.resolve(response(false, { error: 'Email service is unavailable.' }));
    }
    if (!payload.source) payload.source = pageSource();
    if (!payload.form) payload.form = 'Booking request';
    return mailer.submit(payload).then(
      function (sent) { return response(true, sent.result); },
      function (error) { return response(false, { error: error.message }); }
    );
  };
}));
