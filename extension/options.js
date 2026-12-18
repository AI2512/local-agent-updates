// options.js — keeps the key from Nekuro and shows the connection status.
const keyInput = document.getElementById('key');
const status = document.getElementById('status');

async function show() {
  const { key, status: text } = await chrome.storage.local.get(['key', 'status']);
  if (typeof key === 'string' && keyInput.value === '') keyInput.value = key;
  status.textContent = text || 'Not connected yet.';
}

document.getElementById('save').addEventListener('click', async () => {
  await chrome.storage.local.set({ key: keyInput.value.trim(), status: 'Connecting…' });
  show();
});

chrome.storage.onChanged.addListener(show);
show();
