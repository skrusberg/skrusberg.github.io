#!/usr/bin/env node
// Encrypts a game's playtest builds so they can sit in a public repository.
//
//   node tools/encrypt-playtest.mjs <game> <web export folder> [Windows build .zip]
//
// <game> is the part after # on its card in playtest.html, for example racelite.
// Without a Windows .zip the game has no download button.
// It asks for the playtest password and replaces <game>/ in the playtest-builds
// repository, which must be cloned next to this one. Publish it as its README says.
// Keep the builds themselves OUTSIDE both repositories: anything committed
// there is public, also after it has been deleted again.
//
// Format: the exported files are joined, gzipped, cut into parts and encrypted
// with AES-256-GCM. The Windows .zip is cut and encrypted the same way. The key is derived from the password with PBKDF2-SHA256.
// Nothing in the output reveals the password or the names of the files.
import { readFileSync, readdirSync, writeFileSync, mkdirSync, rmSync, existsSync } from 'node:fs';
import { join, resolve, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { randomBytes, pbkdf2Sync, createCipheriv } from 'node:crypto';
import { createInterface } from 'node:readline';
import { Writable } from 'node:stream';

const ITERATIONS = 2_000_000;
const PART_SIZE = 8 * 1024 * 1024;
const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const fail = (message) => { console.error(message); process.exit(1); };

function askPassword() {
  if (process.env.PLAYTEST_PASSWORD) return Promise.resolve(process.env.PLAYTEST_PASSWORD);
  return new Promise((done) => {
    process.stdout.write('Playtest password: ');
    const silent = new Writable({ write(_chunk, _encoding, next) { next(); } });
    const rl = createInterface({ input: process.stdin, output: silent, terminal: true });
    rl.question('', (answer) => { rl.close(); process.stdout.write('\n'); done(answer); });
  });
}

const [game, sourceArg, windowsArg] = process.argv.slice(2);
const source = sourceArg && resolve(sourceArg);
if (!/^[a-z0-9-]+$/.test(game ?? '') || !source || !existsSync(source)) fail('Usage: node tools/encrypt-playtest.mjs <game> <web export folder> [Windows build .zip]');
const BUILDS = resolve(REPO, '../playtest-builds');
if (!existsSync(join(BUILDS, '.git'))) fail(`Clone the playtest-builds repository to ${BUILDS} first.`);
const OUT = join(BUILDS, game);
const windowsZip = windowsArg && resolve(windowsArg);
if (windowsZip && (!existsSync(windowsZip) || !windowsZip.endsWith('.zip'))) fail(`Not a .zip file: ${windowsZip}`);

const names = readdirSync(source);
const pages = names.filter((n) => n.endsWith('.html'));
if (pages.length !== 1) fail(`Expected exactly one .html file in ${source}, found ${pages.length}.`);
const configText = /const GODOT_CONFIG = (\{.*\});/.exec(readFileSync(join(source, pages[0]), 'utf8'));
if (!configText) fail('No GODOT_CONFIG in the .html file. Is this a Godot web export?');
const config = JSON.parse(configText[1]);
// Threaded exports need special server headers that GitHub Pages cannot send.
if (/GODOT_THREADS_ENABLED = true/.test(readFileSync(join(source, pages[0]), 'utf8'))) {
  fail('This export has Thread Support on, which cannot run on GitHub Pages. Turn it off in the export preset.');
}

const password = (await askPassword()).trim();
if (!password) fail('The password is empty.');

// The page, icons and splash image are not needed: the site has its own player.
const files = names
  .filter((n) => /\.(js|wasm|pck)$/.test(n) && !n.endsWith('.service.worker.js'))
  .map((name) => ({ name, data: readFileSync(join(source, name)) }));
for (const ext of ['js', 'wasm', 'pck']) {
  if (!files.some((f) => f.name === `${config.executable}.${ext}`)) fail(`${config.executable}.${ext} is missing.`);
}

const packed = gzipSync(Buffer.concat(files.map((f) => f.data)), { level: 9 });
const salt = randomBytes(16);
const key = pbkdf2Sync(password, salt, ITERATIONS, 32, 'sha256');

// iv (12 bytes) + ciphertext + tag (16 bytes). The label ties each piece to its place.
function encrypt(data, label) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(label));
  return Buffer.concat([iv, cipher.update(data), cipher.final(), cipher.getAuthTag()]);
}

rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });
const id = randomBytes(6).toString('hex'); // new file names per build, so caches never mix builds
function writeParts(data, label, prefix) {
  const parts = [];
  for (let at = 0; at < data.length; at += PART_SIZE) {
    const sealed = encrypt(data.subarray(at, at + PART_SIZE), `${label}-${parts.length}`);
    const file = `${prefix}-${parts.length}.bin`;
    writeFileSync(join(OUT, file), sealed);
    parts.push({ file, size: sealed.length });
  }
  return parts;
}
const parts = writeParts(packed, 'part', id);
let windows = null;
if (windowsZip) {
  windows = { name: basename(windowsZip), parts: writeParts(readFileSync(windowsZip), 'windows', `${id}-w`) };
}
const manifest = { config, windows, parts: parts.length, files: files.map((f) => ({ name: f.name, size: f.data.length })) };
writeFileSync(join(OUT, 'bundle.json'), JSON.stringify({
  iterations: ITERATIONS,
  salt: salt.toString('base64'),
  manifest: encrypt(Buffer.from(JSON.stringify(manifest)), 'manifest').toString('base64'),
  parts,
}, null, 2) + '\n');

console.log(`Encrypted ${files.length} files into ${parts.length} parts (${(packed.length / 1e6).toFixed(1)} MB) in ${OUT}`);
console.log(windows ? `Encrypted ${windows.name} into ${windows.parts.length} parts` : 'No Windows build given: the page will have no download button.');
