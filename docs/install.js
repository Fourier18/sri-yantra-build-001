// Install page: shows a one-tap Install button where the browser offers one (Chrome on Android and desktop). Nothing else.
(function () {
  let deferred = null;
  const b = document.getElementById('install-btn');
  window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferred = e; if (b) b.hidden = false; });
  window.addEventListener('appinstalled', () => { deferred = null; if (b) { b.hidden = true; } });
  if (b) b.addEventListener('click', () => {
    if (!deferred) return;
    deferred.prompt();
    deferred.userChoice.finally(() => { deferred = null; b.hidden = true; });
  });
})();
