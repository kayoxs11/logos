import { $, $$, html } from '../lib/html.js';

const niceMax = (max) => {
  if (max <= 4) return 4;
  const power = 10 ** Math.floor(Math.log10(max));
  return [1, 2, 4, 5, 6, 8, 10].map((n) => n * power).find((n) => n >= max);
};
// rótulos do eixo x: quantos cabem sem colidir
const every = (n) => Math.ceil(n / 7);

const table = (title, head, items) => html`<details><summary>Ver em tabela</summary><div><table class="table"><caption class="sr">${title}</caption>
  <thead><tr><th scope="col">${head[0]}</th><th scope="col" class="r">${head[1]}</th></tr></thead>
  <tbody>${items.map((i) => html`<tr><td>${i.full}</td><td class="r">${i.text}</td></tr>`)}</tbody></table></div></details>`;

const axis = (max, format) => [0, 0.5, 1].map((f) => html`<div class="grid ${f ? '' : 'base'}" style="bottom:${f * 100}%"><span>${format(max * f)}</span></div>`);
const labels = (items) => { const step = every(items.length); return html`<div class="xs" aria-hidden="true">${items.map((i, n) => html`<span>${(items.length - 1 - n) % step === 0 ? i.label : ''}</span>`)}</div>`; };
const hit = (i, inner, style = '') => html`<span class="bar ${i.on ? 'on' : ''}" style="${style}" data-tip="${i.full}" data-value="${i.text}">${inner}</span>`;
/** O gráfico é um controle só: um Tab, e as setas percorrem os pontos. Barras de 6 px não servem de alvo. */
const reader = (title, items) => { const last = items.length - 1; const i = items[last]; return html`tabindex="0" role="slider" aria-label="${title}" aria-valuemin="0" aria-valuemax="${last}" aria-valuenow="${last}" aria-valuetext="${i.full}: ${i.text}"`; };

/** items: [{ label, full, value, text, on }] */
export function columns({ title, head, items, format, reference }) {
  const max = niceMax(Math.max(...items.map((i) => i.value), reference ?? 0));
  return html`<figure class="chart" aria-label="${title}"><div class="plot" ${reader(title, items)}>${axis(max, format)}
    ${reference ? html`<div class="grid ref" style="bottom:${(reference / max) * 100}%"></div>` : ''}
    <div class="bars">${items.map((i) => hit(i, i.value > 0 ? html`<i style="height:${Math.max((i.value / max) * 100, 1.5)}%"></i>` : ''))}</div></div>
    ${labels(items)}${table(title, head, items)}</figure>`;
}
export function line({ title, head, items, format }) {
  const max = niceMax(Math.max(...items.map((i) => i.value)));
  const point = (i, n) => `${(((n + 0.5) / items.length) * 100).toFixed(2)},${(100 - (i.value / max) * 100).toFixed(2)}`;
  const points = items.map(point).join(' ');
  return html`<figure class="chart line" aria-label="${title}"><div class="plot" ${reader(title, items)}>${axis(max, format)}
    <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><polyline points="${points}" fill="none" stroke-width="2" stroke-linejoin="round" vector-effect="non-scaling-stroke"/></svg>
    <div class="bars" style="gap:0">${items.map((i) => hit(i, '', `--y:${(i.value / max) * 100}`))}</div></div>
    ${labels(items)}${table(title, head, items)}</figure>`;
}
/** Sete casas por semana: cada dia com leitura preenche uma. */
export function weekCells({ title, head, items }) {
  return html`<figure class="chart" aria-label="${title}"><div class="plot flat" ${reader(title, items)}><div class="bars">${items.map((i) =>
    hit(i, html`<span class="cells">${[0, 1, 2, 3, 4, 5, 6].map((n) => html`<b class="${n < i.value ? 'f' : ''}"></b>`)}</span>`))}</div></div>
    ${labels(items)}${table(title, head, items)}</figure>`;
}

/** Dica ao passar o mouse, tocar ou percorrer com as setas do teclado. */
export function bindTips(root) {
  $$('.plot', root).forEach((plot) => {
    const bars = $$('.bar', plot); let at = bars.length - 1;
    const hide = () => { $('.tip', plot)?.remove(); $('.bar.at', plot)?.classList.remove('at'); };
    const show = (bar) => {
      hide();
      if (!bar) return;
      const tip = Object.assign(document.createElement('div'), { className: 'tip' });
      tip.append(Object.assign(document.createElement('b'), { textContent: bar.dataset.value }), bar.dataset.tip);
      plot.append(tip);
      const box = plot.getBoundingClientRect(); const b = bar.getBoundingClientRect(); const half = tip.offsetWidth / 2;
      const x = b.left - box.left + b.width / 2;
      tip.style.left = `${Math.min(Math.max(x, half - 40), box.width - half + 8)}px`;
      tip.style.top = '-2px';
    };
    const move = (to) => {
      at = Math.min(Math.max(to, 0), bars.length - 1); const bar = bars[at]; show(bar); bar.classList.add('at');
      plot.setAttribute('aria-valuenow', at); plot.setAttribute('aria-valuetext', `${bar.dataset.tip}: ${bar.dataset.value}`);
    };
    plot.addEventListener('pointerover', (e) => show(e.target.closest('.bar')));
    plot.addEventListener('focusin', () => { if (plot.matches(':focus-visible')) move(at); });
    plot.addEventListener('keydown', (e) => {
      const to = { ArrowLeft: at - 1, ArrowDown: at - 1, ArrowRight: at + 1, ArrowUp: at + 1, Home: 0, End: bars.length - 1 }[e.key];
      if (to !== undefined) { e.preventDefault(); move(to); } else if (e.key === 'Escape') hide();
    });
    plot.addEventListener('pointerleave', hide); plot.addEventListener('focusout', hide);
  });
}
