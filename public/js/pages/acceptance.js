import { $, html, mount } from '../lib/html.js';
import { api } from '../services/api.js';
import { signOut } from '../services/auth.js';
import { setMe, store } from '../store.js';
import { bindForm } from '../components/ui.js';
import { acceptedVersions, consentFields } from '../components/consents.js';

/** Aparece quando falta um aceite: conta antiga, versão nova ou autorização retirada. */
export default async function acceptance(root, { done }) {
  const pending = store.me.pending; const onlyReading = pending.length === 1 && pending[0] === 'leitura';
  mount(root, html`<section class="panel profile stack"><h1>${onlyReading ? 'Autorização para seus registros' : 'Antes de continuar'}</h1>
    <p>${onlyReading ? 'Sem esta autorização, o LOGOS não registra leituras nem mostra seu progresso a outras pessoas.' : 'Precisamos do seu aceite para os documentos em vigor. Leia com calma: eles abrem em outra aba.'}</p>
    <form class="form">${consentFields(pending)}<div><button class="btn primary" type="submit">Continuar</button></div></form>
    <p>Se preferir não aceitar, você pode <a href="#/perfil/dados">baixar seus dados ou excluir a conta</a>.</p><p><button class="btn quiet" type="button" data-out style="padding-inline:0">Sair da conta</button></p></section>`);
  bindForm($('form', root), async (d) => { setMe(await api.acceptDocuments(acceptedVersions(pending, d))); done(); });
  $('[data-out]', root).addEventListener('click', () => signOut());
}
