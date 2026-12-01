/* docs/guides/guide.js — the guides' light grey theme, their contents (from the h2 headings into <nav class="toc">), a picture opened large on a
   click, and on the site (GitHub Pages) a link to a .md of the repository made a link to it on GitHub, where it is shown. */
(() => {
  // light grey whatever the system's scheme (<html data-theme="light">): wavelens.config.js's theme null (auto) takes it away as it
  // loads, before this file on a guide with live viewers
  if (window.WaveLens && !document.documentElement.dataset.theme) WaveLens.setTheme('light');
  // the site: the .md files are not pages there (a clone, file://, opens them as they are)
  if (/\.github\.io$/.test(location.hostname)) {
    const top = new URL('../../', document.currentScript ? document.currentScript.src : location.href);
    for (const a of document.querySelectorAll('a[href]')) {
      const u = new URL(a.getAttribute('href'), location.href);
      if (u.origin === location.origin && /\.md$/i.test(u.pathname) && u.href.startsWith(top.href)) {
        a.href = 'https://github.com/vae-tech/wave_lens/blob/master/' + u.href.slice(top.href.length).replace(/[?#].*/, '') + u.hash;
      }
    }
  }
  const toc = document.querySelector('.toc ol');
  if (toc) for (const h of document.querySelectorAll('main h2[id]')) {
    const li = document.createElement('li'), a = document.createElement('a');
    a.href = '#' + h.id; a.textContent = h.textContent; li.append(a); toc.append(li);
  }
  for (const img of document.querySelectorAll('figure img')) {
    img.classList.add('w');
    img.addEventListener('click', () => {
      const z = document.createElement('div'), big = new Image();
      z.className = 'zoom'; big.src = img.src; big.alt = img.alt; z.append(big);
      const close = () => { z.remove(); removeEventListener('keydown', esc); }, esc = e => { if (e.key === 'Escape') close(); };
      z.addEventListener('click', close); addEventListener('keydown', esc); document.body.append(z);
    });
  }
})();
