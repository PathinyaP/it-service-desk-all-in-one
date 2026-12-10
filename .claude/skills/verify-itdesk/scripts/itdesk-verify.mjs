#!/usr/bin/env node
// Verification harness for IT Desk: launches a disposable instance (own port, SQLite DB, data dir),
// bootstraps an admin with MFA, and calls the API as that admin. Usage: see ../SKILL.md.
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, openSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');
const RUNS = join(REPO, '.verify');
const CURRENT = join(RUNS, 'current.json');
const { generateSync } = createRequire(join(REPO, 'apps/server/package.json'))('otplib');

const [cmd, ...args] = process.argv.slice(2);
const flag = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : fallback;
};
const die = (msg) => {
  console.error(`itdesk-verify: ${msg}`);
  process.exit(1);
};

function loadState() {
  const id = flag('run');
  const file = id ? join(RUNS, id, 'state.json') : CURRENT;
  if (!existsSync(file)) die('no run found: launch first (or pass --run <id>)');
  return JSON.parse(readFileSync(file, 'utf8'));
}
const saveState = (s) => {
  writeFileSync(join(s.runDir, 'state.json'), JSON.stringify(s, null, 2));
  writeFileSync(CURRENT, JSON.stringify(s, null, 2));
};
const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function envFor(s) {
  return {
    ...process.env,
    NODE_ENV: 'development',
    DATABASE_PROVIDER: 'sqlite',
    DATABASE_URL: `file:${join(s.runDir, 'data', 'itdesk.db').replaceAll('\\', '/')}`,
    FILE_STORAGE_PATH: join(s.runDir, 'data', 'files'),
    APP_BASE_URL: s.baseUrl,
    APP_SECRET: s.appSecret,
    HOST: '127.0.0.1',
    PORT: String(s.port),
    LOG_LEVEL: 'info',
  };
}

function run(s, label, argv) {
  // One command string: pnpm is a .cmd shim on Windows, which needs a shell; argv are fixed literals.
  const r = spawnSync(`pnpm ${argv.join(' ')}`, {
    cwd: REPO,
    env: envFor(s),
    shell: true,
    encoding: 'utf8',
  });
  writeFileSync(join(s.runDir, `${label}.log`), `${r.stdout ?? ''}\n${r.stderr ?? ''}`);
  if (r.status !== 0)
    die(`${label} failed (exit ${r.status}); see ${join(s.runDir, `${label}.log`)}`);
}

