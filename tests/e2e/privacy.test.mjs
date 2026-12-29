// Documentos, cadastro com autorizações separadas, cookies, descadastro, dados e solicitações.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp } from '../support/browser.mjs';

let app; let page;
before(async () => { app = await startApp(); app.config.privacyContact = 'contato@example.test'; page = await app.open(); });
after(() => app?.stop());
const heading = (name, p = page) => p.getByRole('heading', { level: 1, name }).waitFor();
const go = async (hash, p = page) => { await p.goto(`${app.origin}/#/${hash}`); };
const one = async (sql, ...args) => (await app.db.query(sql, args)).rows[0];

test('documentos abrem sem conta, pelo rodapé, e recarregam', async () => {
  await go('entrar'); await heading('Entrar');
  for (const [link, title] of [['Privacidade', 'Política de Privacidade'], ['Termos de Uso', 'Termos de Uso'], ['Seus direitos', 'Solicitações sobre dados pessoais'], ['Configurações de cookies', 'Configurações de cookies']]) {
    await page.locator('.footer').getByRole('link', { name: link }).click(); await heading(title); await page.reload(); await heading(title);
  }
  await page.getByText('não há nada para aceitar ou recusar').waitFor();
  await go('privacidade/solicitacoes'); await page.getByRole('link', { name: 'contato@example.test' }).waitFor();
  assert.equal((await page.request.get(`${app.origin}/vendor/LICENCAS.txt`)).status(), 200);
});

test('cadastro: nada pré-marcado, obrigatórias barram, novidades é opcional', async () => {
  await go('cadastro'); await heading('Criar conta');
  const boxes = page.locator('.consents input'); assert.equal(await boxes.count(), 3);
  for (let i = 0; i < 3; i++) assert.equal(await boxes.nth(i).isChecked(), false);
  await page.getByLabel('Nome', { exact: true }).fill('Rui Alves'); await page.getByLabel('Nome de usuário').fill('rui'); await page.getByLabel('E-mail', { exact: true }).fill('rui@example.test'); await page.getByLabel('Senha').fill('senha-segura-1');
  const send = page.getByRole('button', { name: 'Criar conta' });
  await send.click(); assert.equal(await page.getByText('Marque esta opção para continuar.').filter({ visible: true }).count(), 2);
  await page.getByLabel(/Li e aceito/).check(); await send.click(); assert.equal(await page.getByText('Marque esta opção para continuar.').filter({ visible: true }).count(), 1);
  assert.equal(await page.evaluate(() => document.activeElement.name), 'accept_leitura');
  assert.equal((await one('select count(*)::int n from auth.users')).n, 0);
  await app.shot(page, 'p-cadastro');
  const popup = page.waitForEvent('popup'); await page.locator('.consents').getByRole('link', { name: /Termos de Uso/ }).click();
  await heading('Termos de Uso', await popup); await (await popup).close();
  await page.getByLabel(/Autorizo o LOGOS/).check(); await send.click(); await heading('Olá, Rui');
  const { r } = await one(`select array_agg(kind order by id) r from private.consent_records`); assert.deepEqual(r, ['termos', 'privacidade', 'leitura']);
});

test('perfil: novidades ligam e desligam; aceites e dados guardados aparecem', async () => {
  await go('perfil/dados'); await heading('Perfil');
  const panel = page.locator('#dados'); await panel.getByRole('button', { name: 'Autorizar Novidades por e-mail' }).click();
  await page.locator('dialog').getByRole('button', { name: 'Autorizar' }).click();
  await panel.getByRole('button', { name: 'Retirar Novidades por e-mail' }).click(); // um clique, sem insistência
  await panel.getByRole('button', { name: 'Autorizar Novidades por e-mail' }).waitFor();
  assert.equal(await page.locator('dialog').count(), 0);
  await panel.getByText('Histórico de aceites').click(); await panel.getByText(/Retirado em/).first().waitFor();
  await panel.getByText('O que o LOGOS guarda sobre você').click(); await panel.getByText('Lançamentos de XP').waitFor();
  await app.shot(page, 'p-perfil');
  // e as opções de mostrar o progresso nascem desligadas em conta criada sem ajuda do teste
  const p = await one(`select share_with_friends a, share_with_communities b, share_achievements c, searchable d from profiles where username = 'rui'`); assert.deepEqual(Object.values(p), [false, false, false, false]);
});

