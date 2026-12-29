# LOGOS

Acompanhamento de leitura da Bíblia **física**, com metas, XP e comunidades. A pessoa lê no papel e registra páginas e tempo; o servidor avalia a consistência dos números e calcula os pontos.

## Experimentar agora, sem conta

Requer Node.js 20.12 ou mais novo.

```
npm install
npm run dev:local
```

Abra http://localhost:5174. Esse modo usa um Postgres embutido (PGlite) com as migrations reais e guarda os dados em `.local-db`. Ele não envia e-mails: o link de recuperação de senha aparece no terminal. **É só para desenvolvimento.**

## Conectar ao Supabase

1. Crie um projeto em supabase.com.
2. Aplique as migrations de `supabase/migrations`, na ordem. Pela CLI: `npx supabase login`, `npx supabase link --project-ref SEU_REF`, `npx supabase db push --remote`. Ou cole cada arquivo no SQL Editor.
3. Configure autenticação, e-mail e domínio como descrito em [docs/producao.md](docs/producao.md).
4. Copie `.env.example` para `.env` e preencha a URL e a chave **publishable**. Nunca use a chave secret/service_role: o projeto se recusa a iniciar com ela.
5. `npm run dev` abre em http://localhost:5173. `npm run build` gera `dist/`, que pode ir para qualquer hospedagem estática.

O bucket `images` e suas políticas são criados pelas migrations.

## Testes

```
npm test           # unidade + banco (regras, pontuação, RLS)
npm run bench      # desempenho com comunidades simuladas
npm run test:e2e   # navegador; usa o Edge instalado. Para o Chrome: LOGOS_BROWSER=chrome
npm run test:e2e:a11y  # só acessibilidade
npm run legal      # confere os documentos legais e lista o que falta preencher
npm run licenses   # refaz o inventário de licenças
```

## Organização

| Pasta | Conteúdo |
|---|---|
| `supabase/migrations` | Tabelas, regras de negócio, pontuação, RLS |
| `public/js/services` | Única camada que fala com o Supabase |
| `public/js/pages`, `components`, `lib` | Telas, componentes reutilizáveis, utilitários puros |
| `public/css` | Identidade visual (variáveis em `base.css`) |
| `public/legal` | Política de Privacidade e Termos de Uso, um arquivo por versão |
| `scripts` | Servidor local, build, documentos legais, licenças e cópia de `public/vendor` |
| `tests` | Unidade, banco e navegador |

O navegador não tem permissão de escrita em nenhuma tabela. Tudo passa por funções do banco que identificam a pessoa pelo token.

## Como a pontuação funciona

`private.evaluate_session` é uma função pura e determinística:

1. **Ritmo esperado.** Parte de uma referência e migra, sessão a sessão, para o ritmo da pessoa naquela edição.
2. **Começo tolerante.** As primeiras sessões têm margem maior, porque ainda não há histórico para comparar.
3. **Desvio.** Compara o ritmo informado com o esperado. Ler devagar pesa menos do que ler rápido demais.
4. **Hábito.** Duração incomum, muitas sessões no mesmo dia e revisões recentes só reforçam um desvio de ritmo; sozinhas, não tiram XP.
5. **Resultado.** A nota de plausibilidade define o multiplicador: XP integral, parcial ou "conferir dados".
6. **XP.** Um valor pela primeira sessão do dia e um por página nova, com teto diário.

Cada avaliação fica em `session_evaluations` com entradas, nota, códigos de motivo e versão da configuração. A tabela não é legível pelo aplicativo, que mostra só a explicação em português. O XP é um livro-razão (`user_xp_transactions`) com chave de idempotência, que só recebe lançamentos de ajuste. Correções são reavaliadas no servidor; dias depois, o XP pode cair, mas não subir.

Os parâmetros ficam em `private.scoring_config`: para mudar, use `private.set_scoring` ([como](docs/producao.md)). Os valores iniciais estão nas migrations; em produção, ajuste-os direto no banco. Um detector de anomalias futuro entra pelo parâmetro `p_external_factor`.

A avaliação mede consistência estatística. Não prova que alguém leu.

## Moderação

Denúncias chegam à tabela `reports` e o histórico de alterações à `audit_logs`. Não há tela para isso: consulte pelo painel do Supabase.

## Privacidade

Contas novas não mostram o progresso a ninguém. O cadastro pede aceite dos termos e uma autorização separada para os registros de leitura; novidades por e-mail são opcionais. No perfil, a pessoa vê o que está guardado, baixa, corrige, retira autorizações e exclui a conta. Não há rastreadores nem cookies opcionais.

- [Privacidade](docs/privacidade.md): inventário, terceiros, solicitações, lista jurídica e situação de cada item
- [Retenção de dados](docs/retencao-de-dados.md)
- [Termos e versões](docs/termos.md)
- [Acessibilidade](docs/acessibilidade.md)
- [Licenças de código aberto](docs/open-source-licenses.md)

## Quando algo falha

Cada página carrega suas partes em separado (`part`, em `components/ui.js`): uma consulta que falha mostra o erro e "Tentar novamente" só naquele quadro. `lib/errors.js` traduz códigos técnicos em mensagens. Em `localhost`, a tela e o console mostram a operação e o erro completo; em outros endereços, o console recebe só a operação e o código.

## Atualizar da versão 1.0

As migrations `20261230*` e `20261231*` preservam os dados e devem ser aplicadas **antes** de publicar a interface nova. Backup, conferência e recuperação: [docs/producao.md](docs/producao.md).

## Limites da versão 2.3

- **Ainda não deve ser aberto ao público.** A política e os termos são rascunhos com trechos por preencher, e faltam as regras para menores e a [revisão jurídica](docs/privacidade.md).
- Solicitações de privacidade são respondidas pelo SQL Editor, sem aviso automático. A limpeza de dados antigos precisa ser agendada.
- A proteção da troca de senha depende de uma opção no painel do Supabase ([passo 3](docs/producao.md)).
- Denúncias não geram aviso: é preciso consultar a tabela `reports`.
- Instalável como PWA, com ícones provisórios (`npm run icons`), sem funcionamento offline nem push. Lembretes de meta só aparecem quando a pessoa abre o LOGOS.
- A competição **entre** comunidades não existe; só rankings e desafios dentro de cada uma.
- O ranking mostra as 100 primeiras pessoas e a própria. A página da comunidade traz a lista completa de pessoas: com milhares de membros, será preciso paginar.
- Totais e desafios coletivos em grupos muito pequenos permitem deduzir a leitura individual.
