'use strict';
// M3 code scanner (brief §10.3). Parses JavaScript with acorn (never runs it), counts risky
// operations per file, and reports only operations that are NEW or INCREASED in the new version.
// Every finding is a 🟡 code hint: it is never proof.

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const acorn = require('acorn');
const walk = require('acorn-walk');
const { listFiles } = require('../fetch/files');

const JS_EXTENSIONS = ['.js', '.cjs', '.mjs'];
const MAX_FILE_BYTES = 2 * 1024 * 1024;
const LONG_STRING = 120;

const NETWORK_CORE = {
  http: ['request', 'get'],
  https: ['request', 'get'],
  http2: ['connect'],
  net: ['connect', 'createConnection', 'Socket'],
  tls: ['connect'],
  dns: ['lookup', 'resolve', 'resolve4', 'resolve6', 'resolveAny', 'resolveTxt', 'resolveCname'],
  dgram: ['createSocket'],
};
// Popular HTTP client packages: loading them or calling any of their methods counts as a network exit.
const NETWORK_LIBS = new Set(['axios', 'node-fetch', 'got', 'request', 'superagent', 'undici', 'ws']);
const COMMAND_METHODS = ['exec', 'execSync', 'execFile', 'execFileSync', 'spawn', 'spawnSync', 'fork'];
const VM_METHODS = ['runInThisContext', 'runInNewContext', 'runInContext', 'compileFunction', 'Script'];
const SENSITIVE_PATHS = ['.npmrc', '.ssh', 'id_rsa', 'id_ed25519', '.aws', '.git-credentials', '.netrc', '.docker', '.kube', '.gnupg', '.pypirc'];
const GLOBAL_OBJECTS = new Set(['globalThis', 'global', 'window', 'self']);

const CATEGORIES = { secret: 'secret source', network: 'network exit', command: 'command execution', hidden: 'hidden code', combined: 'source + exit' };

/** Human description of a rule key such as "network:call:https.request". */
function describeRule(key) {
  const [, kind, arg] = key.match(/^[a-z]+:([^:]+)(?::(.+))?$/) || [];
  const fixed = {
    'secret:process.env': 'reads environment variables (process.env)',
    'secret:sensitive-path': 'mentions a credential file (.npmrc, .ssh, .aws …)',
    'secret:os.homedir': 'looks up the home folder (os.homedir)',
    'secret:os.userInfo': 'reads user information (os.userInfo)',
    'network:fetch': 'sends network traffic (fetch)',
    'network:websocket': 'opens a WebSocket',
    'network:xhr': 'sends network traffic (XMLHttpRequest)',
    'command:module': 'loads child_process',
    'hidden:eval': 'runs code from text (eval)',
    'hidden:function-constructor': 'builds code from text (new Function)',
    'hidden:vm': 'runs code with the vm module',
    'hidden:base64-decode': "decodes Base64 (Buffer.from(…, 'base64') / atob)",
    'hidden:hex-decode': "decodes hex (Buffer.from(…, 'hex'))",
    'hidden:encode': "encodes data (toString('base64' / 'hex') / btoa)",
    'hidden:long-encoded-string': `contains a very long encoded-looking string (${LONG_STRING}+ characters)`,
    'hidden:dynamic-require': 'loads a module whose name is computed (require(x))',
    'hidden:computed-global': 'reads a global with a computed name (globalThis[…])',
    'combined:source+exit': 'reads secrets and sends network traffic in the same file',
  };
  if (fixed[key]) return fixed[key];
  if (key.startsWith('network:module:')) return `loads network module "${arg}"`;
  if (key.startsWith('network:call:')) return `sends network traffic (${arg})`;
  if (key.startsWith('command:call:')) return `starts commands (child_process.${arg})`;
  return kind ? `${kind} ${arg || ''}`.trim() : key;
}

function categoryOf(key) {
  return CATEGORIES[key.split(':')[0]] || 'other';
}