test('retirar a autorização de leitura barra o uso, mas não os dados', async () => {
  const panel = page.locator('#dados'); await panel.getByRole('button', { name: /Retirar Registros/ }).click();
  await page.locator('dialog').getByRole('button', { name: 'Retirar autorização' }).click(); await panel.getByRole('button', { name: /Autorizar Registros/ }).waitFor();
  await go('registrar'); await heading('Autorização para seus registros');
  await page.getByRole('link', { name: 'baixar seus dados ou excluir a conta' }).click(); await heading('Perfil'); await page.getByRole('button', { name: 'Excluir conta' }).waitFor();
  await go(''); await heading('Autorização para seus registros'); await page.getByRole('button', { name: 'Continuar' }).click(); await page.getByText('Marque esta opção').waitFor();
  await page.getByLabel(/Autorizo o LOGOS/).check(); await page.getByRole('button', { name: 'Continuar' }).click(); await heading('Olá, Rui');
});

test('solicitação: envio, protocolo e resposta', async () => {
  await go('privacidade/solicitacoes'); await heading('Solicitações sobre dados pessoais');
  await page.getByLabel('Assunto').selectOption('revisao'); await page.getByLabel('O que você precisa').fill('Quero <b>revisão</b> da leitura.');
  await page.getByRole('button', { name: 'Enviar solicitação' }).click(); await page.getByText(/Protocolo LG-/).first().waitFor();
  const { protocol } = await one('select protocol from private.privacy_requests'); await app.db.query(`select private.answer_request($1, 'respondida', 'Tudo certo.')`, [protocol]);
  await page.reload(); await page.getByText('Tudo certo.').waitFor(); await page.getByText('Quero <b>revisão</b> da leitura.').waitFor(); await app.shot(page, 'p-solicitacoes');
});

test('descadastro pelo link do e-mail, sem entrar', async () => {
  await app.db.query(`select private.record_consent(id, 'marketing', true, 'aplicativo') from profiles where username = 'rui'`);
  const { token } = await one('select token from private.marketing_recipients()');
  const visitor = await app.open(); await go(`descadastrar/${token}`, visitor); await heading('Cancelar e-mails de novidades', visitor);
  assert.ok(await one('select 1 from private.marketing_recipients()'), 'abrir o link não basta');
  await visitor.getByRole('button', { name: 'Cancelar e-mails' }).click(); await visitor.getByText('Pronto.').waitFor();
  assert.equal(await one('select 1 from private.marketing_recipients()'), undefined);
  await go('descadastrar', visitor); await visitor.getByText('Este link está incompleto').waitFor();
});

test('sem serviço opcional: nenhum aviso, nenhum cookie e nenhum pedido a terceiros', async () => {
  const visitor = await app.open(); const urls = []; visitor.on('request', (r) => urls.push(r.url()));
  await app.signUp(visitor, { name: 'Lis', username: 'lis' }); await heading('Olá, Lis', visitor); await go('comunidades', visitor); await heading('Comunidades', visitor);
  assert.deepEqual(urls.filter((u) => !u.startsWith(app.origin) && !/^(blob|data):/.test(u)), []);
  assert.equal(await visitor.locator('.cookie-banner').count(), 0); assert.deepEqual(await visitor.context().cookies(), []);
  assert.deepEqual((await visitor.evaluate(() => Object.keys(localStorage))).filter((k) => !/^sb-.*(-auth-token|-code-verifier)$/.test(k)), []);
});

