// open-page.js — the small page the Telegram link points to. On a phone with
// the Nekuro app, "Open in Nekuro" starts the app through an
// Android intent link with the PC's address (or a pairing link); a "Copy
// address" fallback is there for the app's paste box. No data, no scripts
// beyond the copy button.

const PACKAGE = 'com.localai.localagent';

function esc(text) {
  return String(text).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// u: the https address of the PC; pair: an optional full localagent://pair link.
export function openPage(u, pair) {
  const address = /^https?:\/\/[A-Za-z0-9.:-]+$/.test(u) ? u : '';
  const pairLink = /^localagent:\/\/pair\?[A-Za-z0-9=&%._:/-]+$/.test(pair) ? pair : '';
  const target = pairLink || (address ? `localagent://open?u=${encodeURIComponent(address)}` : '');
  const intent = target ? `intent://${target.slice('localagent://'.length)}#Intent;scheme=localagent;package=${PACKAGE};end` : '';
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
<title>Open Nekuro</title>
<style>
body{font:16px/1.5 system-ui,sans-serif;margin:0;padding:28px 20px;background:#fbf8f6;color:#221d1b}
h1{font-size:22px;margin:0 0 12px}p{color:#766c69;margin:8px 0}
a.btn,button{display:block;width:100%;box-sizing:border-box;margin-top:16px;padding:14px;border:0;border-radius:999px;font:600 16px system-ui,sans-serif;text-align:center;text-decoration:none}
a.btn{background:#221d1b;color:#fff}button{background:#f1ece8;color:#3a322f}
code{display:block;margin-top:16px;padding:12px;border-radius:12px;background:#f3eeea;word-break:break-all;font-size:13px}
@media (prefers-color-scheme: dark){body{background:#151211;color:#f4eeea}p{color:#b0a5a1}a.btn{background:#f4eeea;color:#1a1614}button{background:#262120;color:#f4eeea}code{background:#262120}}
</style></head><body>
<h1>${pairLink ? 'Pair your phone' : 'Your PC is ready'}</h1>
<p>${pairLink ? 'Tap below to pair the Nekuro app with your PC. The link works once, for 5 minutes.' : 'Tap below to open the Nekuro app. If nothing happens, copy the address and paste it in the app.'}</p>
${intent ? `<a class="btn" href="${esc(intent)}">Open in Nekuro</a>` : '<p>This link is incomplete.</p>'}
${address && !pairLink ? `<button type="button" id="copy">Copy address</button><code>${esc(address)}</code>` : ''}
<script>var b=document.getElementById('copy');if(b){b.onclick=function(){navigator.clipboard.writeText(${JSON.stringify(address)}).then(function(){b.textContent='Copied';});};}</script>
</body></html>`;
}
