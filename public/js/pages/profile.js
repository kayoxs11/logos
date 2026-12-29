import { $, actions, html, mount } from '../lib/html.js';
import { number, weekdays, weekdaysLong } from '../lib/format.js';
import { api, removeImage, uploadImage } from '../services/api.js';
import { currentSession, normalizeUsername, signOut, updateEmail, updatePassword } from '../services/auth.js';
import { getReference, refreshMe, setMe } from '../store.js';
import { attempt, avatar, bindForm, check, confirmDialog, field, intOrNull, openDialog, option, toast } from '../components/ui.js';

const zones = [['America/Sao_Paulo', 'Brasília'], ['America/Noronha', 'Fernando de Noronha'], ['America/Fortaleza', 'Fortaleza'], ['America/Cuiaba', 'Cuiabá'], ['America/Manaus', 'Manaus'], ['America/Rio_Branco', 'Rio Branco'], ['Europe/Lisbon', 'Lisboa'], ['Africa/Luanda', 'Luanda'], ['Africa/Maputo', 'Maputo']];
const save = (text) => html`<div class="full"><button class="btn primary" type="submit">${text}</button></div>`;
const goalFields = (period, title, g) => html`${field({ name: `${period}_target`, label: title, type: 'number', value: g?.target, attrs: html`required min="1" max="100000" step="1" inputmode="numeric"` })}
  ${field({ name: `${period}_metric`, label: 'Medida em', options: [option('minutes', 'minutos', g?.metric !== 'pages'), option('pages', 'páginas', g?.metric === 'pages')] })}`;

function editionDialog(edition, translations, done) {
  const e = edition ?? {};
  openDialog(edition ? 'Editar edição' : 'Adicionar edição', html`<form class="form two">
    ${field({ name: 'name', label: 'Como você a chama', value: e.name, className: 'full', hint: 'Por exemplo: Bíblia de estudo, letra grande.', attrs: html`required maxlength="80"` })}
    ${field({ name: 'translation_code', label: 'Tradução', className: 'full', options: translations.map((t) => option(t.code, t.name, t.code === e.translation_code)) })}
    ${field({ name: 'first_page', label: 'Primeira página do texto', type: 'number', value: e.first_page ?? 1, attrs: html`required min="1" max="10000" step="1" inputmode="numeric"` })}
    ${field({ name: 'last_page', label: 'Última página do texto', optional: true, type: 'number', value: e.last_page, attrs: html`min="2" max="10000" step="1" inputmode="numeric"` })}
    <p class="hint full">Veja o número impresso no fim de Apocalipse. Cada edição tem sua própria paginação.</p>
    ${e.is_default ? '' : html`<div class="full">${check('is_default', 'Edição principal', 'Aparece no início e já vem escolhida ao registrar.', false)}</div>`}
    <div class="actions full" style="margin-top:0"><button class="btn" type="button" data-close>Cancelar</button><button class="btn primary" type="submit">Salvar edição</button></div></form>`,
  (dialog) => bindForm($('form', dialog), async (d) => {
    try {
      setMe(await api.saveEdition({ id: e.id ?? null, name: d.name, translation_code: d.translation_code, first_page: Number(d.first_page), last_page: intOrNull(d.last_page), is_default: Boolean(e.is_default || d.is_default) }));
    } catch (error) { if (error.code === 'invalid_name') error.field = 'name'; throw error; }
    dialog.close(); toast('Edição salva.'); done();
  }));
}

