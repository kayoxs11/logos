import { $, $$, html, mount } from '../lib/html.js';
import { isDev, toAppError } from '../lib/errors.js';
import { initials, percent } from '../lib/format.js';
import { imageUrl } from '../services/api.js';

// ------------------------------------------------------------------- avisos
export function toast(text, bad = false) {
  const el = Object.assign(document.createElement('p'), { className: `toast${bad ? ' bad' : ''}`, textContent: text });
  $('#toasts').append(el);
  setTimeout(() => el.remove(), bad ? 7000 : 4000);
}
/** Executa uma ação com erro visível; devolve true se deu certo. */
export async function attempt(work, success) {
  try { await work(); if (success) toast(success); return true; } catch (error) { toast(toAppError(error).message, true); return false; }
}
export const skeleton = () => html`<div class="skeleton" role="status"><span class="sr">Carregando…</span><i></i><i></i><i></i></div>`;
const diagnostic = (error) => (isDev && error.diagnostic ? html`<p class="small" style="overflow-wrap:anywhere">Diagnóstico, visível só em desenvolvimento: ${error.diagnostic}</p>` : '');
export const failure = (error) => html`<section class="panel empty"><h1>Não foi possível abrir esta página</h1><p>${error.message}</p>
  ${diagnostic(error)}<button class="btn" data-do="retry">Tentar novamente</button></section>`;
/** Uma parte independente da página: se falhar, só ela mostra o erro, com nova tentativa. */
export async function part(box, work) {
  try { await work(box); } catch (raw) {
    const error = toAppError(raw);
    if (error.code === 'not_authenticated') throw error;
    mount(box, html`<div class="empty" role="alert"><p>${error.message}</p>${diagnostic(error)}<button class="btn sm" data-part-retry>Tentar novamente</button></div>`);
    $('[data-part-retry]', box).addEventListener('click', () => attempt(() => part(box, work)));
  }
}

// ------------------------------------------------------------------- pessoas
// a imagem vem ao lado do nome, por isso é decorativa; `label` é para quando estiver sozinha.
// crossorigin: sem credenciais, o navegador não aceita cookies do servidor de imagens.
export const avatar = (person, extra = '', label = '') => {
  const url = imageUrl(person.avatar_path ?? person.image_path);
  return html`<span class="avatar ${extra}" ${label ? html`role="img" aria-label="${label}"` : html`aria-hidden="true"`}>${url ? html`<img src="${url}" alt="" loading="lazy" crossorigin="anonymous">` : initials(person.full_name ?? person.name)}</span>`;
};
export const meter = (value, target, label) => {
  const p = percent(value, target);
  return html`<div class="meter ${p >= 100 ? 'done' : ''}" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${p}" aria-label="${label}"><i style="width:${p}%"></i></div>`;
};

// -------------------------------------------------------------- formulários
export function field({ name, label, type = 'text', value = '', hint, optional, options, className = '', attrs = html`` }) {
  const id = `f-${name}`;
  const common = html`id="${id}" name="${name}" aria-describedby="${id}-e${hint ? ` ${id}-h` : ''}"`;
  let control;
  if (options) control = html`<select ${common} ${attrs}>${options}</select>`;
  else if (type === 'textarea') control = html`<textarea ${common} ${attrs}>${value}</textarea>`;
  else control = html`<input ${common} type="${type}" value="${value ?? ''}" ${attrs}>`;
  return html`<div class="field ${className}"><label for="${id}">${label}${optional ? html` <span>(opcional)</span>` : ''}</label>
    ${control}${hint ? html`<p class="hint" id="${id}-h">${hint}</p>` : ''}<p class="error" id="${id}-e" hidden></p></div>`;
}
export const option = (value, label, selected) => html`<option value="${value}" ${selected ? html`selected` : ''}>${label}</option>`;
export const check = (name, label, hint, checked) => html`<label class="check"><input type="checkbox" name="${name}" ${checked ? html`checked` : ''}>
  <span><b>${label}</b>${hint}</span></label>`;

/** Caixa de autorização: desmarcada, com erro próprio e texto que pode conter links. */
export const consentCheck = (name, text, required) => html`<div><label class="check consent"><input type="checkbox" id="f-${name}" name="${name}" aria-describedby="f-${name}-e" ${required ? html`required` : ''}><span>${text}</span></label><p class="error" id="f-${name}-e" hidden></p></div>`;

