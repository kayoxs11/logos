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
  await heading(ana, 'Leitura validada');
  await ana.goto(`${app.origin}/#/comunidades`);
  await ana.getByRole('button', { name: 'Criar comunidade' }).click();
  const dialog = ana.locator('dialog');
  await dialog.getByLabel('Nome', { exact: true }).fill('Célula Betânia');
  await dialog.getByLabel('Descrição').fill('Leitura do grupo de quarta.');
  await dialog.getByLabel('Meta semanal').fill('300');
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
  await dialog.getByLabel('Imagem').setInputFiles({ name: 'foto.png', mimeType: 'image/png', buffer: png });
  await dialog.getByRole('button', { name: 'Criar comunidade' }).click();
  await heading(ana, 'Célula Betânia');
  await ana.getByText('@celula-betania').waitFor();
  await ana.waitForFunction(() => document.querySelector('.community-head img')?.naturalWidth === 512);
  await ana.getByRole('button', { name: 'Copiar link' }).click();
  link = await ana.evaluate(() => navigator.clipboard.readText());
  assert.match(link, /#\/convite\/[A-Z2-9]{8}$/);
});

test('entrar pelo link, criando a conta no caminho', async () => {
  await app.signUp(leo, { name: 'Léo <b>Martins</b>', username: 'leo', start: link.slice(app.origin.length + 1) });
  await heading(leo, 'Célula Betânia');
  await app.read(leo, { from: 1, to: 30, minutes: 70 });
  await heading(leo, 'Leitura validada');
  await leo.goto(`${app.origin}/#/comunidades`);
  await leo.getByRole('link', { name: 'Célula Betânia' }).click();
  await heading(leo, 'Célula Betânia');
  assert.equal(await leo.getByRole('button', { name: 'Criar desafio' }).count(), 0);
  assert.equal(await leo.getByText('Ou convide').count(), 0);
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
  // duas colunas na tela larga, uma na estreita, e sempre com espaço entre os painéis
  const layout = () => ana.evaluate(() => { const [a, b] = document.querySelector('.columns').children; const r = (e) => e.getBoundingClientRect();
    return { side: r(b).left >= r(a).right, gaps: [a, b].flatMap((c) => [...c.children].slice(1).map((e, i) => Math.round(r(e).top - r(c.children[i]).bottom))) }; });
  for (const [width, side] of [[1280, true], [1000, false], [390, false]]) {
    await ana.setViewportSize({ width, height: 900 });
    const l = await layout(); assert.equal(l.side, side, `${width}`); assert.ok(l.gaps.length >= 6 && l.gaps.every((g) => g >= 16), `${width}: ${l.gaps}`);
    assert.ok(await app.overflow(ana) <= 0, `${width}`);
  }
  await ana.setViewportSize({ width: 1280, height: 900 });
  await app.shot(ana, '12-comunidade');
});

test('notificação, participação no desafio e privacidade', async () => {
  await leo.reload(); await heading(leo, 'Célula Betânia');
  await leo.getByRole('button', { name: /Notificações/ }).click();
  await leo.getByText('Novo desafio: Sete dias juntos').waitFor();
  await leo.getByRole('button', { name: 'Marcar todas como lidas' }).click();
  await leo.getByRole('button', { name: 'Notificações', exact: true }).waitFor();
  await leo.keyboard.press('Escape');
  await leo.getByRole('button', { name: 'Participar' }).click();
  await leo.getByText('2 participantes').waitFor();
  await leo.goto(`${app.origin}/#/perfil`);
  await leo.getByLabel('Mostrar meu progresso às comunidades').uncheck();
  await leo.getByRole('button', { name: 'Salvar privacidade' }).click();
  await leo.getByText('Privacidade salva.').waitFor();
  await ana.reload(); await heading(ana, 'Célula Betânia');
  await ana.getByText('1 pessoa não aparece neste ranking').waitFor();
  assert.equal(await ana.locator('[data-ranking] tbody tr').count(), 1);
});

test('amizade ponta a ponta', async () => {
  await ana.goto(`${app.origin}/#/amigos`);
  await ana.getByLabel('Nome de usuário').fill('ninguem');
  await ana.getByRole('button', { name: 'Buscar' }).click();
  await ana.getByRole('button', { name: 'Convidar @ninguem' }).click();
  await ana.getByText('Nenhum leitor encontrado').waitFor();
  await ana.getByLabel('Nome de usuário').fill('@Leo');
  await ana.getByRole('button', { name: 'Buscar' }).click();
  await ana.locator('[data-found]').getByRole('button', { name: /Convidar Léo/ }).click();
  await ana.getByRole('heading', { name: 'Aguardando resposta' }).waitFor();
  await leo.goto(`${app.origin}/#/amigos`);
  await leo.getByRole('button', { name: 'Aceitar' }).click();
  await leo.getByRole('button', { name: /Desfazer amizade/ }).waitFor();
  await ana.reload(); await heading(ana, 'Amigos');
  assert.equal(await ana.locator('[data-ranking] tbody tr').count(), 2);
  await app.shot(ana, '13-amigos');
});

