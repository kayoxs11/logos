import { $, $$, actions, html, mount } from '../lib/html.js';
import { api } from '../services/api.js';
import { signOut } from '../services/auth.js';
import { isLocal, onNotification } from '../services/client.js';
import { instant } from '../lib/format.js';
import { onMe, refreshMe, setMe, store } from '../store.js';
import { attempt, avatar } from './ui.js';

const icon = (d) => html`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.600" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true"><path d="${d}"/></svg>`;
const links = [
  ['', 'Início', 'Início', 'M4 11 12 4.500 20 11v8.500h-5.500V14h-5v5.500H4z'],
  ['registrar', 'Registrar leitura', 'Registrar', 'M12 6.500C10 5 7 4.500 3.500 4.800v13.400c3.500-.3 6.500.3 8.500 1.800 2-1.500 5-2.100 8.500-1.800V4.800C17 4.500 14 5 12 6.500zM12 9.500v6M9 12.500h6'],
  ['estatisticas', 'Estatísticas', 'Estatísticas', 'M5 19.500v-6M12 19.500v-15M19 19.500v-10'],
  ['comunidades', 'Comunidades', 'Comunidades', 'M8.500 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM3 19c.3-3 2.400-5 5.500-5s5.200 2 5.500 5M16 11a2.500 2.500 0 1 0-.8-4.900M17 14.200c2.300.4 3.700 2.100 4 4.800'],
  ['conquistas', 'Conquistas', 'Conquistas', 'M7 3.500h10v17l-5-4.500-5 4.500z'],
  ['perfil', 'Perfil', 'Perfil', 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4.500 20c.6-3.800 3.500-6 7.500-6s6.900 2.200 7.500 6'],
];
const section = { leitura: '', amigos: 'comunidades', convite: 'comunidades' };
let stopListening = () => {};

export function renderShell(app) {
  mount(app, html`${isLocal ? html`<p class="local-note">Banco local de desenvolvimento. Os dados ficam só neste computador.</p>` : ''}
    <header class="header"><div class="header-in"><a class="wordmark" href="#/" aria-label="LOGOS, início">LOGOS</a>
      <nav class="nav" aria-label="Principal">${links.map(([path, long, short, d]) => html`<a href="#/${path}" data-nav="${path}">${icon(d)}<span class="long">${long}</span><span class="short">${short}</span></a>`)}</nav>
      <div class="tools"><button class="icon-btn" data-do="bell" aria-expanded="false" aria-label="Notificações">${icon('M6.500 10a5.500 5.500 0 0 1 11 0c0 5 2 6.500 2 6.500h-15s2-1.500 2-6.500zM10 19.500a2.200 2.200 0 0 0 4 0')}<span class="badge" hidden></span></button>
        <button class="icon-btn" data-do="menu" aria-expanded="false" aria-label="Menu do perfil"></button><div data-pop></div></div></div></header>
    <main class="main" id="conteudo"></main>`);
  const tools = $('.tools', app); const pop = $('[data-pop]', app);
  let open = null;
  const close = () => { pop.replaceChildren(); $$('[aria-expanded]', tools).forEach((b) => b.setAttribute('aria-expanded', 'false')); open = null; };
  const toggle = (name, button, content) => {
    const was = open; close();
    if (was === name) return false;
    open = name; button.setAttribute('aria-expanded', 'true'); mount(pop, content);
    return true;
  };
  actions(tools, {
    menu: (el) => toggle('menu', el, html`<div class="popover menu"><h2>${store.me.full_name}</h2><ul><li><a href="#/perfil">Perfil e ajustes</a></li><li><a href="#/amigos">Amigos</a></li>
      <li><button data-do="logout">Sair da conta</button></li></ul></div>`),
    logout: () => signOut(),
    bell: async (el) => {
      if (!toggle('bell', el, html`<div class="popover"><h2>Notificações</h2><p class="empty" role="status">Carregando…</p></div>`)) return;
      await attempt(async () => {
        const items = await api.notifications();
        if (open !== 'bell') return;
        mount(pop, html`<div class="popover"><h2>Notificações</h2>${items.length ? html`<ul>${items.map((n) => html`<li><a href="${n.link?.startsWith('#/') ? n.link : '#/'}"><b>${n.title}</b><br>${n.body}<br><small>${instant(n.created_at)}</small></a></li>`)}</ul>`
          : html`<p class="empty">Nada por aqui ainda. Convites e conquistas aparecem neste espaço.</p>`}</div>`);
        if (store.me.unread) { await api.markNotificationsRead(); setMe({ ...store.me, unread: 0 }); }
      });
    },
  });
  document.addEventListener('click', (e) => { if (open && !tools.contains(e.target)) close(); });
  tools.addEventListener('click', (e) => { if (e.target.closest('.popover a')) close(); });
  tools.addEventListener('keydown', (e) => { if (e.key === 'Escape' && open) { const b = $('[aria-expanded=true]', tools); close(); b?.focus(); } });
  const paint = (me) => {
    if (!me || !tools.isConnected) return;
    mount($('[data-do=menu]', tools), avatar(me));
    const badge = $('.badge', tools);
    badge.hidden = !me.unread; badge.textContent = me.unread > 9 ? '9+' : me.unread;
    $('[data-do=bell]', tools).setAttribute('aria-label', me.unread ? `Notificações, ${me.unread} não lidas` : 'Notificações');
  };
  onMe(paint); paint(store.me);
  stopListening(); stopListening = onNotification(store.me.id, () => refreshMe().catch(() => {}));
  return $('#conteudo', app);
}
export const stopShell = () => { stopListening(); stopListening = () => {}; };
export function markNav(name) {
  const current = section[name] ?? name;
  $$('[data-nav]').forEach((a) => (a.dataset.nav === current ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current')));
}
