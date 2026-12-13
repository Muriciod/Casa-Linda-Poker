// Optional integration test: node tests/chip-browser.mjs (set CHROME_PATH outside Windows).
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { compileFunction } from 'node:vm';
import { build } from 'esbuild';

const bundle = async options => (await build({
  bundle: true, write: false, format: 'esm', target: 'es2022', ...options,
})).outputFiles[0].text;

// Run the actual API. Only authentication and Cloudflare storage are simulated.
const sqlite = new DatabaseSync(':memory:');
sqlite.exec('CREATE TABLE poker_settings (key TEXT PRIMARY KEY, value TEXT, updated_at TEXT)');
const db = { prepare: sql => ({ bind: (...args) => ({ first: () => sqlite.prepare(sql).get(...args) }) }) };
const route = await bundle({
  entryPoints: ['app/api/chip-calculator/route.ts'], format: 'cjs', platform: 'node',
  external: ['*/admin-auth', '*/app-storage'],
});
const api = {};
compileFunction(route, ['module', 'require'])(api, () => ({
  requireAdmin: async () => {}, ensureAppSchema: async () => db,
}));

const app = await bundle({
  stdin: { resolveDir: process.cwd(), loader: 'tsx', contents: `
    import { createRoot } from "react-dom/client";
    import ChipCalculator from "./app/ChipCalculator";
    import Provider from "./app/ConfirmationProvider";
    createRoot(document.querySelector("main")).render(
      <Provider><aside className="sidebar"/><section className="content-shell"><div className="page-content">
        <ChipCalculator canEdit />
      </div></section></Provider>
    );
  ` },
  jsx: 'automatic', loader: { '.css': 'empty' }, define: { 'process.env.NODE_ENV': '"production"' },
});
const css = await Promise.all(['globals', 'club', 'motion', 'chip-calculator'].map(name => readFile(`app/${name}.css`, 'utf8')));
css[0] = css[0].replace('@import "tailwindcss"', await readFile('node_modules/tailwindcss/preflight.css', 'utf8'));
const assets = new Map([
  ['/', ['text/html', '<!doctype html><iframe></iframe><script type="module" src="/run.js"></script>']],
  ['/table', ['text/html', '<!doctype html><link rel="stylesheet" href="/app.css"><main class="app-shell admin-mode"></main><script type="module" src="/app.js"></script>']],
  // Match an emulated phone's overlay scrollbars without suppressing overflow.
  ['/app.css', ['text/css', css.join('\n') + '\n@media(max-width:430px){html{scrollbar-width:none}}']],
  ['/app.js', ['text/javascript', app]],
  ['/run.js', ['text/javascript', await readFile('tests/chip-browser/checks.mjs')]],
  ['/lib/chip-calculator.worker.ts', ['text/javascript', await bundle({ entryPoints: ['lib/chip-calculator.worker.ts'] })]],
  ['/fonts/geist-latin.woff2', ['font/woff2', await readFile('public/fonts/geist-latin.woff2')]],
]);
for (const name of ['numbered', 'colors']) {
  const path = `/images/chips/${name}.webp`;
  assets.set(path, ['image/webp', await readFile('public' + path)]);
}

const done = Promise.withResolvers();
const server = createServer(async (request, response) => {
  try {
    const url = new URL(request.url, 'http://127.0.0.1');
    const body = [];
    for await (const data of request) body.push(data);
    if (url.pathname === '/api/chip-calculator') {
      const method = request.method;
      const reply = await api.exports[method](new Request(url, { method, body: body.length ? Buffer.concat(body) : null }));
      response.writeHead(reply.status, Object.fromEntries(reply.headers)).end(await reply.text());
    } else if (url.pathname === '/result' && request.method === 'POST') {
      const { failures, passed } = JSON.parse(Buffer.concat(body));
      console.log(passed.join('\n'));
      response.end('ok');
      if (failures.length) done.reject(Error(failures.join('\n')));
      else done.resolve();
    } else if (assets.has(url.pathname)) {
      const [type, data] = assets.get(url.pathname);
      response.writeHead(200, {
        'Content-Type': type + ';charset=utf-8',
        'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'",
      }).end(data);
    } else response.writeHead(404).end();
  } catch (error) {
    response.writeHead(500).end();
    done.reject(error);
  }
});
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const profile = await mkdtemp(join(tmpdir(), 'chip-browser-'));
const edgeRoot = process.env['ProgramFiles(x86)'] || process.env.ProgramFiles;
const browser = spawn(process.env.CHROME_PATH || (edgeRoot ? join(edgeRoot, 'Microsoft/Edge/Application/msedge.exe') : 'chromium'), [
  '--headless=new', '--no-first-run', '--disable-background-networking', '--disable-sync',
  '--disable-extensions', '--disable-component-update', '--user-data-dir=' + profile,
  'http://127.0.0.1:' + server.address().port,
], { windowsHide: true, stdio: 'ignore' });
browser.on('error', done.reject);
browser.on('exit', code => done.reject(Error('Browser exited early: ' + code)));
const timer = setTimeout(() => done.reject(Error('Browser suite timed out')), 90000);
try {
  await done.promise;
} finally {
  clearTimeout(timer);
  server.close();
  server.closeAllConnections();
  sqlite.close();
  if (browser.pid && browser.exitCode === null && browser.signalCode === null) {
    browser.kill();
    await once(browser, 'exit');
  }
  await rm(profile, { recursive: true, force: true, maxRetries: 5 });
}
