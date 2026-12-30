import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { startApp } from '../support/browser.mjs';
import { addDays, rpc } from '../support/db.mjs';

let app; let page;
before(async () => { app = await startApp(); page = await app.open(); });
after(() => app?.stop());
const heading = (name) => page.getByRole('heading', { level: 1, name }).waitFor();

test('cadastro valida os campos e entra', async () => {
  await page.goto(`${app.origin}/#/perfil`);
  await heading('Entrar'); // rota protegida
  await app.shot(page, '01-entrar');
  await page.getByRole('link', { name: 'Criar conta' }).click();
  await heading('Criar conta');
  await page.getByRole('button', { name: 'Criar conta' }).click();
  assert.ok(await page.getByText('Preencha este campo.').count() >= 4);
  await app.shot(page, '02-cadastro');
  await app.signUp(page, { name: 'Ana Beatriz Rocha', username: 'ana.rocha' });
  await heading('Olá, Ana');
  await app.shot(page, '03-inicio-vazio');
});

test('configura a edição', async () => {
  await page.goto(`${app.origin}/#/perfil`);
  await page.getByRole('button', { name: 'Editar Minha ARA' }).click();
  await page.getByLabel('Como você a chama').fill('Bíblia de estudo');
  await page.getByLabel('Editora').fill('SBB');
  await page.getByLabel('Última página do texto').fill('1200');
  await page.getByRole('button', { name: 'Salvar edição' }).click();
  await page.getByText('Almeida Revista e Atualizada, SBB. Páginas 1 a 1.200').waitFor();
  await page.locator('[name=daily_metric]').selectOption('both');
  await page.locator('[name=daily_minutes]').fill('15');
  await page.locator('[name=daily_pages]').fill('5');
  await page.getByRole('button', { name: 'Salvar metas' }).click();
  await page.getByText('Metas salvas.').waitFor();
  await app.shot(page, '03b-perfil');
});

test('registra uma leitura validada', async () => {
  await page.goto(`${app.origin}/#/registrar`);
  await page.getByLabel('Página inicial').fill('12');
  await page.getByLabel('Página final').fill('25');
  await page.getByLabel('Duração em minutos').fill('35');
  await page.getByText('2,5 min por página').waitFor();
  await app.shot(page, '04-registrar');
  await page.getByRole('button', { name: 'Salvar leitura' }).click();
  await heading('Leitura validada');
  await page.getByText('+52 XP').waitFor();
  await page.getByText('Conquista: No princípio').waitFor();
  await app.shot(page, '05-resultado');
});

test('erros do servidor aparecem no campo; duplicata é recusada', async () => {
  await app.read(page, { from: 1190, to: 1210, minutes: 40 });
  await page.getByText('Sua edição vai das páginas 1–1200').waitFor();
  await app.read(page, { from: 30, to: 20, minutes: 40 });
  await page.getByText('A página final não pode ser menor').waitFor();
  await app.read(page, { from: 12, to: 25, minutes: 35 });
  await page.getByText('Você já registrou estas páginas nesta data.').waitFor();
});

test('sobreposição abre confirmação de releitura', async () => {
  await app.read(page, { from: 20, to: 30, minutes: 28 });
  await page.getByRole('heading', { name: 'Você releu estas páginas?' }).waitFor();
  await app.shot(page, '06-releitura');
  await page.getByRole('button', { name: 'Sim, foi uma releitura' }).click();
  await heading('Leitura validada');
  await page.getByText('+15 XP').waitFor();
});

test('dados implausíveis pedem revisão e podem ser corrigidos', async () => {
  await app.read(page, { from: 40, to: 80, minutes: 4, 'Anotações (opcional)': '<img src=x onerror=alert(1)>' });
  await heading('Confira os dados da leitura');
  await app.shot(page, '07-revisao');
  await page.getByRole('link', { name: 'Conferir os dados' }).click();
  await heading('Corrigir leitura');
  assert.equal(await page.getByLabel('Anotações').inputValue(), '<img src=x onerror=alert(1)>');
  await app.shot(page, '08-corrigir');
  await page.getByLabel('Duração em minutos').fill('90');
  await page.getByRole('button', { name: 'Salvar correção' }).click();
  await heading('Leitura validada');
});

