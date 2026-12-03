// Serves the browser screens from wwwroot/ with ETag revalidation and gzip.
import {readFileSync,statSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {gzipSync} from 'node:zlib';

const javascript='text/javascript; charset=utf-8';
const staticFiles={
  '/':['index.html','text/html; charset=utf-8'],
  '/style.css':['style.css','text/css; charset=utf-8'],
  ...Object.fromEntries(['app.js','commission-views.js','operations-views.js','document-views.js','contract-bundle-views.js',
    'account-views.js','auction-views.js','stock-views.js','payroll-views.js','work-views.js','contract-views.js','receipt-views.js','receipt-editors.js','form-sync.js','purchase-views.js','ui-common.js','schema.js','calculations.js']
    .map(file=>['/'+file,[file,javascript]]))
};

const cache=new Map();
function asset(file){
  const location=new URL('./wwwroot/'+file,import.meta.url), modified=statSync(location).mtimeMs;
  let entry=cache.get(file);
  if(!entry||entry.modified!==modified){
    const body=readFileSync(location);
    entry={modified,body,etag:'"'+createHash('sha256').update(body).digest('base64url').slice(0,27)+'"',
      gzip:/\.(?:js|css|html)$/.test(file)?gzipSync(body):null};
    cache.set(file,entry);
  }
  return entry;
}

// Returns true when the request was a screen file (or favicon) and has been answered.
export function serveStatic(req,res,path){
  if(req.method!=='GET') return false;
  if(path==='/favicon.ico'){res.writeHead(204);res.end();return true;}
  if(!Object.hasOwn(staticFiles,path)) return false;
  const [file,contentType]=staticFiles[path], entry=asset(file);
  // Browsers keep a copy but check the ETag on every load, so a new deployment shows up immediately.
  res.setHeader('Cache-Control','no-cache');
  res.setHeader('ETag',entry.etag);
  res.setHeader('Vary','Accept-Encoding');
  if(req.headers['if-none-match']===entry.etag){res.writeHead(304);res.end();return true;}
  res.setHeader('Content-Type',contentType);
  if(entry.gzip&&/\bgzip\b/.test(req.headers['accept-encoding']||'')){
    res.setHeader('Content-Encoding','gzip');
    res.end(entry.gzip);
  }else res.end(entry.body);
  return true;
}
