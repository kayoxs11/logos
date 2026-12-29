// Datas de leitura são "AAAA-MM-DD" sem fuso: formatadas em UTC para nunca mudarem de dia.
const day = (iso) => new Date(`${iso.slice(0, 10)}T00:00:00Z`);
const fmt = (options) => { const f = new Intl.DateTimeFormat('pt-BR', { timeZone: 'UTC', ...options }); return (iso) => f.format(day(iso)); };

export const date = fmt({ day: '2-digit', month: '2-digit', year: 'numeric' });
export const dateShort = fmt({ day: '2-digit', month: '2-digit' });
export const dateLong = fmt({ weekday: 'long', day: 'numeric', month: 'long' });
export const monthYear = fmt({ month: 'long', year: 'numeric' });
export const monthShort = (iso) => fmt({ month: 'short' })(iso).replace('.', '');
export const weekdays = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
export const weekdaysLong = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];
export const instant = (iso) => new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short' }).format(new Date(iso));

export function addDays(iso, n) { const d = day(iso); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
export function addMonths(iso, n) { const d = day(`${iso.slice(0, 7)}-01`); d.setUTCMonth(d.getUTCMonth() + n); return d.toISOString().slice(0, 10); }
export const weekday = (iso) => day(iso).getUTCDay();
export function relativeDay(iso, today) {
  if (iso === today) return 'Hoje';
  if (iso === addDays(today, -1)) return 'Ontem';
  return date(iso);
}

const integer = new Intl.NumberFormat('pt-BR');
const decimal = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 });
export const number = (n) => integer.format(Math.round(n ?? 0));
export const oneDecimal = (n) => decimal.format(n ?? 0);
export const plural = (n, one, many) => `${number(n)} ${Number(n) === 1 ? one : many}`;
export function duration(minutes) {
  const total = Math.round(minutes ?? 0); const h = Math.floor(total / 60); const m = total % 60;
  if (!h) return `${m} min`;
  return m ? `${number(h)} h ${m} min` : `${number(h)} h`;
}
export const goalValue = (metric, n) => (metric === 'pages' ? plural(n, 'página', 'páginas') : duration(n));
/** Metas podem ser por tempo, páginas ou as duas; nas duas, vale a que falta mais. */
export const goalPercent = (g) => (g.metric === 'both' ? Math.min(percent(g.value, g.target), percent(g.value_pages, g.target_pages)) : percent(g.value, g.target));
export const goalTarget = (g) => (g.metric === 'both' ? `${duration(g.target)} e ${plural(g.target_pages, 'página', 'páginas')}` : goalValue(g.metric, g.target));
export const goalCurrent = (g) => (g.metric === 'both' ? `${duration(g.value)} e ${plural(g.value_pages, 'página', 'páginas')}` : goalValue(g.metric, g.value));
export const goalMissing = (g) => {
  const left = Math.max(g.target - g.value, 0);
  if (g.metric !== 'both') return left ? goalValue(g.metric, left) : '';
  return [left && duration(left), g.value_pages < g.target_pages && plural(g.target_pages - g.value_pages, 'página', 'páginas')].filter(Boolean).join(' e ');
};
export const percent = (value, target) => (target > 0 ? Math.min(100, Math.floor((value / target) * 100)) : 0);
export const initials = (name) => { const p = name.trim().split(/\s+/); return ((p[0]?.[0] ?? '') + (p.length > 1 ? p.at(-1)[0] : '')).toUpperCase(); };
export const chapters = (s) => (s.chapter_start ? (s.chapter_start === s.chapter_end ? `cap. ${s.chapter_start}` : `caps. ${s.chapter_start}–${s.chapter_end}`) : '');
export const pages = (s) => (s.page_start === s.page_end ? `página ${s.page_start}` : `páginas ${s.page_start}–${s.page_end}`);
