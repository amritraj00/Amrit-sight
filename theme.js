(function() {
  const storageKey = 'classsight_theme';
  let darkMode = false;
  try {
    darkMode = window.localStorage.getItem(storageKey) === 'dark';
  } catch (error) {
    console.error('Could not restore the appearance preference:', error);
  }

  if (darkMode) document.documentElement.dataset.theme = 'dark';

  function initializeThemeToggle() {
    const toggle = document.querySelector('[data-theme-toggle]');
    if (!toggle) return;

    const updateToggle = () => {
      toggle.setAttribute('aria-pressed', String(darkMode));
      toggle.setAttribute('aria-label', darkMode ? 'Switch to light mode' : 'Switch to dark mode');
      toggle.title = darkMode ? 'Switch to light mode' : 'Switch to dark mode';
    };

    updateToggle();
    toggle.addEventListener('click', () => {
      darkMode = !darkMode;
      if (darkMode) {
        document.documentElement.dataset.theme = 'dark';
      } else {
        delete document.documentElement.dataset.theme;
      }

      try {
        window.localStorage.setItem(storageKey, darkMode ? 'dark' : 'light');
      } catch (error) {
        console.error('Could not save the appearance preference:', error);
      }
      updateToggle();
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initializeThemeToggle, { once: true });
  } else {
    initializeThemeToggle();
  }
})();
