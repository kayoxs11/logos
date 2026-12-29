import { $, html, mount } from '../lib/html.js';
import { bookEdge } from '../components/edge.js';
import { bindForm, field, option, toast } from '../components/ui.js';
import { acceptedVersions, consentFields } from '../components/consents.js';
import { footer } from '../components/footer.js';
import * as auth from '../services/auth.js';
import { getReference } from '../store.js';

const email = (value) => field({ name: 'email', label: 'E-mail', type: 'email', value, className: 'full', attrs: html`required autocomplete="email" maxlength="254"` });
const password = (label, mode) => field({ name: 'password', label, type: 'password', className: 'full', hint: mode === 'new-password' ? 'Pelo menos 8 caracteres.' : null,
  attrs: html`required minlength="${mode === 'new-password' ? 8 : 1}" autocomplete="${mode}"` });
const submit = (text) => html`<div class="full"><button class="btn primary" type="submit" style="width:100%">${text}</button></div>`;

const required = ['termos', 'privacidade', 'leitura'];
const views = {
  login: () => html`<h1>Entrar</h1><form class="form">${email()}${password('Senha', 'current-password')}${submit('Entrar')}</form>
    <p class="foot"><a href="#/recuperar">Esqueci minha senha</a></p><p class="foot">Ainda não tem conta? <a href="#/cadastro">Criar conta</a></p>`,
  recover: () => html`<h1>Recuperar senha</h1><form class="form"><p class="full">Enviaremos um link para você criar uma nova senha. Abra o link neste mesmo navegador.</p>${email()}${submit('Enviar link')}</form>
    <p class="foot"><a href="#/entrar">Voltar para entrar</a></p>`,
  newPassword: () => html`<h1>Criar nova senha</h1><form class="form">${password('Nova senha', 'new-password')}${submit('Salvar senha')}</form>`,
  signup: (ref) => html`<h1>Criar conta</h1><form class="form two">
    ${field({ name: 'full_name', label: 'Nome', className: 'full', hint: 'Como você quer aparecer. Não precisa ser o nome completo.', attrs: html`required minlength="2" maxlength="80" autocomplete="name"` })}
    ${field({ name: 'username', label: 'Nome de usuário', className: 'full', hint: 'É como amigos encontram você. Letras, números, ponto ou sublinhado.', attrs: html`required minlength="3" maxlength="24" autocomplete="username" autocapitalize="none" spellcheck="false"` })}
    ${email()}${password('Senha', 'new-password')}
    ${field({ name: 'translation', label: 'Tradução da sua Bíblia', className: 'full', hint: 'Você poderá detalhar a edição e as páginas depois.', options: ref.translations.map((t) => option(t.code, t.name)) })}
    ${field({ name: 'goal_target', label: 'Meta diária', type: 'number', value: 15, attrs: html`required min="1" max="600" step="1" inputmode="numeric"` })}
    ${field({ name: 'goal_metric', label: 'Medida em', options: [option('minutes', 'minutos por dia'), option('pages', 'páginas por dia')] })}
    ${consentFields(required, { marketing: true })}
    ${submit('Criar conta')}</form><p class="foot">Já tem conta? <a href="#/entrar">Entrar</a></p>`,
};

const handlers = {
  login: (d) => auth.signIn(d.email, d.password),
  recover: async (d, form) => {
    await auth.requestPasswordReset(d.email);
    mount(form, html`<p>Se houver uma conta com <b>${d.email}</b>, o link chegará em alguns minutos. Confira também a caixa de spam.</p>`);
  },
  newPassword: async (d) => { await auth.updatePassword(d.password); toast('Senha alterada.'); location.hash = '#/'; },
  signup: async (d, form) => {
    if (await auth.signUp({ ...d, accepted: acceptedVersions(required, d) })) return;
    mount(form.parentElement, html`<h1>Confirme seu e-mail</h1><p>Enviamos um link para <b>${d.email}</b>. Abra-o para ativar a conta e começar a registrar suas leituras.</p>
      <p class="foot"><a href="#/entrar">Já confirmei, quero entrar</a></p>`);
  },
};

export async function render(app, view) {
  mount(app, html`<div class="auth"><aside class="auth-side"><span class="wordmark">LOGOS</span>
      <div class="auth-book" aria-hidden="true">${bookEdge({ first: 1, last: 1200, label: '' , ranges: [[1, 214], [610, 668], [905, 1010]], bookmark: 1010 })}</div>
      <div><h2>Leia na sua Bíblia. Guarde aqui o caminho.</h2><p>Registre as páginas e o tempo de cada leitura, acompanhe sua constância e caminhe com a sua comunidade.</p></div></aside>
    <main class="auth-form" id="conteudo"><div><p role="status">Carregando…</p></div></main></div>${footer()}`);
  $('.auth-side .edge-scale', app)?.remove();
  const box = $('.auth-form > div', app);
  try {
    mount(box, views[view](view === 'signup' ? await getReference() : null));
  } catch (error) { mount(box, html`<h1>Sem conexão</h1><p>${error.message}</p><p class="foot"><a href="#/entrar">Voltar</a></p>`); return; }
  bindForm($('form', box), handlers[view]);
}
