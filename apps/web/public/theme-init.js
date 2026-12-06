// Runs before the app: apply the saved light/dark choice so the page does not flash.
// Keep in sync with THEME_STORAGE_KEY and resolveTheme() in src/lib/theme.ts.
(function () {
  var pref = null;
  try {
    pref = localStorage.getItem('itdesk.theme');
  } catch {
    // Storage blocked: follow the system.
  }
  var dark =
    pref === 'dark' ||
    (pref !== 'light' && window.matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.classList.toggle('dark', dark);
  document.documentElement.style.colorScheme = dark ? 'dark' : 'light';
})();
