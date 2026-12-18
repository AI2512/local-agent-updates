// sites.js — the "site" of an address, for per-site approvals: the registrable
// domain (mail.google.com -> google.com, www.bbc.co.uk -> bbc.co.uk). A short
// list of two-level endings covers the common countries; an IP address or
// localhost is its own site.

const TWO_LEVEL = new Set([
  'co.uk', 'org.uk', 'ac.uk', 'gov.uk', 'me.uk', 'com.au', 'net.au', 'org.au', 'edu.au', 'co.jp', 'ne.jp', 'or.jp',
  'com.br', 'com.cn', 'com.tr', 'co.in', 'co.kr', 'co.za', 'com.mx', 'com.ar', 'co.nz', 'com.sg', 'com.my',
  'com.ua', 'co.il', 'com.tw', 'com.hk', 'co.id', 'com.pk', 'com.ng', 'com.eg', 'com.sa', 'co.th', 'com.vn',
]);

export function siteOf(url) {
  let host;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
  if (!host) return null;
  host = host.replace(/\.$/, '');
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.startsWith('[') || !host.includes('.')) return host;
  const parts = host.split('.').filter(Boolean);
  if (parts.length <= 2) return parts.join('.');
  const lastTwo = parts.slice(-2).join('.');
  return TWO_LEVEL.has(lastTwo) ? parts.slice(-3).join('.') : lastTwo;
}
