// Confere os documentos legais: hash do texto em vigor, registro no banco e trechos por preencher.
//   npm run legal            confere
//   npm run legal -- --write grava os hashes em public/js/lib/legal.js (só antes de publicar a versão)
import { createHash } from 'node:crypto';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const root = new URL('../', import.meta.url);
export const sha256 = (value) => createHash('sha256').update(value).digest('hex');

export async function inspectLegal() {
  const { documents, consents } = await import('../public/js/lib/legal.js');
  const dir = new URL('supabase/migrations/', root);
  const sql = (await Promise.all((await readdir(dir)).map((n) => readFile(new URL(n, dir), 'utf8')))).join('\n');
  const out = [];
  for (const [kind, d] of Object.entries({ ...documents, ...consents })) {
    const text = d.text ?? await readFile(new URL(`public/legal/${kind}-${d.version}.html`, root), 'utf8');
    const hash = sha256(text);
    out.push({ kind, version: d.version, declared: d.sha256, hash,
      registered: sql.includes(`'${kind}', '${d.version}', '${hash}'`),
      placeholders: [...new Set(text.match(/\[[A-ZÀ-Ú0-9][^\]a-zà-ú]+\]/g) ?? [])] });
  }
  return out;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const found = await inspectLegal();
  if (process.argv.includes('--write')) {
    const file = new URL('public/js/lib/legal.js', root); let js = await readFile(file, 'utf8');
    for (const d of found) js = js.replace(d.declared, d.hash);
    await writeFile(file, js); console.log('Hashes gravados. Rode de novo para conferir.');
  } else {
    for (const d of found) {
      console.log(`${d.kind} ${d.version}: ${d.declared === d.hash ? 'hash confere' : 'HASH DIFERENTE do texto'}; ${d.registered ? 'registrado em migration' : 'SEM registro'}`);
      if (!d.registered) console.log(`  Migration nova: select private.publish_document('${d.kind}', '${d.version}', '${d.hash}', true);`);
      if (d.placeholders.length) console.log(`  Por preencher: ${d.placeholders.join(' ')}`);
    }
    if (found.some((d) => d.declared !== d.hash || !d.registered)) process.exitCode = 1;
  }
}
