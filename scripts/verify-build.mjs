import fs from 'node:fs';
import crypto from 'node:crypto';
import vm from 'node:vm';

const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));
const cap = JSON.parse(fs.readFileSync('capacitor.config.json', 'utf8'));
const wwwHtml = fs.readFileSync('www/index.html', 'utf8');
const failures = [];

// 1. HTML tag counts
const styleOpen = (wwwHtml.match(/<style\b/g) || []).length;
const styleClose = (wwwHtml.match(/<\/style>/g) || []).length;
const scriptOpen = (wwwHtml.match(/<script\b/g) || []).length;
const scriptClose = (wwwHtml.match(/<\/script>/g) || []).length;
if (styleOpen !== 1 || styleClose !== 1) failures.push(`Expected 1 <style> block, got ${styleOpen}/${styleClose}`);
if (scriptOpen !== 1 || scriptClose !== 1) failures.push(`Expected 1 <script> block, got ${scriptOpen}/${scriptClose}`);

// 2. CSS brace balance
const cssMatch = wwwHtml.match(/<style[^>]*>([\s\S]*?)<\/style>/);
if (cssMatch) {
  const css = cssMatch[1].replace(/\/\*[\s\S]*?\*\//g, '');
  const open = (css.match(/\{/g) || []).length;
  const close = (css.match(/\}/g) || []).length;
  if (open !== close) failures.push(`CSS brace mismatch: {=${open}, }=${close}`);
}

// 3. Full JS syntax check via V8 parser
const jsMatch = wwwHtml.match(/<script[^>]*>([\s\S]*?)<\/script>/);
if (jsMatch) {
  try {
    new vm.Script(jsMatch[1], { filename: 'www/index.html' });
  } catch (err) {
    failures.push(`JS syntax error: ${err.message}`);
  }
}

// 4. Explicit SVG sizing & zero emojis
const svgs = wwwHtml.match(/<svg\b[^>]*>/g) || [];
const unsized = svgs.filter(tag => !/\bwidth=/.test(tag) || !/\bheight=/.test(tag));
if (unsized.length > 0) failures.push(`Found ${unsized.length} inline <svg> tags missing width/height`);
if (/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(wwwHtml)) failures.push('Raw emoji found in www/index.html');

// 5. Version & Capacitor config parity
if (!wwwHtml.includes(`APP_VERSION = '${pkg.version}'`) && !wwwHtml.includes(`APP_VERSION = "${pkg.version}"`)) {
  failures.push(`APP_VERSION mismatch against package.json (${pkg.version})`);
}
if (!wwwHtml.includes(`APP_VERSION_CODE = ${pkg.versionCode}`)) {
  failures.push(`APP_VERSION_CODE mismatch against package.json (${pkg.versionCode})`);
}
if (cap.webDir !== 'www') failures.push(`capacitor.config.json webDir must be "www", got "${cap.webDir}"`);

// 6. Required native Android assets
const requiredAssets = [
  'assets/icon-only.png',
  'assets/icon-background.png',
  'assets/icon-foreground.png',
  'assets/icon-monochrome.png',
  'assets/cenisco_splash_mark.png',
  'assets/splash.png',
  'assets/splash-dark.png'
];
for (const a of requiredAssets) {
  if (!fs.existsSync(a)) failures.push(`Missing required native asset: ${a}`);
}

const sha = crypto.createHash('sha256').update(wwwHtml).digest('hex');

if (failures.length) {
  console.error('VERIFY FAILED:\n - ' + failures.join('\n - '));
  process.exit(1);
}
console.log(`VERIFY PASSED (Mobile-Only): v${pkg.version} (${pkg.versionCode}) | SHA-256 ${sha.slice(0, 12)} | ${svgs.length} sized SVGs`);