// --- HTTP as the bootstrapped admin --------------------------------------------------------
class Client {
  constructor(base) {
    this.base = base;
    this.cookie = '';
    this.csrf = '';
  }
  async call(method, path, body) {
    const headers = { accept: 'application/json' };
    if (this.cookie) headers.cookie = this.cookie;
    if (this.csrf) headers['x-csrf-token'] = this.csrf;
    if (body !== undefined) headers['content-type'] = 'application/json';
    const res = await fetch(this.base + path, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const set = res.headers.getSetCookie().map((c) => c.split(';')[0]);
    if (set.length) this.cookie = set.join('; ');
    const text = await res.text();
    let json;
    try {
      json = JSON.parse(text);
    } catch {
      json = text;
    }
    if (json && typeof json === 'object' && json.csrfToken) this.csrf = json.csrfToken;
    return { status: res.status, body: json };
  }
}
const totp = (secret) => generateSync({ secret });
// Every code the helper hands out or sends counts as used: wait for a fresh 30s step if needed.
async function freshTotp(s) {
  const step = () => Math.floor(Date.now() / 30_000);
  if (s.lastTotpStep !== undefined && step() <= s.lastTotpStep) {
    await sleep(30_000 - (Date.now() % 30_000) + 500);
  }
  s.lastTotpStep = step();
  saveState(s);
  return totp(s.admin.totpSecret);
}

// The server refuses a TOTP code from a 30s step that was already used, so the helper keeps
// its session in state.json and signs in again only when that session is gone.
async function signIn(s) {
  if (!s.admin) die('no admin yet: run bootstrap first');
  const c = new Client(s.baseUrl);
  if (s.session) {
    c.cookie = s.session;
    const r = await c.call('GET', '/api/v1/auth/session');
    if (r.status === 200 && r.body.status === 'ok') return c;
    c.cookie = '';
  }
  const r = await c.call('POST', '/api/v1/auth/login', {
    email: s.admin.email,
    password: s.admin.password,
  });
  if (r.status !== 200) die(`login failed: ${r.status} ${JSON.stringify(r.body)}`);
  if (r.body.status === 'mfa_required') {
    const v = await c.call('POST', '/api/v1/auth/mfa/verify', { code: await freshTotp(s) });
    if (v.status !== 200) die(`mfa verify failed: ${v.status} ${JSON.stringify(v.body)}`);
  }
  s.session = c.cookie;
  saveState(s);
  return c;
}

// --- commands -----------------------------------------------------------------------------
const commands = {
  async launch() {
    const port = Number(flag('port', '8090'));
    const id = new Date().toISOString().replace(/[:.]/g, '-');
    const runDir = join(RUNS, id);
    mkdirSync(join(runDir, 'evidence'), { recursive: true });
    const s = {
      id,
      runDir,
      port,
      baseUrl: `http://127.0.0.1:${port}`,
      appSecret: randomBytes(48).toString('base64url'),
    };
    const busy = await fetch(`${s.baseUrl}/health`).then(
      () => true,
      () => false,
    );
    if (busy) die(`port ${port} already answers; pick another with --port`);
    if (!args.includes('--skip-build')) run(s, 'build', ['build']);
    run(s, 'migrate', ['db:migrate']);
    run(s, 'seed', ['db:seed']);
    const log = openSync(join(runDir, 'server.log'), 'a');
    const child = spawn(process.execPath, ['src/main.ts'], {
      cwd: join(REPO, 'apps/server'),
      env: envFor(s),
      detached: true,
      stdio: ['ignore', log, log],
      windowsHide: true,
    });
    child.unref();
    s.pid = child.pid;
    saveState(s);
    for (let i = 0; i < 120; i++) {
      await sleep(500);
      if (!alive(s.pid)) die(`server exited; see ${join(runDir, 'server.log')}`);
      const ready = await fetch(`${s.baseUrl}/ready`).then(
        (r) => r.status === 200,
        () => false,
      );
      if (ready && existsSync(join(runDir, 'data', 'files', 'setup-code.txt'))) {
        console.log(JSON.stringify({ ready: true, run: id, url: s.baseUrl, pid: s.pid, runDir }));
        return;
      }
    }
    die(`not ready after 60s; see ${join(runDir, 'server.log')}`);
  },

  async doctor() {
    const s = loadState();
    const out = { run: s.id, url: s.baseUrl, pid: s.pid, pidAlive: alive(s.pid) };
    for (const p of ['/health', '/ready', '/api/v1/setup']) {
      out[p] = await fetch(s.baseUrl + p).then(
        async (r) => `${r.status} ${(await r.text()).slice(0, 200)}`,
        (e) => `unreachable: ${e.cause?.code ?? e.message}`,
      );
    }
    out.admin = s.admin ? s.admin.email : null;
    if (s.admin) out.signIn = await signIn(s).then(() => 'ok');
    console.log(JSON.stringify(out, null, 2));
    if (!out.pidAlive || !out['/ready'].startsWith('200')) process.exit(1);
  },

  async bootstrap() {
    const s = loadState();
    if (s.admin) die(`admin already exists: ${s.admin.email}`);
    const code = readFileSync(join(s.runDir, 'data', 'files', 'setup-code.txt'), 'utf8').trim();
    const admin = {
      email: 'admin@verify.test',
      displayName: 'Verify Admin',
      password: `verify-${randomBytes(12).toString('base64url')}`,
    };
    const c = new Client(s.baseUrl);
    const r = await c.call('POST', '/api/v1/setup/admin', { setupCode: code, ...admin });
    if (r.status !== 200) die(`setup failed: ${r.status} ${JSON.stringify(r.body)}`);
    const m = await c.call('POST', '/api/v1/auth/mfa/setup', {});
    if (m.status !== 200) die(`mfa setup failed: ${m.status} ${JSON.stringify(m.body)}`);
    admin.totpSecret = m.body.secret;
    const k = await c.call('POST', '/api/v1/auth/mfa/setup/confirm', {
      code: totp(admin.totpSecret),
    });
    if (k.status !== 200) die(`mfa confirm failed: ${k.status} ${JSON.stringify(k.body)}`);
    s.admin = admin;
    s.lastTotpStep = Math.floor(Date.now() / 30_000);
    s.session = c.cookie;
    saveState(s);
    console.log(
      JSON.stringify({ admin: admin.email, mfa: 'enrolled', state: join(s.runDir, 'state.json') }),
    );
  },

  async creds() {
    const s = loadState();
    if (!s.admin) die('no admin yet: run bootstrap first');
    console.log(JSON.stringify({ email: s.admin.email, password: s.admin.password }));
  },

  async totp() {
    const s = loadState();
    if (!s.admin) die('no admin yet: run bootstrap first');
    console.log(await freshTotp(s));
  },

  async api() {
    const s = loadState();
    const [method, path, body] = args.filter(
      (a, i) => !a.startsWith('--') && !args[i - 1]?.startsWith('--'),
    );
    if (!method || !path) die('usage: api <METHOD> <path> [json-body]');
    const c = await signIn(s);
    if (/^[A-Za-z]:[\\/]/.test(path))
      die('path was rewritten by Git Bash: set MSYS_NO_PATHCONV=1 or use PowerShell');
    const r = await c.call(method.toUpperCase(), path, body ? JSON.parse(body) : undefined);
    console.log(JSON.stringify(r, null, 2));
    if (r.status >= 400) process.exit(2);
  },

  async stop() {
    const s = loadState();
    if (!alive(s.pid)) {
      console.log(`run ${s.id}: pid ${s.pid} already stopped`);
      return;
    }
    if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(s.pid), '/T', '/F']);
    else process.kill(-s.pid, 'SIGTERM');
    for (let i = 0; i < 20 && alive(s.pid); i++) await sleep(250);
    console.log(
      `run ${s.id}: stopped pid ${s.pid}; evidence kept in ${join(s.runDir, 'evidence')}`,
    );
  },

  async runs() {
    if (!existsSync(RUNS)) return;
    for (const d of readdirSync(RUNS)) {
      const f = join(RUNS, d, 'state.json');
      if (!existsSync(f)) continue;
      const s = JSON.parse(readFileSync(f, 'utf8'));
      console.log(`${s.id}  port ${s.port}  pid ${s.pid}  ${alive(s.pid) ? 'RUNNING' : 'stopped'}`);
    }
  },
};

if (!commands[cmd])
  die(`unknown command "${cmd ?? ''}". Commands: ${Object.keys(commands).join(', ')}`);
await commands[cmd]();
