# Colocar o LOGOS em produção

Passos manuais, na ordem. Nenhum deles é feito por script do projeto.

**Situação em 01/01/2027:** as 20 migrations estão aplicadas no projeto de produção, e a interface está publicada em `https://logos-ten-blue.vercel.app`, para um período de testes. Os passos 1 a 3 já foram feitos e ficam aqui para outra instalação ou para migrations futuras. Faltam o SMTP (passo 4) e os documentos revisados.

**Hospedagem (Vercel, projeto `logos`):** Build Command `npm run build`, Output Directory `dist`, branch de produção `logos-v2`. Cada push nesse branch publica uma versão nova. As variáveis do passo 5 existem só no ambiente Production; sem elas o build de Preview falha de propósito, para que nenhuma prévia use o banco de produção.

## 1. Antes das migrations

1. **Faça um backup.** Projetos no plano gratuito não têm backup automático para restaurar. Com o Docker aberto:
   ```
   npx supabase db dump --remote -f backup-esquema.sql
   npx supabase db dump --remote --data-only --use-copy -s public,private,auth -f backup-dados.sql
   ```
   Os arquivos contêm dados pessoais: guarde fora do repositório e apague quando não precisar mais. As imagens do Storage não entram no backup.
2. **Registre o estado atual** (só leitura):
   ```
   npx supabase db query --remote --read-only -f supabase/checks/estado.sql
   ```
3. **Confira o que será aplicado:** `npx supabase db push --remote --dry-run` deve listar só as que faltam. Para sair da 1.0, são doze, nesta ordem:

   | Migration | Conteúdo |
   |---|---|
   | `20261230000100_v2_schema` | Tabelas e colunas da 2.0 |
   | `20261230000200_v2_scoring` | Motor de validação 2.0 |
   | `20261230000300_v2_rpc` | Funções do aplicativo |
   | `20261230000400_v2_security` | Permissões e RLS |
   | `20261231000100_social_privacy` | Bloqueio no servidor e ranking |
   | `20261231000200_account_deletion` | Exclusão de conta |
   | `20261231000300_scoring_protection` | Proteção da pontuação |
   | `20261231000400_session_security` | Sessões revogadas e senha recente |
   | `20261231000500_community_access` | Entrada em comunidades e totais |
   | `20261231000600_data_export` | Cópia dos próprios dados |
   | `20261231000700_consent_records` | Aceites, autorizações e padrões privados |
   | `20261231000800_data_rights` | Solicitações, resumo dos dados e retenção |

4. **Publique os documentos revisados.** As migrations registram os rascunhos 0.1. Antes de abrir ao público, preencha e revise os textos e crie a versão 1.0 ([termos.md](termos.md)).

## 2. Migrations

```
npx supabase db push --remote
```

Rode `estado.sql` de novo. Os valores devem ser iguais aos de antes, com `tabelas_sem_rls` e `escrita_do_cliente` em 0. Publique a interface 2.3 logo em seguida. As contas existentes verão a tela de aceite no próximo acesso; até publicar a interface nova, a antiga não consegue registrar leituras. Não publique antes das migrations: com o banco 1.0 as páginas abrem, mas incompletas e com um aviso no topo. `npm run dev` e `npm run build` avisam no terminal quando faltam migrations.

### Se algo der errado

- **Uma migration falhou:** não publique a interface. Veja com `npx supabase migration list --remote` quais ficaram registradas e corrija a que falhou antes de continuar.
- **Problema depois de aplicar:** prefira uma nova migration corretiva. Não há script de reversão, porque desfazer apagaria os dados novos (editora, bloqueios, denúncias, identificadores).
- **Perda de dados:** restaure o backup em um projeto novo e aponte o `.env` para ele.

As migrations não apagam linhas. Elas preenchem colunas novas (identificador da comunidade, papel de responsável, chave de idempotência, autoria de avisos).

## 3. Authentication

| Onde | Valor |
|---|---|
| URL Configuration → Site URL | `https://SEU-DOMINIO` |
| URL Configuration → Redirect URLs | `https://SEU-DOMINIO/**` e, para desenvolvimento, `http://localhost:5173/**` |
| Providers → Email → Confirm email | Ligado |
| Providers → Email → Minimum password length | 8 |
| Providers → Email → Secure email change | Ligado |
| Providers → Email → **Require current password when updating** | **Ligado. Obrigatório** |
| Sessions → Detect and revoke potentially compromised refresh tokens | Ligado (padrão) |
| Sessions → Refresh token reuse interval | 10 segundos (padrão) |
| JWT expiry | 3600 segundos (padrão) |
| Sessions → Time-box e inactivity timeout | Opcional, conforme o plano |
| Attack Protection → Leaked password protection | Ligado, se o plano permitir |
| Audit Logs → Write audit logs to the database | **Desligado.** Ligado, o Supabase guarda nome, e-mail e IP em `auth.audit_log_entries` mesmo depois da exclusão da conta |

Os nomes das opções podem variar um pouco no painel. Para conferir a auditoria: `select count(*) from auth.audit_log_entries;` deve dar 0.

**Por que a senha atual é obrigatória:** a troca de senha vai direto ao Supabase Auth, sem passar pelo banco do LOGOS. Só essa opção impede que alguém com uma sessão copiada troque a senha por fora da tela. O link de recuperação continua funcionando, porque prova o acesso ao e-mail.

