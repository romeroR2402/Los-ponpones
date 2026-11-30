// QA: escanear el mismo producto varias veces en Entradas suma la cantidad (no repite el renglón).
const { chromium } = require('playwright'); const fs = require('fs'); const path = require('path');
const SB = fs.readFileSync(process.env.SUPABASE_JS); const RAIZ = path.join(__dirname, '..', '..'); const BASE = 'http://localhost:8081/mostrador/';
const SHOTS = process.env.SHOTS || path.join(__dirname, 'shots');
const log = []; const ok = (n, c, d = '') => log.push((c ? '✅ ' : '❌ ') + n + (d ? ' — ' + d : ''));
(async () => {
  fs.mkdirSync(SHOTS, { recursive: true });
  const b = await chromium.launch({ proxy: process.env.HTTPS_PROXY ? { server: process.env.HTTPS_PROXY, bypass: 'localhost,127.0.0.1' } : undefined });
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, locale: 'es-MX', timezoneId: 'America/Mexico_City' });
  await ctx.addInitScript(() => { try { localStorage.setItem('mostrador-sin-recorrido', '1') } catch (e) {} });
  await ctx.route('https://cdn.jsdelivr.net/**', r => r.fulfill({ body: SB, contentType: 'application/javascript' }));
  await ctx.route('http://localhost:8081/**', r => {
    let f = new URL(r.request().url()).pathname; if (f.endsWith('/')) f += 'index.html';
    const full = path.join(RAIZ, f); if (!fs.existsSync(full)) return r.fulfill({ status: 404, body: '' });
    r.fulfill({ body: fs.readFileSync(full), contentType: { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.png': 'image/png' }[path.extname(full)] || 'application/octet-stream' });
  });
  const p = await ctx.newPage(); global.P = p; p.on('pageerror', e => log.push('PAGEERROR ' + e.message));
  await p.goto(BASE); await p.click('#ver-demo'); await p.waitForSelector('.kpis', { timeout: 30000 });
  await p.goto(BASE + '#/entradas'); await p.waitForSelector('#e-esc');
  const cods = await p.evaluate(() => { const c = M.productos.find(x => x.maneja_caducidad && x.codigo), s = M.productos.find(x => !x.maneja_caducidad && x.codigo); return [c.codigo, s.codigo] });
  const pistola = async c => { await p.evaluate(() => document.activeElement && document.activeElement.blur()); await p.keyboard.type(c, { delay: 8 }); await p.keyboard.press('Enter'); await p.waitForTimeout(500) };
  for (const c of [cods[0], cods[0], cods[0], cods[1], cods[1]]) await pistola(c);
  const filas = await p.$$('#e-lineas [data-i]'); ok('5 escaneos de 2 productos = 2 renglones', filas.length === 2, String(filas.length));
  const cants = await p.$$eval('#e-lineas [data-k=cantidad]', l => l.map(x => x.value)); ok('Cantidades sumadas (3 y 2)', cants.join() === '3,2', cants.join());
  ok('El aviso dice cuántos llevas', /llevas/.test(await p.textContent('.toast').catch(() => '')));
  await p.click('#e-lineas [data-otra="0"]'); await p.waitForTimeout(200);
  const c2 = await p.$$eval('#e-lineas [data-k=cantidad]', l => l.map(x => x.value)); ok('«Otra fecha» separa un renglón para otra caducidad', c2.join() === '2,1,2', c2.join());
  await p.screenshot({ path: path.join(SHOTS, 'entrada-repetida.png') });
  await b.close(); console.log(log.join('\n'));
})().catch(e => { console.log(log.join('\n')); console.log('FALLO', e.message.split('\n')[0]); process.exit(1) });