function parse(code, file) {
  const options = {
    ecmaVersion: 'latest', allowHashBang: true, allowReturnOutsideFunction: true,
    allowAwaitOutsideFunction: true, allowImportExportEverywhere: true, locations: true,
  };
  const order = file.endsWith('.mjs') ? ['module', 'script'] : ['script', 'module'];
  let firstError;
  for (const sourceType of order) {
    try {
      return acorn.parse(code, { ...options, sourceType });
    } catch (err) {
      firstError = firstError || err;
    }
  }
  throw firstError;
}

function normaliseModule(name) {
  const bare = String(name).replace(/^node:/, '');
  const parts = bare.split('/');
  return bare.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0];
}

const isString = (n) => n && n.type === 'Literal' && typeof n.value === 'string';
const propName = (m) => (m.computed ? (isString(m.property) ? m.property.value : null) : m.property.name);

/** Module name if the expression is require('x'), import('x') or await import('x'); otherwise null. */
function moduleOf(node) {
  if (!node) return null;
  if (node.type === 'AwaitExpression') return moduleOf(node.argument);
  if (node.type === 'CallExpression' && node.callee.type === 'Identifier' && node.callee.name === 'require' && isString(node.arguments[0])) {
    return normaliseModule(node.arguments[0].value);
  }
  if (node.type === 'ImportExpression' && isString(node.source)) return normaliseModule(node.source.value);
  return null;
}

