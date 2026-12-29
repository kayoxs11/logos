import { $, actions, html, mount } from '../lib/html.js';
import { duration, number, plural, weekdays, weekdaysLong } from '../lib/format.js';
import { api, removeAllImages, removeImage, uploadImage } from '../services/api.js';
import { confirmPassword, currentSession, normalizeUsername, signOut, signOutEverywhere, updateEmail, updatePassword } from '../services/auth.js';
import { AppError } from '../lib/errors.js';
import { getReference, refreshMe, serverOutdated, setMe } from '../store.js';
import { privacyPanel } from '../components/privacy.js';
import { attempt, avatar, bindForm, check, confirmDialog, field, intOrNull, openDialog, option, part, toast } from '../components/ui.js';

const zones = [['America/Sao_Paulo', 'Brasília'], ['America/Noronha', 'Fernando de Noronha'], ['America/Fortaleza', 'Fortaleza'], ['America/Cuiaba', 'Cuiabá'], ['America/Manaus', 'Manaus'], ['America/Rio_Branco', 'Rio Branco'], ['Europe/Lisbon', 'Lisboa'], ['Africa/Luanda', 'Luanda'], ['Africa/Maputo', 'Maputo']];
const save = (text) => html`<div class="full"><button class="btn primary" type="submit">${text}</button></div>`;
const amount = html`required min="1" max="100000" step="1" inputmode="numeric"`;
const goalFields = (period, title, g) => html`<fieldset class="full goal-set"><legend class="legend">${title}</legend>
  ${field({ name: `${period}_metric`, label: 'Medida', options: [['minutes', 'Tempo'], ['pages', 'Páginas'], ...(serverOutdated() ? [] : [['both', 'Tempo e páginas']])].map(([v, t]) => option(v, t, v === (g?.metric ?? 'minutes'))) })}
  ${field({ name: `${period}_minutes`, label: 'Minutos', type: 'number', value: g?.metric === 'pages' ? '' : g?.target, attrs: amount })}
  ${field({ name: `${period}_pages`, label: 'Páginas', type: 'number', value: g?.metric === 'pages' ? g.target : g?.target_pages, attrs: amount })}</fieldset>`;

const currentPassword = (id = 'current_password') => field({ name: id, label: 'Senha atual', type: 'password', attrs: html`required autocomplete="current-password"` });

function exportDialog(me) {
  openDialog('Baixar seus dados', html`<form class="form"><p>O arquivo reúne perfil, leituras, anotações, metas, XP, conquistas, comunidades e amizades. Ele contém informações íntimas: guarde em lugar seguro.</p>
    ${currentPassword()}<div class="actions" style="margin-top:0"><button class="btn" type="button" data-close>Cancelar</button><button class="btn primary" type="submit">Baixar dados</button></div></form>`,
  (dialog) => bindForm($('form', dialog), async (d) => {
    await confirmPassword(d.current_password);
    const url = URL.createObjectURL(new Blob([JSON.stringify(await api.exportAccount(), null, 2)], { type: 'application/json' }));
    Object.assign(document.createElement('a'), { href: url, download: `logos-meus-dados-${me.today}.json` }).click();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    dialog.close(); toast('Dados baixados.');
  }));
}

