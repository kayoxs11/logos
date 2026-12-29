import { $, actions, html, mount } from '../lib/html.js';
import { api } from '../services/api.js';
import { getReference, refreshMe } from '../store.js';
import { readingForm } from '../components/reading-form.js';
import { resultView } from '../components/result.js';

export default async function register(root, context) {
  const [me, reference, dashboard] = await Promise.all([refreshMe(), getReference(), api.dashboard()]);
  if (!context.isCurrent()) return;
  mount(root, html`<header class="page-head"><div><h1>Registrar leitura</h1><p>Leu na sua Bíblia? Anote as páginas e o tempo que levou.</p></div></header><div data-form></div>`);
  readingForm($('[data-form]', root), { me, reference, coverage: dashboard.coverage, submitLabel: 'Salvar leitura',
    save: async (p) => {
      const result = await api.registerReading(p);
      await refreshMe().catch(() => {});
      if (!context.isCurrent()) return;
      const box = document.createElement('div'); mount(box, resultView(result)); root.replaceChildren(box);
      actions(box, { again: () => register(root, context) });
      const h = $('h1', box); h.tabIndex = -1; h.focus(); window.scrollTo(0, 0);
    } });
}
