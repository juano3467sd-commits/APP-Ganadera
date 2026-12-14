import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path';
const raiz = process.argv[2];
http.createServer((req, res) => {
  let p = path.join(raiz, decodeURIComponent(req.url.split('?')[0]));
  if (!fs.existsSync(p) || fs.statSync(p).isDirectory()) p = path.join(raiz, 'index.html');
  const ext = path.extname(p); const tipos = { '.js': 'text/javascript', '.html': 'text/html', '.css': 'text/css', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json' };
  res.writeHead(200, { 'content-type': tipos[ext] ?? 'application/octet-stream' }); fs.createReadStream(p).pipe(res);
}).listen(Number(process.env.PUERTO ?? 8081));
