import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('../bin/sediment.js', import.meta.url));

test('the CLI excludes paths from history and snapshots while keeping the commit timeline', (t) => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'sediment-ignore-'));
  t.after(() => fs.rmSync(repo, { recursive: true, force: true }));

  const git = (...args) => execFileSync('git', args, { cwd: repo, stdio: 'pipe' });
  const write = (file, contents) => {
    const dest = path.join(repo, file);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, contents);
  };
  const commit = (subject) => {
    git('add', '-A');
    git('commit', '-qm', subject);
  };

  git('init', '-q');
  git('config', 'user.name', 'Fixture');
  git('config', 'user.email', 'fixture@example.com');
  write('docs/guide.md', 'ignored\n');
  write('docs/promoted.txt', 'promoted\n');
  write('root.lock', 'ignored\n');
  write('src/nested/deps.lock', 'ignored\n');
  write('build output/generated.js', 'ignored\n');
  write('src/docs/guide.md', 'visible\n');
  write('src/demoted.txt', 'demoted\n');
  commit('initial files');
  write('docs/guide.md', 'ignored\nupdate\n');
  commit('docs-only update');
  git('tag', 'docs-update');
  git('mv', 'docs/promoted.txt', 'src/promoted.txt');
  git('mv', 'src/demoted.txt', 'docs/demoted.txt');
  commit('move across the ignore boundary');

  const render = (name, ...flags) => {
    const out = path.join(repo, name);
    execFileSync(process.execPath, [cli, '--json', '--out', out, ...flags], {
      cwd: repo,
      stdio: 'pipe',
    });
    return (dataset) => JSON.parse(fs.readFileSync(path.join(out, 'data', `${dataset}.json`)));
  };
  const baseline = render('baseline');
  const filtered = render(
    'filtered',
    '--ignore',
    'docs/',
    '--ignore',
    '**/*.lock',
    '--ignore=build output/'
  );
  const commits = filtered('commits');
  assert.deepEqual(
    commits.map((c) => c.sha),
    baseline('commits').map((c) => c.sha)
  );
  assert.deepEqual(
    commits.map((c) => [c.files, c.add, c.del, c.loc]),
    [
      [2, 2, 0, 2],
      [0, 0, 0, 2],
      [2, 1, 1, 2],
    ]
  );
  assert.deepEqual(
    filtered('file-events').rows.map((row) => row.slice(1, 7)),
    [
      [0, 'src/demoted.txt', 1, 0, 1, 0],
      [0, 'src/docs/guide.md', 1, 0, 1, 0],
      [2, 'src/demoted.txt', 0, 1, 0, 0],
      [0, 'src/promoted.txt', 1, 0, 1, 0],
    ]
  );
  assert.deepEqual(
    filtered('files')
      .map((file) => file.path)
      .sort(),
    ['src/demoted.txt', 'src/docs/guide.md', 'src/promoted.txt']
  );
  assert.deepEqual(
    filtered('snapshots').map((snapshot) => snapshot.totalFiles),
    [2, 2, 2]
  );
  assert.deepEqual(filtered('meta').lanes, ['src/docs', 'src']);
  assert.equal(filtered('releases')[0].trackedFiles, 2);

  const allIgnored = render('all-ignored', '--ignore', '**');
  assert.equal(allIgnored('meta').commits, commits.length);
  assert.equal(allIgnored('meta').filesAlive, 0);
  assert.deepEqual(allIgnored('file-events').rows, []);

  const missing = spawnSync(process.execPath, [cli, '--ignore', '--json'], { encoding: 'utf8' });
  assert.equal(missing.status, 2);
  assert.match(missing.stderr, /--ignore requires a path or glob/);
});
