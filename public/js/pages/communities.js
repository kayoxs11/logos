import { $, actions, html, mount } from '../lib/html.js';
import { plural } from '../lib/format.js';
import { api } from '../services/api.js';
import { refreshMe } from '../store.js';
import { attempt, avatar, bindForm, field } from '../components/ui.js';
import { communityDialog } from '../components/community-forms.js';
import community from './community.js';

export const subnav = (current) => html`<nav class="subnav" aria-label="Pessoas">${[['comunidades', 'Comunidades'], ['amigos', 'Amigos']].map(([path, text]) =>
  html`<a href="#/${path}" ${path === current ? html`aria-current="page"` : ''}>${text}</a>`)}</nav>`;
const card = (c, inner) => html`${avatar(c, 'square')}<div><h3>${c.name}</h3><p class="small">${plural(c.members, 'pessoa', 'pessoas')}${c.role === 'admin' ? ', você administra' : ''}</p>${c.description ? html`<p>${c.description}</p>` : ''}</div>${inner ?? ''}`;

export default async function communities(root, context) {
  if (context.param) { await community(root, context); return; }
  const [data, open] = await Promise.all([api.communities(), api.discover('')]);
  if (!context.isCurrent()) return;
  const again = () => communities(root, context);
  const results = (items) => (items.length ? html`<ul class="cards">${items.map((c) => html`<li class="community-card">${card(c, html`<button class="btn sm" data-do="join" data-id="${c.id}">Entrar na comunidade</button>`)}</li>`)}</ul>` : html`<p>Nenhuma comunidade aberta encontrada.</p>`);
  const page = document.createElement('div');
  mount(page, html`${subnav('comunidades')}<header class="page-head"><div><h1>Comunidades</h1><p>Leia com a sua célula, família ou igreja e acompanhem juntos a semana.</p></div><button class="btn primary" data-do="create">Criar comunidade</button></header>
    <div class="stack-lg">${data.invitations.length ? html`<section class="panel"><h2>Convites para você</h2><ul class="list">${data.invitations.map((i) => html`<li><div><b>${i.name}</b><p class="small">Convite de ${i.inviter}</p></div><div class="row">
        <button class="btn sm" data-do="decline" data-id="${i.id}">Recusar</button><button class="btn sm primary" data-do="accept" data-id="${i.id}">Aceitar</button></div></li>`)}</ul></section>` : ''}
    <section class="stack"><h2>Suas comunidades</h2>${data.mine.length ? html`<ul class="cards">${data.mine.map((c) => html`<li style="display:grid"><a class="community-card" href="#/comunidades/${c.id}">${card(c)}</a></li>`)}</ul>`
      : html`<p style="color:var(--ink-strong)">Você ainda não participa de nenhuma. Crie uma ou entre com o código que recebeu.</p>`}</section>
    <div class="register"><section class="panel"><h2>Comunidades abertas</h2><form class="row" data-search role="search"><label class="sr" for="q">Buscar comunidade aberta</label><div class="field" style="flex:1"><input id="q" name="q" type="search" placeholder="Buscar pelo nome" maxlength="60"></div><button class="btn">Buscar</button></form><div data-results style="margin-top:1.25rem">${results(open)}</div></section>
      <section class="panel"><h2>Entrar com código</h2><form class="form" data-code>${field({ name: 'code', label: 'Código de convite', hint: '8 letras e números, enviados por alguém da comunidade.', attrs: html`required maxlength="12" autocapitalize="characters" autocomplete="off" spellcheck="false"` })}<div><button class="btn" type="submit">Entrar</button></div></form></section></div></div>`);
  root.replaceChildren(page);
  const enter = (id) => { location.hash = `#/comunidades/${id}`; };
  bindForm($('[data-code]', page), async (d) => enter(await api.joinByCode(d.code)));
  $('[data-search]', page).addEventListener('submit', (e) => { e.preventDefault(); attempt(async () => mount($('[data-results]', page), results(await api.discover(e.target.elements.q.value)))); });
  const respond = (accept) => async (el) => { if (await attempt(() => api.respondCommunityInvite(el.dataset.id, accept), accept ? 'Convite aceito.' : 'Convite recusado.')) { refreshMe().catch(() => {}); again(); } };
  actions(page, { create: () => communityDialog(null, enter), join: (el) => attempt(async () => enter(await api.joinPublic(el.dataset.id))), accept: respond(true), decline: respond(false) });
}
