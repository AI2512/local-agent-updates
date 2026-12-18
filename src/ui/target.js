// target.js — what Qwen has found out about a website, without DOM: read from the steps of
// the conversation, so it is the same while he works and after a restart. Nothing here is
// made up and nothing is asked of the site; a fact that no step showed is not there.
//
//   readTarget(items) -> { host, security, facts, steps, pages, more } or null
//     security  the task looks into a site's security or gathers facts about it
//     facts     [{ name, value, tone }], tone 'bad' for what is missing
//     steps     the web steps and network commands, in their order

import { pageAddress, toolLabel } from './tool-label.js';

// What a person writes when a site is to be looked into, in English and Russian.
const SECURITY_WORDS = /\b(pen[\s-]?test\w*|recon|reconnaissance|osint|bug bounty|ctf|hack(?:ing|er|ed)?|exploit\w*|vulnerab\w*|xss|sql ?injection|sqli|csrf|port ?scan\w*|nmap|security (?:check|test|audit|review|headers?|scan))\b|пентест|уязвим|взлом|хакер|хакн|разведк/i;
const GATHER_WORDS = /\b(gather\w*|collect\w*|find out|analy[sz]e|analysis|scan|inspect|information|info|intel)\b|собер|собрать|проанализир|информаци/i;

const SECURITY_TOOLS = ['nmap', 'masscan', 'nikto', 'sqlmap', 'ffuf', 'gobuster', 'dirb', 'dirsearch', 'feroxbuster', 'wfuzz', 'subfinder', 'amass', 'theharvester', 'whatweb', 'wpscan', 'nuclei', 'sslscan', 'testssl', 'zap'];
const NET_TOOLS = ['curl', 'wget', 'ping', 'tracert', 'nslookup', 'dig', 'whois', 'iwr', 'invoke-webrequest', 'test-netconnection', 'resolve-dnsname'];
const TOOL = new RegExp(`(?:^|[\\s&|;("'\\\\/])(${[...SECURITY_TOOLS, ...NET_TOOLS].join('|')})(?:\\.exe|\\.py|\\.sh)?(?=\\s|$)`, 'i');

