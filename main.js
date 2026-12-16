// Small progressive enhancements: dropdown menu, carousel arrows, scroll effects.
(function () {
  // Dropdown menu (prototype: MenuButton → open overlay; click outside → close)
  var button = document.querySelector('.menu__button');
  var panel = document.getElementById('site-menu');
  if (button && panel) {
    var setOpen = function (open) {
      button.setAttribute('aria-expanded', String(open));
      panel.classList.toggle('is-open', open);
      if (open) { var first = panel.querySelector('a'); if (first) first.focus({ preventScroll: true }); }
    };
    button.addEventListener('click', function (e) {
      e.stopPropagation();
      setOpen(button.getAttribute('aria-expanded') !== 'true');
    });
    document.addEventListener('click', function (e) {
      if (!panel.contains(e.target)) setOpen(false);
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && panel.classList.contains('is-open')) { setOpen(false); button.focus(); }
    });
  }

  // Top bar shadow once the page scrolls
  var topbar = document.querySelector('.topbar');
  if (topbar) {
    var onScroll = function () { topbar.classList.toggle('is-scrolled', window.scrollY > 8); };
    window.addEventListener('scroll', onScroll, { passive: true });
    onScroll();
  }

  // Carousel arrows
  document.querySelectorAll('.carousel').forEach(function (carousel) {
    var track = carousel.querySelector('.carousel__track');
    var slides = track.querySelectorAll('.slide');
    var current = function () {
      var center = track.scrollLeft + track.clientWidth / 2, best = 0, bestDist = Infinity;
      slides.forEach(function (s, i) {
        var d = Math.abs(s.offsetLeft + s.offsetWidth / 2 - center);
        if (d < bestDist) { bestDist = d; best = i; }
      });
      return best;
    };
    var go = function (dir) {
      var i = (current() + dir + slides.length) % slides.length;
      track.scrollTo({ left: slides[i].offsetLeft - (track.clientWidth - slides[i].offsetWidth) / 2 });
    };
    var prev = carousel.querySelector('.carousel__arrow--prev');
    var next = carousel.querySelector('.carousel__arrow--next');
    if (prev) prev.addEventListener('click', function () { go(-1); });
    if (next) next.addEventListener('click', function () { go(1); });
  });

  // Fade sections in as they scroll into view
  var reveals = document.querySelectorAll('.reveal');
  if ('IntersectionObserver' in window) {
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (entry.isIntersecting) { entry.target.classList.add('is-visible'); io.unobserve(entry.target); }
      });
    }, { rootMargin: '0px 0px -8% 0px' });
    reveals.forEach(function (el) { io.observe(el); });
  } else {
    reveals.forEach(function (el) { el.classList.add('is-visible'); });
  }
})();
