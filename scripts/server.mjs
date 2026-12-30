// Servidor estático mínimo, sem dependências, e geração do config.js público.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

export const root = fileURLToPath(new URL('../', import.meta.url));
const types = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
};

/** Lê .env e recusa chaves secretas: tudo o que entra em config.js é público. */
export function publicConfig() {
  const file = join(root, '.env');
  if (existsSync(file)) process.loadEnvFile(file);
  const url = (process.env.SUPABASE_URL ?? '').trim();
  const key = (process.env.SUPABASE_PUBLISHABLE_KEY ?? '').trim();
  assertPublicKey(key);
  return { supabaseUrl: url, supabaseKey: key, realtime: true, privacyContact: (process.env.LOGOS_PRIVACY_CONTACT ?? '').trim() };
}

export function assertPublicKey(key) {
  let role = '';
  try { role = JSON.parse(Buffer.from(key.split('.')[1], 'base64url').toString()).role; } catch { /* não é JWT */ }
  if (key.startsWith('sb_secret_') || role === 'service_role') {
    throw new Error('SUPABASE_PUBLISHABLE_KEY contém uma chave secreta. Use a chave publishable (ou anon).');
  }
}

/** Avisa se o banco não tem a função mais nova que esta interface usa. Sem login, a resposta é sempre uma recusa: nada é lido. */
export async function outdatedDatabase({ supabaseUrl, supabaseKey }) {
  try {
    const res = await fetch(`${supabaseUrl}/rest/v1/rpc/get_community_access`, { method: 'POST', body: '{"p_id":null}', signal: AbortSignal.timeout(5000),
      headers: { apikey: supabaseKey, 'content-type': 'application/json' } });
    return (await res.json()).code === 'PGRST202';
  } catch { return false; } // sem rede não dá para saber
}
export const outdatedWarning = 'ATENÇÃO: o banco configurado no .env ainda não recebeu todas as migrations. Partes do LOGOS não vão funcionar. Veja docs/producao.md.';

export const configScript = (config) => `window.LOGOS_CONFIG = ${JSON.stringify(config)};\n`;

export function serve({ port, config, handler }) {
  const base = join(root, 'public');
  const server = createServer(async (req, res) => {
    try {
      if (handler && await handler(req, res)) return;
      const path = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
      if (path === '/config.js') {
        res.writeHead(200, { 'content-type': types['.js'], 'cache-control': 'no-store' });
        res.end(configScript(config));
        return;
      }
      const file = normalize(join(base, path === '/' ? 'index.html' : path));
      if (!file.startsWith(base + sep)) { res.writeHead(403).end(); return; }
      const body = await readFile(file);
      res.writeHead(200, { 'content-type': types[extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-cache' });
      res.end(body);
    } catch (error) {
      const missing = ['ENOENT', 'EISDIR'].includes(error.code) || error instanceof URIError;
      if (!missing) console.error(error);
      if (!res.headersSent) res.writeHead(missing ? 404 : 500);
      res.end();
    }
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve(server));
  });
}
