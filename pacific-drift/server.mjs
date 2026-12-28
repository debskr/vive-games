import { createServer } from 'node:http';
import { readFile, realpath, stat } from 'node:fs/promises';
import { resolve, sep, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = await realpath(fileURLToPath(new URL('./public/',import.meta.url)));
const types = {
  '.html':'text/html; charset=utf-8', '.js':'text/javascript; charset=utf-8',
  '.mjs':'text/javascript; charset=utf-8', '.css':'text/css', '.json':'application/json',
  '.wasm':'application/wasm', '.glb':'model/gltf-binary', '.gltf':'model/gltf+json',
  '.svg':'image/svg+xml', '.png':'image/png', '.jpg':'image/jpeg', '.jpeg':'image/jpeg',
  '.webp':'image/webp', '.avif':'image/avif', '.ktx2':'image/ktx2', '.mp3':'audio/mpeg',
  '.ogg':'audio/ogg', '.wav':'audio/wav', '.woff2':'font/woff2', '.txt':'text/plain'
};
const server=createServer(async (req,res)=>{
  const reply=code=>{res.writeHead(code);res.end()};
  if (!['GET','HEAD'].includes(req.method)) return reply(405);
  try {
    let path=decodeURIComponent(new URL(req.url,'http://localhost').pathname);
    if(path==='/') path='/index.html';
    const candidate=resolve(root,'.'+path);
    if(!candidate.startsWith(root+sep)) return reply(403);
    const file=await realpath(candidate);
    if(!file.startsWith(root+sep)) return reply(403);
    const info=await stat(file);
    if(!info.isFile()) return reply(404);
    const data=req.method==='HEAD'?undefined:await readFile(file);
    res.writeHead(200, {
      'Content-Type':types[extname(file).toLowerCase()]??'application/octet-stream',
      'Content-Length':info.size, 'Cache-Control':'no-store'
    });
    res.end(data);
  } catch(e) {reply(e instanceof URIError?400:404)}
});
server.listen(Number(process.env.PORT??4173),'127.0.0.1',()=>{
  console.log('http://127.0.0.1:'+server.address().port+'/');
});
