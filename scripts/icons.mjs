// Gera os ícones PNG da PWA a partir do SVG, com o navegador instalado. Provisórios até a arte final.
import { chromium } from 'playwright-core';
import { readFile } from 'node:fs/promises';

const dir = new URL('../public/icons/', import.meta.url);
const svg = await readFile(new URL('logos.svg', dir), 'utf8');
const browser = await chromium.launch({ channel: process.env.LOGOS_BROWSER ?? 'msedge' });
const page = await browser.newPage();
for (const [name, size, pad, square] of [['icon-180', 180, 0, true], ['icon-192', 192, 0], ['icon-512', 512, 0], ['maskable-512', 512, 0.1, true]]) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<style>body{margin:0;background:${square ? '#173F35' : 'transparent'}}svg{display:block;margin:${size * pad}px;width:${size * (1 - 2 * pad)}px}</style>${svg}`);
  await page.screenshot({ path: decodeURIComponent(new URL(`${name}.png`, dir).pathname.slice(process.platform === 'win32' ? 1 : 0)), omitBackground: true });
}
await browser.close();
