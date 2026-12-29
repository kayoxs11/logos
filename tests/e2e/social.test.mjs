import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp } from '../support/browser.mjs';

let app; let ana; let leo; let link;
before(async () => { app = await startApp(); ana = await app.open(); leo = await app.open({ width: 390, height: 800 }); });
after(() => app?.stop());
const heading = (page, name) => page.getByRole('heading', { level: 1, name }).waitFor();

test('criar comunidade com imagem e copiar o convite', async () => {
  await app.signUp(ana, { name: 'Ana Rocha', username: 'ana' });
  await heading(ana, 'Olá, Ana');
  await app.read(ana, { from: 1, to: 14, minutes: 35 });
  await heading(ana, 'Sessão validada');
  await ana.goto(`${app.origin}/#/comunidades`);
  await ana.getByRole('button', { name: 'Criar comunidade' }).click();
  const dialog = ana.locator('dialog');
  await dialog.getByLabel('Nome').fill('Célula Betânia');
  await dialog.getByLabel('Descrição').fill('Leitura do grupo de quarta.');
  await dialog.getByLabel('Meta semanal').fill('300');
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
  await dialog.getByLabel('Imagem').setInputFiles({ name: 'foto.png', mimeType: 'image/png', buffer: png });
  await dialog.getByRole('button', { name: 'Criar comunidade' }).click();
  await heading(ana, 'Célula Betânia');
  await ana.waitForFunction(() => document.querySelector('.community-head img')?.naturalWidth === 512);
  await ana.getByRole('button', { name: 'Copiar link' }).click();
  link = await ana.evaluate(() => navigator.clipboard.readText());
  assert.match(link, /#\/convite\/[A-Z2-9]{8}$/);
});

test('entrar pelo link, criando a conta no caminho', async () => {
  await app.signUp(leo, { name: 'Léo <b>Martins</b>', username: 'leo', start: link.slice(app.origin.length + 1) });
  await heading(leo, 'Célula Betânia');
  await app.read(leo, { from: 1, to: 30, minutes: 70 });
  await heading(leo, 'Sessão validada');
  await leo.goto(`${app.origin}/#/comunidades`);
  await leo.getByRole('link', { name: 'Célula Betânia' }).click();
  await heading(leo, 'Célula Betânia');
  assert.equal(await leo.getByRole('button', { name: 'Criar desafio' }).count(), 0);
  assert.ok(await app.overflow(leo) <= 0);
  await app.shot(leo, 'm-comunidade');
});

test('ranking, desafio e cartão da pessoa', async () => {
  await ana.reload(); await heading(ana, 'Célula Betânia');
  assert.match(await ana.locator('[data-ranking] tbody tr').first().textContent(), /^1[\s\S]*Léo <b>Martins<\/b>/);
  for (const p of ['Mês', 'Geral']) { await ana.getByRole('button', { name: p }).click(); await ana.locator(`[data-value][aria-pressed=true]`, { hasText: p }).waitFor(); }
  await ana.getByRole('button', { name: 'Criar desafio' }).click();
  await ana.getByLabel('Título').fill('Sete dias juntos');
  await ana.locator('dialog').getByRole('button', { name: 'Criar desafio' }).click();
  await ana.getByRole('heading', { name: 'Sete dias juntos' }).waitFor();
  await ana.locator('[data-ranking]').getByRole('button', { name: 'Léo' }).click();
  await ana.locator('dialog').getByText('Dias de leitura').waitFor();
  await ana.locator('dialog').getByRole('button', { name: 'Fechar' }).click();
  await app.shot(ana, '12-comunidade');
});

test('notificação, participação no desafio e privacidade', async () => {
  await leo.reload(); await heading(leo, 'Célula Betânia');
  await leo.getByRole('button', { name: /Notificações/ }).click();
  await leo.getByText('Novo desafio: Sete dias juntos').waitFor();
  await leo.keyboard.press('Escape');
  await leo.getByRole('button', { name: 'Participar' }).click();
  await leo.getByText('2 participantes').waitFor();
  await leo.goto(`${app.origin}/#/perfil`);
  await leo.getByLabel('Mostrar meu progresso às comunidades').uncheck();
  await leo.getByRole('button', { name: 'Salvar privacidade' }).click();
  await leo.getByText('Privacidade salva.').waitFor();
  await ana.reload(); await heading(ana, 'Célula Betânia');
  await ana.getByText('1 pessoa prefere não aparecer').waitFor();
  assert.equal(await ana.locator('[data-ranking] tbody tr').count(), 1);
});

test('amizade ponta a ponta', async () => {
  await ana.goto(`${app.origin}/#/amigos`);
  await ana.getByLabel('Nome de usuário').fill('ninguem');
  await ana.getByRole('button', { name: 'Enviar convite' }).click();
  await ana.getByText('Nenhum leitor encontrado').waitFor();
  await ana.getByLabel('Nome de usuário').fill('@Leo');
  await ana.getByRole('button', { name: 'Enviar convite' }).click();
  await ana.getByRole('heading', { name: 'Aguardando resposta' }).waitFor();
  await leo.goto(`${app.origin}/#/amigos`);
  await leo.getByRole('button', { name: 'Aceitar' }).click();
  await leo.getByRole('button', { name: /Desfazer amizade/ }).waitFor();
  await ana.reload(); await heading(ana, 'Amigos');
  assert.equal(await ana.locator('[data-ranking] tbody tr').count(), 2);
  await app.shot(ana, '13-amigos');
});

test('remover pessoa da comunidade', async () => {
  await ana.goto(`${app.origin}/#/comunidades`);
  await ana.getByRole('link', { name: 'Célula Betânia' }).click();
  await ana.getByRole('button', { name: /Gerenciar/ }).click();
  await ana.getByRole('button', { name: 'Remover' }).click();
  await ana.locator('.community-head').getByText('1 pessoa').waitFor();
  await leo.goto(`${app.origin}/#/comunidades`);
  await leo.getByText('Você ainda não participa de nenhuma').waitFor();
});

test('nenhum erro de JavaScript no percurso', () => assert.deepEqual(app.problems, []));