// O mecanismo é o real; só a lista de serviços é trocada por dois rastreadores de teste.
const fake = `const start = (id) => () => { document.head.append(Object.assign(document.createElement('script'), { src: 'tracker-' + id + '.js' })); };
export const optionalServices = [
  { id: 'medidor', name: 'Medidor', provider: 'Teste', purpose: 'contar visitas.', category: 'analytics', load: start('medidor'), clear: () => localStorage.removeItem('medidor') },
  { id: 'anuncio', name: 'Anúncio', provider: 'Teste', purpose: 'anunciar.', category: 'marketing', load: start('anuncio'), clear() {} }];`;
async function tracked(viewport) {
  const p = await app.open(viewport); const hits = [];
  await p.route('**/services/optional.js', (r) => r.fulfill({ contentType: 'text/javascript', body: fake }));
  await p.route('**/tracker-*.js', (r) => { hits.push(r.request().url().match(/tracker-(\w+)/)[1]); return r.fulfill({ contentType: 'text/javascript', body: `localStorage.setItem('medidor', '1')` }); });
  await go('entrar', p); await p.getByRole('region', { name: 'Cookies' }).waitFor(); return { p, hits, banner: p.locator('.cookie-banner') };
}
test('com serviço opcional: nada carrega antes da escolha; navegar não é aceitar; recusar vale', async () => {
  const { p, hits, banner } = await tracked();
  await go('cadastro', p); await heading('Criar conta', p); await p.reload(); await banner.waitFor(); assert.deepEqual(hits, []);
  const looks = await banner.getByRole('button').evaluateAll((all) => all.map((b) => { const s = getComputedStyle(b); return [s.backgroundColor, s.color, s.borderColor, s.fontSize, s.fontWeight, Math.round(b.offsetHeight)].join(); }));
  assert.equal(looks.length, 3); assert.equal(new Set(looks).size, 1, `três escolhas com o mesmo peso visual: ${looks.join(' / ')}`); await app.shot(p, 'p-cookies');
  await banner.getByRole('button', { name: 'Recusar opcionais' }).click(); await p.reload(); await heading('Criar conta', p);
  assert.equal(await banner.count(), 0); assert.deepEqual(hits, []);
});
test('aceitar carrega; retirar depois para e apaga; personalizar separa as categorias', async () => {
  const { p, hits, banner } = await tracked({ width: 375, height: 740 }); assert.ok(await app.overflow(p) <= 0);
  await banner.getByRole('button', { name: 'Aceitar todos' }).click(); await p.waitForFunction(() => localStorage.getItem('medidor')); assert.deepEqual(hits.sort(), ['anuncio', 'medidor']);
  await p.locator('.footer').getByRole('link', { name: 'Configurações de cookies' }).click(); await heading('Configurações de cookies', p);
  const loaded = p.waitForEvent('load'); await p.getByRole('button', { name: 'Recusar opcionais' }).click(); await loaded; hits.length = 0;
  await p.reload(); await heading('Configurações de cookies', p); assert.deepEqual(hits, []); assert.equal(await p.evaluate(() => localStorage.getItem('medidor')), null);
  await p.getByLabel('Análise de audiência').check(); await p.getByRole('button', { name: 'Salvar preferências' }).click(); await p.waitForFunction(() => localStorage.getItem('medidor')); assert.deepEqual(hits, ['medidor']);
  const b = await tracked(); await b.banner.getByRole('button', { name: 'Personalizar' }).click(); const dialog = b.p.locator('dialog');
  assert.deepEqual(await dialog.locator('input').evaluateAll((all) => all.map((i) => i.checked)), [false, false]);
  await b.p.keyboard.press('Escape'); await b.banner.waitFor(); assert.deepEqual(b.hits, [], 'fechar não é aceitar');
});
test('nenhum erro de JavaScript no percurso', () => assert.deepEqual(app.problems, []));
