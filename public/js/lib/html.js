// Template com escape automático: todo valor interpolado é texto, salvo outro html``.
class Raw { constructor(value) { this.value = value; } toString() { return this.value; } }
const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const escape = (value) => String(value).replace(/[&<>"']/g, (c) => entities[c]);

const print = (value) => {
  if (value === null || value === undefined || value === false || value === true) return '';
  if (Array.isArray(value)) return value.map(print).join('');
  return value instanceof Raw ? value.value : escape(value);
};
export const html = (strings, ...values) =>
  new Raw(strings.reduce((out, part, i) => out + part + (i < values.length ? print(values[i]) : ''), ''));

export function mount(target, content) { target.innerHTML = String(content); return target; }
export const $ = (selector, root = document) => root.querySelector(selector);
export const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

/** Delegação: <button data-do="nome" data-id="…"> chama actions.nome(elemento). */
export function actions(root, map) {
  root.addEventListener('click', (event) => {
    const el = event.target.closest('[data-do]');
    if (el && root.contains(el) && Object.hasOwn(map, el.dataset.do)) { event.preventDefault(); map[el.dataset.do](el, event); }
  });
}