test('início, estatísticas e conquistas refletem os registros', async () => {
  const id = (await app.db.query('select id from profiles')).rows[0].id;
  const today = (await app.db.query('select private.today_for($1)::text as d', [id])).rows[0].d;
  for (let i = 1; i <= 6; i++) await app.read(page, { from: 100 + i * 12, to: 108 + i * 12, minutes: 14 + i * 4, 'Data da leitura': addDays(today, -i) }).then(() => heading('Leitura validada'));
  await page.goto(`${app.origin}/#/`); await heading('Olá, Ana');
  await page.locator('.cal').waitFor();
  assert.equal(await page.locator('.facts div', { hasText: 'Sequência atual' }).locator('dd').textContent(), '7 dias');
  await app.shot(page, '09-inicio');
  await page.getByText('Constância na semana').waitFor();
  await page.getByRole('link', { name: 'Estatísticas' }).click();
  await heading('Estatísticas');
  await page.locator('.cal').waitFor();
  await page.locator('.bar.on').first().hover();
  await page.locator('.tip').waitFor();
  await app.shot(page, '10-estatisticas');
  await page.getByRole('button', { name: '7 dias', exact: true }).click();
  await page.waitForFunction(() => document.querySelectorAll('[data-daily] .bar').length === 7);
  await page.locator('.cal .today').click();
  await page.locator('[data-day-detail] li').first().waitFor();
  await page.getByRole('link', { name: 'Conquistas', exact: true }).click();
  await heading('Conquistas');
  assert.ok(await page.locator('.seal.got').count() >= 2);
  await app.shot(page, '11-conquistas');
});

test('início: ordem das seções, dados da consulta e nada repetido', async () => {
  await page.setViewportSize({ width: 1440, height: 900 }); await page.goto(`${app.origin}/#/`); await page.reload(); await page.locator('.cal').waitFor();
  const id = (await app.db.query('select id from profiles')).rows[0].id;
  const session = (await app.db.query('select id from auth.sessions where user_id = $1 limit 1', [id])).rows[0].id;
  const d = await rpc(app.db, id, 'get_dashboard', {}, { session_id: session }); const read = d.coverage.ranges.reduce((n, [a, b]) => n + b - a + 1, 0); const pt = (n) => n.toLocaleString('pt-BR');
  const heads = await page.locator('#conteudo h2').allTextContents();
  assert.deepEqual(heads.filter((h) => !/ de 20\d\d$/.test(h)), [`${d.coverage.bookmark.book}, página ${pt(d.coverage.bookmark.page)}`, 'Hoje', `Nível ${d.progress.level}`, 'Tempo de leitura', 'Leituras recentes', 'Constância', 'Metas', 'Conquistas recentes', 'Suas comunidades', 'Toda a caminhada']);
  assert.equal(await page.locator('.bible-share span').textContent(), `${pt(read)} de ${pt(d.coverage.last_page - d.coverage.first_page + 1)} páginas lidas`);
  const day = d.week_days.find((x) => x.day === d.today); assert.match(await page.locator('.summary > section').first().textContent(), new RegExp(`${day.minutes} min e ${day.pages} páginas?`));
  assert.equal(await page.locator('.facts div', { hasText: 'Páginas acumuladas' }).locator('dd').textContent(), pt(d.totals.pages));
  assert.equal(await page.getByText('O avanço na Bíblia conta cada página uma vez.').count(), Number(d.totals.pages !== read));
  assert.equal(await page.locator('.recent li').count(), d.recent.length);
  const box = await page.locator('.summary').boundingBox(); assert.ok(box.y + box.height <= 900, 'o resumo cabe na primeira tela');
  await page.setViewportSize({ width: 1280, height: 900 });
});

test('excluir uma leitura', async () => {
  await page.goto(`${app.origin}/#/`);
  await page.locator('a.reading').first().click();
  await heading('Corrigir leitura');
  await page.getByRole('button', { name: 'Excluir leitura' }).click();
  await page.locator('dialog').getByRole('button', { name: 'Excluir leitura' }).click();
  await heading('Histórico de leituras');
});

test('histórico: filtros por livro, data e resultado', async () => {
  await page.goto(`${app.origin}/#/leituras`);
  await heading('Histórico de leituras');
  const total = (text) => page.locator('.totals', { hasText: text }).waitFor();
  await total('8 leituras');
  const today = (await app.db.query('select private.today_for(id)::text as d from profiles')).rows[0].d;
  await page.getByLabel('De', { exact: true }).fill(today);
  await total('2 leituras');
  await page.getByLabel('Livro').selectOption({ label: 'Mateus' });
  await page.getByText('Nenhuma leitura com estes filtros.').waitFor();
  await page.getByRole('button', { name: 'Limpar' }).click();
  await total('8 leituras');
  await app.shot(page, '14-historico');
});