async function deletionDialog(me) {
  let plan;
  if (!await attempt(async () => { plan = await api.accountDeletion(); })) return;
  openDialog('Excluir sua conta?', html`<form class="form"><p>Suas leituras, anotações, metas, XP, conquistas, amizades e imagens serão apagadas. Não dá para desfazer.</p>
    ${plan.communities.length ? html`<div><p>Comunidades pelas quais você é responsável:</p><ul class="earned">${plan.communities.map((c) => html`<li><span><b>${c.name}</b> ${c.successor ? `passa para ${c.successor}` : 'será encerrada, porque só você participa'}</span></li>`)}</ul></div>` : ''}
    ${field({ name: 'confirm_username', label: 'Seu nome de usuário', hint: `Digite ${me.username} para confirmar.`, attrs: html`required autocapitalize="none" autocomplete="off" spellcheck="false"` })}
    ${currentPassword()}
    <div class="actions" style="margin-top:0"><button class="btn" type="button" data-close>Cancelar</button><button class="btn danger" type="submit">Excluir conta</button></div></form>`,
  (dialog) => bindForm($('form', dialog), async (d) => {
    // confere tudo antes de apagar a primeira imagem
    if (normalizeUsername(d.confirm_username) !== me.username) throw new AppError('username_mismatch');
    await confirmPassword(d.current_password);
    await removeAllImages(me.id);
    await api.deleteAccount(d.confirm_username);
    dialog.close(); await signOut(); toast('Sua conta foi excluída.');
  }));
}

function editionDialog(edition, translations, done) {
  const e = edition ?? {};
  openDialog(edition ? 'Editar edição' : 'Adicionar edição', html`<form class="form two">
    ${field({ name: 'name', label: 'Como você a chama', value: e.name, className: 'full', hint: 'Por exemplo: Bíblia de estudo, letra grande.', attrs: html`required maxlength="80"` })}
    ${field({ name: 'translation_code', label: 'Tradução', className: 'full', options: translations.map((t) => option(t.code, t.name, t.code === e.translation_code)) })}
    ${serverOutdated() ? '' : field({ name: 'publisher', label: 'Editora', optional: true, value: e.publisher, className: 'full', attrs: html`maxlength="80"` })}
    ${field({ name: 'first_page', label: 'Primeira página do texto', type: 'number', value: e.first_page ?? 1, attrs: html`required min="1" max="10000" step="1" inputmode="numeric"` })}
    ${field({ name: 'last_page', label: 'Última página do texto', optional: true, type: 'number', value: e.last_page, attrs: html`min="2" max="10000" step="1" inputmode="numeric"` })}
    <p class="hint full">Veja o número impresso no fim de Apocalipse. Cada edição tem sua própria paginação.</p>
    ${e.is_default ? '' : html`<div class="full">${check('is_default', 'Edição principal', 'Aparece no início e já vem escolhida ao registrar.', false)}</div>`}
    <div class="actions full" style="margin-top:0"><button class="btn" type="button" data-close>Cancelar</button><button class="btn primary" type="submit">Salvar edição</button></div></form>`,
  (dialog) => bindForm($('form', dialog), async (d) => {
    try {
      setMe(await api.saveEdition({ id: e.id ?? null, name: d.name, translation_code: d.translation_code, publisher: d.publisher, first_page: Number(d.first_page), last_page: intOrNull(d.last_page), is_default: Boolean(e.is_default || d.is_default) }));
    } catch (error) { if (error.code === 'invalid_name') error.field = 'name'; throw error; }
    dialog.close(); toast('Edição salva.'); done();
  }));
}

const blockedList = (blocked) => html`${blocked.length ? html`<h3 style="margin:2rem 0 1rem">Pessoas bloqueadas</h3><ul class="list">${blocked.map((b) => html`<li><div class="person">${avatar(b)}<div><b>${b.full_name}</b><small>@${b.username}</small></div></div><button class="btn sm" data-do="unblock" data-id="${b.user_id}" aria-label="Desbloquear ${b.full_name}">Desbloquear</button></li>`)}</ul>` : ''}`;
const journey = (d) => html`<dl class="facts"><div><dt>Nível</dt><dd>${d.progress.level}, ${number(d.progress.xp)} XP</dd></div><div><dt>Sequência atual</dt><dd>${plural(d.streak.current_streak, 'dia', 'dias')}</dd></div>
  <div><dt>Tempo de leitura</dt><dd>${duration(d.totals.minutes)}</dd></div><div><dt>Páginas</dt><dd>${number(d.totals.pages)}</dd></div></dl>
  ${d.achievements?.length ? html`<h3 style="margin:1.5rem 0 .75rem">Conquistas recentes</h3><ul class="earned">${d.achievements.map((a) => html`<li><b>${a.name}</b></li>`)}</ul>` : ''}`;

