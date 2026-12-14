// Empaqueta la app web (dist-demo) con los datos capturados para abrirla dentro de Claude, sin servidor:
// las lecturas salen de los datos de demostración y los cambios no se guardan (se avisa en pantalla).
import { cpSync, readFileSync, writeFileSync, readdirSync, rmSync, mkdirSync } from 'node:fs';
const [origen = 'dist-demo', datos = '/tmp/demo-datos.json', salida = '/tmp/artefacto-demo'] = process.argv.slice(2);
rmSync(salida, { recursive: true, force: true });
cpSync(origen, salida, { recursive: true });
rmSync(`${salida}/metadata.json`, { force: true });
rmSync(`${salida}/assets`, { recursive: true, force: true });
// El visor reserva los nombres que empiezan por "_": los scripts pasan a js/ con nombres simples.
const dirOrig = `${origen}/_expo/static/js/web`;
const nombre = (f) => f.replace(/^_+/, '').replace(/[\[\]]/g, '');
const nombres = readdirSync(dirOrig);
rmSync(`${salida}/_expo`, { recursive: true, force: true });
mkdirSync(`${salida}/js`);
for (const f of nombres) {
  const p = `${salida}/js/${nombre(f)}`;
  // Las imágenes de la navegación van incrustadas (data:), porque el visor solo acepta imágenes así.
  let js = readFileSync(`${dirOrig}/${f}`, 'utf8');
  for (const g of nombres) js = js.replaceAll(`"/_expo/static/js/web/${g}"`, `(window.__BASE__||"/")+"js/${nombre(g)}"`);
  js = js
    .replace(/uri:"\/(assets\/[^"]+\.png)"/g, (_, r) => { try { return `uri:"data:image/png;base64,${readFileSync(`${origen}/${r}`).toString('base64')}"`; } catch { return `uri:"/${r}"`; } });
  writeFileSync(p, js);
}
cpSync(datos, `${salida}/demo.json`);
let html = readFileSync(`${salida}/index.html`, 'utf8');
const scripts = [...html.matchAll(/<script src="\/_expo\/static\/js\/web\/([^"]+)" defer><\/script>/g)].map((m) => `js/${nombre(m[1])}`);
html = html.replace(/<script src="\/[^"]+" defer><\/script>/g, '').replace('<link rel="icon" href="/favicon.ico"/>', '');
html = html.replace(/<title>[^<]*<\/title>/, '<title>Aplicación Ganadera (demostración)</title><meta name="claude:search" content="Versión de demostración de una aplicación de gestión ganadera bovina para cría y ceba en Colombia. Se recorren fincas, animales, lotes, potreros, sanidad, reproducción, costos, ingresos, inventario, tablero, alertas e informes con datos ficticios. Los cambios no se guardan.">');
const arranque = `<div id="aviso-demo" style="position:fixed;left:0;right:0;bottom:0;z-index:99999;background:#1f4d2b;color:#fff;font:13px/1.4 system-ui,sans-serif;padding:6px 12px;text-align:center">Demostración con datos ficticios: puede recorrer todo; los cambios no se guardan.</div>
<script>
{
  const BASE = new URL('.', location.href).href; window.__BASE__ = BASE;
  const memoria = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), clear: () => m.clear(), key: (i) => [...m.keys()][i] ?? null, get length() { return m.size; } }; };
  for (const n of ['localStorage', 'sessionStorage']) { try { window[n].setItem('__p', '1'); window[n].removeItem('__p'); } catch { try { Object.defineProperty(window, n, { value: memoria(), configurable: true }); } catch {} } }
  const MENSAJE = 'Versión de demostración: puede recorrer todo, pero los cambios no se guardan. Para registrar de verdad se necesita la app instalada con su servidor.';
  const PREFIJO = 'https://demo.invalid/api/v1';
  const responder = (estado, cuerpo) => new Response(cuerpo === undefined ? null : JSON.stringify(cuerpo), { status: estado, headers: { 'content-type': 'application/json' } });
  const original = window.fetch.bind(window);
  const listo = original(BASE + 'demo.json').then((r) => r.json());
  window.fetch = async (entrada, opciones = {}) => {
    const url = typeof entrada === 'string' ? entrada : entrada.url;
    if (!url.startsWith(PREFIJO)) return original(entrada, opciones);
    const { datos, usuario } = await listo;
    const u = new URL(url); const ruta = u.pathname.replace('/api/v1', ''); const metodo = (opciones.method || 'GET').toUpperCase();
    if (metodo === 'GET') {
      const exacta = datos[ruta + u.search];
      if (exacta !== undefined) return responder(200, exacta);
      const misma = Object.keys(datos).find((k) => k.split('?')[0] === ruta);
      if (misma) return responder(200, datos[misma]);
      return responder(404, { error: 'no_encontrado', mensaje: 'Esta consulta no tiene datos en la demostración.' });
    }
    if (ruta === '/auth/login' || ruta === '/auth/refresh' || ruta === '/auth/registro') return responder(200, { accessToken: 'demo', refreshToken: 'demo', usuarioId: usuario.id });
    if (ruta === '/auth/logout') return responder(200, {});
    if (ruta === '/sync/estado') return responder(200, []);
    if (ruta === '/sync/push') { const c = JSON.parse(opciones.body || '{}'); return responder(200, { resultados: (c.operaciones || []).map((o) => ({ operationId: o.operationId, estado: 'rechazada', codigo: 'demo', mensaje: MENSAJE })) }); }
    return responder(403, { error: 'demo', mensaje: MENSAJE });
  };
  listo.then(({ usuario }) => {
    try { if (!sessionStorage.getItem('ganadera.tokens')) sessionStorage.setItem('ganadera.tokens', JSON.stringify({ accessToken: 'demo', refreshToken: 'demo', usuarioId: usuario.id })); } catch {}
    try { history.replaceState(null, '', '/'); } catch {}
    for (const s of ${JSON.stringify(scripts)}) { const e = document.createElement('script'); e.src = BASE + s; e.async = false; document.body.appendChild(e); }
  }).catch((e) => { document.getElementById('aviso-demo').textContent = 'No se pudieron cargar los datos de la demostración: ' + e.message; });
}
</script>`;
html = html.replace('</body>', `${arranque}</body>`);
writeFileSync(`${salida}/index.html`, html);
console.log(`Listo en ${salida}: ${scripts.length} scripts de arranque`);
