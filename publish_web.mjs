// Build the public web copy and push it to the gh-pages branch, which GitHub Pages serves.
import { execFileSync } from 'node:child_process';
import { rmSync } from 'node:fs';

const git = (...a) => execFileSync('git', a, { cwd: 'out/web', encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }).trim();
execFileSync('node', ['build.mjs', '--web'], { stdio: 'inherit' });
const root = (...a) => execFileSync('git', a, { encoding: 'utf8' }).trim();
const from = root('rev-parse', '--short', 'HEAD'), url = root('remote', 'get-url', 'origin');
git('init', '-q', '-b', 'gh-pages');
git('config', 'user.name', root('config', 'user.name')); git('config', 'user.email', root('log', '-1', '--format=%ae'));
git('add', '-A'); git('commit', '-q', '-m', `Web copy of ${from}`);
git('push', '-q', '--force', url, 'gh-pages'); // only ever holds the latest build
rmSync('out/web/.git', { recursive: true, force: true });
console.log(`pushed ${from} to gh-pages`);