export default async function profile(root, context) {
  const [me, reference, session] = await Promise.all([refreshMe(), getReference(), currentSession()]);
  if (!context.isCurrent()) return;
  const again = () => { if (context.isCurrent()) profile(root, context); };
  const zoneList = zones.some(([z]) => z === me.timezone) ? zones : [[me.timezone, me.timezone.replace('_', ' ')], ...zones];
  const page = document.createElement('div');
  mount(page, html`<header class="page-head"><h1>Perfil</h1></header><div class="profile">
    <section class="panel"><h2>Seus dados</h2><div class="person" style="margin-bottom:1.5rem">${avatar(me, 'lg')}<div class="row"><label class="btn sm" for="photo">Trocar foto</label><input class="sr" id="photo" type="file" accept="image/jpeg,image/png,image/webp">${me.avatar_path ? html`<button class="btn sm quiet" data-do="removePhoto">Remover foto</button>` : ''}</div></div>
      <form class="form two" data-form="data">${field({ name: 'full_name', label: 'Nome completo', value: me.full_name, attrs: html`required minlength="2" maxlength="80" autocomplete="name"` })}
      ${field({ name: 'username', label: 'Nome de usuário', value: me.username, attrs: html`required minlength="3" maxlength="24" autocapitalize="none" spellcheck="false"` })}
      ${field({ name: 'timezone', label: 'Fuso horário', className: 'full', hint: 'Define quando o seu dia de leitura começa e termina.', options: zoneList.map(([z, name]) => option(z, name, z === me.timezone)) })}${save('Salvar dados')}</form></section>
    <section class="panel"><div class="between"><h2>Suas Bíblias</h2><button class="btn sm" data-do="addEdition">Adicionar edição</button></div><ul class="list">${me.editions.map((e) => html`<li><div><b>${e.name}</b>${e.is_default ? ' (principal)' : ''}<p class="small">${e.translation}. ${e.last_page ? `Páginas ${number(e.first_page)} a ${number(e.last_page)}` : 'Falta informar a última página'}</p></div>
      <div class="row"><button class="btn sm" data-do="editEdition" data-id="${e.id}" aria-label="Editar ${e.name}">Editar</button>${e.is_default ? '' : html`<button class="btn sm quiet" data-do="archive" data-id="${e.id}" aria-label="Arquivar ${e.name}">Arquivar</button>`}</div></li>`)}</ul></section>
    <section class="panel"><h2>Metas de leitura</h2><form class="form two" data-form="goals">${goalFields('daily', 'Por dia', me.goals.daily)}${goalFields('weekly', 'Por semana', me.goals.weekly)}${goalFields('monthly', 'Por mês', me.goals.monthly)}
      <fieldset class="full"><legend class="legend">Dias em que pretende ler</legend><div class="days">${weekdays.map((w, i) => html`<label><input type="checkbox" name="day" value="${i}" aria-label="${weekdaysLong[i]}" ${me.reading_days.includes(i) ? html`checked` : ''}><span>${w}</span></label>`)}</div></fieldset>
      ${field({ name: 'personal_target', label: 'Alvo pessoal', optional: true, value: me.personal_target, className: 'full', hint: 'Por exemplo: terminar os evangelhos até a Páscoa.', attrs: html`maxlength="200"` })}${save('Salvar metas')}</form></section>
    <section class="panel"><h2>Privacidade</h2><form class="form" data-form="privacy"><div>${check('share_with_friends', 'Mostrar meu progresso a amigos', 'XP, nível e sequência no ranking de amigos.', me.share_with_friends)}
      ${check('share_with_communities', 'Mostrar meu progresso às comunidades', 'Ranking, atividade e totais. Desligado, só seu nome aparece na lista de pessoas.', me.share_with_communities)}
      ${check('share_achievements', 'Mostrar minhas conquistas', 'Para quem já pode ver o seu progresso.', me.share_achievements)}</div><p class="small">Suas anotações, seu e-mail e os livros que você lê nunca são mostrados a outras pessoas. Ao participar de um desafio coletivo, suas páginas ou minutos entram na soma do grupo.</p>${save('Salvar privacidade')}</form></section>
    <section class="panel"><h2>Conta</h2><div class="stack-lg"><form class="form" data-form="email">${field({ name: 'email', label: 'E-mail', type: 'email', value: session?.user.email, attrs: html`required autocomplete="email"` })}<div><button class="btn" type="submit">Trocar e-mail</button></div></form>
      <form class="form" data-form="password">${field({ name: 'password', label: 'Nova senha', type: 'password', hint: 'Pelo menos 8 caracteres.', attrs: html`required minlength="8" autocomplete="new-password"` })}<div><button class="btn" type="submit">Trocar senha</button></div></form>
      <div><button class="btn" data-do="logout">Sair da conta</button></div></div></section></div>`);
  root.replaceChildren(page);

  const form = (name, fn) => bindForm($(`[data-form=${name}]`, page), fn);
  form('data', async (d) => { setMe(await api.updateProfile({ full_name: d.full_name, username: normalizeUsername(d.username), timezone: d.timezone })); toast('Dados salvos.'); });
  form('goals', async (d, el) => {
    const goal = (p) => ({ metric: d[`${p}_metric`], target: Number(d[`${p}_target`]) });
    setMe(await api.saveGoals({ daily: goal('daily'), weekly: goal('weekly'), monthly: goal('monthly'), reading_days: new FormData(el).getAll('day').map(Number), personal_target: d.personal_target }));
    toast('Metas salvas. Valem a partir de hoje.');
  });
  form('privacy', async (d) => { setMe(await api.updateProfile({ share_with_friends: 'share_with_friends' in d, share_with_communities: 'share_with_communities' in d, share_achievements: 'share_achievements' in d })); toast('Privacidade salva.'); });
  form('email', async (d) => { await updateEmail(d.email); toast('Confira seu e-mail para confirmar a troca.'); });
  form('password', async (d, el) => { await updatePassword(d.password); el.reset(); toast('Senha alterada.'); });
  const setPhoto = (path) => attempt(async () => { const old = me.avatar_path; setMe(await api.updateProfile({ avatar_path: path })); if (old) removeImage(old); }, path ? 'Foto atualizada.' : 'Foto removida.');
  $('#photo', page).addEventListener('change', async (e) => {
    const [file] = e.target.files; if (!file) return;
    let path; if (await attempt(async () => { path = await uploadImage(me.id, file); }) && await setPhoto(path)) again();
  });
  actions(page, {
    logout: () => signOut(),
    removePhoto: async () => { if (await setPhoto(null)) again(); },
    addEdition: () => editionDialog(null, reference.translations, again),
    editEdition: (el) => editionDialog(me.editions.find((x) => x.id === el.dataset.id), reference.translations, again),
    archive: async (el) => { if (await confirmDialog({ title: 'Arquivar esta edição?', text: html`<p>Ela deixa de aparecer ao registrar. As leituras feitas nela continuam no seu histórico.</p>`, confirm: 'Arquivar edição' }) && await attempt(async () => setMe(await api.archiveEdition(el.dataset.id)), 'Edição arquivada.')) again(); },
  });
}
