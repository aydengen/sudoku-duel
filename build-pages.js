const { createHash } = require('node:crypto');
const { copyFileSync, mkdirSync, readFileSync, writeFileSync, rmSync } = require('node:fs');
const { join } = require('node:path');

const root = __dirname;
const out = join(root, 'dist');
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
const assets = ['public/app.js', 'public/theme.js', 'public/style.css', 'public/themes.css',
  'public/nunito.woff2', 'public/inter.woff2', 'public/silkscreen.woff2', 'public/noto-sans-sc.woff2',
  'public/fonts-LICENSE.txt', 'public/icon.svg', 'public/favicon.png',
  'public/apple-touch-icon.png', 'public/icon-192.png', 'public/icon-512.png',
  'public/icon-maskable-512.png', 'public/manifest.webmanifest',
  'sudoku.js', 'cloud-room.js'];
for (const name of [...assets, 'public/_headers']) {
  copyFileSync(join(root, name), join(out, name.split('/').at(-1)));
}
const scripts = ['sudoku.js', 'cloud-room.js', 'app.js'];
const html = readFileSync(join(root, 'public/index.html'), 'utf8')
  .replace('<script src="./app.js" defer></script>',
    scripts.map((name) => `<script src="./${name}" defer></script>`).join('\n  '));
writeFileSync(join(out, 'index.html'), html);
const shell = ['index.html', ...assets.map((name) => name.split('/').at(-1))];
const worker = readFileSync(join(root, 'sw.js'), 'utf8');
const hash = createHash('sha256').update(worker);
for (const name of shell) hash.update(name).update(readFileSync(join(out, name)));
const version = hash.digest('hex').slice(0, 16);
writeFileSync(join(out, 'sw.js'),
  `const version = '${version}';\nconst shell = ${JSON.stringify(shell)};\n\n${worker}`);
writeFileSync(join(out, '_routes.json'), JSON.stringify({ version: 1, include: ['/socket'], exclude: [] }));
