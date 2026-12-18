// release.js — where the updates come from and whose they are. The private half of
// the key is on the maker's PC only (scripts/release.mjs). A copy of the app with
// another key or address takes its updates from there instead.

// https://github.com/<name>/<page>/releases/latest/download, or null: no updates.
export const UPDATE_ADDRESS = 'https://github.com/AI2512/local-agent-updates/releases/latest/download';

export const UPDATE_KEY = `-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEAWGy36//mpAANzo7r+4Nr7GIRi55+EETO9aDFxdjNyHA=
-----END PUBLIC KEY-----`;