/** Counts risky operations in one file. Returns { counts: {key: n}, lines: {key: firstLine} }. */
function scanCode(code, file = 'file.js') {
  const ast = parse(code, file);
  const bindings = new Map(); // local name -> { module, member }

  // Pass 1: remember which local names refer to which modules.
  const bindPattern = (id, mod, member = null) => {
    if (!id) return;
    if (id.type === 'Identifier') bindings.set(id.name, { module: mod, member });
    else if (id.type === 'ObjectPattern') {
      for (const p of id.properties) {
        if (p.type === 'Property' && p.value.type === 'Identifier') {
          bindings.set(p.value.name, { module: mod, member: p.key.name || p.key.value });
        }
      }
    }
  };
  walk.full(ast, (node) => {
    if (node.type === 'VariableDeclarator') {
      const mod = moduleOf(node.init);
      if (mod) bindPattern(node.id, mod);
      else if (node.init && node.init.type === 'MemberExpression' && moduleOf(node.init.object)) {
        bindPattern(node.id, moduleOf(node.init.object), propName(node.init));
      }
    } else if (node.type === 'AssignmentExpression' && node.left.type === 'Identifier' && moduleOf(node.right)) {
      bindings.set(node.left.name, { module: moduleOf(node.right), member: null });
    } else if (node.type === 'ImportDeclaration') {
      const mod = normaliseModule(node.source.value);
      for (const s of node.specifiers) {
        bindings.set(s.local.name, { module: mod, member: s.type === 'ImportSpecifier' ? (s.imported.name || s.imported.value) : null });
      }
    }
  });

  // Pass 2: count operations.
  const counts = {};
  const lines = {};
  const add = (key, node) => {
    counts[key] = (counts[key] || 0) + 1;
    if (!(key in lines)) lines[key] = node.loc ? node.loc.start.line : null;
  };
  const moduleLoaded = (mod, node) => {
    if (NETWORK_CORE[mod] || NETWORK_LIBS.has(mod)) add(`network:module:${mod}`, node);
    else if (mod === 'child_process') add('command:module', node);
  };
  const methodCalled = (mod, method, node) => {
    if ((NETWORK_CORE[mod] && NETWORK_CORE[mod].includes(method)) || (NETWORK_LIBS.has(mod) && method)) add(`network:call:${mod}.${method}`, node);
    else if (mod === 'child_process' && COMMAND_METHODS.includes(method)) add(`command:call:${method}`, node);
    else if (mod === 'vm' && VM_METHODS.includes(method)) add('hidden:vm', node);
    else if (mod === 'os' && (method === 'homedir' || method === 'userInfo')) add(`secret:os.${method}`, node);
  };
  /** If `callee` refers to a module or a module member, record the call. */
  const calleeCalled = (callee, node) => {
    if (callee.type === 'Identifier' && bindings.has(callee.name)) {
      const b = bindings.get(callee.name);
      if (b.member) methodCalled(b.module, b.member, node);
      else if (NETWORK_LIBS.has(b.module)) add(`network:call:${b.module}`, node);
      return true;
    }
    if (callee.type === 'MemberExpression') {
      const obj = callee.object;
      const mod = obj.type === 'Identifier' && bindings.has(obj.name) && !bindings.get(obj.name).member
        ? bindings.get(obj.name).module
        : moduleOf(obj);
      if (mod) { methodCalled(mod, propName(callee), node); return true; }
    }
    return false;
  };
  const checkText = (text, node) => {
    if (SENSITIVE_PATHS.some((p) => text.includes(p))) add('secret:sensitive-path', node);
    if (text.length >= LONG_STRING && (/^[A-Za-z0-9+/_-]+={0,2}$/.test(text) || /^[0-9a-fA-F]+$/.test(text))) {
      add('hidden:long-encoded-string', node);
    }
  };

  walk.full(ast, (node) => {
    switch (node.type) {
      case 'MemberExpression': {
        if (node.object.type === 'Identifier' && node.object.name === 'process' && propName(node) === 'env') add('secret:process.env', node);
        if (node.object.type === 'Identifier' && GLOBAL_OBJECTS.has(node.object.name) && node.computed && !isString(node.property)) add('hidden:computed-global', node);
        if (node.object.type === 'Identifier' && GLOBAL_OBJECTS.has(node.object.name) && propName(node) === 'fetch') add('network:fetch', node);
        break;
      }
      case 'CallExpression': {
        const c = node.callee;
        if (c.type === 'Identifier' && c.name === 'require') {
          if (isString(node.arguments[0])) moduleLoaded(normaliseModule(node.arguments[0].value), node);
          else if (node.arguments.length) add('hidden:dynamic-require', node);
          break;
        }
        if (calleeCalled(c, node)) break;
        if (c.type === 'Identifier') {
          if (c.name === 'eval') add('hidden:eval', node);
          else if (c.name === 'Function') add('hidden:function-constructor', node);
          else if (c.name === 'fetch') add('network:fetch', node);
          else if (c.name === 'atob') add('hidden:base64-decode', node);
          else if (c.name === 'btoa') add('hidden:encode', node);
        } else if (c.type === 'MemberExpression') {
          const name = propName(c);
          const enc = isString(node.arguments[node.arguments.length - 1]) ? node.arguments[node.arguments.length - 1].value : null;
          if (c.object.type === 'Identifier' && c.object.name === 'Buffer' && name === 'from' && node.arguments.length >= 2) {
            if (enc === 'base64' || enc === 'base64url') add('hidden:base64-decode', node);
            else if (enc === 'hex') add('hidden:hex-decode', node);
          } else if (name === 'toString' && ['base64', 'base64url', 'hex'].includes(enc)) {
            add('hidden:encode', node);
          }
        }
        break;
      }
      case 'NewExpression': {
        const c = node.callee;
        if (c.type === 'Identifier' && c.name === 'Function') add('hidden:function-constructor', node);
        else if (c.type === 'Identifier' && c.name === 'WebSocket') add('network:websocket', node);
        else if (c.type === 'Identifier' && c.name === 'XMLHttpRequest') add('network:xhr', node);
        else calleeCalled(c, node);
        break;
      }
      case 'ImportDeclaration':
        moduleLoaded(normaliseModule(node.source.value), node);
        break;
      case 'ImportExpression':
        if (isString(node.source)) moduleLoaded(normaliseModule(node.source.value), node);
        else add('hidden:dynamic-require', node);
        break;
      case 'Literal':
        if (typeof node.value === 'string') checkText(node.value, node);
        break;
      case 'TemplateElement':
        if (node.value && typeof node.value.cooked === 'string') checkText(node.value.cooked, node);
        break;
      default:
    }
  });
  return { counts, lines };
}

