// Development only. Serve the public Pages layout under a project prefix in
// an isolated headless context. Never serve the checkout as a directory.
import {fileURLToPath} from 'node:url';
const root = new URL('../',import.meta.url);
export const site = 'http://pages.test/grid-riddles/';
export const desk = 'https://loopfunder.com/api/desk';
export const moduleURL = 'https://loopfunder.com/js/world-presence.js';

export async function openBrowser(driver, executablePath) {
  const {chromium} = await import(driver || 'playwright');
  return chromium.launch({headless:true,executablePath,
    args:['--single-process','--in-process-gpu','--disable-gpu']});
}

export async function publishedAsset(route) {
  const url = new URL(route.request().url());
  if (route.request().method() !== 'GET' || !url.href.startsWith(site)) return route.abort();
  const path = url.pathname.slice(new URL(site).pathname.length) || 'index.html';
  if (!/^(index\.html|LICENSE(?:-RIDDLES)?|NOTICE|(?:src|riddles|thumbs|shots)\/[a-zA-Z0-9_-]+\.(?:html|js|json|css|png|jpe?g|svg|webm))$/.test(path)) return route.abort();
  try {await route.fulfill({path:fileURLToPath(new URL(path,root))});}
  catch {await route.abort();}
}
