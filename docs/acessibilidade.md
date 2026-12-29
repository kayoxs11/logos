# Acessibilidade

Referência: WCAG 2.2, nível AA. **Isto não é certificação.** Regras automáticas encontram só parte das barreiras, e ainda não houve teste com leitor de tela nem com pessoas com deficiência.

## Contraste

Medido pela fórmula da WCAG. Mínimo de 4,5:1 para texto e 3:1 para bordas de campos e marcas com informação. Um teste recalcula tudo a partir do CSS.

| Cor | Antes | Agora | Menor contraste |
|---|---|---|---|
| Texto secundário | `#557568` (3,82) | `#4A675B` | 4,66 |
| Borda de campo | `#8A9C90` (2,37) | `#708276` | 3,06 |
| Marca areia com informação | `#B49A78` (2,19) | `#927650` | 3,2 |
| Texto principal `#173F35` | 9,55 sobre o papel | Sem mudança | |
| Alerta `#8A3A28` | 6,32 sobre o papel | Sem mudança | |

O areia original continua em enfeites, como a fita da marca, que não carregam informação sozinhos.

## O que foi encontrado e corrigido

| Problema | Correção |
|---|---|
| Contraste insuficiente em três cores | Tabela acima |
| Barras dos gráficos com até 6 px de largura e um Tab para cada uma, até 90 seguidos | Cada gráfico é um só controle: Tab entra, setas, Home e End percorrem os pontos |
| Tabela de cookies causava rolagem lateral no celular | Rola dentro do próprio quadro |
| Nome do botão do perfil não continha as iniciais visíveis | Nome ajustado |
| Duas regiões laterais sem nome na página de registro | Menu lateral nomeado |
| Ao abrir o site, o foco pulava o atalho "Ir para o conteúdo" | O foco só vai ao título ao trocar de página |
| Botões do aviso de cookies com alturas diferentes | Mesma altura e largura |

## O que é testado

`npm run test:e2e:a11y`, com o axe-core e o teclado:

- Todas as páginas, com e sem conta, em 375, 820, 1000 e 1440 px: regras A, AA e boas práticas, sem rolagem lateral.
- Cadastro completo só com o teclado, na ordem visual e com foco visível.
- Tab em início, perfil, comunidade e cookies, sem ficar preso.
- Diálogos: o foco fica dentro, Escape fecha e o foco volta ao botão.
- Menu do celular, notificações e gráficos pelo teclado.
- Movimento reduzido.

## Imagens

Fotos aparecem ao lado do nome, por isso são decorativas (`alt=""`). Quando a imagem está sozinha, ela recebe um nome. Ícones são ignorados pelo leitor de tela e acompanham texto ou nome de botão. Um teste recusa imagem sem `alt`.

## Conferir à mão

- [ ] NVDA com Edge ou Firefox e VoiceOver no iPhone: cadastro, registro, gráficos e avisos.
- [ ] Zoom de 200% e 400%.
- [ ] Alto contraste do Windows.
- [ ] Uso por pessoas com deficiência, antes da abertura ao público.
- [ ] Lei Brasileira de Inclusão (Lei 13.146/2015, art. 63): conferir a aplicação na revisão jurídica.
