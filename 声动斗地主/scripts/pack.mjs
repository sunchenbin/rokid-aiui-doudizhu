import { cp, mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { spawn } from 'node:child_process';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const aix = resolve(root, '..', '幻影迷宫', 'node_modules', '.bin', 'aix');
const output = resolve(root, 'dist', 'voice-landlord.aix');
const stage = await mkdtemp(resolve(tmpdir(), 'voice-landlord-'));
try {
  await mkdir(resolve(root, 'dist'), { recursive: true });
  for (const name of ['AGENTS.md', 'app.js', 'app.json', 'assets', 'lib', 'pages']) {
    await cp(resolve(root, name), resolve(stage, name), { recursive: true });
  }
  await new Promise((done, reject) => {
    const child = spawn(aix, ['pack', stage, '-o', output], { cwd: root, stdio: 'inherit' });
    child.on('error', reject);
    child.on('exit', code => code === 0 ? done() : reject(new Error(`aix pack exited with code ${code}`)));
  });
  const page = await readFile(resolve(stage, 'pages/table/index.ink'), 'utf8');
  if (!page.includes('turn-countdown') || !page.includes('doudizhu-test')) throw new Error('staged package is missing current changes');
  console.log(`Packed current source to ${output}`);
} finally {
  await rm(stage, { recursive: true, force: true });
}
