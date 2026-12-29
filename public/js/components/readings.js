import { html } from '../lib/html.js';
import { chapters, duration, number, pages, relativeDay } from '../lib/format.js';

export const statusLabel = { validated: 'Validada', partial: 'Pontuação parcial', review: 'Conferir dados', history: 'Histórico' };

export const readingList = (items, today) => html`<ul class="list">${items.map((s) => html`<li class="reading"><a class="reading" href="#/leitura/${s.id}">
  <b>${s.book}${chapters(s) ? `, ${chapters(s)}` : ''}</b><span class="xp num">${s.status === 'validated' || s.status === 'partial' ? `+${number(s.xp_awarded)} XP` : statusLabel[s.status]}</span>
  <span class="small">${relativeDay(s.reading_date, today)}, ${pages(s)}, ${duration(s.minutes)}</span></a></li>`)}</ul>`;
