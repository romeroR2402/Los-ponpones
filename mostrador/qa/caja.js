// QA de Caja y corte (en la tienda demo; al final la reinicia).
const { chromium } = require('playwright'); const fs = require('fs'); const path = require('path');
const SB = fs.readFileSync(process.env.SUPABASE_JS); const RAIZ = path.join(__dirname, '..', '..'); const BASE = 'http://localhost:8081/mostrador/';
const SHOTS = process.env.SHOTS || path.join(__dirname, 'shots');
const log = []; const ok = (n, c, d = '') => log.push((c ? '✅ ' : '❌ ') + n + (d ? ' — ' + d : ''));
const shot = (p, n) => p.screenshot({ path: path.join(SHOTS, n + '.png') });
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
  await p.click('#demo-reset'); await p.click('#cf-si'); await p.waitForSelector('.toast.ok >> text=Demo reiniciada', { timeout: 60000 });
  // Cerrar una caja que la demo traiga abierta, para empezar limpio
  await p.goto(BASE + '#/caja'); await p.waitForSelector('#cj-fa, #cj-corte', { timeout: 20000 });
  if (await p.$('#cj-corte')) { await p.click('#cj-corte'); await p.fill('#co-tot', '0'); await p.click('#co-ok'); await p.waitForSelector('.toast.ok >> text=Corte guardado'); await p.click('.sheet-x'); await p.waitForSelector('#cj-fa') }
  ok('Caja cerrada: pide con cuánto dinero empiezas', !!(await p.$('#cj-fa')));
  await shot(p, 'c1-abrir');
  await p.fill('#cj-fa [name=fondo]', '500'); await p.click('#cj-fa button'); await p.waitForSelector('#cj-corte', { timeout: 20000 });
  ok('Abrir caja con $500', (await p.textContent('.cj-cuadro')).includes('500.00'));
  // Gasto
  await p.click('[data-mov="gasto"]'); await p.fill('#cm-f [name=monto]', '40'); await p.click('#cm-s .chip >> nth=0');
  await p.click('#cm-f button.block'); await p.waitForSelector('.toast.ok >> text=anotado'); await p.waitForSelector('.list .li >> text=Garrafón de agua');
  // Retiro
  await p.click('[data-mov="retiro"]'); await p.fill('#cm-f [name=monto]', '100'); await p.click('#cm-f button.block'); await p.waitForSelector('.list .li >> text=Retiro del dueño >> nth=0').catch(() => {});
  await p.waitForTimeout(800);
  // Una venta en efectivo
  await p.goto(BASE + '#/vender'); await p.waitForSelector('.pos');
  await p.evaluate(async () => { const pr = M.productos.find(x => x.nombre === 'Coca-Cola 355 ml');
    const r = await M.sb.rpc('mos_vender', { p: { id: crypto.randomUUID(), negocio_id: M.negocio.id, pago: 'efectivo', recibido: 50, items: [{ producto_id: pr.id, nombre: pr.nombre, cantidad: 2, unidad: 'pza', precio: pr.precio, importe: pr.precio * 2 }] } }); if (r.error) throw r.error });
  await p.goto(BASE + '#/caja'); await p.waitForSelector('#cj-corte');
  const esperado = await p.evaluate(async () => { const k = (await M.sb.from('mos_cajas').select('id').eq('negocio_id', M.negocio.id).is('cerrada', null).single()).data; return (await M.sb.rpc('mos_caja_resumen', { c: k.id })).data });
  ok('Debe haber = fondo + efectivo − gastos − retiros (con una venta de $36)', Number(esperado.efectivo) === 36 && Number(esperado.esperado) === 500 + 36 - 40 - 100, JSON.stringify({ e: esperado.esperado, ef: esperado.efectivo, g: esperado.gastos, r: esperado.retiros }));
  await shot(p, 'c2-caja-abierta');
  // Corte con faltante usando el conteo de billetes
  await p.click('#cj-corte'); await p.waitForSelector('#co-tot');
  await p.click('.cj-den summary'); const meta = Number(esperado.esperado) - 20;
  const b500 = Math.floor(meta / 500), rest = meta - b500 * 500, b20 = Math.floor(rest / 20), m1 = Math.round(rest - b20 * 20);
  await p.fill('[data-d="500"]', String(b500)); await p.fill('[data-d="20"]', String(b20)); await p.fill('[data-d="1"]', String(m1));
  await p.waitForTimeout(150);
  ok('Contar billete por billete llena el total', Math.abs(Number(await p.inputValue('#co-tot')) - meta) < 0.01, await p.inputValue('#co-tot'));
  ok('Avisa que faltan $20', /Faltan \$20\.00/.test(await p.textContent('#co-dif')), await p.textContent('#co-dif'));
  await shot(p, 'c3-corte');
  await p.fill('#co-nota', 'Prueba QA'); await p.click('#co-ok'); await p.waitForSelector('.toast.ok >> text=Corte guardado');
  await p.waitForSelector('.sheet .cj-res'); ok('Corte guardado muestra "Faltó $20"', /Faltó \$20\.00/.test(await p.textContent('.sheet .cj-res')));
  ok('Botón para mandarlo por WhatsApp', !!(await p.$('.sheet a[href^="https://wa.me/"]')));
  await shot(p, 'c4-corte-guardado');
  await p.click('.sheet-x'); await p.waitForSelector('#cj-hist .li', { timeout: 15000 });
  ok('Queda en cortes anteriores', (await p.textContent('#cj-hist')).includes('Faltó'));
  // No se puede anotar en una caja cerrada
  const err = await p.evaluate(async () => { const k = (await M.sb.from('mos_cajas').select('id').eq('negocio_id', M.negocio.id).order('abierta', { ascending: false }).limit(1).single()).data; return (await M.sb.rpc('mos_caja_mov', { c: k.id, tipo: 'gasto', monto: 5, concepto: 'x' })).error });
  ok('Caja cerrada no acepta más gastos', !!err && /cerr/.test(err.message), err && err.message);
  // Inicio muestra estado de la caja
  await p.goto(BASE + '#/inicio'); await p.waitForSelector('#i-caja .cj-ini', { timeout: 15000 }); ok('Inicio avisa que la caja está cerrada', /cerrada/.test(await p.textContent('#i-caja')));
  // Escritorio
  await p.setViewportSize({ width: 1280, height: 800 }); await p.goto(BASE + '#/caja'); await p.waitForSelector('#cj-fa'); await p.fill('#cj-fa [name=fondo]', '300'); await p.click('#cj-fa button'); await p.waitForSelector('#cj-corte'); await p.waitForTimeout(400); await shot(p, 'c5-desk');
  await p.click('#demo-reset'); await p.click('#cf-si'); await p.waitForSelector('.toast.ok >> text=Demo reiniciada', { timeout: 60000 });
  await b.close(); console.log(log.join('\n'));
})().catch(async e => { try { await global.P.screenshot({ path: path.join(SHOTS, 'fallo.png') }) } catch (x) {} console.log(log.join('\n')); console.log('FALLO', e.message.split('\n')[0]); process.exit(1) });
