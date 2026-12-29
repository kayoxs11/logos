import { html } from '../lib/html.js';
import { consents, currentVersions, documents } from '../lib/legal.js';
import { consentCheck } from './ui.js';

const link = (kind) => html`<a href="#/${kind}" target="_blank" rel="noopener">${kind === 'termos' ? 'Termos de Uso' : 'Política de Privacidade'}<span class="sr"> (abre em outra aba)</span></a>`;
const documentsText = (kinds) => {
  if (kinds.length === 2) return html`Li e aceito os ${link('termos')} e declaro ciência da ${link('privacidade')}.`;
  return kinds[0] === 'termos' ? html`Li e aceito os ${link('termos')}.` : html`Declaro ciência da ${link('privacidade')}.`;
};
const docs = (kinds) => kinds.filter((k) => k in documents);

/** Uma caixa por finalidade, todas desmarcadas. */
export const consentFields = (kinds, { marketing = false } = {}) => html`<fieldset class="full consents"><legend class="legend">Sua autorização</legend>
  ${docs(kinds).length ? consentCheck('accept_documents', documentsText(docs(kinds)), true) : ''}
  ${kinds.includes('leitura') ? consentCheck('accept_leitura', consents.leitura.text, true) : ''}
  ${marketing ? consentCheck('accept_marketing', html`${consents.marketing.text} <span class="small">Opcional.</span>`, false) : ''}</fieldset>`;
/** Das caixas marcadas às versões aceitas. */
export const acceptedVersions = (kinds, d) => currentVersions([...(d.accept_documents ? docs(kinds) : []), ...(d.accept_leitura ? ['leitura'] : []), ...(d.accept_marketing ? ['marketing'] : [])]);
