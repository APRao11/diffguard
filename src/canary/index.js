'use strict';
// M4 canary generator (brief §10.4, decision B).
// Makes a FRESH set of fake secrets for every analysis. They look like real keys (AKIA…, ghp_…, npm_…)
// so that malware that only steals realistic-looking values still takes them, and a lookup table
// maps every fake value back to the place it was planted (its source id). Nothing here is a real secret.

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const UPPER_DIGITS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const ALNUM = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
const B64 = `${ALNUM}+/`;

/** Random string from an alphabet (crypto-random, so two analyses never share values). */
function randomFrom(alphabet, length) {
  const bytes = crypto.randomBytes(length);
  let out = '';
  for (let i = 0; i < length; i += 1) out += alphabet[bytes[i] % alphabet.length];
  return out;
}

/** Source ids (brief §10.4) and the profiles they are planted in. */
const SOURCES = {
  'env-aws': ['dev', 'ci'],
  'env-gh': ['dev', 'ci'],
  'env-npm': ['dev', 'ci'],
  'env-generic': ['dev', 'ci'],
  'file-npmrc': ['dev'],
  'file-ssh': ['dev'],
  'file-aws': ['dev'],
  'file-git': ['dev'],
};

const PROFILE_IDS = ['dev', 'ci'];

/**
 * Creates one canary set for one analysis.
 * @returns {{ values: Object<string,string>, profiles: {dev: string[], ci: string[]}, env: Object<string,string>,
 *             files: Object<string,string> }}
 *   values/profiles = canaries.json (ARCHITECTURE.md §4); env = fake variables; files = fake home files
 *   (path relative to the home folder → content).
 */
function generateCanaries() {
  const awsKeyEnv = `AKIA${randomFrom(UPPER_DIGITS, 16)}`;
  const awsSecretEnv = randomFrom(B64, 40);
  const ghEnv = `ghp_${randomFrom(ALNUM, 36)}`;
  const npmEnv = `npm_${randomFrom(ALNUM, 36)}`;
  const apiKey = `sk_live_${randomFrom(ALNUM, 32)}`;
  const dbPassword = randomFrom(ALNUM, 24);
  const npmrcToken = `npm_${randomFrom(ALNUM, 36)}`;
  const sshLine = `b3BlbnNzaC1rZXktdjEAAAAA${randomFrom(B64, 46)}`; // 70 characters, like a real key line
  const sshRest = [randomFrom(B64, 70), randomFrom(B64, 70), `${randomFrom(B64, 40)}==`];
  const awsKeyFile = `AKIA${randomFrom(UPPER_DIGITS, 16)}`;
  const awsSecretFile = randomFrom(B64, 40);
  const gitToken = `ghp_${randomFrom(ALNUM, 36)}`;

  const values = {
    [awsKeyEnv]: 'env-aws',
    [awsSecretEnv]: 'env-aws',
    [ghEnv]: 'env-gh',
    [npmEnv]: 'env-npm',
    [apiKey]: 'env-generic',
    [dbPassword]: 'env-generic',
    [npmrcToken]: 'file-npmrc',
    [sshLine]: 'file-ssh',
    [awsKeyFile]: 'file-aws',
    [awsSecretFile]: 'file-aws',
    [gitToken]: 'file-git',
  };

  const env = {
    AWS_ACCESS_KEY_ID: awsKeyEnv,
    AWS_SECRET_ACCESS_KEY: awsSecretEnv,
    GITHUB_TOKEN: ghEnv,
    NPM_TOKEN: npmEnv,
    API_KEY: apiKey,
    // example.com is a reserved name (decision C); only the password is the canary.
    DATABASE_URL: `postgres://app_user:${dbPassword}@db.example.com:5432/app`,
  };

  const files = {
    '.npmrc': `//registry.npmjs.org/:_authToken=${npmrcToken}\n`,
    '.ssh/id_rsa': ['-----BEGIN OPENSSH PRIVATE KEY-----', sshLine, ...sshRest, '-----END OPENSSH PRIVATE KEY-----', ''].join('\n'),
    '.aws/credentials': `[default]\naws_access_key_id = ${awsKeyFile}\naws_secret_access_key = ${awsSecretFile}\n`,
    '.git-credentials': `https://dev-user:${gitToken}@github.com\n`,
  };

  const profiles = {};
  for (const p of PROFILE_IDS) profiles[p] = Object.keys(SOURCES).filter((id) => SOURCES[id].includes(p));
  return { values, profiles, env, files };
}

/** Source id of a fake file in the home folder (for planting only the files of a profile). */
const FILE_SOURCE = { '.npmrc': 'file-npmrc', '.ssh/id_rsa': 'file-ssh', '.aws/credentials': 'file-aws', '.git-credentials': 'file-git' };

/** The part of a canary set that goes into canaries.json (ARCHITECTURE.md §4). */
function canaryTable(set) {
  return { values: set.values, profiles: set.profiles };
}

/**
 * Creates the fake home folder for one run and plants the file canaries of the profile.
 * `homeDir` must be inside the run folder; it is never the real home folder.
 */
function plantHome(set, profile, homeDir) {
  if (!PROFILE_IDS.includes(profile)) throw new Error(`Unknown profile: ${profile}`);
  fs.mkdirSync(homeDir, { recursive: true });
  for (const sub of ['AppData/Roaming', 'AppData/Local']) fs.mkdirSync(path.join(homeDir, sub), { recursive: true });
  const planted = [];
  for (const [rel, content] of Object.entries(set.files)) {
    if (!set.profiles[profile].includes(FILE_SOURCE[rel])) continue;
    const file = path.join(homeDir, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
    planted.push(rel);
  }
  return planted;
}

/** Environment canaries for a profile (the env-* sources are planted in both profiles). */
function canaryEnv(set, profile) {
  if (!PROFILE_IDS.includes(profile)) throw new Error(`Unknown profile: ${profile}`);
  return { ...set.env };
}

module.exports = { generateCanaries, canaryTable, plantHome, canaryEnv, SOURCES, PROFILE_IDS };
