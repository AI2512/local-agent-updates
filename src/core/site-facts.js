// site-facts.js — what a website says about itself when a page of it is opened: the answer's
// status and headers, its address, and the marks well-known software leaves in a page.
//
// Everything here comes from the page Qwen opened anyway; nothing more is sent to the site.
// The words come from the site, so they are cut short and kept on one line.

const PROTECTION = [
  ['content-security-policy', 'Content-Security-Policy'],
  ['strict-transport-security', 'Strict-Transport-Security'],
  ['x-content-type-options', 'X-Content-Type-Options'],
  ['x-frame-options', 'X-Frame-Options'],
  ['referrer-policy', 'Referrer-Policy'],
];

function short(value, max = 60) {
  const text = String(value ?? '').replace(/[^\x20-\x7e]+/g, ' ').replace(/[;\s]+/g, ' ').trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function lower(headers) {
  const out = {};
  for (const [name, value] of Object.entries(headers || {})) out[name.toLowerCase()] = Array.isArray(value) ? value.join(', ') : String(value);
  return out;
}

// answer: { url, status, headers, address }. -> the "Connection:" line, or ''.
export function connectionText(answer) {
  if (!answer || typeof answer.status !== 'number') return '';
  const headers = lower(answer.headers);
  const secure = /^https:/i.test(answer.url);
  const parts = [`status ${answer.status}`, secure ? 'encrypted (HTTPS)' : 'not encrypted (HTTP)'];
  if (answer.address) parts.push(`address ${short(answer.address, 45)}`);
  if (headers.server) parts.push(`server ${short(headers.server)}`);
  if (headers['x-powered-by']) parts.push(`powered by ${short(headers['x-powered-by'])}`);
  const missing = PROTECTION.filter(([name]) => {
    if (headers[name] !== undefined) return false;
    if (name === 'strict-transport-security') return secure;
    if (name === 'x-frame-options') return !/frame-ancestors/i.test(headers['content-security-policy'] || '');
    return true;
  }).map(([, label]) => label);
  parts.push(`missing security headers ${missing.length > 0 ? missing.join(', ') : 'none'}`);
  return parts.join('; ');
}

export function builtWithText(names) {
  return (Array.isArray(names) ? names : []).slice(0, 12).map((n) => short(n, 40)).filter(Boolean).join(', ');
}

// Runs inside the page, in Qwen's own world: finds the marks, changes nothing.
export function readMarks() {
  const found = [];
  const add = (name) => { if (!found.includes(name)) found.push(name); };
  const generator = document.querySelector('meta[name="generator" i]');
  if (generator && generator.content) add(generator.content.slice(0, 40));
  const addresses = [...document.querySelectorAll('script[src], link[href]')].slice(0, 400).map((n) => n.src || n.href || '').join('\n');
  for (const [name, mark] of [
    ['WordPress', /\/wp-(content|includes)\//], ['Shopify', /cdn\.shopify\.com/], ['Wix', /static\.(parastorage|wixstatic)\.com/],
    ['Tilda', /tildacdn\.com/], ['Squarespace', /squarespace\.com/], ['Webflow', /website-files\.com/], ['Next.js', /\/_next\//],
    ['Nuxt', /\/_nuxt\//], ['jQuery', /jquery/i], ['Bootstrap', /bootstrap/i], ['Google Tag Manager', /googletagmanager\.com/],
    ['Google Analytics', /google-analytics\.com/], ['Yandex Metrica', /mc\.yandex\./], ['reCAPTCHA', /recaptcha/],
  ]) if (mark.test(addresses) && !found.some((f) => f.startsWith(name))) add(name);
  if (document.querySelector('[data-reactroot]')) add('React');
  if (document.querySelector('[data-v-app], [data-server-rendered]')) add('Vue');
  if (document.querySelector('[ng-version]')) add('Angular');
  return found;
}
