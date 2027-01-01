// Regressão: Início, Perfil e a página da comunidade não abriam quando a
// interface 2.x encontrava o banco 1.0, ou quando uma só consulta falhava.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp } from '../support/browser.mjs';
import { migrate } from '../support/db.mjs';

let app; let page; let group;
before(async () => { app = await startApp({ until: '20261230' }); page = await app.open(); });
after(() => app?.stop());
const heading = (name, p = page) => p.getByRole('heading', { level: 1, name }).waitFor();
const everyPage = [['', 'Olá, Kai'], ['registrar', 'Registrar leitura'], ['leituras', 'Histórico de leituras'], ['estatisticas', 'Estatísticas'],
  ['comunidades', 'Comunidades'], ['conquistas', 'Conquistas'], ['amigos', 'Amigos'], ['perfil', 'Perfil']];
const fail = (fn, status = 500) => page.route(`**/rpc/${fn}`, (r) => r.fulfill({ status, contentType: 'application/json', body: JSON.stringify({ code: 'XX000', message: 'falha interna' }) }));
const clean = () => page.locator('#conteudo [role=alert]').count();

test('sem entrar, toda página leva ao login', async () => {
  for (const [hash] of everyPage) { await page.goto(`${app.origin}/#/${hash}`); await page.reload(); await page.waitForURL(/#\/entrar$/); await page.getByLabel('Senha').waitFor(); }
});

test('link de confirmação vencido não é anunciado como confirmado', async () => {
  await page.goto(`${app.origin}/?fluxo=confirmacao#error=access_denied&error_code=otp_expired&error_description=x`);
  await page.getByText('Este link expirou ou já foi usado').waitFor(); await page.waitForURL(/#\/entrar$/);
  assert.equal(await page.getByText('E-mail confirmado').count(), 0);
  await page.goto(`${app.origin}/?fluxo=confirmacao`); await page.getByText('E-mail confirmado. Agora é só entrar.').waitFor();
});

test('banco 1.0: todas as páginas abrem e o atraso é avisado', async () => {
  await app.signUp(page, { name: 'Kai Costa', username: 'kai' });
  await heading('Olá, Kai');
  await page.getByText('O LOGOS está sendo atualizado').waitFor();
  for (const [hash, title] of everyPage) { await page.goto(`${app.origin}/#/${hash}`); await heading(title); await page.reload(); await heading(title); }
});

test('banco 1.0: página da comunidade abre', async () => {
  await page.goto(`${app.origin}/#/comunidades`);
  await page.getByRole('button', { name: 'Criar comunidade' }).click();
  const dialog = page.locator('dialog');
  await dialog.getByLabel('Nome', { exact: true }).fill('Grupo Teste');
  assert.equal(await dialog.getByLabel('Identificador único').count(), 0);
  await dialog.getByRole('button', { name: 'Criar comunidade' }).click();
  await heading('Grupo Teste');
  await page.locator('[data-ranking] table').waitFor();
  group = page.url();
});

test('banco 1.0: perfil só oferece o que o servidor guarda', async () => {
  await page.goto(`${app.origin}/#/perfil`); await heading('Perfil');
  await page.locator('[data-blocked] [role=alert]').waitFor();
  assert.equal(await page.getByLabel('Aparecer na busca de leitores').count(), 0);
  assert.equal(await page.getByLabel(/Constância/).count(), 0);
  await page.locator('[data-privacy] [role=alert]').waitFor();
  await page.locator('[data-form=privacy]').getByLabel('Mostrar meu progresso a amigos').uncheck();
  await page.getByRole('button', { name: 'Salvar privacidade' }).click();
  await page.getByText('Privacidade salva.').waitFor();
  await page.getByRole('button', { name: 'Salvar metas' }).click();
  await page.getByText('Metas salvas.').waitFor();
  await page.reload(); await heading('Perfil');
  assert.equal(await page.getByLabel('Mostrar meu progresso a amigos').isChecked(), false);
});

test('depois das migrations, a mesma conta tem as páginas completas', async () => {
  await migrate(app.db);
  await page.goto(app.origin); await page.reload(); await heading('Antes de continuar');
  await page.getByLabel(/Li e aceito/).check(); await page.getByLabel(/Autorizo o LOGOS/).check();
  await page.getByRole('button', { name: 'Continuar' }).click(); await heading('Olá, Kai');
  assert.equal(await page.getByText('O LOGOS está sendo atualizado').count(), 0);
  for (const h of ['Hoje', 'Metas', 'Leituras recentes', 'Tempo de leitura', 'Conquistas recentes', 'Suas comunidades']) await page.getByRole('heading', { level: 2, name: h, exact: true }).waitFor();
  await page.getByText('Constância na semana').first().waitFor();
  await page.getByRole('link', { name: 'Grupo Teste' }).click(); await heading('Grupo Teste');
  assert.equal(page.url(), group);
  await page.getByRole('heading', { name: 'Este mês' }).waitFor(); await page.getByText('@grupo-teste').waitFor();
  assert.equal(await clean(), 0);
  await page.goto(`${app.origin}/#/perfil`); await heading('Perfil');
  await page.getByLabel('Aparecer na busca de leitores').waitFor();
  await page.locator('[data-journey] dl').waitFor();
  assert.equal(await page.getByLabel('Mostrar meu progresso a amigos').isChecked(), false);
  assert.equal(await clean(), 0);
});

test('uma consulta que falha não derruba a página, e tentar de novo recupera', async () => {
  const cases = [['', 'Olá, Kai', 'get_calendar'], ['', 'Olá, Kai', 'get_communities'], ['estatisticas', 'Estatísticas', 'get_calendar'], ['comunidades', 'Comunidades', 'discover_communities'],
    ['perfil', 'Perfil', 'get_blocked_users'], ['perfil', 'Perfil', 'get_dashboard'], [group.split('#/')[1], 'Grupo Teste', 'get_community_ranking']];
  for (const [hash, title, fn] of cases) {
    await fail(fn);
    await page.goto(`${app.origin}/#/${hash}`); await page.reload(); await heading(title);
    const alert = page.locator('#conteudo [role=alert]'); await alert.getByText('O servidor está com problemas').waitFor();
    assert.equal(await alert.count(), 1, fn);
    await page.unroute(`**/rpc/${fn}`);
    await alert.getByRole('button', { name: 'Tentar novamente' }).click();
    await alert.waitFor({ state: 'detached' });
  }
});

test('falha da consulta principal: mensagem específica e nova tentativa', async () => {
  await fail('get_dashboard', 503); await page.goto(app.origin); await page.reload();
  await heading('Não foi possível abrir esta página');
  await page.getByText('O servidor está com problemas no momento.').waitFor();
  await page.getByText(/Diagnóstico.*get_dashboard \| XX000/).waitFor();
  await page.unroute('**/rpc/get_dashboard');
  await page.getByRole('button', { name: 'Tentar novamente' }).click(); await heading('Olá, Kai');
});

test('conta vazia e sem metas: páginas abrem; celular sem rolagem lateral', async () => {
  const phone = await app.open({ width: 360, height: 740 });
  await app.signUp(phone, { name: 'Lia', username: 'lia' }); await heading('Olá, Lia', phone);
  await app.db.query(`delete from public.reading_goals where user_id = (select id from public.profiles where username = 'lia')`);
  for (const [hash, title] of everyPage) {
    await phone.goto(`${app.origin}/#/${hash}`); await phone.reload(); await heading(title.replace('Kai', 'Lia'), phone);
    await phone.waitForLoadState('networkidle');
    assert.equal(await phone.locator('#conteudo [role=alert]').count(), 0, title);
    assert.ok(await app.overflow(phone) <= 0, title);
  }
  await phone.goto(`${app.origin}/#/`); await heading('Olá, Lia', phone); await app.shot(phone, 'r-inicio-m');
  await phone.goto(`${app.origin}/#/perfil`); await heading('Perfil', phone); await app.shot(phone, 'r-perfil-m');
  await page.goto(app.origin); await heading('Olá, Kai'); await app.shot(page, 'r-inicio');
  await page.goto(`${app.origin}/#/perfil`); await heading('Perfil'); await app.shot(page, 'r-perfil');
  await page.goto(group); await heading('Grupo Teste'); await app.shot(page, 'r-comunidade');
});

test('sessão encerrada em outro aparelho: o aviso fala de login, não de leitura', async () => {
  await page.goto(app.origin); await heading('Olá, Kai');
  await app.db.query(`delete from auth.sessions where user_id = (select id from public.profiles where username = 'kai')`);
  const code = await page.evaluate(async () => { const { updatePassword } = await import('/js/services/auth.js'); return updatePassword('outra-senha-9').then(() => 'ok', (e) => e.code); });
  assert.equal(code, 'not_authenticated');
});

// as falhas injetadas acima aparecem no console de propósito
test('nenhuma exceção sem tratamento', () => assert.deepEqual(app.problems.filter((p) => !/^console: (\[LOGOS\]|Failed to load resource.*status of 50[03])/.test(p)), []));
