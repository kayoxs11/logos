import { $, actions, html, mount } from '../lib/html.js';
import { duration, instant, number, oneDecimal, plural } from '../lib/format.js';
import { api } from '../services/api.js';
import { getReference, refreshMe } from '../store.js';
import { readingForm } from '../components/reading-form.js';
import { statusLabel } from '../components/readings.js';
import { resultView } from '../components/result.js';
import { attempt, confirmDialog } from '../components/ui.js';

const reasons = { created: 'Registro', edited: 'Correção', deleted: 'Exclusão', recalculated: 'Recálculo por mudança em outra leitura' };

export default async function reading(root, { param, isCurrent }) {
  const [s, me, reference, dashboard] = await Promise.all([api.reading(param), refreshMe(), getReference(), api.dashboard()]);
  if (!isCurrent()) return;
  const analysis = s.audit.at(-1)?.result.analysis;
  mount(root, html`<header class="page-head"><div><h1>Corrigir leitura</h1><p>${s.book}, registrada em ${instant(s.created_at)}. Ao salvar, o XP é recalculado.</p></div>
      <button class="btn danger" data-do="remove">Excluir leitura</button></header>
    <div class="stack-lg"><div data-form></div>
    <section class="panel"><div class="between"><h2>Como esta sessão foi avaliada</h2><b>${statusLabel[s.status]}</b></div><p>${s.explanation}</p>
      <dl class="facts wide" style="margin-top:1.25rem"><div><dt>Tempo e páginas</dt><dd>${duration(s.minutes)}, ${s.pages} pág.</dd></div>
        ${analysis ? html`<div><dt>Seu ritmo nesta leitura</dt><dd>${oneDecimal(analysis.minutes_per_page)} min/pág.</dd></div><div><dt>Ritmo esperado</dt><dd>${oneDecimal(analysis.expected_minutes_per_page)} min/pág.</dd></div>` : ''}
        <div><dt>Consistência</dt><dd>${s.plausibility} de 100</dd></div><div><dt>XP recebido</dt><dd>${number(s.xp_awarded)} de ${number(s.xp_eligible)}</dd></div></dl>
      <p class="small" style="margin-top:1.25rem">A avaliação mede a consistência dos números, não a sua atenção nem a sua compreensão. As ${plural(me.rules.free_edits, 'primeira correção', 'primeiras correções')}, feitas em até ${me.rules.edit_window_days} dias, recalculam o XP por inteiro; depois disso ele pode diminuir, mas não aumentar.</p>
      <details style="margin-top:1rem"><summary>Histórico de ajustes</summary><table class="table"><thead><tr><th scope="col">Quando</th><th scope="col">Motivo</th><th scope="col" class="r">XP</th></tr></thead>
        <tbody>${s.audit.map((a) => html`<tr><td>${instant(a.created_at)}</td><td>${reasons[a.reason]}</td><td class="r">${number(a.result.xp_awarded)}</td></tr>`)}</tbody></table></details></section></div>`);
  readingForm($('[data-form]', root), { me, reference, coverage: dashboard.coverage, session: s, submitLabel: 'Salvar correção',
    save: async (p) => {
      const result = await api.updateReading(s.id, p);
      await refreshMe().catch(() => {});
      if (!isCurrent()) return;
      mount(root, resultView(result, true));
      const h = $('h1', root); h.tabIndex = -1; h.focus(); window.scrollTo(0, 0);
    } });
  actions($('.page-head', root), {
    remove: async () => {
      if (!await confirmDialog({ title: 'Excluir esta leitura?', confirm: 'Excluir leitura', danger: true, text: html`<p>As páginas, o tempo e o XP desta sessão deixam de contar. Metas e conquistas são recalculadas. Não dá para desfazer.</p>` })) return;
      if (await attempt(() => api.deleteReading(s.id), 'Leitura excluída.')) location.hash = '#/';
    },
  });
}