test('papéis: quem é responsável transfere antes de sair', async () => {
  await ana.goto(`${app.origin}/#/comunidades`);
  await ana.getByRole('link', { name: 'Célula Betânia' }).click();
  await heading(ana, 'Célula Betânia');
  await ana.getByRole('button', { name: 'Sair', exact: true }).click();
  await ana.getByText('passe a responsabilidade a alguém').waitFor();
  await ana.getByRole('button', { name: /Gerenciar/ }).click();
  await ana.getByRole('button', { name: 'Tornar administrador(a)' }).click();
  await ana.getByText('@leo, administração').waitFor();
  await leo.goto(`${app.origin}/#/comunidades`);
  await leo.getByRole('link', { name: 'Célula Betânia' }).click();
  await leo.getByText('Ou convide').waitFor();
});

test('denunciar e bloquear', async () => {
  await ana.getByRole('button', { name: 'Léo <b>Martins</b>', exact: true }).last().click();
  await ana.getByRole('button', { name: 'Denunciar' }).click();
  await ana.getByLabel('Motivo').selectOption('spam');
  await ana.getByRole('button', { name: 'Enviar denúncia' }).click();
  await ana.getByText('Denúncia enviada.').waitFor();
  await ana.getByRole('button', { name: 'Bloquear' }).click();
  await ana.locator('dialog').last().getByRole('button', { name: 'Bloquear' }).click();
  await ana.getByText('Pessoa bloqueada.').waitFor();
  await leo.goto(`${app.origin}/#/amigos`);
  await leo.getByText('Quando alguém aceitar seu convite').waitFor();
  await ana.goto(`${app.origin}/#/perfil`);
  await ana.getByRole('button', { name: /Desbloquear/ }).click();
  await ana.getByText('Pessoa desbloqueada.').waitFor();
});

test('bloqueio esconde a pessoa na comunidade; quem administra mantém a gestão', async () => {
  const url = await ana.evaluate(async () => (await import('/js/services/api.js')).api.communities().then((c) => `#/comunidades/${c.mine[0].id}`));
  const block = (page, fn) => page.evaluate(async ([name, f]) => { const { api } = await import('/js/services/api.js'); const c = await api.communities(); const m = (await api.community(c.mine[0].id)).members.find((x) => x.username === name); await api[f](m.user_id); }, ['ana', fn]);
  await leo.goto(`${app.origin}/#/comunidades`); await block(leo, 'blockUser');
  await leo.goto(`${app.origin}/${url}`); await heading(leo, 'Célula Betânia');
  await leo.getByText('2 pessoas não aparecem neste ranking').waitFor();
  assert.equal(await leo.locator('main').getByText('@ana').count(), 1); // só porque Léo administra
  assert.equal(await leo.getByText('você bloqueou').count(), 1);
  await app.shot(leo, 'm-bloqueio');
  await block(leo, 'unblockUser');
});

test('remover pessoa da comunidade', async () => {
  await ana.goto(`${app.origin}/#/comunidades`);
  await ana.getByRole('link', { name: 'Célula Betânia' }).click();
  await ana.getByRole('button', { name: /Gerenciar/ }).click();
  await ana.getByRole('button', { name: 'Remover', exact: true }).click();
  await ana.locator('dialog').last().getByRole('button', { name: 'Remover', exact: true }).click();
  await ana.locator('.community-head').getByText('1 pessoa').waitFor();
  await leo.goto(`${app.origin}/#/comunidades`);
  await leo.getByText('Você ainda não participa de nenhuma').waitFor();
});

test('excluir a conta: senha errada, confirmação, imagens e saída', async () => {
  await ana.goto(`${app.origin}/#/perfil`);
  await heading(ana, 'Perfil');
  await ana.getByRole('button', { name: 'Excluir conta' }).click();
  const dialog = ana.locator('dialog');
  await dialog.getByText('será encerrada').waitFor();
  await app.shot(ana, '15-excluir-conta');
  const send = async (name, password) => { await dialog.getByLabel('Seu nome de usuário').fill(name); await dialog.getByLabel('Senha atual').fill(password); await dialog.getByRole('button', { name: 'Excluir conta' }).click(); };
  await send('leo', 'senha-errada');
  await dialog.getByText('exatamente como aparece').waitFor();
  await send('ana', 'senha-errada');
  await dialog.getByText('Senha incorreta.').waitFor();
  const images = async () => (await app.db.query('select count(*)::int as n from storage.objects')).rows[0].n;
  assert.equal(await images(), 1);
  await send('ana', 'senha-segura-1');
  await ana.getByText('Sua conta foi excluída.').waitFor();
  await ana.getByRole('button', { name: 'Entrar' }).waitFor();
  assert.equal(await images(), 0);
  assert.equal((await app.db.query(`select count(*)::int as n from auth.users where email like 'ana%'`)).rows[0].n, 0);
  await ana.reload();
  await ana.getByRole('button', { name: 'Entrar' }).waitFor();
  await heading(leo, 'Célula Betânia').catch(() => {});
});

test('nenhum erro de JavaScript no percurso', () => assert.deepEqual(app.problems, []));
