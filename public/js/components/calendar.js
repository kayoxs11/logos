import { $, actions, html, mount } from '../lib/html.js';
import { addDays, addMonths, dateLong, duration, monthYear, plural, weekday, weekdays, weekdaysLong } from '../lib/format.js';
import { api } from '../services/api.js';
import { attempt, part } from './ui.js';
import { readingList } from './readings.js';

const describe = (iso, d, today) => `${dateLong(iso)}${iso === today ? ', hoje' : ''}: ${d
  ? `${duration(d.minutes)}, ${plural(d.pages, 'página', 'páginas')}${d.goal ? ', meta concluída' : ''}` : 'sem leitura'}`;

export function monthGrid(data) {
  const days = new Map(data.days.map((d) => [d.day, d]));
  const next = addMonths(data.month, 1);
  const cells = Array(weekday(data.month)).fill(null);
  for (let d = data.month; d < next; d = addDays(d, 1)) cells.push(d);
  while (cells.length % 7) cells.push(null);
  const rows = Array.from({ length: cells.length / 7 }, (_, i) => cells.slice(i * 7, i * 7 + 7));
  return html`<table class="cal"><caption class="sr">Leituras de ${monthYear(data.month)}</caption>
    <thead><tr>${weekdays.map((w, i) => html`<th scope="col" abbr="${weekdaysLong[i]}">${w}</th>`)}</tr></thead>
    <tbody>${rows.map((row) => html`<tr>${row.map((iso) => {
      if (!iso) return html`<td></td>`;
      const d = days.get(iso);
      const cls = [d && (d.goal ? 'goal' : 'read'), iso === data.today && 'today', iso > data.today && 'future'].filter(Boolean).join(' ');
      return html`<td><button type="button" class="${cls}" data-do="day" data-day="${iso}" aria-pressed="false" aria-label="${describe(iso, d, data.today)}">${Number(iso.slice(8))}</button></td>`;
    })}</tr>`)}</tbody></table>`;
}

export async function calendar(root, today) {
  let month = `${today.slice(0, 7)}-01`;
  const draw = async () => {
    const data = await api.calendar(month);
    mount(root, html`<div class="cal-head"><h2 aria-live="polite">${monthYear(month)}</h2><div class="row" style="gap:0">
        <button class="icon-btn" data-do="prev" aria-label="Mês anterior"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.700"><path d="m14.500 6-6 6 6 6"/></svg></button>
        <button class="icon-btn" data-do="next" aria-label="Próximo mês" ${month >= `${today.slice(0, 7)}-01` ? html`disabled style="opacity:.35"` : ''}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.700"><path d="m9.500 6 6 6-6 6"/></svg></button></div></div>
      ${monthGrid(data)}
      <div class="legend-row"><span><i class="k-read"></i>Leitura</span><span><i class="k-goal"></i>Meta concluída</span><span><i class="k-today"></i>Hoje</span></div>
      <div data-day-detail aria-live="polite"></div>`);
  };
  const move = (n) => { const before = month; month = addMonths(month, n); return attempt(draw).then((ok) => { if (!ok) month = before; else $(`[data-do=${n < 0 ? 'prev' : 'next'}]`, root).focus(); }); };
  actions(root, {
    prev: () => move(-1), next: () => move(1),
    day: (el) => attempt(async () => {
      const { items } = await api.readings(50, 0, { p_day: el.dataset.day });
      root.querySelectorAll('[data-do=day]').forEach((b) => b.setAttribute('aria-pressed', String(b === el)));
      mount($('[data-day-detail]', root), html`<div class="stack" style="margin-top:1.25rem"><h3>${dateLong(el.dataset.day)}</h3>
        ${items.length ? readingList(items, today) : html`<p>Sem leitura registrada neste dia.</p>`}</div>`);
    }),
  });
  await part(root, draw);
}
