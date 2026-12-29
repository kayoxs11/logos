// Inventário de licenças a partir do package-lock e dos arquivos instalados.
//   npm run licenses   reescreve docs/open-source-licenses.md e public/vendor/LICENCAS.txt
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const root = new URL('../', import.meta.url);
// licenças permitidas conforme o uso: o que vai para o navegador é redistribuído; o resto só roda no desenvolvimento
const shippable = ['MIT', '0BSD', 'OFL-1.1', 'Apache-2.0', 'BSD-2-Clause', 'BSD-3-Clause', 'ISC'];
const tools = [...shippable, 'MPL-2.0'];
const roots = ['@supabase/supabase-js', '@fontsource-variable/literata', '@fontsource-variable/instrument-sans'];

export async function inventory() {
  const { packages } = JSON.parse(await readFile(new URL('package-lock.json', root), 'utf8'));
  const shipped = new Set(); const visit = (name) => { if (shipped.has(name)) return; shipped.add(name); Object.keys(packages[`node_modules/${name}`].dependencies ?? {}).forEach(visit); };
  roots.forEach(visit);
  return Promise.all(Object.entries(packages).filter(([k]) => k).map(async ([path, p]) => {
    const name = path.replace(/^.*node_modules\//, ''); const dir = new URL(`${path}/`, root);
    const files = await readdir(dir).catch(() => []);
    const file = files.find((f) => /^licen[cs]e(\.(md|txt))?$/i.test(f)) ?? files.find((f) => /^copyright/i.test(f));
    const meta = files.length ? JSON.parse(await readFile(new URL('package.json', dir), 'utf8')) : {};
    const ships = shipped.has(name); const license = p.license ?? null;
    return { name, version: p.version, license, ships, source: (meta.repository?.url ?? meta.repository ?? p.resolved ?? '').replace(/^git\+/, '').replace(/\.git$/, ''),
      // o Git guarda tudo com LF: sem isto, uma cópia nova do repositório difere do arquivo gerado
      text: file ? (await readFile(new URL(file, dir), 'utf8')).replace(/\r\n?/g, '\n').trim() : null,
      problem: !license ? 'sem licença declarada' : !(ships ? shippable : tools).includes(license) ? `licença a avaliar: ${license}` : !file ? 'sem o texto da licença' : null };
  }));
}

const notes = {
  MIT: ['Manter o aviso de copyright e o texto da licença', 'Nenhuma conhecida'],
  '0BSD': ['Nenhuma; aviso mantido por cortesia', 'Nenhuma conhecida'],
  'Apache-2.0': ['Se redistribuir: licença e avisos', 'Não autoriza o uso de marcas'],
  'OFL-1.1': ['Distribuir a licença junto da fonte', 'A fonte não pode ser vendida sozinha; versões modificadas não podem usar nomes reservados'],
  'MPL-2.0': ['Só ao redistribuir: abrir os arquivos modificados', 'Usada só em testes; não vai para o navegador'],
};
export function notices(items) {
  return `LICENÇAS DE TERCEIROS\n\nO LOGOS distribui os componentes abaixo. Os textos são os originais de cada projeto.\n${items.filter((i) => i.ships).map((i) => `\n${'='.repeat(72)}\n${i.name} ${i.version} (${i.license})\n${i.source}\n${'='.repeat(72)}\n\n${i.text}\n`).join('')}`;
}
export function report(items) {
  const row = (i) => `| ${i.name} | ${i.version} | ${i.license ?? '—'} | ${i.source} | ${notes[i.license]?.[0] ?? 'Avaliar'} | ${notes[i.license]?.[1] ?? 'Avaliar'} |`;
  const table = (list) => `| Pacote | Versão | Licença | Origem | Atribuição exigida | Restrições |\n|---|---|---|---|---|---|\n${list.map(row).join('\n')}`;
  const problems = items.filter((i) => i.problem);
  return `# Licenças de código aberto

Gerado por \`npm run licenses\` a partir do \`package-lock.json\`. Não edite à mão. É um inventário técnico, não um parecer sobre conformidade.

## Distribuídos no site

Vão para \`public/vendor\`. Os textos completos estão em \`public/vendor/LICENCAS.txt\`, com link no rodapé do LOGOS.

${table(items.filter((i) => i.ships))}

## Só no desenvolvimento e nos testes

Não são distribuídos com o LOGOS.

${table(items.filter((i) => !i.ships))}

## Pacotes com pendência

${problems.length ? problems.map((i) => `- **${i.name}**: ${i.problem}`).join('\n') : 'Nenhum: todos declaram licença conhecida e trazem o texto.'}

## O que não vem do npm

| Item | Situação |
|---|---|
| Ícones do aplicativo e da interface | Desenhados para o LOGOS (\`scripts/icons.mjs\` e SVG no próprio código) |
| Fontes Literata e Instrument Sans | OFL-1.1, copiadas dos pacotes acima e servidas pelo próprio site |
| Nomes das traduções da Bíblia | Só os nomes, para identificar a edição. Podem ser marcas dos titulares. Nenhum texto bíblico é distribuído |
| Imagens enviadas por usuários | Pertencem a quem enviou (Termos de Uso, item 17) |
| Skills em \`.agents\` e \`.claude/skills\` | Ferramentas de desenvolvimento de terceiros, fora do Git e da distribuição |

## Para revisar

- [ ] O repositório do LOGOS **não tem licença própria**. Sem um arquivo \`LICENSE\`, ninguém recebe autorização para copiar ou modificar o código. Se a intenção é abrir o código, escolha uma licença; se não é, declare isso no README.
- [ ] Confirmar o uso dos nomes das traduções com os titulares, se houver divulgação comercial.
`;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const items = await inventory();
  await writeFile(new URL('docs/open-source-licenses.md', root), report(items));
  await writeFile(new URL('public/vendor/LICENCAS.txt', root), notices(items));
  const problems = items.filter((i) => i.problem);
  console.log(`${items.length} pacotes; ${items.filter((i) => i.ships).length} distribuídos; ${problems.length} com pendência.`);
  problems.forEach((i) => console.log(`- ${i.name}: ${i.problem}`));
}
