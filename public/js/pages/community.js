import { $, actions, html, mount } from '../lib/html.js';
import { dateShort, duration, instant, number, percent, plural, relativeDay } from '../lib/format.js';
import { api } from '../services/api.js';
import { attempt, avatar, bindForm, confirmDialog, meter, openDialog, part, pressOnly, segmented, toast } from '../components/ui.js';
import { challengeDialog, communityDialog, usernameForm } from '../components/community-forms.js';
import { periods, rankingTable, showPerson } from '../components/ranking.js';
import { setMe, store } from '../store.js';
import { reportDialog } from '../components/safety.js';

const roleName = { owner: 'Responsável', admin: 'Administração' };
/** Quem não pode entrar e quem ainda não respondeu; só para a administração. */
const accessList = ({ restrictions, invitations }) => html`${invitations.length ? html`<h3>Convites sem resposta</h3><ul class="list">${invitations.map((i) => html`<li><div><b>${i.full_name}</b><p class="small">@${i.username}, convite de ${instant(i.created_at)}</p></div>
    <button class="btn sm quiet" data-do="revokeInvite" data-id="${i.id}" data-name="${i.full_name}" aria-label="Cancelar convite de ${i.full_name}">Cancelar convite</button></li>`)}</ul>` : ''}
  ${restrictions.length ? html`<h3>Só voltam com liberação</h3><ul class="list">${restrictions.map((r) => html`<li><div><b>${r.full_name}</b><p class="small">@${r.username}, ${r.kind === 'banned' ? 'banimento' : 'remoção'} em ${instant(r.created_at)}</p></div>
    <div class="row">${r.can_lift ? html`<button class="btn sm" data-do="lift" data-id="${r.user_id}" data-kind="${r.kind}" data-name="${r.full_name}" aria-label="${r.kind === 'banned' ? 'Revogar banimento' : 'Liberar volta'} de ${r.full_name}">${r.kind === 'banned' ? 'Revogar banimento' : 'Liberar volta'}</button>` : html`<span class="small">Só a pessoa responsável revoga</span>`}${r.kind === 'removed' ? html`<button class="btn sm quiet" data-do="ban" data-id="${r.user_id}" data-name="${r.full_name}" aria-label="Banir ${r.full_name}">Banir</button>` : ''}</div></li>`)}</ul>` : ''}
  ${invitations.length || restrictions.length ? '' : html`<p>Nenhum convite sem resposta e ninguém impedido de entrar.</p>`}`;
const amount = { group_streak: (n) => plural(n, 'dia seguido', 'dias seguidos'), reading_days: (n) => plural(n, 'dia', 'dias'), collective_pages: (n) => plural(n, 'página', 'páginas'), collective_minutes: (n) => duration(n) };
const challenge = (c, admin) => html`<article class="challenge"><div class="between"><h3>${c.title}</h3><span class="small">${c.state === 'upcoming' ? `Começa em ${dateShort(c.starts_on)}` : c.state === 'ended' ? `Terminou em ${dateShort(c.ends_on)}` : `Até ${dateShort(c.ends_on)}`}</span></div>
  ${c.description ? html`<p>${c.description}</p>` : ''}${c.joined || c.kind !== 'reading_days' ? html`${meter(c.value, c.target, c.title)}<p class="small num">${c.kind === 'reading_days' ? 'Você leu' : c.kind === 'group_streak' ? 'O grupo alcançou' : 'O grupo somou'} ${amount[c.kind](c.value)} de ${amount[c.kind](c.target)}${percent(c.value, c.target) >= 100 ? '. Desafio concluído!' : c.state === 'ended' ? '. Encerrado; valeu a caminhada.' : ''}</p>` : html`<p class="small">Alvo: ${amount[c.kind](c.target)} de leitura por pessoa.</p>`}
  <div class="row" style="margin-top:.5rem"><span class="small">${plural(c.participants, 'participante', 'participantes')}${c.kind === 'reading_days' && c.completed ? `, ${plural(c.completed, 'concluiu', 'concluíram')}` : ''}</span>
    ${!c.joined && c.state !== 'ended' ? html`<button class="btn sm" data-do="joinChallenge" data-id="${c.id}">Participar</button>` : ''}${admin ? html`<button class="btn sm quiet" data-do="deleteChallenge" data-id="${c.id}">Excluir desafio</button>` : ''}</div></article>`;

