// Build: bundle the scene, copy page + Crestron libs into dist/, archive to out/tiny-worlds.ch5z
import { build } from 'esbuild';
import { cpSync, mkdirSync, rmSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { execSync } from 'node:child_process';

const PROJECT = 'tiny-worlds';
// --web: a copy for a public website, in out/web, without Crestron's libraries (WebXPanel may not be redistributed).
const web = process.argv.includes('--web'), OUT = web ? 'out/web' : 'dist';
const check = process.argv.includes('--plane-check');
rmSync(OUT, { recursive: true, force: true });
mkdirSync(web ? OUT : `${OUT}/lib`, { recursive: true });

await build({
  entryPoints: ['src/main.js'],
  bundle: true,
  minify: true,
  format: 'iife',
  target: 'es2017', // conservative: older panel Chromium builds
  outfile: `${OUT}/app.js`,
  legalComments: 'none',
  // --plane-test: the plane flies every 30 to 45 s instead of every 8 to 10 min.
  // --plane-check: every 15 s, loops by itself and shows the fps, for a panel nobody can tap.
  define: { PLANE_GAP: check ? '[15, 15]' : process.argv.includes('--plane-test') ? '[30, 45]' : '[480, 600]', PLANE_CHECK: String(check) },
});

if (web) {
  writeFileSync(`${OUT}/index.html`, readFileSync('public/index.html', 'utf8').replace(/ *<script src="lib\/[^>]*><\/script>\r?\n/g, ''));
  cpSync('node_modules/three/LICENSE', `${OUT}/three-LICENSE.txt`);
  writeFileSync(`${OUT}/.nojekyll`, '');
  console.log(`built ${OUT}/`);
  process.exit();
}
cpSync('public/index.html', 'dist/index.html');
cpSync('node_modules/@crestron/ch5-crcomlib/build_bundles/umd/cr-com-lib.js', 'dist/lib/cr-com-lib.js');
const wxp = 'node_modules/@crestron/ch5-webxpanel/dist/umd';
cpSync(`${wxp}/index.js`, 'dist/lib/webxpanel.js');
for (const f of readdirSync(wxp).filter((f) => f.endsWith('.worker.js'))) cpSync(`${wxp}/${f}`, `dist/lib/${f}`);

if (!process.argv.includes('--no-archive')) {
  mkdirSync('out', { recursive: true });
  execSync(`ch5-cli archive -p ${PROJECT} -d dist -o out`, { stdio: 'inherit', shell: true });
}
console.log('built dist/' + (process.argv.includes('--no-archive') ? '' : ` and out/${PROJECT}.ch5z`));
