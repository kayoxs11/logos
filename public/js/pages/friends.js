import { $, actions, html, mount } from '../lib/html.js';
import { api } from '../services/api.js';
import { refreshMe } from '../store.js';
import { attempt, avatar, bindForm, confirmDialog, pressOnly, segmented, toast } from '../components/ui.js';
import { usernameForm } from '../components/community-forms.js';
import { periods, rankingTable, showPerson } from '../components/ranking.js';
import { subnav } from './communities.js';

const person = (f) => html`<div class="person">${avatar(f)}<div><b>${f.full_name}</b><small>@${f.username}</small></div></div>`;

export default async function friends(root, context) {
  const [data, ranking] = await Promise.all([api.friends(), api.friendRanking('week')]);
  if (!context.isCurrent()) return;
  const again = () => { if (context.isCurrent()) friends(root, context); };
  const page = document.createElement('div');
  mount(page, html`${subnav('amigos')}<header class="page-head"><div><h1>Amigos</h1><p>Uma forma simples de se encorajarem. O que cada um mostra é escolha de cada um, no <a href="#/perfil">perfil</a>.</p></div></header>
    <div class="home"><div>${data.received.length ? html`<section class="panel"><h2>Convites recebidos</h2><ul class="list">${data.received.map((f) => html`<li>${person(f)}<div class="row"><button class="btn sm" data-do="decline" data-id="${f.id}">Recusar</button><button class="btn sm primary" data-do="accept" data-id="${f.id}">Aceitar</button></div></li>`)}</ul></section>` : ''}
      <section class="panel"><div class="between"><h2>Ranking entre amigos</h2>${segmented('period', periods, 'week', 'Período do ranking')}</div><div data-ranking>${rankingTable(ranking)}</div></section></div>
    <div><section class="panel" data-add><h2>Convidar</h2>${usernameForm('Nome de usuário', 'Enviar convite')}</section>
      <section class="panel"><h2>Seus amigos</h2>${data.friends.length ? html`<ul class="list">${data.friends.map((f) => html`<li>${person(f)}<button class="btn sm quiet" data-do="remove" data-id="${f.id}" data-name="${f.full_name}" aria-label="Desfazer amizade com ${f.full_name}">Desfazer</button></li>`)}</ul>` : html`<p>Quando alguém aceitar seu convite, aparecerá aqui.</p>`}</section>
      ${data.sent.length ? html`<section class="panel"><h2>Aguardando resposta</h2><ul class="list">${data.sent.map((f) => html`<li>${person(f)}</li>`)}</ul></section>` : ''}</div></div>`);
  root.replaceChildren(page);
  bindForm($('[data-add] form', page), async (d) => { await api.sendFriendRequest(d.username); toast('Convite enviado.'); again(); });
  const respond = (accept) => async (el) => { if (await attempt(() => api.respondFriendRequest(el.dataset.id, accept), accept ? 'Convite aceito.' : 'Convite recusado.')) { refreshMe().catch(() => {}); again(); } };
  actions(page, {
    accept: respond(true), decline: respond(false), person: (el) => showPerson(el.dataset.id),
    period: (el) => attempt(async () => { const r = await api.friendRanking(el.dataset.value); pressOnly(el); mount($('[data-ranking]', page), rankingTable(r)); }),
    remove: async (el) => { if (await confirmDialog({ title: `Desfazer amizade com ${el.dataset.name}?`, text: html`<p>Vocês deixam de ver o progresso um do outro no ranking de amigos.</p>`, confirm: 'Desfazer amizade', danger: true }) && await attempt(() => api.removeFriend(el.dataset.id), 'Amizade desfeita.')) again(); },
  });
}
