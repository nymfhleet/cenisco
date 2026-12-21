import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const tpl = fs.readFileSync(path.join(root, 'src/template.html'), 'utf8');
const css = fs.readFileSync(path.join(root, 'src/styles.css'), 'utf8');

const jsDir = path.join(root, 'src/js');
const jsFiles = fs.readdirSync(jsDir).filter(f => f.endsWith('.js')).sort();
const bundledJs = [
  '(function(){',
  '"use strict";',
  ...jsFiles.map(f => `/* === ${f} === */\n${fs.readFileSync(path.join(jsDir, f), 'utf8')}`),
  '})();'
].join('\n\n');

const output = tpl
  .replace('/* {{CSS}} */', () => css)
  .replace('/* {{JS}} */', () => bundledJs)
  .replace('/* {{APP_VERSION}} */', () => pkg.version)
  .replace('/* {{APP_VERSION_CODE}} */', () => String(pkg.versionCode));

const target = path.join(root, 'www/index.html');
fs.mkdirSync(path.dirname(target), { recursive: true });
fs.writeFileSync(target, output, 'utf8');

console.log(`Built Cenisco Mobile v${pkg.version} (${pkg.versionCode}) from ${jsFiles.length} modules -> www/index.html`);
