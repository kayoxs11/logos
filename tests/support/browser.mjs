// Sobe o LOGOS com banco local em memória e um navegador já instalado no sistema.
import { chromium } from 'playwright-core';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { root, serve } from '../../scripts/server.mjs';
import { share } from './db.mjs';
import { createLocalSupabase } from './local-supabase.mjs';

/** `until`: sobe com um banco antigo, só com as migrations anteriores a este nome. */
export async function startApp({ until } = {}) {
  const recovery = [];
  const local = await createLocalSupabase({ until, onRecovery: (email, link) => recovery.push(link) });
  const config = { supabaseKey: 'local', realtime: false };
  const server = await serve({ port: 0, handler: local.handler, config });
  const origin = `http://localhost:${server.address().port}`;
  config.supabaseUrl = origin;
  const browser = await chromium.launch({ channel: process.env.LOGOS_BROWSER ?? 'msedge' });
  const problems = [];
  const shots = join(root, 'test-results');
  await mkdir(shots, { recursive: true });

  async function open(viewport = { width: 1280, height: 900 }) {
    const context = await browser.newContext({ viewport, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', permissions: ['clipboard-read', 'clipboard-write'] });
    context.setDefaultTimeout(8000);
    const page = await context.newPage();
    page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
    page.on('console', (m) => { if (m.type() === 'error' && !/status of 4\d\d/.test(m.text())) problems.push(`console: ${m.text()}`); });
    return page;
  }
  async function signUp(page, { name, username, start = '#/cadastro', sharing = true, marketing = false }) {
    await page.goto(`${origin}/${start}`);
    await page.getByLabel('Nome', { exact: true }).fill(name);
    await page.getByLabel('Nome de usuário').fill(username);
    await page.getByLabel('E-mail', { exact: true }).fill(`${username}@example.test`);
    await page.getByLabel('Senha').fill('senha-segura-1');
    await page.getByLabel(/Li e aceito/).check();
    await page.getByLabel(/Autorizo o LOGOS/).check();
    if (marketing) await page.getByLabel(/Quero receber/).check();
    await page.getByRole('button', { name: 'Criar conta' }).click();
    if (sharing) for (let i = 0; i < 100; i++) {
      const { rows: [p] } = await local.db.query('select id from public.profiles where username = $1', [username]);
      if (p) { await share(local.db, p.id); break; }
      await page.waitForTimeout(50);
    }
  }
  async function read(page, { from, to, minutes, ...rest }) {
    await page.locator('[data-nav=registrar]:visible').click();
    await page.getByRole('heading', { level: 1, name: 'Registrar leitura' }).waitFor();
    await page.getByLabel('Página inicial').fill(String(from));
    await page.getByLabel('Página final').fill(String(to));
    await page.getByLabel('Duração em minutos').fill(String(minutes));
    for (const [label, value] of Object.entries(rest)) await page.getByLabel(label).fill(String(value));
    await page.getByRole('button', { name: 'Salvar leitura' }).click();
  }
  const shot = async (page, name) => { await page.waitForTimeout(250); await page.screenshot({ path: join(shots, `${name}.png`), fullPage: true }); };
  const overflow = (page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  const stop = async () => { await browser.close(); server.closeAllConnections(); server.close(); await local.close(); };
  return { origin, config, open, signUp, read, shot, overflow, problems, recovery, db: local.db, stop };
}