/**
 * Scans the package's OWN JavaScript files (not node_modules, not nested packages such as a
 * local file: dependency). Returns { files: Map(rel -> { counts, lines, sha256 }), parseErrors, skipped }.
 */
function scanPackage(dir) {
  const files = new Map();
  const parseErrors = [];
  const skipped = [];
  for (const f of listFiles(dir, { nestedPackages: false })) {
    if (!JS_EXTENSIONS.includes(path.extname(f.rel).toLowerCase())) continue;
    if (f.size > MAX_FILE_BYTES) { skipped.push({ file: f.rel, reason: `larger than ${MAX_FILE_BYTES} bytes` }); continue; }
    const code = fs.readFileSync(f.abs, 'utf8');
    const sha256 = crypto.createHash('sha256').update(code).digest('hex');
    try {
      files.set(f.rel, { ...scanCode(code, f.rel), sha256 });
    } catch (err) {
      parseErrors.push({ file: f.rel, message: err.message });
      files.set(f.rel, { counts: {}, lines: {}, sha256, parseError: true });
    }
  }
  return { files, parseErrors, skipped };
}

const hasPrefix = (counts, prefix) => Object.entries(counts).some(([k, n]) => n > 0 && k.startsWith(prefix));
const hasSecret = (counts) => hasPrefix(counts, 'secret:');
const hasExit = (counts) => Object.entries(counts).some(([k, n]) => n > 0 && k.startsWith('network:') && !k.startsWith('network:module:'));

/**
 * Compares two scans. Returns { findings, ownCode }.
 * findings: one 🟡 code hint per (file, rule) whose count is new or increased, plus "source + exit".
 */
function diffCode(oldScan, newScan, { oldVersion = 'the old version' } = {}) {
  const findings = [];
  for (const [rel, now] of newScan.files) {
    const before = oldScan.files.get(rel);
    const oldCounts = before ? before.counts : {};
    const fileLabel = before ? rel : `${rel} (new file)`;
    const hint = (key, oldCount, newCount) => {
      findings.push({
        id: `code.${rel}.${key}`,
        level: 'yellow',
        layer: 'code',
        kind: 'code-hint',
        title: `${fileLabel}: ${describeRule(key)}${oldCount === 0 ? (newCount > 1 ? `, ${newCount}×` : '') : `, ${oldCount} → ${newCount}`}`,
        where: now.lines[key] ? `${rel}:${now.lines[key]}` : rel,
        when: null,
        causedBy: null,
        profiles: [],
        comparedWithOld: before ? `${oldCount} in ${oldVersion}` : `File not present in ${oldVersion}`,
        details: { file: rel, rule: key, category: categoryOf(key), oldCount, newCount, line: now.lines[key] || null },
        evidence: [],
      });
    };
    for (const [key, n] of Object.entries(now.counts)) {
      const o = oldCounts[key] || 0;
      if (n > o) hint(key, o, n);
    }
    if (hasSecret(now.counts) && hasExit(now.counts) && !(hasSecret(oldCounts) && hasExit(oldCounts))) {
      hint('combined:source+exit', 0, 1);
    }
  }

  const oldNames = new Set(oldScan.files.keys());
  const newNames = new Set(newScan.files.keys());
  const ownCode = {
    changed: false,
    filesAdded: [...newNames].filter((f) => !oldNames.has(f)),
    filesRemoved: [...oldNames].filter((f) => !newNames.has(f)),
    filesModified: [...newNames].filter((f) => oldNames.has(f) && oldScan.files.get(f).sha256 !== newScan.files.get(f).sha256),
  };
  ownCode.changed = ownCode.filesAdded.length + ownCode.filesRemoved.length + ownCode.filesModified.length > 0;
  return { findings, ownCode };
}

module.exports = { scanCode, scanPackage, diffCode, describeRule, JS_EXTENSIONS };
