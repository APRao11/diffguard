'use strict';
// Day 4 (AP): the security rules of the GitHub Actions workflows, checked on the files themselves.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const DIR = path.join(__dirname, '..', '.github', 'workflows');
const FILES = ['testsuite.yml', 'analyse.yml'];
const ALLOWED_ACTIONS = new Set(['actions/checkout@v7', 'actions/setup-node@v7', 'actions/upload-artifact@v7']);
const read = (f) => fs.readFileSync(path.join(DIR, f), 'utf8');

for (const file of FILES) {
  test(`${file}: read-only token, no secrets, official actions only, no commit or push`, () => {
    const text = read(file);
    assert.match(text, /^permissions:\n {2}contents: read\n/m, 'top-level permissions: contents: read');
    assert.equal((text.match(/^\s*permissions:/gm) || []).length, 1, 'no job raises the permissions');
    assert.doesNotMatch(text, /secrets\./, 'no repository secrets');
    assert.doesNotMatch(text, /GITHUB_TOKEN|github\.token/, 'no token passed to a step');
    assert.doesNotMatch(text, /\bgit\s+(push|commit)\b|contents:\s*write/, 'no step commits or pushes');
    for (const [, action] of text.matchAll(/uses:\s*(\S+)/g)) assert.ok(ALLOWED_ACTIONS.has(action), `unexpected action ${action}`);
    assert.match(text, /persist-credentials: false/, 'the checkout token is not left on disk');
  });

  test(`${file}: no \${{ }} expression inside a script (inputs only through env:)`, () => {
    for (const line of read(file).split('\n')) {
      if (!line.includes('${{')) continue;
      const envInput = /^\s+[A-Z_]+: \$\{\{ inputs\.[a-z_]+ \}\}$/.test(line);
      const concurrency = /^\s+group: [\w-]+\$\{\{ github\.ref \}\}$/.test(line);
      assert.ok(envInput || concurrency, `expression outside env: ${line.trim()}`);
    }
  });
}

test('analyse.yml: manual trigger only, inputs validated (npm name rules, plain semver) before anything else', () => {
  const text = read('analyse.yml');
  const on = text.slice(text.indexOf('\non:'), text.indexOf('\npermissions:'));
  assert.match(on, /workflow_dispatch:/);
  assert.doesNotMatch(on, /\b(push|pull_request|pull_request_target|schedule|workflow_run):/);
  const firstStep = text.slice(text.indexOf('steps:'), text.indexOf('uses: actions/checkout'));
  assert.match(firstStep, /Validate the inputs/);
  assert.match(firstStep, /exit 1/);
  // The same rules as in the workflow, checked here on good and bad examples.
  const nameRe = /^(@[a-z0-9~-][a-z0-9._~-]*\/)?[a-z0-9~-][a-z0-9._~-]*$/;
  const semverRe = /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$/;
  assert.ok(text.includes(nameRe.source.replace('\\/', '/')), 'workflow uses the same name rule');
  for (const ok of ['left-pad', '@types/node', 'express']) assert.ok(nameRe.test(ok), ok);
  for (const bad of ['Left-Pad', '.hidden', '_x', 'a b', 'x;rm -rf /', '$(id)', 'a\nb', '@scope']) assert.ok(!nameRe.test(bad), bad);
  for (const ok of ['1.2.0', '0.0.1', '1.0.0-beta.1', '2.0.0+build.5']) assert.ok(semverRe.test(ok), ok);
  for (const bad of ['^1.2.0', 'latest', '1.2', '01.2.3', '1.2.3;id', '1.2.3 && x']) assert.ok(!semverRe.test(bad), bad);
});

test('testsuite.yml: runs on push to main and by hand; npm test, then T1-T8 in docker mode; uploads the results', () => {
  const text = read('testsuite.yml');
  assert.match(text, /push:\n\s+branches: \[main\]/);
  assert.match(text, /workflow_dispatch:/);
  assert.match(text, /run: npm test/);
  assert.match(text, /testsuite --mode docker/);
  assert.match(text, /actions\/upload-artifact@v7/);
});
