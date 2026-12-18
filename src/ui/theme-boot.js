// theme-boot.js — puts the hacker theme on before the first paint, so the window never
// flashes in the other colors. A plain script in the head; theme.js does the rest.
try {
  if (localStorage.getItem('theme') === 'matrix') document.documentElement.setAttribute('data-theme', 'matrix');
} catch {
  // Without storage the normal colors stay.
}
