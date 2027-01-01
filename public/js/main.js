import { $, actions, html, mount } from './lib/html.js';
import { toAppError } from './lib/errors.js';
import { isConfigured } from './services/client.js';
import { currentSession, onAuthChange, signOut } from './services/auth.js';
import { refreshMe, setMe, store } from './store.js';
import { markNav, renderPublic, renderShell, stopShell } from './components/shell.js';
import { cookieBanner } from './components/cookies.js';
import { failure, skeleton, toast } from './components/ui.js';

const app = $('#app');
// Cada página: async (root, { param, isCurrent }) => void
const pages = {
  '': ['Início', () => import('./pages/home.js')],
  registrar: ['Registrar leitura', () => import('./pages/register.js')],
  leituras: ['Histórico de leituras', () => import('./pages/history.js')],
  leitura: ['Leitura', () => import('./pages/reading.js')],
  estatisticas: ['Estatísticas', () => import('./pages/statistics.js')],
  comunidades: ['Comunidades', () => import('./pages/communities.js')],
  amigos: ['Amigos', () => import('./pages/friends.js')],
  convite: ['Convite', () => import('./pages/invite.js')],
  conquistas: ['Conquistas', () => import('./pages/achievements.js')],
  perfil: ['Perfil', () => import('./pages/profile.js')],
};
// abertas a todos, com ou sem conta, e nunca barradas por um aceite pendente
const publicPages = {
  termos: ['Termos de Uso', async () => ({ default: (await import('./pages/legal.js')).termos })],
  privacidade: ['Política de Privacidade', async (param) => (param === 'solicitacoes' ? import('./pages/requests.js') : { default: (await import('./pages/legal.js')).privacidade })],
  cookies: ['Configurações de cookies', () => import('./pages/cookies.js')],
  descadastrar: ['Cancelar e-mails', () => import('./pages/unsubscribe.js')],
};
const open = {
  entrar: ['Entrar', 'login'], cadastro: ['Criar conta', 'signup'], recuperar: ['Recuperar senha', 'recover'], 'nova-senha': ['Nova senha', 'newPassword'],
};
let signedIn = false; let main = null; let turn = 0;

const parse = () => { const [name = '', param] = location.hash.replace(/^#\/?/, '').split('/'); return { name, param: param && decodeURIComponent(param) }; };
const go = (hash) => { if (location.hash === hash) route(); else location.replace(hash); };

async function route() {
  const { name, param } = parse(); const id = ++turn; const isCurrent = () => id === turn;
  document.querySelectorAll('dialog[open]').forEach((d) => d.close());
  if (name === 'nova-senha' || (!signedIn && open[name])) {
    if (name === 'nova-senha' && !signedIn) { go('#/recuperar'); return; }
    main = null; stopShell();
    document.title = `${open[name][0]} | LOGOS`;
    const auth = await import('./pages/auth.js');
    if (isCurrent()) auth.render(app, open[name][1]);
    return;
  }
  if (!signedIn && !publicPages[name]) {
    if (name === 'convite' && param) sessionStorage.setItem('logos-invite', param);
    go(name === 'convite' ? '#/cadastro' : '#/entrar'); return;
  }
  if (open[name]) { go('#/'); return; }
  const invite = sessionStorage.getItem('logos-invite');
  if (invite && signedIn && !publicPages[name]) { sessionStorage.removeItem('logos-invite'); go(`#/convite/${encodeURIComponent(invite)}`); return; }

  const [title, load] = publicPages[name] ?? pages[name] ?? [null];
  if (!title) { go('#/'); return; }
  try {
    if (signedIn && !store.me) await refreshMe();
    if (!isCurrent()) return;
    if (!main?.isConnected) main = signedIn ? renderShell(app) : renderPublic(app);
    markNav(name);
    // falta um aceite: só o perfil (baixar e excluir) e os documentos continuam abertos
    const gate = signedIn && store.me.pending?.length > 0 && !publicPages[name] && name !== 'perfil';
    document.title = `${title} | LOGOS`;
    const root = document.createElement('div');
    mount(root, skeleton()); main.replaceChildren(root); window.scrollTo(0, 0);
    const page = gate ? await import('./pages/acceptance.js') : await load(param);
    await page.default(root, { param, isCurrent, done: route });
    // na abertura do site o foco fica no topo, para o atalho "Ir para o conteúdo" vir primeiro
    if (isCurrent() && id > 1) { const h = $('h1', root); if (h && document.activeElement === document.body) { h.tabIndex = -1; h.focus({ preventScroll: true }); } }
  } catch (raw) {
    if (!isCurrent()) return;
    const error = toAppError(raw);
    if (error.code === 'not_authenticated') { signedIn = false; signOut().catch(() => {}); go('#/entrar'); return; }
    if (!main?.isConnected) { main = Object.assign(document.createElement('main'), { className: 'main', id: 'conteudo' }); app.replaceChildren(main); }
    const box = document.createElement('div'); mount(box, failure(error)); main.replaceChildren(box);
    actions(box, { retry: route });
  }
}

async function start() {
  if (!isConfigured) {
    mount(app, html`<main class="main"><section class="panel stack" style="max-width:42rem;margin:12vh auto"><h1>Falta conectar o banco de dados</h1>
      <p>Copie <b>.env.example</b> para <b>.env</b>, preencha SUPABASE_URL e SUPABASE_PUBLISHABLE_KEY e reinicie com <b>npm run dev</b>.</p>
      <p>Para experimentar sem uma conta Supabase, use <b>npm run dev:local</b>.</p></section></main>`);
    return;
  }
  const query = new URLSearchParams(location.search); const flow = query.get('fluxo');
  const refused = /[?#&]error=/.test(location.search + location.hash); // link vencido, já usado ou inválido
  const session = await currentSession(); // troca o ?code= do e-mail por uma sessão
  signedIn = Boolean(session);
  if (location.search) history.replaceState(null, '', location.pathname + location.hash);
  if (flow === 'recuperacao') {
    if (!signedIn) toast('Este link expirou ou foi aberto em outro navegador. Peça um novo.', true);
    history.replaceState(null, '', signedIn ? '#/nova-senha' : '#/recuperar');
  } else if (flow === 'confirmacao' && refused) toast('Este link expirou ou já foi usado. Se você já confirmou o e-mail, é só entrar.', true);
  else if (flow === 'confirmacao') toast(signedIn ? 'E-mail confirmado. Boas-vindas!' : 'E-mail confirmado. Agora é só entrar.');

  cookieBanner();
  onAuthChange((event, next) => {
    const was = signedIn; signedIn = Boolean(next);
    if (was === signedIn) return;
    setMe(null); main = null; stopShell();
    go(signedIn ? '#/' : '#/entrar');
  });
  window.addEventListener('hashchange', route);
  document.addEventListener('click', (e) => { if (e.target.closest('[data-skip]')) { e.preventDefault(); const c = $('#conteudo'); if (c) { c.tabIndex = -1; c.focus(); } } });
  // link para a página já aberta: recomeça a página (por exemplo, registrar outra leitura)
  document.addEventListener('click', (e) => { const a = e.target.closest('a[href^="#/"]'); if (a && a.getAttribute('href') === (location.hash || '#/')) { e.preventDefault(); route(); } });
  await route();
}
start();