export default async function community(root, context) {
  const id = context.param; let period = 'week';
  const c = await api.community(id);
  if (!context.isCurrent()) return;
  const again = () => { if (context.isCurrent()) attempt(async () => {
    try { await community(root, context); } catch (e) { if (e.code !== 'community_not_found') throw e; location.hash = '#/comunidades'; }
  }); };
  const s = c.stats; const link = `${location.origin}${location.pathname}#/convite/${c.invite_code}`;
  document.title = `${c.name} | LOGOS`;
  const page = document.createElement('div');
  mount(page, html`<header class="community-head">${avatar(c, 'lg square')}<div><h1>${c.name}</h1><p>${c.slug ? `@${c.slug}, ` : ''}${plural(c.member_count, 'pessoa', 'pessoas')}, ${c.visibility === 'public' ? 'aberta a todos' : 'entrada por convite'}</p>${c.description ? html`<p>${c.description}</p>` : ''}</div>
      <div class="row">${c.is_admin ? html`<button class="btn sm" data-do="edit">Editar</button>` : ''}<button class="btn sm" data-do="leave">Sair</button>${c.role === 'owner' ? '' : html`<button class="btn sm quiet" data-do="report">Denunciar</button>`}</div></header>
    ${store.me.share_with_communities ? '' : html`<section class="panel invite-share"><p><b>Só você vê o seu progresso.</b> O grupo vê apenas seu nome e sua foto. Se quiser, mostre também XP, sequência, páginas e minutos por dia às suas comunidades.</p><button class="btn sm" data-do="share">Mostrar meu progresso</button></section>`}
    <div class="columns"><div><section class="panel"><div class="between"><h2>Ranking</h2>${segmented('period', periods, period, 'Período do ranking')}</div><div data-ranking><p role="status">Carregando…</p></div></section>
      <section class="panel"><div class="between"><h2>Desafios</h2>${c.is_admin ? html`<button class="btn sm" data-do="newChallenge">Criar desafio</button>` : ''}</div>${c.challenges.length ? html`<div>${c.challenges.map((x) => challenge(x, c.is_admin))}</div>` : html`<p>Nenhum desafio por enquanto.${c.is_admin ? ' Que tal sete dias de leitura juntos?' : ''}</p>`}</section>
      ${c.achievements ? html`<section class="panel"><h2>Conquistas da comunidade</h2>${c.achievements.length ? html`<ul class="list">${c.achievements.map((a) => html`<li><div class="person">${avatar(a)}<div><b>${a.name}</b><small>${a.full_name}</small></div></div><span class="small">${relativeDay(a.earned_on, c.today)}</span></li>`)}</ul>` : html`<p>As conquistas dos últimos 30 dias, de quem escolhe mostrá-las, aparecerão aqui.</p>`}</section>` : ''}
      <section class="panel"><h2>Atividade recente</h2>${c.activity.length ? html`<ul class="list">${c.activity.map((a) => html`<li><div class="person">${avatar(a)}<div><b>${a.full_name}</b><small>${plural(a.pages, 'página', 'páginas')} em ${duration(a.minutes)}</small></div></div><span class="small">${relativeDay(a.day, c.today)}</span></li>`)}</ul>` : html`<p>As leituras dos últimos 14 dias aparecerão aqui.</p>`}</section></div>
    <div><section class="panel"><h2>Esta semana</h2>${c.weekly_goal_minutes ? html`<div>${meter(s.week_minutes, c.weekly_goal_minutes, 'Meta semanal do grupo')}<p class="small num" style="margin-top:.4rem">${duration(s.week_minutes)} de ${duration(c.weekly_goal_minutes)}, a meta do grupo</p></div>` : ''}
        <dl class="facts" style="margin-top:1rem"><div><dt>Tempo de leitura</dt><dd>${duration(s.week_minutes)}</dd></div><div><dt>Páginas</dt><dd>${number(s.week_pages)}</dd></div><div><dt>Leram na semana</dt><dd>${s.week_readers} de ${c.member_count}</dd></div></dl></section>
      ${c.month ? html`<section class="panel"><h2>Este mês</h2><dl class="facts"><div><dt>Tempo de leitura</dt><dd>${duration(c.month.minutes)}</dd></div><div><dt>Páginas</dt><dd>${number(c.month.pages)}</dd></div><div><dt>Leram no mês</dt><dd>${c.month.readers} de ${c.member_count}</dd></div></dl></section>` : ''}
      <section class="panel"><h2>Desde o início</h2><dl class="facts"><div><dt>Tempo de leitura</dt><dd>${duration(s.total_minutes)}</dd></div><div><dt>Páginas</dt><dd>${number(s.total_pages)}</dd></div></dl><p class="small" style="margin-top:.75rem">Soma das leituras de quem compartilha o progresso com comunidades.</p></section>
      ${c.is_admin ? html`<section class="panel"><h2>Convidar</h2><div class="stack"><p class="code">${c.invite_code}</p><div class="row"><button class="btn sm" data-do="copy">Copiar link</button><button class="btn sm quiet" data-do="renew">Gerar novo código</button></div><div data-invite>${usernameForm('Ou convide pelo nome de usuário', 'Convidar')}</div></div></section>` : ''}
      ${c.is_admin ? html`<section class="panel"><h2>Entrada na comunidade</h2><div class="stack" data-access><p role="status">Carregando…</p></div></section>` : ''}
      <section class="panel"><h2>Pessoas</h2><ul class="list">${c.members.map((m) => html`<li><div class="person">${avatar(m)}<div>${m.blocked ? html`<b>${m.full_name}</b>` : html`<button class="link-btn" data-do="person" data-id="${m.user_id}">${m.full_name}</button>`}<small>@${m.username}${roleName[m.role] ? `, ${roleName[m.role].toLowerCase()}` : ''}${m.blocked ? ', você bloqueou' : ''}</small></div></div>
        ${!m.is_me && (c.role === 'owner' || (c.role === 'admin' && m.role === 'member')) ? html`<button class="btn sm quiet" data-do="manage" data-id="${m.user_id}" aria-label="Gerenciar ${m.full_name}">Gerenciar</button>` : ''}</li>`)}</ul></section></div></div>`);
  root.replaceChildren(page);
  const loadAccess = () => part($('[data-access]', page), async (box) => mount(box, accessList(await api.communityAccess(id))));
  if (c.is_admin) bindForm($('[data-invite] form', page), async (d, form) => { await api.inviteToCommunity(id, d.username); form.reset(); toast('Convite enviado.'); await loadAccess(); });

  const ban = async (user, name) => {
    if (await confirmDialog({ title: `Banir ${name}?`, confirm: 'Banir', danger: true, text: html`<p>A pessoa sai da comunidade e não volta por código, busca nem convite. Só quem é responsável pela comunidade pode revogar. As leituras dela não são afetadas.</p>` })) run(() => api.banMember(id, user), `${name} não pode mais entrar.`);
  };
  const run = async (work, message) => { if (await attempt(work, message)) again(); };
  actions(page, {
    share: () => run(async () => setMe(await api.updateProfile({ share_with_communities: true })), 'Seu progresso agora aparece nas suas comunidades.'),
    report: () => reportDialog('community', id, c.name),
    person: (el) => showPerson(el.dataset.id, again),
    period: (el) => attempt(async () => { period = el.dataset.value; const r = await api.communityRanking(id, period); pressOnly(el); mount($('[data-ranking]', page), rankingTable(r)); }),
    copy: async () => { try { await navigator.clipboard.writeText(link); toast('Link copiado.'); } catch { openDialog('Link de convite', html`<p style="overflow-wrap:anywhere">${link}</p><div class="actions"><button class="btn" data-close>Fechar</button></div>`); } },
    renew: async () => { if (await confirmDialog({ title: 'Gerar novo código?', text: html`<p>O código e o link atuais deixam de funcionar.</p>`, confirm: 'Gerar novo código' })) run(() => api.newInviteCode(id), 'Novo código gerado.'); },
    revokeInvite: async (el) => { if (await confirmDialog({ title: `Cancelar o convite de ${el.dataset.name}?`, confirm: 'Cancelar convite', text: html`<p>O convite deixa de valer. Você pode enviar outro depois.</p>` })) run(() => api.revokeCommunityInvite(el.dataset.id), 'Convite cancelado.'); },
    ban: (el) => ban(el.dataset.id, el.dataset.name),
    lift: async (el) => {
      const banned = el.dataset.kind === 'banned';
      if (await confirmDialog({ title: banned ? `Revogar o banimento de ${el.dataset.name}?` : `Liberar a volta de ${el.dataset.name}?`, confirm: banned ? 'Revogar banimento' : 'Liberar volta', text: html`<p>A pessoa poderá entrar de novo ${c.visibility === 'public' ? 'pela busca, por código ou por convite' : 'com o código ou por convite'}. Ela será avisada.</p>` })) run(() => api.liftRestriction(id, el.dataset.id), 'Entrada liberada.');
    },
    joinChallenge: (el) => run(() => api.joinChallenge(el.dataset.id), 'Você entrou no desafio.'),
    newChallenge: () => challengeDialog(c, () => { toast('Desafio criado.'); again(); }),
    deleteChallenge: async (el) => { if (await confirmDialog({ title: 'Excluir este desafio?', text: html`<p>O progresso do desafio some para todos. O XP já recebido permanece.</p>`, confirm: 'Excluir desafio', danger: true })) run(() => api.deleteChallenge(el.dataset.id), 'Desafio excluído.'); },
    leave: async () => {
      const alone = c.member_count === 1;
      if (c.role === 'owner' && !alone) { toast('Você é responsável pela comunidade. Em Pessoas, passe a responsabilidade a alguém antes de sair.', true); return; }
      if (await confirmDialog({ title: alone ? 'Encerrar a comunidade?' : 'Sair da comunidade?', confirm: alone ? 'Sair e encerrar' : 'Sair', danger: true, text: html`<p>${alone ? 'Você é a única pessoa aqui. Ao sair, a comunidade será excluída.' : 'Você deixa de aparecer no ranking. Suas leituras continuam com você.'}</p>` })
        && await attempt(() => api.leaveCommunity(id), 'Você saiu da comunidade.')) location.hash = '#/comunidades';
    },
    edit: () => {
      communityDialog(c, () => { toast('Alterações salvas.'); again(); });
      if (c.role !== 'owner') return;
      const form = $('dialog form'); form.insertAdjacentHTML('beforeend', String(html`<div class="stack"><h3>Quem pode entrar</h3><p>${c.visibility === 'public' ? 'Qualquer leitor do LOGOS.' : 'Só com convite ou código.'}</p>
        <div class="row"><button class="btn sm" type="button" data-visibility>${c.visibility === 'public' ? 'Fechar a comunidade' : 'Abrir a todos'}</button><button class="btn danger sm" type="button" data-remove>Excluir comunidade</button></div></div>`));
      $('[data-visibility]', form).addEventListener('click', async () => {
        const open = c.visibility !== 'public';
        if (await confirmDialog({ title: open ? `Abrir ${c.name} a todos?` : `Fechar ${c.name}?`, confirm: open ? 'Abrir a todos' : 'Fechar a comunidade', danger: open,
          text: open ? html`<p>Qualquer leitor do LOGOS poderá encontrar a comunidade e entrar sem convite. Quem entrar verá o nome e o usuário de ${c.member_count === 1 ? 'quem participa' : `todas as ${number(c.member_count)} pessoas`}, mesmo de quem não mostra o progresso.</p><p>Participantes, convites e histórico continuam como estão, e todos serão avisados. Alterações ainda não salvas neste formulário serão descartadas.</p>`
            : html`<p>Ela sai da busca, e só entra quem tiver convite ou código. Participantes, convites e histórico continuam como estão, e todos serão avisados. Alterações ainda não salvas neste formulário serão descartadas.</p>` })
          && await attempt(() => api.setVisibility(id, open ? 'public' : 'private'), open ? 'A comunidade agora é aberta.' : 'A comunidade agora é fechada.')) { form.closest('dialog').close(); again(); }
      });
      $('[data-remove]', form).addEventListener('click', async () => {
        if (await confirmDialog({ title: `Excluir ${c.name}?`, confirm: 'Excluir comunidade', danger: true, text: html`<p>Membros, convites e desafios serão apagados. As leituras de cada pessoa não são afetadas. Não dá para desfazer.</p>` })
          && await attempt(() => api.deleteCommunity(id), 'Comunidade excluída.')) { form.closest('dialog').close(); location.hash = '#/comunidades'; }
      });
    },
    manage: (el) => {
      const m = c.members.find((x) => x.user_id === el.dataset.id); const admin = m.role === 'admin';
      const dialog = openDialog(m.full_name, html`<p>${admin ? 'Ajuda a administrar a comunidade.' : 'Participa da comunidade.'}</p><div class="actions"><button class="btn" data-close>Fechar</button>
        ${c.role === 'owner' ? html`<button class="btn" data-role>${admin ? 'Retirar da administração' : 'Tornar administrador(a)'}</button><button class="btn" data-owner>Passar a responsabilidade</button>` : ''}<button class="btn danger" data-kick>Remover</button><button class="btn danger" data-ban>Banir</button></div>`);
      $('[data-owner]', dialog)?.addEventListener('click', async () => {
        if (await confirmDialog({ title: `Passar a responsabilidade a ${m.full_name}?`, confirm: 'Passar a responsabilidade', text: html`<p>Só essa pessoa poderá excluir a comunidade e escolher quem administra. Você continua na administração.</p>` })) { dialog.close(); run(() => api.transferOwnership(id, m.user_id), 'Responsabilidade transferida.'); }
      });
      $('[data-role]', dialog)?.addEventListener('click', () => { dialog.close(); run(() => api.setRole(id, m.user_id, admin ? 'member' : 'admin'), 'Papel atualizado.'); });
      $('[data-kick]', dialog)?.addEventListener('click', async () => {
        if (await confirmDialog({ title: `Remover ${m.full_name}?`, confirm: 'Remover', danger: true, text: html`<p>A pessoa sai da comunidade e só volta com um novo convite ou com a sua liberação. As leituras dela não são afetadas.</p>` })) { dialog.close(); run(() => api.removeMember(id, m.user_id), `${m.full_name} saiu da comunidade.`); }
      });
      $('[data-ban]', dialog)?.addEventListener('click', () => { dialog.close(); ban(m.user_id, m.full_name); });
    },
  });
  await Promise.all([part($('[data-ranking]', page), async (box) => mount(box, rankingTable(await api.communityRanking(id, period)))),
    c.is_admin && loadAccess()]);
}
