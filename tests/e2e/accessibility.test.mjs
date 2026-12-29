// WCAG 2.2 AA: axe-core em todas as páginas e larguras, e o que ele não vê (teclado e foco).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { startApp } from '../support/browser.mjs';

let app; let page; let axe; let group;
before(async () => { app = await startApp(); page = await app.open(); axe = await readFile(new URL('../../node_modules/axe-core/axe.min.js', import.meta.url), 'utf8'); });
after(() => app?.stop());
const heading = (name) => page.getByRole('heading', { level: 1, name }).waitFor();
const go = async (hash, p = page) => { // recarrega sempre: nunca audita a página anterior
  await p.goto(`${app.origin}/#/${hash}`); await p.reload(); await p.locator('h1').first().waitFor(); await p.waitForLoadState('networkidle'); };
const focused = () => page.evaluate(() => { const e = document.activeElement; const s = getComputedStyle(e); return { name: e.name || e.getAttribute('aria-label') || e.textContent.trim().slice(0, 40), tag: e.tagName, ring: s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) >= 2, key: [...document.querySelectorAll('*')].indexOf(e) }; });
/** Uma aba por largura, ao mesmo tempo, todas com a mesma sessão. */
const sweep = (widths, hashes) => Promise.all(widths.map(async (width) => {
  const p = await page.context().newPage(); p.on('pageerror', (e) => app.problems.push(e.message)); await p.setViewportSize({ width, height: 900 });
  for (const hash of hashes) { await go(hash, p); await audit(`${hash} ${width}`, p); assert.ok(await app.overflow(p) <= 0, `rolagem lateral: ${hash} ${width}`); }
  await p.close();
}));
async function audit(where, p = page) {
  await p.waitForTimeout(200); await p.evaluate(axe);
  const found = await p.evaluate(async () => (await window.axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'] })).violations.map((v) => `${v.id}: ${v.nodes.slice(0, 3).map((n) => `${n.target} ${n.any[0]?.message ?? n.failureSummary}`).join(' | ')}`));
  assert.deepEqual(found, [], where);
}

test('páginas abertas passam no axe', async () => {
  await sweep([375, 820, 1000, 1440], ['entrar', 'cadastro', 'recuperar', 'termos', 'privacidade', 'privacidade/solicitacoes', 'cookies', 'descadastrar/x']);
});
test('cadastro só com o teclado: ordem lógica, foco visível, espaço marca, Enter envia', async () => {
  await page.setViewportSize({ width: 1280, height: 900 }); await go('cadastro'); await page.locator('[name=full_name]').focus();
  const type = { full_name: 'Teo Lima', username: 'teo', email: 'teo@example.test', password: 'senha-segura-1' }; const order = [];
  for (let i = 0; i < 20; i++) {
    const f = await focused(); assert.ok(f.ring, `foco invisível em ${f.name}`); order.push(f.name);
    if (type[f.name]) await page.keyboard.type(type[f.name]); if (['accept_documents', 'accept_leitura'].includes(f.name)) await page.keyboard.press('Space');
    if (f.tag === 'BUTTON') break; await page.keyboard.press('Tab');
  }
  assert.deepEqual(order.filter((n) => /^[a-z_]+$/.test(n)), ['full_name', 'username', 'email', 'password', 'translation', 'goal_target', 'goal_metric', 'accept_documents', 'accept_leitura', 'accept_marketing']);
  await page.keyboard.press('Enter'); await heading('Olá, Teo');
});
test('páginas da conta passam no axe em 375, 820, 1000 e 1440', async () => {
  await app.db.query(`update public.profiles set share_with_communities = true where username = 'teo'`); await page.reload(); await heading('Olá, Teo');
  await app.read(page, { from: 10, to: 25, minutes: 40 }); await heading('Leitura validada'); await audit('resultado');
  await go('comunidades'); await page.getByRole('button', { name: 'Criar comunidade' }).click(); await audit('diálogo');
  await page.locator('dialog').getByLabel('Nome', { exact: true }).fill('Grupo Acesso'); await page.locator('dialog').getByRole('button', { name: 'Criar comunidade' }).click(); await heading('Grupo Acesso'); group = page.url().split('#/')[1];
  await sweep([375, 820, 1000, 1440], ['', 'registrar', 'leituras', 'estatisticas', 'comunidades', group, 'conquistas', 'amigos', 'perfil', 'privacidade/solicitacoes']);
});
test('Tab percorre cada página sem armadilha e com foco visível', async () => {
  for (const [width, hash] of [[1280, ''], [1280, 'perfil'], [1280, group], [375, ''], [375, 'cookies']]) {
    await page.setViewportSize({ width, height: 900 }); await go(hash);
    const total = await page.evaluate(() => [...document.querySelectorAll('a[href],button,input,select,textarea,summary,[tabindex="0"]')].filter((e, i, all) => !e.disabled && e.tabIndex >= 0 && e.checkVisibility() && (e.type !== 'radio' || all.find((o) => o.type === 'radio' && o.name === e.name) === e)).map((e) => (e.getAttribute('aria-label') || e.textContent.trim() || e.name).slice(0, 25)).length);
    const seen = new Set(); let last;
    for (let i = 0; i < total + 5; i++) { await page.keyboard.press('Tab'); const f = await focused(); if (f.tag === 'BODY') { if (seen.size) break; continue; } assert.notEqual(f.key, last, `preso em ${f.name}`); last = f.key;
      if (!f.ring) assert.equal(await page.evaluate(() => getComputedStyle(document.activeElement.nextElementSibling ?? document.body).outlineStyle !== 'none'), true, `foco invisível: ${hash} ${f.name}`); seen.add(f.key); }
    assert.ok(seen.size >= total, `${hash} ${width}: ${seen.size} de ${total}`);
  }
});
test('pular para o conteúdo; diálogo prende e devolve o foco; Escape fecha', async () => {
  await page.setViewportSize({ width: 1280, height: 900 }); await go('comunidades');
  await page.keyboard.press('Tab'); assert.equal((await focused()).name, 'Ir para o conteúdo'); await page.keyboard.press('Enter'); assert.equal(await page.evaluate(() => document.activeElement.id), 'conteudo');
  for (const [hash, name] of [['comunidades', 'Criar comunidade'], ['perfil', 'Baixar dados'], ['perfil', 'Excluir conta'], ['perfil', 'Autorizar Novidades por e-mail']]) {
    await go(hash); const opener = page.getByRole('button', { name }); await opener.focus(); await page.keyboard.press('Enter'); const dialog = page.locator('dialog'); await dialog.waitFor();
    for (let i = 0; i < 15; i++) { await page.keyboard.press('Tab'); assert.ok(await page.evaluate(() => { const a = document.activeElement; return a === document.body || a.closest('dialog') !== null; }), `foco saiu do diálogo ${name}`); }
    await page.keyboard.press('Escape'); await dialog.waitFor({ state: 'detached' }); assert.ok(await opener.evaluate((e) => e === document.activeElement), `foco não voltou: ${name}`);
  }
  await page.getByRole('button', { name: /^Notificações/ }).focus(); await page.keyboard.press('Enter'); await page.locator('.popover').waitFor(); await page.keyboard.press('Escape'); assert.equal(await page.locator('.popover').count(), 0); assert.match((await focused()).name, /Notificações/);
});
test('gráfico é uma parada de Tab e as setas leem cada ponto', async () => {
  await page.setViewportSize({ width: 1280, height: 900 }); await go('estatisticas'); const plot = page.getByRole('slider', { name: 'Tempo de leitura por dia' }); const said = () => plot.getAttribute('aria-valuetext');
  await page.locator('.seg button').last().focus(); await page.keyboard.press('Tab'); assert.ok(await plot.evaluate((e) => e === document.activeElement));
  const today = await said(); assert.match(today, /: 40 min$/); assert.equal(await page.locator('.tip b').textContent(), '40 min');
  await page.keyboard.press('ArrowLeft'); assert.notEqual(await said(), today); await page.keyboard.press('Home'); assert.equal(await plot.getAttribute('aria-valuenow'), '0'); await page.keyboard.press('End'); assert.equal(await said(), today);
});
test('celular: "Mais" pelo teclado; movimento reduzido é respeitado', async () => {
  await page.setViewportSize({ width: 375, height: 800 }); await go(''); await page.locator('[data-more]').focus(); await page.keyboard.press('Enter'); await page.locator('dialog').waitFor(); await audit('menu Mais'); await page.keyboard.press('Escape');
  await page.emulateMedia({ reducedMotion: 'reduce' }); assert.ok(await page.evaluate(() => { const b = document.querySelector('.btn'); return parseFloat(getComputedStyle(b).transitionDuration) < 0.001; }));
});
test('nenhum erro de JavaScript no percurso', () => assert.deepEqual(app.problems, []));
