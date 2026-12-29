// Contraste, documentos legais, licenças e ausência de rastreadores.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { inspectLegal } from '../../scripts/legal.mjs';
import { inventory, notices, report } from '../../scripts/licenses.mjs';
import { optionalServices } from '../../public/js/services/optional.js';

const root = new URL('../../', import.meta.url); const read = (p) => readFile(new URL(p, root), 'utf8');
const files = async (dir, ext) => (await readdir(new URL(dir, root), { recursive: true })).filter((f) => f.endsWith(ext) && !/vendor/.test(f)).map((f) => dir + f.replaceAll('\\', '/'));

test('contraste da paleta: 4,5:1 em textos, 3:1 em bordas e marcas', async () => {
  const css = await read('public/css/base.css'); const token = Object.fromEntries([...css.matchAll(/--([\w-]+): (#[0-9A-F]{6})/gi)].map((m) => [m[1], m[2]]));
  const light = (hex) => { const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const ratio = (a, b) => { const [x, y] = [light(a), light(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
  for (const bg of ['paper', 'surface', 'wash']) {
    for (const text of ['ink', 'ink-strong', 'alert']) assert.ok(ratio(token[text], token[bg]) >= 4.5, `${text} sobre ${bg}: ${ratio(token[text], token[bg]).toFixed(2)}`);
    for (const mark of ['field-line', 'sand-strong']) assert.ok(ratio(token[mark], token[bg]) >= 3, `${mark} sobre ${bg}: ${ratio(token[mark], token[bg]).toFixed(2)}`);
  }
  for (const bg of ['ink-strong', 'ink']) assert.ok(ratio(token.paper, token[bg]) >= 4.5);
});
test('documentos legais: texto, hash e registro no banco são a mesma versão', async () => {
  for (const d of await inspectLegal()) { assert.equal(d.declared, d.hash, `${d.kind}: texto mudou sem versão nova`); assert.ok(d.registered, `${d.kind} sem registro`); }
});
test('documentos avisam que são rascunho enquanto houver trecho por preencher', async () => {
  for (const d of await inspectLegal()) if (d.placeholders.length) assert.match(await read(`public/legal/${d.kind}-${d.version}.html`), /Rascunho/);
});
test('nenhum rastreador, impressão digital ou endereço de terceiros no código', async () => {
  assert.deepEqual(optionalServices, []);
  for (const f of [...await files('public/js/', '.js'), 'public/index.html', ...await files('public/css/', '.css')]) {
    const code = await read(f);
    assert.doesNotMatch(code, /googletagmanager|google-analytics|gtag\(|fbq\(|hotjar|clarity\.ms|sentry|mixpanel|segment\.|posthog|plausible\.io|fingerprint(js)?\(|sendBeacon|document\.cookie/i, f);
    assert.doesNotMatch(code, /(src|href|url\()\s*=?\s*["']?https?:/i, f);
  }
  assert.match(await read('public/index.html'), /script-src 'self';/);
});
test('nenhuma imagem sem alternativa no código', async () => {
  for (const f of await files('public/js/', '.js')) for (const [img] of (await read(f)).matchAll(/<img\b[^>]*>/g)) assert.match(img, /\balt=/, f);
});
test('licenças: tudo declarado, compatível com o uso, e avisos em dia', async () => {
  const items = await inventory(); assert.ok(items.length >= 14);
  assert.deepEqual(items.filter((i) => i.problem).map((i) => `${i.name}: ${i.problem}`), []);
  assert.equal(await read('docs/open-source-licenses.md'), report(items), 'rode npm run licenses');
  assert.equal(await read('public/vendor/LICENCAS.txt'), notices(items), 'rode npm run licenses');
  assert.ok(!notices(items).includes('\r'), 'fim de linha do Windows quebra o teste em uma cópia nova');
});