export default async function profile(root, context) {
  const [me, session] = await Promise.all([refreshMe(), currentSession()]);
  const goals = me.goals ?? {}; // sem nenhuma meta, o banco devolve nulo
  if (!context.isCurrent()) return;
  const again = () => { if (context.isCurrent()) attempt(() => profile(root, context)); };
  const openEdition = (edition) => attempt(async () => editionDialog(edition, (await getReference()).translations, again));
  // só as opções que o servidor conhece: uma escolha de privacidade nunca é descartada em silêncio
  const settings = ['share_with_friends', 'share_with_communities', 'share_achievements', 'searchable', 'goal_reminders'].filter((name) => name in me);
  const setting = (name, label, hint) => (name in me ? check(name, label, hint, me[name]) : '');
  const zoneList = zones.some(([z]) => z === me.timezone) ? zones : [[me.timezone, me.timezone.replace('_', ' ')], ...zones];
  const page = document.createElement('div');
  mount(page, html`<header class="page-head"><h1>Perfil</h1></header><div class="profile">
    <section class="panel"><h2>Seus dados</h2><div class="person" style="margin-bottom:1.5rem">${avatar(me, 'lg', me.avatar_path ? 'Sua foto' : 'Sem foto, com as suas iniciais')}<div class="row"><label class="btn sm" for="photo">Trocar foto</label><input class="sr" id="photo" type="file" accept="image/jpeg,image/png,image/webp">${me.avatar_path ? html`<button class="btn sm quiet" data-do="removePhoto">Remover foto</button>` : ''}</div></div>
      <form class="form two" data-form="data">${field({ name: 'full_name', label: 'Nome', value: me.full_name, attrs: html`required minlength="2" maxlength="80" autocomplete="name"` })}
      ${field({ name: 'username', label: 'Nome de usuário', value: me.username, attrs: html`required minlength="3" maxlength="24" autocapitalize="none" spellcheck="false"` })}
      ${field({ name: 'timezone', label: 'Fuso horário', className: 'full', hint: 'Define quando o seu dia de leitura começa e termina.', options: zoneList.map(([z, name]) => option(z, name, z === me.timezone)) })}${save('Salvar dados')}</form></section>
    <section class="panel"><div class="between"><h2>Sua caminhada</h2><span class="small"><a href="#/estatisticas">Estatísticas</a>, <a href="#/conquistas">conquistas</a></span></div><div data-journey><p role="status">Carregando…</p></div></section>
    <section class="panel"><div class="between"><h2>Suas Bíblias</h2><button class="btn sm" data-do="addEdition">Adicionar edição</button></div><ul class="list">${me.editions.map((e) => html`<li><div><b>${e.name}</b>${e.is_default ? ' (principal)' : ''}<p class="small">${e.translation}${e.publisher ? `, ${e.publisher}` : ''}. ${e.last_page ? `Páginas ${number(e.first_page)} a ${number(e.last_page)}` : 'Falta informar a última página'}</p></div>
      <div class="row"><button class="btn sm" data-do="editEdition" data-id="${e.id}" aria-label="Editar ${e.name}">Editar</button>${e.is_default ? '' : html`<button class="btn sm quiet" data-do="archive" data-id="${e.id}" aria-label="Arquivar ${e.name}">Arquivar</button>`}</div></li>`)}</ul></section>
    <section class="panel"><h2>Metas de leitura</h2><form class="form two" data-form="goals">${goalFields('daily', 'Por dia', goals.daily)}${goalFields('weekly', 'Por semana', goals.weekly)}${goalFields('monthly', 'Por mês', goals.monthly)}
      <fieldset class="full"><legend class="legend">Dias em que pretende ler</legend><div class="days">${weekdays.map((w, i) => html`<label><input type="checkbox" name="day" value="${i}" aria-label="${weekdaysLong[i]}" ${me.reading_days.includes(i) ? html`checked` : ''}><span>${w}</span></label>`)}</div></fieldset>
      ${!('consistency_days' in me) ? '' : field({ name: 'consistency_days', label: 'Constância: dias de leitura por semana', className: 'full', options: [1, 2, 3, 4, 5, 6, 7].map((n) => option(n, n === 1 ? '1 dia' : `${n} dias`, n === me.consistency_days)) })}
      ${field({ name: 'personal_target', label: 'Alvo pessoal', optional: true, value: me.personal_target, className: 'full', hint: 'Por exemplo: terminar os evangelhos até a Páscoa.', attrs: html`maxlength="200"` })}${save('Salvar metas')}</form></section>
    <section class="panel"><h2>Privacidade e avisos</h2><form class="form" data-form="privacy"><div>${check('share_with_friends', 'Mostrar meu progresso a amigos', 'XP, nível e sequência no ranking de amigos.', me.share_with_friends)}
      ${check('share_with_communities', 'Mostrar meu progresso às comunidades', 'Ranking, atividade e totais. Desligado, só seu nome aparece na lista de pessoas.', me.share_with_communities)}
      ${setting('share_achievements', 'Mostrar minhas conquistas', 'Para quem já pode ver o seu progresso.')}
      ${setting('searchable', 'Aparecer na busca de leitores', 'Desligado, só encontra você quem souber seu nome de usuário completo.')}
      ${setting('goal_reminders', 'Lembrar da meta do dia', 'Um aviso dentro do LOGOS, depois das 18 h, nos seus dias de leitura.')}</div><p class="small">Suas anotações, seu e-mail e os livros que você lê nunca são mostrados a outras pessoas. Ao participar de um desafio coletivo, suas páginas ou minutos entram na soma do grupo.</p>${save('Salvar privacidade')}</form>
      <div data-blocked></div></section>
    <section class="panel"><h2>Conta</h2><div class="stack-lg"><form class="form" data-form="email">${field({ name: 'email', label: 'E-mail', type: 'email', value: session?.user.email, attrs: html`required autocomplete="email"` })}${currentPassword('email_password')}<div><button class="btn" type="submit">Trocar e-mail</button></div></form>
      <form class="form" data-form="password">${currentPassword('password_current')}${field({ name: 'password', label: 'Nova senha', type: 'password', hint: 'Pelo menos 8 caracteres. Os outros aparelhos serão desconectados.', attrs: html`required minlength="8" autocomplete="new-password"` })}<div><button class="btn" type="submit">Trocar senha</button></div></form>
      <div><button class="btn" data-do="logout">Sair da conta</button> <button class="btn quiet" data-do="logoutAll">Sair de todos os aparelhos</button></div></div></section>
    <section class="panel" id="dados" tabindex="-1"><h2>Privacidade e dados</h2><div class="stack-lg"><div data-privacy><p role="status">Carregando…</p></div>
      <div><h3>Baixar uma cópia</h3><p class="small" style="margin:.5rem 0 1rem">Tudo o que você registrou, em um arquivo JSON.</p><button class="btn" data-do="export">Baixar dados</button></div>
      <div><h3>Outros pedidos</h3><p class="small" style="margin:.5rem 0 1rem">Dúvidas, correções e outros direitos sobre seus dados.</p><a class="btn" href="#/privacidade/solicitacoes">Fazer uma solicitação</a></div>
      <div><h3>Excluir conta</h3><p class="small" style="margin:.5rem 0 1rem">Apaga a conta e o que você registrou.</p><button class="btn danger" data-do="deleteAccount">Excluir conta</button></div></div></section></div>`);
  root.replaceChildren(page);

  const form = (name, fn) => bindForm($(`[data-form=${name}]`, page), fn);
  form('data', async (d) => { setMe(await api.updateProfile({ full_name: d.full_name, username: normalizeUsername(d.username), timezone: d.timezone })); toast('Dados salvos.'); });
  form('goals', async (d, el) => {
    const goal = (p) => { const metric = d[`${p}_metric`]; const pages = Number(d[`${p}_pages`]); return { metric, target: metric === 'pages' ? pages : Number(d[`${p}_minutes`]), target_pages: metric === 'both' ? pages : null }; };
    setMe(await api.saveGoals({ daily: goal('daily'), weekly: goal('weekly'), monthly: goal('monthly'), reading_days: new FormData(el).getAll('day').map(Number), ...('consistency_days' in d && { consistency_days: Number(d.consistency_days) }), personal_target: d.personal_target }));
    toast('Metas salvas. Valem a partir de hoje.');
  });
  form('privacy', async (d) => { setMe(await api.updateProfile(Object.fromEntries(settings.map((name) => [name, name in d])))); toast('Privacidade salva.'); });
  // a senha é conferida com o nome de campo próprio de cada formulário
  const at = (name, work) => work.catch((e) => { if (e.code === 'wrong_password') e.field = name; throw e; });
  form('email', async (d) => { await at('email_password', updateEmail(d.email, d.email_password)); toast('Confira seu e-mail para confirmar a troca.'); });
  form('password', async (d, el) => { await at('password_current', updatePassword(d.password, d.password_current)); el.reset(); toast('Senha alterada.'); });
  const goalForm = $('[data-form=goals]', page);
  const showGoalFields = () => ['daily', 'weekly', 'monthly'].forEach((p) => {
    const metric = goalForm.elements[`${p}_metric`].value;
    for (const [name, off] of [['minutes', metric === 'pages'], ['pages', metric === 'minutes']]) { const el = goalForm.elements[`${p}_${name}`]; el.disabled = off; el.closest('.field').hidden = off; }
  });
  goalForm.addEventListener('change', showGoalFields); showGoalFields();
  const setPhoto = (path) => attempt(async () => { const old = me.avatar_path; setMe(await api.updateProfile({ avatar_path: path })); if (old) removeImage(old); }, path ? 'Foto atualizada.' : 'Foto removida.');
  $('#photo', page).addEventListener('change', async (e) => {
    const [file] = e.target.files; if (!file) return;
    let path; if (await attempt(async () => { path = await uploadImage(me.id, file); }) && await setPhoto(path)) again();
  });
  actions(page, {
    unblock: async (el) => { if (await attempt(() => api.unblockUser(el.dataset.id), 'Pessoa desbloqueada.')) again(); },
    logout: () => signOut(),
    logoutAll: () => attempt(signOutEverywhere),
    export: () => exportDialog(me),
    deleteAccount: () => deletionDialog(me),
    removePhoto: async () => { if (await setPhoto(null)) again(); },
    addEdition: () => openEdition(null),
    editEdition: (el) => openEdition(me.editions.find((x) => x.id === el.dataset.id)),
    archive: async (el) => { if (await confirmDialog({ title: 'Arquivar esta edição?', text: html`<p>Ela deixa de aparecer ao registrar. As leituras feitas nela continuam no seu histórico.</p>`, confirm: 'Arquivar edição' }) && await attempt(async () => setMe(await api.archiveEdition(el.dataset.id)), 'Edição arquivada.')) again(); },
  });
  if (context.param === 'dados') { const box = $('#dados', page); box.scrollIntoView(); box.focus({ preventScroll: true }); }
  await Promise.all([
    privacyPanel($('[data-privacy]', page)),
    part($('[data-journey]', page), async (box) => mount(box, journey(await api.dashboard()))),
    part($('[data-blocked]', page), async (box) => mount(box, blockedList(await api.blockedUsers()))),
  ]);
}
