import { $, actions, html, mount } from '../lib/html.js';
import { duration, plural } from '../lib/format.js';
import { api } from '../services/api.js';
import { getReference, store } from '../store.js';
import { readingList, statusLabel } from '../components/readings.js';
import { attempt, field, option } from '../components/ui.js';

const PAGE = 20;

export default async function history(root, { isCurrent }) {
  const [first, reference] = await Promise.all([api.readings(PAGE), getReference()]);
  if (!isCurrent()) return;
  const { today } = store.me; let filters = {}; let shown = []; let turn = 0;
  mount(root, html`<header class="page-head"><div><h1>Histórico de leituras</h1><p>Abra uma leitura para ver como foi avaliada ou corrigir os dados.</p></div><a class="btn primary" href="#/registrar">Registrar leitura</a></header>
    <section class="panel"><form class="filters" aria-label="Filtros">${field({ name: 'p_from', label: 'De', type: 'date', attrs: html`max="${today}"` })}${field({ name: 'p_to', label: 'Até', type: 'date', attrs: html`max="${today}"` })}
      ${field({ name: 'p_book', label: 'Livro', options: [option('', 'Todos'), reference.books.map((b) => option(b.id, b.name))] })}
      ${field({ name: 'p_status', label: 'Resultado', options: [option('', 'Todos'), Object.entries(statusLabel).map(([v, t]) => option(v, t))] })}
      <div><button class="btn" type="reset">Limpar</button></div></form><div data-results></div></section>`);
  const form = $('form', root);
  const draw = (data) => {
    const filtered = Object.keys(filters).length > 0;
    mount($('[data-results]', root), shown.length ? html`<p class="totals" role="status">${plural(data.total, 'leitura', 'leituras')}, ${plural(data.pages, 'página', 'páginas')} em ${duration(data.minutes)}</p>${readingList(shown, today)}
      ${shown.length < data.total ? html`<p style="margin-top:1rem"><button class="btn sm" data-do="more">Mostrar mais</button></p>` : ''}`
      : html`<div class="empty" style="margin-top:1.5rem"><p role="status">${filtered ? 'Nenhuma leitura com estes filtros.' : 'Nenhuma leitura registrada ainda.'}</p></div>`);
  };
  const load = (more) => attempt(async () => {
    const id = ++turn; const data = await api.readings(PAGE, more ? shown.length : 0, filters);
    if (id !== turn) return; // uma busca mais nova já está em andamento
    shown = more ? [...shown, ...data.items] : data.items; draw(data);
  });
  const apply = () => { filters = Object.fromEntries([...new FormData(form)].filter(([, v]) => v)); load(false); };
  form.addEventListener('change', apply);
  form.addEventListener('submit', (e) => { e.preventDefault(); apply(); });
  form.addEventListener('reset', () => setTimeout(apply));
  actions(root, { more: () => load(true) });
  shown = first.items; draw(first);
}
