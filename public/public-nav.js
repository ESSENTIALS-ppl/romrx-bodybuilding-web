(function () {
  var header = document.querySelector('header.top-bar');
  if (!header) return;
  var nav = header.querySelector('.top-nav-links');
  var button = header.querySelector('.public-menu-toggle');
  if (!nav || !button) return;

  function setOpen(open) {
    nav.classList.toggle('menu-open', open);
    button.setAttribute('aria-expanded', open ? 'true' : 'false');
    button.setAttribute('aria-label', open ? 'Close navigation menu' : 'Open navigation menu');
  }
  function isOpen() { return nav.classList.contains('menu-open'); }

  button.addEventListener('click', function () { setOpen(!isOpen()); });
  nav.addEventListener('click', function (event) {
    if (event.target.closest('a')) setOpen(false);
  });
  document.addEventListener('keydown', function (event) {
    if (event.key === 'Escape' && isOpen()) {
      setOpen(false);
      button.focus();
    }
  });
  document.addEventListener('click', function (event) {
    if (isOpen() && !header.contains(event.target)) setOpen(false);
  });
  var desktop = window.matchMedia('(min-width: 801px)');
  desktop.addEventListener('change', function () { if (desktop.matches) setOpen(false); });

  var path = window.location.pathname.replace(/\.html$/, '').replace(/\/$/, '') || '/';
  nav.querySelectorAll('.public-menu-panel a').forEach(function (link) {
    if (link.getAttribute('href') === path) link.setAttribute('aria-current', 'page');
  });
})();