test('celular, tablet e telas médias: sem rolagem lateral; "Mais" leva ao resto', async () => {
  for (const width of [375, 820, 1000]) {
  await page.setViewportSize({ width, height: 740 });
  for (const [route, name] of [['', 'inicio'], ['registrar', 'registrar'], ['estatisticas', 'estatisticas'], ['leituras', 'historico'], ['comunidades', 'comunidades'], ['amigos', 'amigos'], ['conquistas', 'conquistas'], ['perfil', 'perfil']]) {
    await page.goto(`${app.origin}/#/${route}`);
    await page.locator('main h1').waitFor(); await page.waitForLoadState('networkidle');
    if (width !== 1000 || name === 'inicio') await app.shot(page, `${width}-${name}`);
    assert.ok(await app.overflow(page) <= 0, `${name} em ${width}`);
  }
  }
  await page.setViewportSize({ width: 375, height: 740 });
  await page.getByRole('button', { name: 'Mais', exact: true }).click();
  await app.shot(page, '375-mais');
  await page.locator('dialog').getByRole('link', { name: 'Conquistas' }).click();
  await heading('Conquistas');
  assert.equal(await page.locator('dialog').count(), 0);
  await page.setViewportSize({ width: 1280, height: 900 });
});

test('baixar os próprios dados pede a senha', async () => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(`${app.origin}/#/perfil`);
  await page.getByRole('button', { name: 'Baixar dados' }).click();
  const dialog = page.locator('dialog');
  await dialog.getByLabel('Senha atual').fill('errada-123');
  await dialog.getByRole('button', { name: 'Baixar dados' }).click();
  await dialog.getByText('Senha incorreta.').waitFor();
  await dialog.getByLabel('Senha atual').fill('senha-segura-1');
  const [file] = await Promise.all([page.waitForEvent('download'), dialog.getByRole('button', { name: 'Baixar dados' }).click()]);
  assert.match(file.suggestedFilename(), /^logos-meus-dados-\d{4}-\d\d-\d\d\.json$/);
  const data = JSON.parse(await readFile(await file.path(), 'utf8'));
  assert.equal(data.conta.email, 'ana.rocha@example.test');
  assert.ok(data.leituras.length >= 8);
});

test('trocar a senha exige a atual e desconecta os outros aparelhos', async () => {
  // "ladrão": copia a sessão guardada no navegador
  const stolen = await page.evaluate(() => JSON.parse(Object.entries(localStorage).find(([k]) => k.endsWith('-auth-token'))[1]));
  const api = (path, body, token = stolen.access_token, method = 'POST') => fetch(`${app.origin}/${path}`, { method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  assert.equal((await api('rest/v1/rpc/get_me', {})).status, 200);
  assert.equal((await api('auth/v1/user', { password: 'do-invasor-1' }, undefined, 'PUT')).status, 400);
  await page.reload();
  const form = page.locator('[data-form=password]');
  await form.getByLabel('Senha atual').fill('errada-123');
  await form.getByLabel('Nova senha').fill('senha-segura-2');
  await form.getByRole('button', { name: 'Trocar senha' }).click();
  await form.getByText('Senha incorreta.').waitFor();
  await form.getByLabel('Senha atual').fill('senha-segura-1');
  await form.getByRole('button', { name: 'Trocar senha' }).click();
  await page.getByText('Senha alterada.').waitFor();
  assert.equal((await api('rest/v1/rpc/get_me', {})).status, 400);
  assert.equal((await api('auth/v1/token?grant_type=refresh_token', { refresh_token: stolen.refresh_token })).status, 400);
  await page.getByRole('button', { name: 'Excluir conta' }).click();
  const dialog = page.locator('dialog');
  await dialog.getByLabel('Seu nome de usuário').fill('ana.rocha');
  await dialog.getByLabel('Senha atual').fill('senha-segura-2');
  await dialog.getByRole('button', { name: 'Excluir conta' }).click();
  await dialog.getByText('há menos de 24 horas').waitFor();
  await app.shot(page, '16-conta');
  await dialog.getByRole('button', { name: 'Cancelar' }).click();
});

test('sair, recuperar a senha e entrar com a nova', async () => {
  await page.getByRole('button', { name: 'Menu do perfil' }).click();
  await page.getByRole('button', { name: 'Sair da conta' }).first().click();
  await heading('Entrar');
  await page.getByLabel('E-mail').fill('ana.rocha@example.test');
  await page.getByLabel('Senha').fill('errada-123');
  await page.getByRole('button', { name: 'Entrar' }).click();
  await page.getByText('E-mail ou senha incorretos.').waitFor();
  await page.getByRole('link', { name: 'Esqueci minha senha' }).click();
  await page.getByLabel('E-mail').fill('ana.rocha@example.test');
  await page.getByRole('button', { name: 'Enviar link' }).click();
  await page.getByText('o link chegará').waitFor();
  await page.goto(app.recovery[0]);
  await heading('Criar nova senha');
  await page.getByLabel('Nova senha').fill('nova-senha-22');
  await page.getByRole('button', { name: 'Salvar senha' }).click();
  await heading('Olá, Ana');
});

test('nenhum erro de JavaScript no percurso', () => assert.deepEqual(app.problems, []));
