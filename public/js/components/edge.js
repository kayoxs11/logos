import { html } from '../lib/html.js';
import { number } from '../lib/format.js';

/** O corte da Bíblia do leitor: páginas lidas escurecidas e a fita na última leitura. */
export function bookEdge({ first = 1, last, ranges = [], bookmark = null, selection = null, slim = false, label }) {
  const span = last - first + 1;
  const at = (page) => Math.min(100, Math.max(0, ((page - first) / span) * 100));
  const strip = ([a, b], cls = '') => html`<i class="${cls}" style="left:${at(a).toFixed(3)}%;width:${(at(b + 1) - at(a)).toFixed(3)}%"></i>`;
  return html`<div class="edge ${slim ? 'slim' : ''}" role="img" aria-label="${label}"><div class="edge-pages">${ranges.map((r) => strip(r))}${selection ? strip(selection, 'now') : ''}</div>
    ${bookmark ? html`<span class="ribbon" style="left:${at(bookmark + 1).toFixed(3)}%"></span>` : ''}</div>
    <div class="edge-scale num" aria-hidden="true"><span>${number(first)}</span><span>${number(last)}</span></div>`;
}
