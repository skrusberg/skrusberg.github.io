// Racelite playtest: the build on the server is encrypted (tools/encrypt-playtest.mjs).
// The password is never stored or compared here. It is turned into the decryption
// key, and a wrong password simply cannot decrypt anything.
(function () {
  var BASE = 'assets/playtest/racelite/';
  var form = document.getElementById('playtest-form');
  var input = document.getElementById('playtest-password');
  var button = form.querySelector('button');
  var message = document.getElementById('playtest-message');
  var gate = document.getElementById('playtest-gate');
  var player = document.getElementById('playtest-player');
  var stage = document.getElementById('playtest-stage');
  var loading = document.getElementById('playtest-loading');
  var bar = document.getElementById('playtest-progress');
  var status = document.getElementById('playtest-status');
  var fullscreen = document.getElementById('playtest-fullscreen');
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

  async function unlock(password) {
    var response = await fetch(BASE + 'bundle.json', { cache: 'no-cache' });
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
    return { key: key, parts: bundle.parts, manifest: JSON.parse(new TextDecoder().decode(manifest)) };
  }

  async function download(part, onBytes) {
    var response = await fetch(BASE + part.file);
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
        var sealed = await download(build.parts[next], function (n) { loaded += n; onProgress(loaded / total); });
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

  // The game runs in its own frame and gets its files from memory, never from a URL
  // on the server.
  async function run(config, files) {
    var frame = document.createElement('iframe');
    frame.title = 'Racelite';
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

  form.addEventListener('submit', async function (e) {
    e.preventDefault();
    var password = input.value.trim();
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
      build = await unlock(password);
    } catch (err) {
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
    input.value = '';
    gate.hidden = true;
    player.hidden = false;
    player.scrollIntoView();
    try {
      var files = await loadFiles(build, function (share) {
        bar.value = share;
        status.textContent = share < 1 ? 'Loading ' + Math.floor(share * 100) + '%' : 'Starting…';
      });
      await run(build.manifest.config, files);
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
})();
