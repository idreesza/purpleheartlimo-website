/**
 * Purple Heart Limo — the site's only server-side code.
 *
 * Every public form (booking request, quote, contact, city-page booking,
 * discount request) POSTs JSON here. The submission is validated and emailed
 * to the business with the Resend REST API; when the visitor supplied an
 * email address they also get a short confirmation. Nothing is stored.
 *
 * Environment variables (Vercel → Project → Settings → Environment Variables):
 *   RESEND_API_KEY  Resend API key (required)
 *   NOTIFY_TO       business inbox(es), comma-separated (required)
 *   NOTIFY_FROM     verified sender, e.g. "Purple Heart Limo <bookings@purpleheartlimo.com>" (required)
 *   NOTIFY_CC       extra copy recipient(s), comma-separated (optional)
 */

const RESEND_URL = 'https://api.resend.com/emails';
const MAX_BODY_BYTES = 64 * 1024;
const MAX_FIELDS = 60;
const MAX_VALUE = 8000;
const EMAIL_RE = /^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[^\s@<>(),;:"]{2,}$/;

/** Hidden fields a human never fills in; any value means a bot. */
export const HONEYPOT_FIELDS = ['website', 'bk-website', 'company_website', 'fax'];

/** Browser-side placeholders that mean "not provided". */
const EMPTY_VALUES = new Set(['', '—', '-', 'n/a', 'not provided', 'not specified']);

/** Known field aliases (old contact contract, EmailJS template names, form names). */
const ALIASES: Record<string, string> = {
  from_name: 'name', full_name: 'name',
  pickup_address: 'pickup', pickup_location: 'pickup',
  dropoff_address: 'dropoff', dropoff_location: 'dropoff', destination: 'dropoff',
  pickup_date: 'date', pickup_time: 'time',
  flightnumber: 'flight', flight_number: 'flight',
  end_date: 'endDate', enddate: 'endDate', end_time: 'endTime', endtime: 'endTime',
  special_requests: 'specialRequests', specialrequests: 'specialRequests',
  estimate: 'quote',
};

/** Display order and labels for the email. Unknown fields follow, labelled from their key. */
const LABELS: Array<[string, string]> = [
  ['form', 'Form'], ['source', 'Source'], ['page', 'Page URL'],
  ['name', 'Name'], ['first_name', 'First name'], ['last_name', 'Last name'],
  ['phone', 'Phone'], ['email', 'Email'],
  ['service', 'Service'], ['vehicle', 'Vehicle'], ['passengers', 'Passengers'],
  ['pickup', 'Pickup'], ['dropoff', 'Drop-off'], ['stops', 'Stops'],
  ['date', 'Date'], ['time', 'Pickup time'], ['endDate', 'End date'], ['endTime', 'End time'],
  ['flight', 'Flight number'], ['airline', 'Airline'],
  ['quote', 'Estimated price'], ['city', 'City'], ['subject', 'Subject'],
  ['specialRequests', 'Special requests'], ['message', 'Message'], ['notes', 'Notes'],
];
const SKIP_KEYS = new Set([...HONEYPOT_FIELDS, 'to_email', 'lang']);

export type Submission = { fields: Record<string, string>; visitorEmail: string };

function clean(value: unknown): string {
  if (typeof value === 'number' || typeof value === 'boolean') value = String(value);
  if (Array.isArray(value)) value = value.filter((v) => typeof v === 'string').join(' → ');
  if (typeof value !== 'string') return '';
  const text = value.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim();
  return EMPTY_VALUES.has(text.toLowerCase()) ? '' : text.slice(0, MAX_VALUE);
}

function oneLine(value: string, limit = 200): string {
  return value.replace(/\s+/g, ' ').trim().slice(0, limit);
}

/** Validate a parsed JSON body. Returns an error message, 'spam', or the clean submission. */
export function validate(body: unknown): Submission | { error: string } | 'spam' {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { error: 'Invalid request body.' };
  const raw = body as Record<string, unknown>;
  for (const key of HONEYPOT_FIELDS) {
    if (clean(raw[key])) return 'spam';
  }
  const keys = Object.keys(raw);
  if (keys.length > MAX_FIELDS) return { error: 'Too many fields.' };

  const fields: Record<string, string> = {};
  for (const key of keys) {
    if (SKIP_KEYS.has(key) || !/^[A-Za-z][\w-]{0,40}$/.test(key)) continue;
    const value = clean(raw[key]);
    if (!value) continue;
    const name = ALIASES[key.toLowerCase()] || ALIASES[key] || key;
    if (!fields[name]) fields[name] = value;
  }
  if (!fields.name && (fields.first_name || fields.last_name)) {
    fields.name = [fields.first_name, fields.last_name].filter(Boolean).join(' ');
  }
  delete fields.first_name;
  delete fields.last_name;

  fields.name = oneLine(fields.name || '');
  if (!fields.name) return { error: 'Please enter your name.' };
  if (fields.email) fields.email = oneLine(fields.email, 320);
  if (fields.phone) fields.phone = oneLine(fields.phone, 40);
  if (!fields.phone && !fields.email) return { error: 'Please enter a phone number or email address.' };
  if (fields.email && !EMAIL_RE.test(fields.email)) return { error: 'Please enter a valid email address.' };
  if (fields.phone && (fields.phone.replace(/\D/g, '').length < 7 || !/^[\d\s()+.\-x]+$/i.test(fields.phone))) {
    return { error: 'Please enter a valid phone number.' };
  }
  if (fields.flight) fields.flight = oneLine(fields.flight, 40);
  return { fields, visitorEmail: fields.email || '' };
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));
}

function labelFor(key: string): string {
  const known = LABELS.find(([k]) => k === key);
  if (known) return known[1];
  return key.replace(/[_-]+/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, (c) => c.toUpperCase());
}

