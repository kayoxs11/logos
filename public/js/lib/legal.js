// Versões em vigor. Cada uma está registrada, com o mesmo hash, em private.legal_documents.
// Nunca altere um arquivo publicado: crie outra versão (docs/termos.md).
export const documents = {
  termos: { title: 'Termos de Uso', version: '0.1', date: '2026-12-29', sha256: '88bbffef8af251a101b9d66253a55c951721628a46e125597a93c96a26bbd93c' },
  privacidade: { title: 'Política de Privacidade', version: '0.1', date: '2026-12-29', sha256: 'f82795825f5a37d8115a6f2e4da0ae051ec117796068b5bde5f841b72b2a4321' },
};
export const history = { termos: ['0.1'], privacidade: ['0.1'] };
export const consents = {
  leitura: { version: '0.1', sha256: '49757bd4ab966e927e6f39ae7904b25a6b5d8138f97bb16c3a83e655cad589ea',
    text: 'Autorizo o LOGOS a tratar meus registros de leitura da Bíblia e minha participação em comunidades, que podem revelar minha convicção religiosa, para acompanhar meu progresso e mostrá-lo a quem eu escolher.' },
  marketing: { version: '0.1', sha256: 'ad77960fc3e9072a19d041531de46991185bd14c9186bc0dea09599ec841d184',
    text: 'Quero receber novidades, atualizações e comunicações promocionais do LOGOS por e-mail.' },
};
export const currentVersions = (kinds) => Object.fromEntries(kinds.map((k) => [k, (documents[k] ?? consents[k]).version]));
