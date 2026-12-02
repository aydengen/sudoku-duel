const { createHash } = require('node:crypto');
const { copyFileSync, readFileSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');

const root = __dirname;
const out = join(root, 'public');
const assets = ['app.js', 'theme.js', 'style.css', 'themes.css',
  'nunito.woff2', 'inter.woff2', 'silkscreen.woff2', 'noto-sans-sc.woff2',
  'fonts-LICENSE.txt', 'icon.svg', 'favicon.png',
  'apple-touch-icon.png', 'icon-192.png', 'icon-512.png',
  'icon-maskable-512.png', 'manifest.webmanifest', 'sudoku.js', 'cloud-room.js'];
for (const name of ['sudoku.js', 'cloud-room.js']) {
  copyFileSync(join(root, name), join(out, name));
}
const scripts = ['sudoku.js', 'cloud-room.js', 'app.js'];
const html = readFileSync(join(root, 'index.html'), 'utf8')
  .replace('<script src="./app.js" defer></script>',
    scripts.map((name) => `<script src="./${name}" defer></script>`).join('\n  '));
writeFileSync(join(out, 'index.html'), html);
const shell = ['index.html', ...assets];
const worker = readFileSync(join(root, 'sw.js'), 'utf8');
const hash = createHash('sha256').update(worker);
for (const name of shell) hash.update(name).update(readFileSync(join(out, name)));
const version = hash.digest('hex').slice(0, 16);
writeFileSync(join(out, 'sw.js'),
  `const version = '${version}';\nconst shell = ${JSON.stringify(shell)};\n\n${worker}`);