function orderedRows(fields: Record<string, string>): Array<[string, string]> {
  const known = LABELS.map(([k]) => k).filter((k) => fields[k]);
  const extra = Object.keys(fields).filter((k) => !LABELS.some(([l]) => l === k)).sort();
  return [...known, ...extra].map((k) => [labelFor(k), fields[k]]);
}

export function buildNotification(fields: Record<string, string>) {
  const kind = fields.form || fields.service || 'Website request';
  const subject = oneLine(`New ${kind} — ${fields.name}${fields.date ? ' — ' + fields.date : ''}`, 180);
  const rows = orderedRows(fields);
  const text = rows.map(([label, value]) => `${label}: ${value}`).join('\n');
  const html = `<!doctype html><html><body style="font-family:Arial,sans-serif;color:#1a0028">
<h2 style="color:#2D0045;margin:0 0 12px">${escapeHtml(subject)}</h2>
<table cellpadding="6" style="border-collapse:collapse;font-size:14px">${rows.map(([label, value]) =>
    `<tr><td style="font-weight:bold;vertical-align:top;border-bottom:1px solid #eee;white-space:nowrap">${escapeHtml(label)}</td>` +
    `<td style="border-bottom:1px solid #eee;white-space:pre-wrap">${escapeHtml(value)}</td></tr>`).join('')}</table>
</body></html>`;
  return { subject, text, html };
}

export function buildConfirmation(fields: Record<string, string>, spanish: boolean) {
  const first = fields.name.split(' ')[0];
  const subject = spanish ? 'Recibimos su solicitud — Purple Heart Limo' : 'We received your request — Purple Heart Limo';
  const lines = spanish
    ? [`Hola ${first},`, '', 'Gracias por contactar a Purple Heart Limo. Recibimos su solicitud y le llamaremos o enviaremos un mensaje en breve para confirmar los detalles y la tarifa.', '', 'Si necesita ayuda inmediata, llame al (833) 740-0700.', '', 'Purple Heart Limo']
    : [`Hi ${first},`, '', 'Thank you for contacting Purple Heart Limo. We received your request and will call or text you shortly to confirm the details and your rate.', '', 'Need help right away? Call (833) 740-0700.', '', 'Purple Heart Limo'];
  const text = lines.join('\n');
  const html = `<!doctype html><html><body style="font-family:Arial,sans-serif;color:#1a0028">${lines
    .map((l) => (l ? `<p style="margin:0 0 4px">${escapeHtml(l)}</p>` : '<br>')).join('')}</body></html>`;
  return { subject, text, html };
}

function recipients(value: string | undefined): string[] {
  return (value || '').split(',').map((v) => v.trim()).filter(Boolean);
}

async function sendEmail(apiKey: string, message: Record<string, unknown>): Promise<boolean> {
  const response = await fetch(RESEND_URL, {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(message),
  });
  if (!response.ok) {
    // Log Resend's status only — never the key or the customer's details.
    console.error(`[send] Resend rejected the email: HTTP ${response.status}`);
  }
  return response.ok;
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}

export async function POST(request: Request): Promise<Response> {
  let spanish = /^https?:\/\/[^/]+\/es(\/|$)/i.test(request.headers.get('referer') || '');
  const thanksText = () => spanish
    ? '¡Gracias! Le llamaremos o enviaremos un mensaje en breve con su tarifa exacta.'
    : "Thank you! We'll call or text you shortly with your exact rate.";

  if (!(request.headers.get('content-type') || '').toLowerCase().includes('application/json')) {
    return json({ error: 'Send the form as JSON.' }, 415);
  }
  const raw = await request.text();
  if (raw.length > MAX_BODY_BYTES) return json({ error: 'The request is too large.' }, 413);
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return json({ error: 'Invalid request body.' }, 400);
  }

  if (body && typeof body === 'object' && typeof (body as { lang?: unknown }).lang === 'string') {
    spanish = /^es/i.test((body as { lang: string }).lang);
  }
  const result = validate(body);
  // Bots get the normal success answer so they do not retry; nothing is sent.
  if (result === 'spam') return json({ success: true, message: thanksText() });
  if ('error' in result) return json({ error: result.error }, 400);

  const apiKey = process.env.RESEND_API_KEY || '';
  const to = recipients(process.env.NOTIFY_TO);
  const from = (process.env.NOTIFY_FROM || '').trim();
  const cc = recipients(process.env.NOTIFY_CC);
  if (!apiKey || !to.length || !from) {
    console.error('[send] RESEND_API_KEY, NOTIFY_TO and NOTIFY_FROM must be set');
    return json({ error: 'Email service is not configured. Please call (833) 740-0700.' }, 503);
  }

  const { fields, visitorEmail } = result;
  const notification = buildNotification(fields);
  let delivered = false;
  try {
    delivered = await sendEmail(apiKey, {
      from, to, ...(cc.length ? { cc } : {}),
      ...(visitorEmail ? { reply_to: visitorEmail } : {}),
      ...notification,
    });
  } catch (error) {
    console.error('[send] Could not reach Resend:', (error as Error).name);
  }
  if (!delivered) {
    return json({ error: 'We could not send your request. Please call (833) 740-0700.' }, 502);
  }

  if (visitorEmail) {
    try {
      await sendEmail(apiKey, { from, to: [visitorEmail], reply_to: to[0], ...buildConfirmation(fields, spanish) });
    } catch (error) {
      // The business already has the request; a failed courtesy copy is not an error for the visitor.
      console.error('[send] Confirmation email failed:', (error as Error).name);
    }
  }
  return json({ success: true, message: thanksText() });
}

export function GET(): Response {
  return json({ error: 'Method not allowed.' }, 405);
}
