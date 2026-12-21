import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
execFileSync(process.execPath, [path.join(root, 'scripts/build-single-file.mjs')], { stdio: 'inherit' });
execFileSync(process.execPath, [path.join(root, 'scripts/verify-build.mjs')], { stdio: 'inherit' });

const out = path.join(root, 'www/index.html');
if (!fs.existsSync(out)) {
  console.error('Missing www/index.html after build.');
  process.exit(1);
}
console.log('Android webDir (www/) prepared and verified.');
