import { $, html, mount } from '../lib/html.js';
import { addDays, date, number, oneDecimal, pages, plural } from '../lib/format.js';
import { bookEdge } from './edge.js';
import { bindForm, confirmDialog, field, intOrNull, option } from './ui.js';

/** Formulário usado para registrar e para corrigir. save(dados) devolve o resultado do servidor. */
export function readingForm(root, { me, reference, coverage, session, submitLabel, save }) {
  const edition = () => me.editions.find((e) => e.id === form.elements.edition_id.value) ?? me.editions[0];
  const currentEdition = session?.edition_id ?? me.editions[0].id;
  const archived = session && !me.editions.some((e) => e.id === session.edition_id);
  const next = !session && coverage?.bookmark; const s = session ?? {};
  mount(root, html`<div class="register"><form class="form two panel">
    ${field({ name: 'edition_id', label: 'Bíblia', className: 'full', options: [archived ? option(session.edition_id, `${session.edition} (arquivada)`, true) : '', me.editions.map((e) => option(e.id, e.name === `Minha ${e.translation_code}` ? e.translation : `${e.name} (${[e.translation_code, e.publisher].filter(Boolean).join(', ')})`, e.id === currentEdition))] })}
    ${field({ name: 'book_id', label: 'Livro', className: 'full', options: [], attrs: html`required` })}
    ${field({ name: 'page_start', label: 'Página inicial', type: 'number', value: s.page_start, attrs: html`required min="1" max="10000" step="1" inputmode="numeric"`, hint: next ? `Você parou na página ${number(next.page)}.` : null })}
    ${field({ name: 'page_end', label: 'Página final', type: 'number', value: s.page_end, attrs: html`required min="1" max="10000" step="1" inputmode="numeric"` })}
    ${field({ name: 'minutes', label: 'Duração em minutos', type: 'number', value: s.minutes, attrs: html`required min="1" max="720" step="1" inputmode="numeric"` })}
    ${field({ name: 'reading_date', label: 'Data da leitura', type: 'date', value: s.reading_date ?? me.today, attrs: html`required min="${addDays(me.today, -me.rules.max_backdate_days)}" max="${me.today}"` })}
    ${field({ name: 'chapter_start', label: 'Capítulo inicial', optional: true, type: 'number', value: s.chapter_start, attrs: html`min="1" step="1" inputmode="numeric"` })}
    ${field({ name: 'chapter_end', label: 'Capítulo final', optional: true, type: 'number', value: s.chapter_end, attrs: html`min="1" step="1" inputmode="numeric"`, hint: 'Os capítulos contam para concluir livros.' })}
    ${field({ name: 'notes', label: 'Anotações', optional: true, type: 'textarea', value: s.notes ?? '', className: 'full', hint: 'Só você vê o que escreve aqui.', attrs: html`maxlength="2000"` })}
    <div class="full"><button class="btn primary" type="submit">${submitLabel}</button></div></form>
    <aside class="panel aside" aria-live="polite" data-preview></aside></div>`);
  const form = $('form', root);
  const preview = $('[data-preview]', root);
  const requestId = crypto.randomUUID(); // o mesmo em todo reenvio: o servidor não duplica

  const fillBooks = () => {
    const chosen = Number(form.elements.book_id.value) || s.book_id || next?.book_id || 1;
    const all = reference.books.filter((b) => !b.deuterocanonical || edition().catholic_canon || b.id === s.book_id);
    const group = (t, label) => html`<optgroup label="${label}">${all.filter((b) => b.testament === t).map((b) => option(b.id, b.name, b.id === chosen))}</optgroup>`;
    mount(form.elements.book_id, html`${group('AT', 'Antigo Testamento')}${group('NT', 'Novo Testamento')}`);
    limitChapters();
  };
  const limitChapters = () => {
    const max = reference.books.find((b) => b.id === Number(form.elements.book_id.value)).chapters;
    form.elements.chapter_start.max = max; form.elements.chapter_end.max = max;
  };
  const draw = () => {
    const a = Number(form.elements.page_start.value); const b = Number(form.elements.page_end.value); const min = Number(form.elements.minutes.value);
    const e = edition(); const valid = a > 0 && b >= a; const count = b - a + 1;
    const mine = coverage && coverage.edition_id === e.id;
    mount(preview, html`<h2>Nesta sessão</h2>${valid ? html`<p class="preview-pages num">${plural(count, 'página', 'páginas')}</p><p>${min > 0 ? `${oneDecimal(min / count)} min por página` : 'Informe a duração para ver o ritmo.'}</p>`
      : html`<p>Informe as páginas para ver a leitura marcada no corte da sua Bíblia.</p>`}
      ${e.last_page ? html`<div style="margin-top:1.5rem">${bookEdge({ first: e.first_page, last: e.last_page, ranges: mine ? coverage.ranges : [], selection: valid && b <= e.last_page && a >= e.first_page ? [a, b] : null, slim: true, label: valid ? `Páginas ${a} a ${b} de ${e.last_page}` : 'Corte da sua Bíblia' })}</div>` : ''}`);
  };
  form.elements.edition_id.addEventListener('change', fillBooks);
  form.elements.book_id.addEventListener('change', limitChapters);
  form.addEventListener('input', draw);
  fillBooks(); draw();

  bindForm(form, async (d) => {
    const p = { client_request_id: requestId, edition_id: d.edition_id, book_id: Number(d.book_id),
      page_start: Number(d.page_start), page_end: Number(d.page_end), minutes: Number(d.minutes), reading_date: d.reading_date,
      chapter_start: intOrNull(d.chapter_start) ?? intOrNull(d.chapter_end), chapter_end: intOrNull(d.chapter_end) ?? intOrNull(d.chapter_start), notes: d.notes };
    try { await save(p); } catch (error) {
      if (error.code !== 'overlap_needs_confirmation') throw error;
      const overlaps = JSON.parse(error.detail);
      const ok = await confirmDialog({ title: 'Você releu estas páginas?', confirm: 'Sim, foi uma releitura',
        text: html`<p>Parte deste intervalo já está registrada:</p><ul>${overlaps.slice(0, 4).map((o) => html`<li><b>${pages(o)}</b>, em ${date(o.reading_date)}</li>`)}</ul>
          <p>A releitura entra no seu histórico e no seu tempo. O XP conta apenas as páginas novas.</p>` });
      if (ok) await save({ ...p, confirm_overlap: true });
    }
  });
}
