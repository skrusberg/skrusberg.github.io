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

  // Infinite carousel: real slides are flanked by clones on both sides; when the
  // scroll comes to rest on a clone we jump (invisibly) to the matching real slide.
  var reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  document.querySelectorAll('.carousel').forEach(function (carousel) {
    var track = carousel.querySelector('.carousel__track');
    var originals = Array.prototype.slice.call(track.querySelectorAll('.slide'));
    var n = originals.length;
    if (n < 2) return;
    var makeClone = function (s) {
      var c = s.cloneNode(true);
      c.setAttribute('aria-hidden', 'true');
      c.setAttribute('tabindex', '-1');
      c.querySelectorAll('img').forEach(function (img) { img.loading = 'lazy'; });
      return c;
    };
    originals.forEach(function (s) { track.appendChild(makeClone(s)); });
    for (var k = n - 1; k >= 0; k--) track.insertBefore(makeClone(originals[k]), track.firstChild);
    var slides = track.querySelectorAll('.slide');

    var offsetFor = function (i) { return slides[i].offsetLeft - (track.clientWidth - slides[i].offsetWidth) / 2; };
    var jump = function (left) {
      track.style.scrollBehavior = 'auto';
      track.scrollLeft = left;
      track.offsetHeight; // flush
      track.style.scrollBehavior = '';
    };
    var current = function () {
      var center = track.scrollLeft + track.clientWidth / 2, best = 0, bestDist = Infinity;
      slides.forEach(function (s, i) {
        var d = Math.abs(s.offsetLeft + s.offsetWidth / 2 - center);
        if (d < bestDist) { bestDist = d; best = i; }
      });
      return best;
    };
    var period = function () { return slides[n].offsetLeft - slides[0].offsetLeft; };
    var normalize = function () {
      var i = current();
      if (i < n) jump(track.scrollLeft + period());
      else if (i >= 2 * n) jump(track.scrollLeft - period());
    };
    var settle;
    if ('onscrollend' in window) track.addEventListener('scrollend', normalize);
    else track.addEventListener('scroll', function () { clearTimeout(settle); settle = setTimeout(normalize, 140); }, { passive: true });

    var start = function () { jump(offsetFor(n)); };
    if (document.readyState === 'complete') start(); else window.addEventListener('load', start);
    window.addEventListener('resize', function () { jump(offsetFor(current())); });

    var go = function (dir) {
      normalize();
      track.scrollTo({ left: offsetFor(current() + dir), behavior: reduceMotion ? 'auto' : 'smooth' });
    };
    var prev = carousel.querySelector('.carousel__arrow--prev');
    var next = carousel.querySelector('.carousel__arrow--next');
    if (prev) prev.addEventListener('click', function () { go(-1); });
    if (next) next.addEventListener('click', function () { go(1); });

    // Gentle autoplay, paused while the visitor is hovering, focusing or touching it
    if (!reduceMotion) {
      var paused = false;
      ['mouseenter', 'focusin', 'touchstart'].forEach(function (e) { carousel.addEventListener(e, function () { paused = true; }, { passive: true }); });
      ['mouseleave', 'focusout', 'touchend'].forEach(function (e) { carousel.addEventListener(e, function () { paused = false; }, { passive: true }); });
      // ...and while it is scrolled out of view, so it never competes with page scrolling
      var inView = true;
      if ('IntersectionObserver' in window) {
        new IntersectionObserver(function (entries) { inView = entries[0].isIntersecting; }, { threshold: 0.5 }).observe(carousel);
      }
      setInterval(function () { if (!paused && inView && !document.hidden) go(1); }, 6000);
    }
  });

  // Content rises in as it comes into view (see "Motion" in style.css). Elements that
  // arrive together follow each other, and the last one starts within half a second.
  var reveals = document.querySelectorAll('.reveal, .reveal-group > *');
  var show = function (el) { el.classList.add('is-visible'); };
  // Wait briefly for a picture that is still loading, so it doesn't pop in afterwards
  var showWhenLoaded = function (el) {
    var img = el.matches('img') ? el : Array.prototype.find.call(el.querySelectorAll('img'), function (i) {
      return !i.closest('.slide[aria-hidden]');
    });
    if (!img || img.complete) { show(el); return; }
    var done = function () { show(el); };
    img.addEventListener('load', done, { once: true });
    img.addEventListener('error', done, { once: true });
    setTimeout(done, 1200);
  };
  if ('IntersectionObserver' in window) {
    var io = new IntersectionObserver(function (entries) {
      var arriving = entries.filter(function (entry) { return entry.isIntersecting; });
      var onScreen = arriving.filter(function (entry) { return entry.boundingClientRect.bottom > 0; });
      var step = Math.min(70, 500 / onScreen.length);
      onScreen.forEach(function (entry, i) { entry.target.style.setProperty('--delay', Math.round(i * step) + 'ms'); });
      arriving.forEach(function (entry) { io.unobserve(entry.target); showWhenLoaded(entry.target); });
    }, { rootMargin: '100000px 0px -40px 0px' }); // the top margin includes everything already scrolled past
    // Start once the fonts are in (or after 0.6 s), so headings don't change font mid-way
    var started = false;
    var begin = function () {
      if (started) return;
      started = true;
      reveals.forEach(function (el) { io.observe(el); });
    };
    setTimeout(begin, 600);
    document.body.offsetHeight; // laying out the page is what makes the browser request the fonts
    if (document.fonts) document.fonts.ready.then(begin); else begin();
  } else {
    reveals.forEach(show);
  }
})();

// Sketchfab: load the 3D viewer only when the visitor clicks the preview,
// so the page stays light and no third-party script runs on page load.
document.querySelectorAll('.sketchfab[data-sketchfab]').forEach(function (box) {
  var button = box.querySelector('.sketchfab__load');
  if (!button) return;
  button.addEventListener('click', function () {
    var frame = document.createElement('iframe');
    frame.src = 'https://sketchfab.com/models/' + box.getAttribute('data-sketchfab') + '/embed?autostart=1&ui_theme=dark&dnt=1';
    frame.title = box.getAttribute('data-title') || '3D model';
    frame.allow = 'autoplay; fullscreen; xr-spatial-tracking';
    frame.setAttribute('allowfullscreen', '');
    box.replaceChild(frame, button);
    frame.focus();
  });
});
