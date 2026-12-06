'use strict';
// Clean environment for every process the runner starts (M5, local-demo mode).
// Built FROM SCRATCH: none of the real user's environment variables are passed through. It holds only
// what Windows/Node/npm need to start, the fake secrets (canaries), and CanaryDiff's own settings.
// Every home, temp and npm folder points inside the run folder, so nothing reads or writes the real
// home folder, the real .npmrc or the real npm cache.

const path = require('node:path');

// The platform is a parameter (default: this computer), so the Linux environment used inside the Docker
// sandbox can also be checked by unit tests on Windows (Day 4, AP).

/**
 * Value for NODE_OPTIONS that preloads the recorder.
 * Node splits NODE_OPTIONS at spaces unless a value is in double quotes, and inside double quotes a
 * backslash escapes the next character. So the path is written with forward slashes (Windows accepts
 * them) and put in double quotes: this works for paths with spaces.
 */
function nodeOptionsRequire(file) {
  const forward = path.resolve(file).split(path.sep).join('/');
  if (forward.includes('"')) throw new Error(`Recorder path may not contain a double quote: ${forward}`);
  return `--require "${forward}"`;
}

/** The few system values Windows/Node need. Fixed values, not copied from the user's environment list. */
function systemBase(platform = process.platform) {
  if (platform === 'win32') {
    const nodeDir = path.win32.dirname(process.execPath);
    // SystemRoot is the Windows folder (normally C:\Windows); it is not personal data.
    const systemRoot = process.env.SystemRoot || process.env.SYSTEMROOT || 'C:\\Windows';
    const system32 = path.join(systemRoot, 'System32');
    return {
      PATH: [nodeDir, system32, systemRoot].join(';'),
      SystemRoot: systemRoot,
      WINDIR: systemRoot,
      SystemDrive: path.parse(systemRoot).root.replace(/\\$/, ''),
      ComSpec: path.join(system32, 'cmd.exe'),
      PATHEXT: '.COM;.EXE;.BAT;.CMD',
      // Windows' process library (libuv) COPIES these from the real environment into a child's environment
      // when they are missing. Setting neutral fake values stops the real user name/domain from leaking in.
      USERNAME: 'canarydiff',
      USERDOMAIN: 'CANARYDIFF',
      LOGONSERVER: '\\\\CANARYDIFF',
    };
  }
  // Linux (and the Docker image): Node's folder (/usr/local/bin in the official image) + the system folders.
  // npm starts install scripts with "sh -c <script>", so sh must be found in /usr/bin or /bin.
  return { PATH: [path.posix.dirname(process.execPath.split(path.sep).join('/')), '/usr/bin', '/bin'].join(':'), LANG: 'C.UTF-8' };
}

/**
 * @param {object} o
 * @param {string} o.runDir       the run folder, e.g. out/<run>/new-dev
 * @param {string} o.homeDir      fake home inside runDir
 * @param {'dev'|'ci'} o.profile
 * @param {object} o.canaryEnv    fake secret variables (M4)
 * @param {string} o.run          "new/dev"
 * @param {string} o.phase        "A" | "B1" | "B2" …
 * @param {object} o.sink         { http, tcp, dns } ports of the fake sink
 * @param {string} o.recorder     path of src/recorder/preload.js
 * @param {string} [o.platform]   'win32' | 'linux' … (default: this computer)
 * @returns {Object<string,string>}
 */
function buildRunEnv(o) {
  const runDir = path.resolve(o.runDir);
  const home = path.resolve(o.homeDir);
  const tmp = path.join(runDir, 'tmp');
  const npmDir = path.join(runDir, 'npm');
  const isWindows = (o.platform || process.platform) === 'win32';
  const env = {
    ...systemBase(o.platform || process.platform),
    // Fake home folder (os.homedir() reads USERPROFILE on Windows and HOME elsewhere: set both).
    HOME: home,
    USERPROFILE: home,
    APPDATA: path.join(home, 'AppData', 'Roaming'),
    LOCALAPPDATA: path.join(home, 'AppData', 'Local'),
    TEMP: tmp,
    TMP: tmp,
    TMPDIR: tmp,
    ...(isWindows ? { HOMEDRIVE: path.parse(home).root.replace(/\\$/, ''), HOMEPATH: home.slice(path.parse(home).root.length - 1) } : {}),
    // npm: cache, user config, global config and prefix inside the run folder; never online.
    npm_config_cache: path.join(npmDir, 'cache'),
    npm_config_userconfig: path.join(npmDir, 'npmrc'),
    npm_config_globalconfig: path.join(npmDir, 'global-npmrc'),
    npm_config_prefix: path.join(npmDir, 'prefix'),
    npm_config_offline: 'true',
    npm_config_audit: 'false',
    npm_config_fund: 'false',
    npm_config_update_notifier: 'false',
    npm_config_loglevel: 'warn',
    // Fake secrets (decision B).
    ...o.canaryEnv,
    // Fixture guard (decision N4): only set here, in the child's environment.
    CANARYDIFF_FIXTURE_RUN: '1',
    // Recorder settings.
    NODE_OPTIONS: nodeOptionsRequire(o.recorder),
    CANARYDIFF_RUN: o.run,
    CANARYDIFF_PHASE: o.phase,
    CANARYDIFF_EVENTS: path.join(runDir, 'events.jsonl'),
    CANARYDIFF_AUDIT: path.join(runDir, 'netaudit.jsonl'),
    CANARYDIFF_SINK: `http=${o.sink.http},tcp=${o.sink.tcp},dns=${o.sink.dns}`,
  };
  if (o.profile === 'ci') {
    // CI markers (brief §10.4): not secrets, they trigger CI-only code such as T8.
    env.CI = 'true';
    env.GITHUB_ACTIONS = 'true';
  }
  return env;
}

/** Folders that buildRunEnv points to and that must exist before a process starts. */
function runFolders(runDir) {
  const r = path.resolve(runDir);
  return [path.join(r, 'tmp'), path.join(r, 'npm', 'cache'), path.join(r, 'npm', 'prefix')];
}

module.exports = { buildRunEnv, runFolders, nodeOptionsRequire, systemBase };
