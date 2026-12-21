(function () {
  var meta = document.querySelector('meta[name="color-scheme"]');
  var root = document.documentElement;
  try {
    var stored = localStorage.getItem('krikbuzz-theme');
    if (stored === 'light' || stored === 'dark') {
      if (meta) meta.setAttribute('content', stored);
      root.setAttribute('data-theme', stored);
    } else {
      if (meta) meta.setAttribute('content', 'light dark');
      root.removeAttribute('data-theme');
    }
  } catch {
    if (meta) meta.setAttribute('content', 'light dark');
    root.removeAttribute('data-theme');
  }
})();