// A name with a dot is a site, unless it is a file's.
const HOST = /(?<=^|[\s"'(@/])((?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,24}|\d{1,3}(?:\.\d{1,3}){3}|localhost)(?=$|[\s"'):/,?!;]|\.(?:\s|$))/gi;
const FILES = /\.(txt|json|js|mjs|cjs|ts|tsx|jsx|py|html?|css|xml|md|csv|log|nse|sh|ps1|bat|cmd|exe|dll|ya?ml|toml|ini|cfg|conf|png|jpe?g|gif|svg|webp|pdf|docx?|xlsx?|zip|rar|java|cs|cpp|rs|rb|php|go|vue|sql|db|lock|env|gd)$/i;

const bare = (host) => String(host).toLowerCase().replace(/^www\./, '');
const same = (a, b) => a === b || a.endsWith(`.${b}`) || b.endsWith(`.${a}`);

// The sites a text names, in their order.
export function hostsIn(value) {
  const text = String(value || '').slice(0, 20000);
  const out = [];
  for (const match of text.matchAll(HOST)) {
    const host = bare(match[1]);
    // "http://site.sh" names a site, "run.sh" a file, and "example.com/login.php" only its site.
    const before = text.slice(Math.max(0, match.index - 3), match.index);
    const inPath = before.endsWith('/') && !before.endsWith('//');
    if (!inPath && (before.endsWith('//') || !FILES.test(host)) && !out.includes(host)) out.push(host);
  }
  return out;
}

function hostOf(url) {
  try {
    return bare(new URL(url).hostname);
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------- one step

function pageStep(item) {
  const { output } = item;
  const address = pageAddress(output);
  const url = address || (item.name === 'browser_open' && typeof item.args.url === 'string' ? item.args.url : null);
  const step = { host: url === null ? null : hostOf(url), found: {}, page: null };
  if (address === null) return step;
  const head = output.slice(0, 4000).split('\n\n')[0];
  const line = (name) => { const m = new RegExp(`^${name}: (.*)$`, 'm').exec(head); return m ? m[1].trim() : ''; };
  for (const part of line('Connection').split('; ')) {
    const m = /^(status|address|server|powered by|missing security headers) (.+)$/.exec(part);
    if (m) step.found[m[1]] = m[2];
    else if (/^(not )?encrypted/.test(part)) step.found.https = !part.startsWith('not');
  }
  if (line('Built with')) step.found.built = line('Built with');
  const list = output.lastIndexOf('\n\nElements:\n');
  const elements = list < 0 ? '' : output.slice(list);
  const count = (re) => (elements.match(re) || []).length;
  const at = new URL(url);
  if (at.port) step.port = at.port;
  step.page = { path: at.pathname, there: !(Number(step.found.status) >= 400), fields: count(/^\[\d+\] (field|select)/gm), passwords: count(/^\[\d+\] field .*\(password\)/gm) };
  return step;
}

function commandStep(item) {
  const command = typeof item.args.command === 'string' ? item.args.command : '';
  const tool = TOOL.exec(command);
  if (tool === null) return null;
  const { output } = item;
  const first = (re) => { const m = re.exec(output); return m ? m[1].trim().slice(0, 60) : undefined; };
  const found = {
    server: first(/^\s*server:\s*(.+)$/im),
    'powered by': first(/^\s*x-powered-by:\s*(.+)$/im),
    status: first(/^HTTP\/[\d.]+ (\d{3})/m),
    address: first(/^Nmap scan report for \S+ \(([\d.a-f:]+)\)/m) || first(/^Pinging \S+ \[([\d.a-f:]+)\]/m) || first(/^Name:[^\n]*\r?\n\s*Address(?:es)?:\s*(\S+)/m),
    ports: [...output.matchAll(/^(\d+)\/(?:tcp|udp)\s+open\s+(\S+)/gm)].map((m) => `${m[1]} ${m[2]}`),
  };
  for (const key of Object.keys(found)) if (found[key] === undefined || found[key].length === 0) delete found[key];
  return { host: hostsIn(command.slice(tool.index))[0] || null, found, page: null, security: SECURITY_TOOLS.includes(tool[1].toLowerCase()) };
}

// A step is read again only when it has something new.
const cache = new WeakMap();
function readStep(item) {
  const key = `${item.rev} ${item.status} ${item.waiting === true}`;
  const kept = cache.get(item);
  if (kept && kept.key === key) return kept.step;
  const step = /^(web|browser)_/.test(item.name || '') ? pageStep(item) : item.name === 'run_command' ? commandStep(item) : null;
  if (step !== null) Object.assign(step, { id: item.id, text: toolLabel(item.name, item.args, item), status: item.status });
  cache.set(item, { key, step });
  return step;
}

const asked = new WeakMap();
function readMessage(item) {
  if (!asked.has(item)) {
    const hosts = hostsIn(item.text);
    asked.set(item, { host: hosts[0] || null, security: SECURITY_WORDS.test(item.text) || (hosts.length > 0 && GATHER_WORDS.test(item.text)) });
  }
  return asked.get(item);
}

// ---------------------------------------------------------------- together

export function readTarget(items) {
  let named = null;
  let security = false;
  const all = [];
  for (const item of items) {
    const read = item.kind === 'user' ? readMessage(item) : item.kind === 'tool' ? readStep(item) : null;
    if (read === null) continue;
    if (read.security) security = true;
    if (item.kind === 'tool') all.push(read);
    else if (read.host !== null) named = read.host;
  }
  const visited = all.filter((s) => s.host !== null);
  const host = named || (visited.length > 0 ? visited[visited.length - 1].host : null);
  if (host === null) return null;

  const found = {};
  const pages = new Map();
  const gone = new Set();
  let port = '';
  for (const step of visited) {
    if (!same(step.host, host)) continue;
    const { ports, ...rest } = step.found;
    // One page that is not there says nothing about the site.
    if (step.page !== null && !step.page.there && found.status !== undefined) delete rest.status;
    Object.assign(found, rest);
    if (step.port) port = `:${step.port}`;
    if (ports) found.ports = [...new Set([...(found.ports || []), ...ports])];
    if (step.page !== null && step.page.there) pages.set(step.page.path, step.page);
    else if (step.page !== null) gone.add(step.page.path);
  }
  const sum = (key) => [...pages.values()].reduce((n, p) => n + p[key], 0);
  const many = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;
  const facts = [];
  const add = (name, value, tone = '') => { if (value) facts.push({ name, value: String(value), tone }); };
  const missing = found['missing security headers'];
  add('Address', found.address);
  add('Status', [found.status, found.https === true ? 'encrypted' : found.https === false ? 'not encrypted' : ''].filter(Boolean).join(', '), found.https === false ? 'bad' : '');
  add('Server', [found.server, found['powered by']].filter(Boolean).join(', '));
  add('Built with', found.built);
  add('Open ports', found.ports && found.ports.join(', '));
  add('Pages', [...pages.keys()].join('  '));
  add('Not there', [...gone].filter((p) => !pages.has(p)).join('  '));
  add('Forms', sum('fields') > 0 && `${many(sum('fields'), 'field')}${sum('passwords') > 0 ? `, ${many(sum('passwords'), 'password field')}` : ''}`);
  if (missing === 'none') add('Protection', 'all security headers are set');
  else add('Missing headers', missing, 'bad');

  return {
    host: host + port, security, facts, pages: pages.size,
    steps: all.map(({ id, text, status }) => ({ id, text, status })),
    more: [...new Set(visited.map((s) => s.host))].filter((h) => !same(h, host)),
  };
}
