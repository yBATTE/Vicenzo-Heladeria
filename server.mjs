import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import handler from './src/handler.js';

const files = new Map([['/', ['public/index.html', 'text/html']], ['/app.js', ['public/app.js', 'text/javascript']], ['/style.css', ['public/style.css', 'text/css']]]);
createServer(async (req, res) => {
  const route = new URL(req.url, 'http://localhost').pathname;
  if (route.startsWith('/api/') || route.startsWith('/wallet/')) return handler(req, res);
  const file = files.get(route);
  if (!file) return res.writeHead(404).end();
  res.writeHead(200, {'Content-Type': file[1] + '; charset=utf-8'}).end(await readFile(new URL(file[0], import.meta.url)));
}).listen(process.env.PORT || 3000, '127.0.0.1', () => console.log('http://localhost:'+ (process.env.PORT || 3000)));
