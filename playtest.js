// Playtest Area: the builds on the server are encrypted (tools/encrypt-playtest.mjs).
// The password is never stored or compared here. It is turned into the decryption
// key, and a wrong password simply cannot decrypt anything.
(function () {
  // The skrusberg/playtest-builds repository, which GitHub Pages serves under the same address
  var BUILDS = '/playtest-builds/';
  var form = document.getElementById('playtest-form');
  var input = document.getElementById('playtest-password');
  var button = form.querySelector('button');
  var message = document.getElementById('playtest-message');
  var intro = document.getElementById('playtest-intro');
  var grid = document.getElementById('playtest-grid');
  var dialog = document.getElementById('playtest-dialog');
  var dialogTitle = document.getElementById('playtest-dialog-title');
  var title = document.getElementById('playtest-title');
  var player = document.getElementById('playtest-player');
  var stage = document.getElementById('playtest-stage');
  var loading = document.getElementById('playtest-loading');
  var bar = document.getElementById('playtest-progress');
  var status = document.getElementById('playtest-status');
  var fullscreen = document.getElementById('playtest-fullscreen');
  var windowsButton = document.getElementById('playtest-windows');
  var text = new TextEncoder();

  function WrongPassword() {}

  function fromBase64(value) {
    return Uint8Array.from(atob(value), function (c) { return c.charCodeAt(0); });
  }

  function decrypt(key, sealed, label) {
    return crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: sealed.subarray(0, 12), additionalData: text.encode(label) },
      key, sealed.subarray(12)
    );
  }

  async function unlock(base, password) {
    var response = await fetch(base + 'bundle.json', { cache: 'no-cache' });
    if (!response.ok) throw new Error('bundle.json: ' + response.status);
    var bundle = await response.json();
    var material = await crypto.subtle.importKey('raw', text.encode(password), 'PBKDF2', false, ['deriveKey']);
    var key = await crypto.subtle.deriveKey(
      { name: 'PBKDF2', hash: 'SHA-256', salt: fromBase64(bundle.salt), iterations: bundle.iterations },
      material, { name: 'AES-GCM', length: 256 }, false, ['decrypt']
    );
    var manifest;
    try {
      manifest = await decrypt(key, fromBase64(bundle.manifest), 'manifest');
    } catch (e) {
      throw new WrongPassword();
    }
    return { base: base, key: key, parts: bundle.parts, manifest: JSON.parse(new TextDecoder().decode(manifest)) };
  }

  async function download(base, part, onBytes) {
    var response = await fetch(base + part.file);
    if (!response.ok) throw new Error(part.file + ': ' + response.status);
    var data = new Uint8Array(part.size), at = 0, reader = response.body.getReader();
    for (;;) {
      var chunk = await reader.read();
      if (chunk.done) break;
      data.set(chunk.value, at);
      at += chunk.value.length;
      onBytes(chunk.value.length);
    }
    if (at !== part.size) throw new Error(part.file + ' is incomplete');
    return data;
  }

  // Downloads, decrypts and unpacks part by part. Returns { file name: Uint8Array }.
  async function loadFiles(build, onProgress) {
    if (build.parts.length !== build.manifest.parts) throw new Error('The build is incomplete');
    var total = build.parts.reduce(function (sum, p) { return sum + p.size; }, 0), loaded = 0, next = 0;
    var packed = new ReadableStream({
      pull: async function (controller) {
        if (next === build.parts.length) { controller.close(); return; }
        var sealed = await download(build.base, build.parts[next], function (n) { loaded += n; onProgress(loaded / total); });
        controller.enqueue(new Uint8Array(await decrypt(build.key, sealed, 'part-' + next)));
        next++;
      }
    });
    var reader = packed.pipeThrough(new DecompressionStream('gzip')).getReader();
    var files = {};
    var list = build.manifest.files.map(function (f) { return (files[f.name] = new Uint8Array(f.size)); });
    var index = 0, at = 0;
    for (;;) {
      var chunk = await reader.read();
      if (chunk.done) break;
      var rest = chunk.value;
      while (rest.length) {
        var take = Math.min(rest.length, list[index].length - at);
        list[index].set(rest.subarray(0, take), at);
        rest = rest.subarray(take);
        at += take;
        if (at === list[index].length) { index++; at = 0; }
      }
    }
    if (index !== list.length) throw new Error('The build is incomplete');
    return files;
  }

  // The Windows build is encrypted too, so the button needs the key from the password.
  function offerWindows(build) {
    var windows = build.manifest.windows;
    if (!windows) return;
    var total = windows.parts.reduce(function (sum, p) { return sum + p.size; }, 0);
    var label = 'Download for Windows (' + Math.round(total / 1e6) + ' MB)';
    windowsButton.textContent = label;
    windowsButton.hidden = false;
    windowsButton.addEventListener('click', async function () {
      if (windowsButton.disabled) return;
      windowsButton.disabled = true;
      var loaded = 0, pieces = [];
      var onBytes = function (n) {
        loaded += n;
        windowsButton.textContent = 'Downloading ' + Math.floor(loaded / total * 100) + '%';
      };
      try {
        for (var i = 0; i < windows.parts.length; i++) {
          pieces.push(await decrypt(build.key, await download(build.base, windows.parts[i], onBytes), 'windows-' + i));
        }
        var link = document.createElement('a');
        link.href = URL.createObjectURL(new Blob(pieces, { type: 'application/zip' }));
        link.download = windows.name;
        link.click();
        setTimeout(function () { URL.revokeObjectURL(link.href); }, 60000);
        windowsButton.textContent = label;
      } catch (err) {
        console.error(err);
        windowsButton.textContent = 'Download failed. Try again';
      }
      windowsButton.disabled = false;
    });
  }

  // The game runs in its own frame and gets its files from memory, never from a URL
  // on the server.
  async function run(name, config, files) {
    var frame = document.createElement('iframe');
    frame.title = name;
    frame.allow = 'fullscreen; autoplay; gamepad';
    frame.srcdoc = '<!DOCTYPE html><style>html,body,canvas{margin:0;padding:0;border:0}' +
      'body{background:#000;overflow:hidden;touch-action:none}canvas{display:block;outline:none}</style>' +
      '<canvas id="canvas" tabindex="0"></canvas>';
    await new Promise(function (done) { frame.onload = done; stage.prepend(frame); });
    var win = frame.contentWindow;

    var toUrl = function (name) { return URL.createObjectURL(new Blob([files[name]], { type: 'text/javascript' })); };
    var realFetch = win.fetch.bind(win);
    win.fetch = function (name, options) {
      var data = files[name];
      if (!data) return realFetch(name, options); // the game's own requests, such as shared laps
      delete files[name];
      return Promise.resolve(new Response(data));
    };
    if (win.AudioWorklet) {
      var addModule = win.AudioWorklet.prototype.addModule;
      win.AudioWorklet.prototype.addModule = function (name) {
        return addModule.call(this, files[name] ? toUrl(name) : name);
      };
    }

    await new Promise(function (done, failed) {
      var script = win.document.createElement('script');
      script.onload = done;
      script.onerror = function () { failed(new Error('The engine did not load')); };
      script.src = toUrl(config.executable + '.js');
      win.document.body.appendChild(script);
    });
    // `const Engine` in a classic script is not a window property, so read it by name.
    var Engine = win.eval('Engine');
    var missing = Engine.getMissingFeatures({ threads: false });
    if (missing.length) throw new Error('This browser is missing: ' + missing.join(', '));
    await new Engine(Object.assign({}, config, {
      canvas: win.document.getElementById('canvas'), serviceWorker: ''
    })).startGame();
    win.focus();
    win.document.getElementById('canvas').focus();
  }

  function say(words) { message.textContent = words; }

  var game = null;      // { id, name } of the game whose password is being asked for
  var playing = false;

  // The address decides which game is open (playtest.html#racelite), so a direct link
  // to one game works and the browser's Back button closes it.
  function showFromAddress() {
    if (playing) { location.reload(); return; } // leaves the running game completely
    var id = location.hash.slice(1);
    var card = Array.prototype.find.call(grid.querySelectorAll('[data-game]'), function (a) {
      return a.getAttribute('href') === '#' + id;
    });
    if (!card) { if (dialog.open) dialog.close(); return; }
    game = { id: id, name: card.dataset.game };
    dialogTitle.textContent = game.name;
    say('');
    input.value = '';
    input.removeAttribute('aria-invalid');
    button.disabled = false;
    if (!dialog.open) dialog.showModal();
  }
  window.addEventListener('hashchange', showFromAddress);

  document.getElementById('playtest-close').addEventListener('click', function () { dialog.close(); });
  dialog.addEventListener('click', function (e) { if (e.target === dialog) dialog.close(); });
  dialog.addEventListener('close', function () {
    if (playing) return;
    game = null;
    if (location.hash) history.replaceState(null, '', location.pathname + location.search);
  });

  form.addEventListener('submit', async function (e) {
    e.preventDefault();
    var password = input.value.trim(), asked = game;
    if (!password || button.disabled) return;
    if (!window.crypto || !crypto.subtle || !window.DecompressionStream) {
      say('This browser is too old for the playtest. Please update it or try another one.');
      return;
    }
    button.disabled = true;
    input.removeAttribute('aria-invalid');
    say('Checking…');
    var build;
    try {
      build = await unlock(BUILDS + asked.id + '/', password);
    } catch (err) {
      if (game !== asked) return; // closed or switched to another game meanwhile
      button.disabled = false;
      if (err instanceof WrongPassword) {
        say('That password isn’t right. Try again.');
        input.setAttribute('aria-invalid', 'true');
        input.select();
      } else {
        console.error(err);
        say('Couldn’t reach the playtest. Check your connection and try again.');
      }
      return;
    }
    if (game !== asked) return;
    playing = true;
    input.value = '';
    dialog.close();
    intro.hidden = grid.hidden = true;
    title.textContent = asked.name;
    player.hidden = false;
    player.scrollIntoView();
    offerWindows(build);
    try {
      var files = await loadFiles(build, function (share) {
        bar.value = share;
        status.textContent = share < 1 ? 'Loading ' + Math.floor(share * 100) + '%' : 'Starting…';
      });
      await run(asked.name, build.manifest.config, files);
      loading.hidden = true;
      fullscreen.hidden = !stage.requestFullscreen;
    } catch (err) {
      console.error(err);
      bar.hidden = true;
      status.textContent = 'The game couldn’t start. Reload the page to try again.';
    }
  });

  fullscreen.addEventListener('click', function () {
    stage.requestFullscreen().then(function () {
      var frame = stage.querySelector('iframe');
      frame.contentWindow.focus();
      frame.contentDocument.getElementById('canvas').focus();
    }, function () {});
  });

  showFromAddress();
})();
