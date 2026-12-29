# Licenças de código aberto

Gerado por `npm run licenses` a partir do `package-lock.json`. Não edite à mão. É um inventário técnico, não um parecer sobre conformidade.

## Distribuídos no site

Vão para `public/vendor`. Os textos completos estão em `public/vendor/LICENCAS.txt`, com link no rodapé do LOGOS.

| Pacote | Versão | Licença | Origem | Atribuição exigida | Restrições |
|---|---|---|---|---|---|
| @fontsource-variable/instrument-sans | 6.0.0 | OFL-1.1 | https://github.com/fontsource/font-files | Distribuir a licença junto da fonte | A fonte não pode ser vendida sozinha; versões modificadas não podem usar nomes reservados |
| @fontsource-variable/literata | 6.0.2 | OFL-1.1 | https://github.com/fontsource/font-files | Distribuir a licença junto da fonte | A fonte não pode ser vendida sozinha; versões modificadas não podem usar nomes reservados |
| @supabase/auth-js | 2.121.0 | MIT | https://github.com/supabase/supabase-js | Manter o aviso de copyright e o texto da licença | Nenhuma conhecida |
| @supabase/functions-js | 2.121.0 | MIT | https://github.com/supabase/supabase-js | Manter o aviso de copyright e o texto da licença | Nenhuma conhecida |
| @supabase/phoenix | 0.4.5 | MIT | git://github.com/supabase/phoenix | Manter o aviso de copyright e o texto da licença | Nenhuma conhecida |
| @supabase/postgrest-js | 2.121.0 | MIT | https://github.com/supabase/supabase-js | Manter o aviso de copyright e o texto da licença | Nenhuma conhecida |
| @supabase/realtime-js | 2.121.0 | MIT | https://github.com/supabase/supabase-js | Manter o aviso de copyright e o texto da licença | Nenhuma conhecida |
| @supabase/storage-js | 2.121.0 | MIT | https://github.com/supabase/supabase-js | Manter o aviso de copyright e o texto da licença | Nenhuma conhecida |
| @supabase/supabase-js | 2.121.0 | MIT | https://github.com/supabase/supabase-js | Manter o aviso de copyright e o texto da licença | Nenhuma conhecida |
| iceberg-js | 0.8.1 | MIT | https://github.com/supabase/iceberg-js | Manter o aviso de copyright e o texto da licença | Nenhuma conhecida |
| tslib | 2.8.1 | 0BSD | https://github.com/Microsoft/tslib | Nenhuma; aviso mantido por cortesia | Nenhuma conhecida |

## Só no desenvolvimento e nos testes

Não são distribuídos com o LOGOS.

| Pacote | Versão | Licença | Origem | Atribuição exigida | Restrições |
|---|---|---|---|---|---|
| @electric-sql/pglite | 0.6.4 | Apache-2.0 | https://github.com/electric-sql/pglite | Se redistribuir: licença e avisos | Não autoriza o uso de marcas |
| axe-core | 4.14.1 | MPL-2.0 | https://github.com/dequelabs/axe-core | Só ao redistribuir: abrir os arquivos modificados | Usada só em testes; não vai para o navegador |
| playwright-core | 1.66.1 | Apache-2.0 | https://github.com/microsoft/playwright | Se redistribuir: licença e avisos | Não autoriza o uso de marcas |

## Pacotes com pendência

Nenhum: todos declaram licença conhecida e trazem o texto.

## O que não vem do npm

| Item | Situação |
|---|---|
| Ícones do aplicativo e da interface | Desenhados para o LOGOS (`scripts/icons.mjs` e SVG no próprio código) |
| Fontes Literata e Instrument Sans | OFL-1.1, copiadas dos pacotes acima e servidas pelo próprio site |
| Nomes das traduções da Bíblia | Só os nomes, para identificar a edição. Podem ser marcas dos titulares. Nenhum texto bíblico é distribuído |
| Imagens enviadas por usuários | Pertencem a quem enviou (Termos de Uso, item 17) |
| Skills em `.agents` e `.claude/skills` | Ferramentas de desenvolvimento de terceiros, fora do Git e da distribuição |

## Para revisar

- [ ] O repositório do LOGOS **não tem licença própria**. Sem um arquivo `LICENSE`, ninguém recebe autorização para copiar ou modificar o código. Se a intenção é abrir o código, escolha uma licença; se não é, declare isso no README.
- [ ] Confirmar o uso dos nomes das traduções com os titulares, se houver divulgação comercial.