O aplicativo volta do e-mail para `/?fluxo=confirmacao` e `/?fluxo=recuperacao`. Os dois precisam caber nos Redirect URLs. Use o domínio exato, nunca `https://**`.

`supabase/config.jsonc` descreve o ambiente local. **Não rode `supabase config push` com ele**: trocaria o Site URL de produção por `localhost`. Para mudar produção pelo CLI, use `--workdir` com um arquivo separado que declare só os campos desejados e confira antes com `supabase config diff`.

## 4. SMTP

O envio padrão do Supabase serve só para testes. Em Authentication → Emails → SMTP Settings, configure um provedor com domínio verificado (SPF, DKIM e DMARC). Depois teste com uma conta real: cadastro, confirmação, recuperação de senha e troca de e-mail.

## 5. Variáveis de ambiente

| Variável | Conteúdo |
|---|---|
| `SUPABASE_URL` | URL do projeto |
| `SUPABASE_PUBLISHABLE_KEY` | Chave publishable |

| `LOGOS_PRIVACY_CONTACT` | E-mail de contato de privacidade, exibido na página de solicitações |

Todas são públicas por natureza e vão para `config.js`. A chave secret/service_role e a senha do banco **nunca** entram no projeto nem na hospedagem; o build recusa a chave secreta.

## 6. Storage

O bucket `images` é criado pela migration 1.0: até 2 MB, só JPEG, PNG e WebP, gravação e exclusão apenas na própria pasta. A **leitura é pública** para quem tem o endereço, que é aleatório. Uma imagem apagada pode continuar por um tempo no cache da rede de distribuição.

## 7. Parâmetros da validação

Ficam em `private.scoring_config`, fora do alcance do aplicativo. Os valores iniciais estão nas migrations e, portanto, no repositório. Para que os valores em uso não sejam os publicados, ajuste pelo SQL Editor:

```sql
select private.set_scoring('{"nome_do_parametro": 0}', 'motivo');
```

A função recusa nomes desconhecidos e valores que quebrariam o cálculo, e cria uma versão nova. Versões antigas não podem ser alteradas, então cada avaliação continua reproduzível. Não registre os valores escolhidos no repositório.

## 8. Conferência final, com uma conta de teste

1. Cadastro, confirmação por e-mail, login e recuperação de senha.
2. Registrar, corrigir e excluir uma leitura; trocar a foto.
3. Uma segunda conta: amizade, comunidade, bloqueio.
4. Entrar em dois navegadores e trocar a senha em um: o outro deve pedir login na próxima ação.
5. Confirmar que a senha atual é mesmo exigida. No console do navegador, com a sessão aberta, `const { client } = await import('/js/services/client.js'); await client.auth.updateUser({ password: 'outra-senha-1' })` precisa devolver erro.
6. Baixar os dados e **excluir uma conta de teste** cuja senha não tenha sido trocada nas últimas 24 horas. O servidor exige um token com senha digitada há menos de 2 minutos; isso foi testado com um emulador e precisa ser visto uma vez no Supabase real.
7. Tentar entrar por código em uma comunidade cujo responsável bloqueou a conta: deve responder que o código não existe.
8. Em Advisors → Security, não deve haver erros. Avisos sobre funções `SECURITY DEFINER` são esperados: é por elas que o aplicativo grava.

9. Criar uma conta com as autorizações e conferir em Perfil → Privacidade e dados o histórico com a versão certa. Autorizar e retirar as novidades.
10. Enviar uma solicitação, respondê-la pelo SQL Editor e ver o aviso ([como](privacidade.md)).

## 9. Retenção

A limpeza **não é agendada pelas migrations**. Depois de aprovar os [prazos](retencao-de-dados.md), rode uma vez à mão e confira o resultado:

```sql
select private.run_retention();
```

Para agendar todos os dias às 4h17 (UTC), ative a extensão `pg_cron` em Database → Extensions e rode:

```sql
select cron.schedule('logos-retencao', '17 4 * * *', 'select private.run_retention()');
```

A limpeza apaga dados de forma definitiva: faça um backup antes da primeira vez.

## 10. E-mails de divulgação

O LOGOS guarda a autorização, mas **não envia** novidades. Se isso começar:

- A lista vem só de `select * from private.marketing_recipients();`, consultada **a cada envio**. Ela traz quem autorizou e confirmou o e-mail.
- Todo e-mail precisa do link `https://SEU-DOMINIO/#/descadastrar/CODIGO`, com o código da lista. A página pede um clique e não exige login.
- Provedores grandes exigem também o descadastro em um clique no cabeçalho (RFC 8058), que precisa de um endereço que aceite POST. Isso não existe ainda.
- Confirmação de conta e recuperação de senha não dependem dessa autorização.
- Não segmente por hábitos de leitura, tradução ou comunidade.

## 11. Rotina de quem opera

| Quando | O quê |
|---|---|
| Duas vezes por semana | Solicitações de privacidade (`supabase/checks/solicitacoes.sql`) e denúncias (tabela `reports`). Não há aviso automático |
| Todo mês | Resultado da retenção em `audit_logs` (`retention.run`) e quem tem acesso ao painel |
| A cada atualização de pacotes | `npm run licenses` e `npm test` |

## 12. Manutenção

- **Totais das comunidades:** se algum dia divergirem, `select private.rebuild_reading_totals();` no SQL Editor refaz tudo. A função bloqueia novos registros enquanto roda.
- **Desempenho:** `npm run bench` mede a página da comunidade e o ranking com dados simulados.
