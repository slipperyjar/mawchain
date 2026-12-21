/*
 * First paint in the look picked on the site (src/lib/look.ts): `?look=ink|glass` wins and is
 * remembered, then the saved choice, else glass. A classic script in <head>, before the styles,
 * so the prerendered page never flashes the other look (the CSP allows only same-origin scripts).
 */
(() => {
  const root = document.documentElement;
  let look = null;
  try {
    const asked = new URLSearchParams(location.search).get('look');
    if (asked === 'ink' || asked === 'glass') {
      look = asked;
      localStorage.setItem('maw.look', asked);
    } else {
      look = localStorage.getItem('maw.look');
    }
  } catch {
    // storage off: glass, or the look in the link
  }
  if (look !== 'ink') look = 'glass';
  root.setAttribute('data-look', look);
  if (look === 'ink') {
    root.setAttribute('data-theme', 'ink');
    const meta = document.querySelector('meta[name="theme-color"]');
    const ink = meta && meta.getAttribute('data-ink');
    if (ink) meta.setAttribute('content', ink);
  }
})();
