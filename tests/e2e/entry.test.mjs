// 2.3.2 na tela: remover, banir, liberar, cancelar convite e mudar a visibilidade.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp } from '../support/browser.mjs';

let app; let rute; let davi; let link; let url;
before(async () => { app = await startApp(); rute = await app.open(); davi = await app.open({ width: 390, height: 800 }); });
after(() => app?.stop());
const heading = (page, name) => page.getByRole('heading', { level: 1, name }).waitFor();
const confirm = (page, name) => page.locator('dialog').last().getByRole('button', { name, exact: true }).click();
const access = (page) => page.locator('[data-access]');
const visibility = async () => (await app.db.query('select visibility from communities')).rows[0].visibility;
const open = async (page) => { await page.goto(`${app.origin}/#/comunidades`); await heading(page, 'Comunidades'); await page.goto(url); await heading(page, 'Casa de Oração'); };

test('remover pede confirmação, e o link não traz a pessoa de volta', async () => {
  await app.signUp(rute, { name: 'Rute Lima', username: 'rute' });
  await heading(rute, 'Olá, Rute');
  await rute.goto(`${app.origin}/#/comunidades`);
  await rute.getByRole('button', { name: 'Criar comunidade' }).click();
  await rute.locator('dialog').getByLabel('Nome', { exact: true }).fill('Casa de Oração');
  await rute.locator('dialog').getByLabel('Quem pode entrar').waitFor();
  await confirm(rute, 'Criar comunidade');
  await heading(rute, 'Casa de Oração'); url = rute.url();
  await rute.getByRole('button', { name: 'Copiar link' }).click();
  link = await rute.evaluate(() => navigator.clipboard.readText());
  await app.signUp(davi, { name: 'Davi Souza', username: 'davi', start: link.slice(app.origin.length + 1) });
  await heading(davi, 'Casa de Oração');
  assert.equal(await davi.getByRole('heading', { name: 'Entrada na comunidade' }).count(), 0);

  await open(rute);
  await access(rute).getByText('ninguém impedido de entrar').waitFor();
  await rute.getByRole('button', { name: 'Gerenciar Davi Souza' }).click();
  await rute.getByRole('button', { name: 'Remover', exact: true }).click();
  await rute.getByText('só volta com um novo convite').waitFor();
  await confirm(rute, 'Remover');
  await access(rute).getByText('@davi, remoção em').waitFor();
  await davi.goto(`${app.origin}/#/inicio`); await davi.goto(link);
  await heading(davi, 'Entrada não liberada');
  await davi.getByText('depende de uma liberação').waitFor();
  assert.ok(await app.overflow(davi) <= 0);
});

test('convidar e cancelar o convite; depois liberar a volta', async () => {
  await rute.getByLabel('Ou convide pelo nome de usuário').fill('davi');
  await rute.getByRole('button', { name: 'Convidar', exact: true }).click();
  await rute.getByText('Convite enviado.').waitFor();
  await rute.getByRole('button', { name: 'Cancelar convite de Davi Souza' }).click();
  await confirm(rute, 'Cancelar convite');
  await rute.getByText('Convite cancelado.').waitFor();
  await access(rute).getByText('Convites sem resposta').waitFor({ state: 'detached' });
  await davi.goto(`${app.origin}/#/comunidades`); await heading(davi, 'Comunidades');
  assert.equal(await davi.getByRole('button', { name: 'Aceitar' }).count(), 0);
  await app.shot(rute, '16-entrada');
  await rute.getByRole('button', { name: 'Liberar volta de Davi Souza' }).click();
  await confirm(rute, 'Liberar volta');
  await access(rute).getByText('ninguém impedido de entrar').waitFor();
  await davi.goto(link); await heading(davi, 'Casa de Oração');
});

test('visibilidade: a administração não vê o controle; o responsável confirma', async () => {
  await open(rute);
  await rute.getByRole('button', { name: 'Gerenciar Davi Souza' }).click();
  await rute.getByRole('button', { name: 'Tornar administrador(a)' }).click();
  await rute.getByText('@davi, administração').waitFor();
  await open(davi);
  await davi.getByRole('button', { name: 'Editar' }).click();
  await davi.locator('dialog').getByLabel('Descrição').fill('Grupo de sexta.');
  assert.equal(await davi.getByRole('button', { name: 'Abrir a todos' }).count(), 0);
  assert.equal(await davi.locator('dialog').getByLabel('Quem pode entrar').count(), 0);
  await confirm(davi, 'Salvar alterações');
  await davi.locator('.community-head').getByText('Grupo de sexta.').waitFor();

  await open(rute);
  await rute.getByRole('button', { name: 'Editar' }).click();
  await rute.getByRole('button', { name: 'Abrir a todos' }).click();
  await rute.getByText('todas as 2 pessoas').waitFor();
  await app.shot(rute, '17-visibilidade');
  await confirm(rute, 'Cancelar');
  assert.equal(await visibility(), 'private');
  await rute.getByRole('button', { name: 'Abrir a todos' }).click();
  await confirm(rute, 'Abrir a todos');
  await rute.locator('.community-head').getByText('aberta a todos').waitFor();
  assert.equal(await visibility(), 'public');
});

test('banir e revogar', async () => {
  await rute.getByRole('button', { name: 'Gerenciar Davi Souza' }).click();
  await rute.locator('dialog').getByRole('button', { name: 'Banir', exact: true }).click();
  await rute.getByText('não volta por código, busca nem convite').waitFor();
  await confirm(rute, 'Banir');
  await access(rute).getByText('@davi, banimento em').waitFor();
  await davi.goto(`${app.origin}/#/comunidades`); await davi.getByText('Nenhuma comunidade aberta encontrada.').waitFor();
  await rute.getByLabel('Ou convide pelo nome de usuário').fill('davi');
  await rute.getByRole('button', { name: 'Convidar', exact: true }).click();
  await rute.getByText('Esta pessoa está banida').waitFor();
  await rute.getByRole('button', { name: 'Revogar banimento de Davi Souza' }).click();
  await confirm(rute, 'Revogar banimento');
  await access(rute).getByText('ninguém impedido de entrar').waitFor();
  await davi.reload(); await davi.getByRole('button', { name: 'Entrar na comunidade' }).click();
  await heading(davi, 'Casa de Oração');
});

test('nenhum erro de JavaScript no percurso', () => assert.deepEqual(app.problems, []));
