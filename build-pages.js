const { copyFileSync, mkdirSync, readFileSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');

const root = __dirname;
const out = join(root, 'dist');
mkdirSync(out, { recursive: true });
for (const name of ['public/app.js', 'public/style.css', 'public/icon.svg',
  'vendor/mqtt.min.js', 'vendor/mqtt-LICENSE.md', 'sudoku.js', 'static-room.js', 'mqtt-room.js']) {
  copyFileSync(join(root, name), join(out, name.split('/').at(-1)));
}
const scripts = ['mqtt.min.js', 'sudoku.js', 'static-room.js', 'mqtt-room.js', 'app.js'];
const html = readFileSync(join(root, 'public/index.html'), 'utf8')
  .replace('<script src="./app.js" defer></script>',
    scripts.map((name) => `<script src="./${name}" defer></script>`).join('\n  '));
writeFileSync(join(out, 'index.html'), html);
writeFileSync(join(out, '.nojekyll'), '');
