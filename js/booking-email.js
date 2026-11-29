/* Purple Heart Limo — shared form sender.
 *
 * Every public form submits through sendBookingEmail(), which POSTs JSON to
 * the site's single serverless function /api/send. That function validates
 * the request and emails it (and a confirmation to the visitor, when they
 * gave an email address). The recipients live only in server configuration.
 *
 * buildTemplateParams() keeps the field names the pages already use.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(typeof globalThis !== 'undefined' ? globalThis : {});
  } else {
    root.PHLBookingEmail = factory(root);
  }
}(typeof self !== 'undefined' ? self : this, function (root) {
  'use strict';

  var ENDPOINT = '/api/send';
  var HONEYPOT_SELECTOR = 'input[name="website"]';

  function valueOrDash(value) {
    if (Array.isArray(value)) value = value.join(' → ');
    if (value === undefined || value === null || String(value).trim() === '') return '—';
    return String(value);
  }

  function buildTemplateParams(data) {
    data = data || {};
    return {
      form: data.form || 'Booking request',
      from_name: valueOrDash(data.name),
      phone: valueOrDash(data.phone),
      email: valueOrDash(data.email),
      service: valueOrDash(data.service),
      pickup: valueOrDash(data.pickup),
      dropoff: valueOrDash(data.dropoff),
      date: valueOrDash(data.date),
      time: valueOrDash(data.time),
      vehicle: valueOrDash(data.vehicle),
      flight: valueOrDash(data.flight),
      notes: valueOrDash(data.notes || data.summary),
      source: valueOrDash(data.source || 'Booking Page'),
      passengers: valueOrDash(data.passengers),
      stops: valueOrDash(data.stops),
      end_date: valueOrDash(data.endDate !== undefined ? data.endDate : data.end_date),
      end_time: valueOrDash(data.endTime !== undefined ? data.endTime : data.end_time),
      quote: valueOrDash(data.quote),
      special_requests: valueOrDash(
        data.specialRequests !== undefined ? data.specialRequests : data.special_requests
      )
    };
  }

  /* Value of any filled honeypot on the page (humans never see these). */
  function honeypotValue() {
    var doc = root.document;
    if (!doc || !doc.querySelectorAll) return '';
    var traps = doc.querySelectorAll(HONEYPOT_SELECTOR);
    for (var i = 0; i < traps.length; i++) {
      if ((traps[i].value || '').trim()) return traps[i].value;
    }
    return '';
  }

  function pageLang() {
    var el = root.document && root.document.documentElement;
    return (el && el.getAttribute('lang')) || 'en';
  }

  function pagePath() {
    return (root.location && root.location.pathname) || '';
  }

  /* POST a submission to /api/send. Resolves with the parsed JSON on
     success; rejects with the server's message otherwise. */
  function submit(payload, options) {
    options = options || {};
    var fetchImpl = options.fetch || root.fetch;
    if (typeof fetchImpl !== 'function') {
      return Promise.reject(new Error('Email service is unavailable.'));
    }
    var body = {};
    for (var key in payload) {
      if (Object.prototype.hasOwnProperty.call(payload, key)) body[key] = payload[key];
    }
    if (!body.website) body.website = honeypotValue();
    if (!body.lang) body.lang = pageLang();
    if (!body.page) body.page = pagePath();
    return Promise.resolve(fetchImpl(ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    })).then(function (response) {
      return Promise.resolve(response.json ? response.json() : {}).catch(function () { return {}; })
        .then(function (result) {
          if (!response.ok || !result || !result.success) {
            throw new Error((result && result.error) || 'Email service did not accept the request.');
          }
          return { status: 200, text: 'OK', result: result };
        });
    });
  }

  function sendBookingEmail(templateParams, options) {
    return submit(templateParams || {}, options);
  }

  return {
    endpoint: ENDPOINT,
    buildTemplateParams: buildTemplateParams,
    sendBookingEmail: sendBookingEmail,
    submit: submit
  };
}));
