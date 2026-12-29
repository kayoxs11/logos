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
3. Em **Authentication → URL Configuration**, defina o Site URL e inclua nos Redirect URLs `http://localhost:5173/**` e `https://SEU-DOMINIO/**`.
4. Em **Authentication → Providers → Email**, use senha mínima de 8 caracteres e decida se exige confirmação de e-mail (recomendado).
5. Configure um SMTP próprio antes de abrir ao público; o envio padrão do Supabase tem limite baixo.
6. Copie `.env.example` para `.env` e preencha a URL e a chave **publishable**. Nunca use a chave secret/service_role: o projeto se recusa a iniciar com ela.
7. `npm run dev` abre em http://localhost:5173. `npm run build` gera `dist/`, que pode ir para qualquer hospedagem estática.

O bucket `images` e suas políticas são criados pelas migrations.

## Testes

```
npm test           # unidade + banco (regras, pontuação, RLS)
npm run test:e2e   # navegador; usa o Edge instalado. Para o Chrome: LOGOS_BROWSER=chrome
```

## Organização

| Pasta | Conteúdo |
|---|---|
| `supabase/migrations` | Tabelas, regras de negócio, pontuação, RLS |
| `public/js/services` | Única camada que fala com o Supabase |
| `public/js/pages`, `components`, `lib` | Telas, componentes reutilizáveis, utilitários puros |
| `public/css` | Identidade visual (variáveis em `base.css`) |
| `scripts` | Servidor local, build e cópia de `public/vendor` |
| `tests` | Unidade, banco e navegador |

O navegador não tem permissão de escrita em nenhuma tabela. Tudo passa por funções do banco que identificam a pessoa pelo token.

## Como a pontuação funciona

`private.evaluate_session` é uma função pura e determinística:

1. **Ritmo esperado.** Parte de uma referência (2,5 min por página) e migra para o ritmo da pessoa naquela edição, com média ponderada em escala logarítmica.
2. **Desvio.** Mede a distância entre o ritmo informado e o esperado. Ler devagar pesa metade. Ritmos abaixo de 0,4 min por página perdem nota rapidamente.
3. **Reincidência.** Três ou mais sessões em revisão em 14 dias reduzem a nota, só de sessões já fora do padrão.
4. **Nota de 0 a 100.** De 70 em diante, XP integral; de 30 a 69, parcial; abaixo de 30, "revisar dados", com XP mínimo ou zero e sem contar para metas, sequência e comunidade.
5. **XP.** 10 pela primeira sessão do dia (mínimo de 5 minutos) + 3 por página ainda não registrada nos últimos 3 dias, até 300 por dia.

Outras regras: leituras lançadas mais de 7 dias depois entram no histórico sem XP nem sequência; duas correções em até 7 dias recalculam por inteiro, e depois disso o XP pode cair, mas não subir.

Cada avaliação fica em `session_evaluations` com entradas, resultado e versão da configuração. O XP é um livro-razão (`user_xp_transactions`) que só recebe lançamentos de ajuste. Os parâmetros ficam em `private.scoring_config`: para mudar, desative a versão atual e insira outra. Um detector de anomalias futuro entra pelo parâmetro `p_external_factor`.

A avaliação mede consistência estatística. Não prova que alguém leu.

## Limites da versão 1.0

- A competição **entre** comunidades não existe; só rankings e desafios dentro de cada uma.
- Os rankings são calculados na hora. Para comunidades com milhares de pessoas, será preciso uma tabela agregada.
- Instalável como PWA básico (manifesto), mas sem funcionamento offline, push nem ícones PNG para iOS.
- Não há exclusão de conta nem exportação de dados pela interface, recomendadas pela LGPD antes de abrir ao público.
- Os totais da comunidade e desafios coletivos em grupos muito pequenos permitem deduzir a leitura individual.
