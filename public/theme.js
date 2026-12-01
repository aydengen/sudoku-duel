(() => {
  const storageKey = 'sudoku-duel:theme';
  const colors = { cartoon: '#fff7e4', arena: '#10121f', pixel: '#e4f2e5', paper: '#faf9f6' };
  let picker;

  function track(name, props) {
    try {
      if (typeof window.tinytraffic !== 'function') {
        const queue = (...args) => { (queue.q = queue.q || []).push(args); };
        window.tinytraffic = queue;
      }
      window.tinytraffic(name, props ? { props } : undefined);
    } catch {}
  }

  function apply(value) {
    const theme = Object.hasOwn(colors, value) ? value : 'cartoon';
    document.documentElement.dataset.theme = theme;
    document.querySelector('meta[name="theme-color"]').content = colors[theme];
    if (picker) picker.value = theme;
    return theme;
  }

  let saved;
  try { saved = localStorage.getItem(storageKey); } catch {}
  apply(saved);

  function bind() {
    picker = document.getElementById('theme');
    picker.value = document.documentElement.dataset.theme;
    picker.addEventListener('change', () => {
      const theme = apply(picker.value);
      try { localStorage.setItem(storageKey, theme); } catch {}
      track('Theme Switch', { theme });
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bind, { once: true });
  else bind();

  window.addEventListener('storage', event => {
    if (event.key === storageKey || event.key === null) apply(event.key === null ? null : event.newValue);
  });
})();
