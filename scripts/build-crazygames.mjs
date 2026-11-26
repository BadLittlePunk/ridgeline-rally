// Builds the CrazyGames version into dist-crazygames/ and zips it to crazygames/ridgeline-rally-crazygames.zip.
// The normal website build (npm run build -> dist/) is not touched.
import { execSync, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
process.chdir(root);
const env = {
  ...process.env,
  VITE_TARGET: 'crazygames',
  VITE_API_ORIGIN: process.env.VITE_API_ORIGIN || 'https://ridgeline-rally.onrender.com',
};
execSync('npx tsc --noEmit', { stdio: 'inherit' });
execSync('npx vite build', { stdio: 'inherit', env });

// check the CrazyGames limits
const files = [];
const walk = d => fs.readdirSync(d, { withFileTypes: true }).forEach(e => { const p = path.join(d, e.name); e.isDirectory() ? walk(p) : files.push(p); });
walk('dist-crazygames');
const bytes = files.reduce((n, f) => n + fs.statSync(f).size, 0);
console.log(`\n${files.length} files, ${(bytes / 1048576).toFixed(1)} MB (limits: 1500 files, 50 MB; 20 MB for mobile homepage)`);
const html = fs.readFileSync('dist-crazygames/index.html', 'utf8');
if (/(src|href)="\/(?!\/)/.test(html)) throw new Error('index.html still has absolute paths');
if (!html.includes('crazygames-sdk-v3.js')) throw new Error('SDK script missing');

fs.mkdirSync('crazygames', { recursive: true });
const zip = path.join('crazygames', 'ridgeline-rally-crazygames.zip');
fs.rmSync(zip, { force: true });
// index.html at the top level of the zip
const tar = process.platform === 'win32' ? path.join(process.env.SystemRoot || 'C:\Windows', 'System32', 'tar.exe') : null;
if (tar) execFileSync(tar, ['-a', '-c', '-f', path.resolve(zip), ...fs.readdirSync('dist-crazygames')], { cwd: 'dist-crazygames', stdio: 'inherit' });
else execSync(`zip -r "${path.resolve(zip)}" .`, { cwd: 'dist-crazygames', stdio: 'inherit' });
console.log(`Zip ready: ${zip} (${(fs.statSync(zip).size / 1048576).toFixed(1)} MB)`);