function showFieldError(form, name, message) {
  const input = form.elements[name]; const box = $(`#f-${name}-e`, form);
  if (!input || !box) return false;
  box.textContent = message; box.hidden = false;
  input.setAttribute('aria-invalid', 'true');
  return input;
}
function clearErrors(form) {
  $$('.error', form).forEach((el) => { el.hidden = true; });
  $$('[aria-invalid]', form).forEach((el) => el.removeAttribute('aria-invalid'));
  $('.form-error', form)?.remove();
}
/** Validação nativa com mensagens próprias + erros do servidor junto do campo. */
export function bindForm(form, submit) {
  form.noValidate = true;
  form.addEventListener('input', (e) => { if (e.target.hasAttribute('aria-invalid')) { e.target.removeAttribute('aria-invalid'); const b = $(`#f-${e.target.name}-e`, form); if (b) b.hidden = true; } });
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const button = $('[type=submit]', form);
    if (button.disabled) return;
    clearErrors(form);
    const invalid = [...form.elements].filter((el) => el.willValidate && !el.checkValidity());
    invalid.forEach((el) => showFieldError(form, el.name, explain(el)));
    if (invalid.length) { invalid[0].focus(); return; }
    button.disabled = true; form.setAttribute('aria-busy', 'true');
    try {
      await submit(Object.fromEntries(new FormData(form)), form);
    } catch (raw) {
      const error = toAppError(raw);
      const input = error.field && showFieldError(form, error.field, error.message);
      if (input) input.focus?.();
      else button.closest('.actions, .full, div')?.insertAdjacentHTML('beforebegin', String(html`<p class="form-error full" role="alert">${error.message}</p>`));
    } finally { button.disabled = false; form.removeAttribute('aria-busy'); }
  });
}
function explain(el) {
  const v = el.validity;
  if (v.valueMissing && el.type === 'checkbox') return 'Marque esta opção para continuar.';
  if (v.valueMissing) return 'Preencha este campo.';
  if (v.typeMismatch) return 'Informe um e-mail válido, como nome@exemplo.com.';
  if (v.tooShort) return `Use pelo menos ${el.minLength} caracteres.`;
  if (v.badInput || v.stepMismatch) return el.type === 'date' ? 'Informe uma data válida.' : 'Informe um número inteiro.';
  if (v.rangeUnderflow) return el.type === 'date' ? 'Esta data é anterior ao permitido.' : `O valor mínimo é ${el.min}.`;
  if (v.rangeOverflow) return el.type === 'date' ? 'A data não pode estar no futuro.' : `O valor máximo é ${el.max}.`;
  return el.title || 'Confira este campo.';
}
export const intOrNull = (value) => (value === '' || value === undefined ? null : Number(value));

// ----------------------------------------------------------------- diálogos
export function openDialog(title, body, setup) {
  const dialog = document.createElement('dialog');
  dialog.setAttribute('aria-labelledby', 'dialog-title');
  mount(dialog, html`<h2 id="dialog-title">${title}</h2>${body}`);
  document.body.append(dialog);
  dialog.addEventListener('close', () => dialog.remove());
  dialog.addEventListener('click', (e) => {
    if (e.target.closest('[data-close]')) dialog.close();
  });
  dialog.showModal();
  setup?.(dialog);
  return dialog;
}
export function confirmDialog({ title, text, confirm, danger = false }) {
  return new Promise((resolve) => {
    let answer = false;
    const dialog = openDialog(title, html`<div class="stack">${text}</div><div class="actions"><button class="btn" data-close>Cancelar</button>
      <button class="btn ${danger ? 'danger' : 'primary'}" data-ok>${confirm}</button></div>`);
    $('[data-ok]', dialog).addEventListener('click', () => { answer = true; dialog.close(); });
    dialog.addEventListener('close', () => resolve(answer));
  });
}
export const segmented = (name, items, current, label) => html`<div class="seg" role="group" aria-label="${label}">${items.map(([value, text]) =>
  html`<button type="button" data-do="${name}" data-value="${value}" aria-pressed="${String(value === current)}">${text}</button>`)}</div>`;
export function pressOnly(button) { $$('button', button.parentElement).forEach((b) => b.setAttribute('aria-pressed', String(b === button))); }
