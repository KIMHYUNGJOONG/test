// Minimal headless browser driver for the screen tests. It talks to an installed Edge or Chrome over the
// DevTools protocol using Node's built-in WebSocket, so the project still needs no npm packages.
import {spawn} from 'node:child_process';
import {existsSync,mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

export function findBrowser(){
  const configured=process.env.LEDGER_E2E_BROWSER||process.env.LEDGER_PDF_BROWSER;
  if(configured) return configured;
  if(process.platform!=='win32') return ['/usr/bin/chromium','/usr/bin/chromium-browser','/usr/bin/google-chrome'].find(path=>existsSync(path));
  const roots=[process.env['ProgramFiles(x86)'],process.env.ProgramFiles,process.env.LOCALAPPDATA].filter(Boolean);
  return roots.flatMap(root=>[join(root,'Microsoft','Edge','Application','msedge.exe'),join(root,'Google','Chrome','Application','chrome.exe')])
    .find(path=>existsSync(path));
}

const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));

export async function launchBrowser(){
  const command=findBrowser();
  if(!command) throw new Error('Edge 또는 Chrome을 찾지 못했습니다. LEDGER_E2E_BROWSER에 경로를 지정하세요.');
  const profile=mkdtempSync(join(tmpdir(),'seaweed-e2e-browser-'));
  const child=spawn(command,['--headless=new','--remote-debugging-port=0','--user-data-dir='+profile,'--no-first-run',
    '--no-default-browser-check','--disable-extensions','--disable-background-networking','--window-size=1280,900','about:blank'],
    {stdio:'ignore',windowsHide:true});
  // The browser writes its chosen port and WebSocket path into DevToolsActivePort.
  let endpoint;
  for(let i=0;i<100&&!endpoint;i++){
    await wait(100);
    const file=join(profile,'DevToolsActivePort');
    if(existsSync(file)){
      const [port,path]=readFileSync(file,'utf8').trim().split('\n');
      if(port&&path) endpoint='ws://127.0.0.1:'+port+path;
    }
  }
  if(!endpoint){child.kill();throw new Error('브라우저 디버깅 포트를 열지 못했습니다.');}
  const socket=new WebSocket(endpoint);
  await new Promise((resolve,reject)=>{socket.onopen=resolve;socket.onerror=()=>reject(new Error('브라우저에 연결하지 못했습니다.'));});
  let nextId=1;
  const pending=new Map(), listeners=new Set();
  socket.onmessage=({data})=>{
    const message=JSON.parse(data);
    if(message.id&&pending.has(message.id)){
      const {resolve,reject}=pending.get(message.id);pending.delete(message.id);
      message.error?reject(new Error(message.error.message)):resolve(message.result);
    }else for(const listener of listeners) listener(message);
  };
  const send=(method,params={},sessionId)=>new Promise((resolve,reject)=>{
    const id=nextId++;pending.set(id,{resolve,reject});
    socket.send(JSON.stringify({id,method,params,...(sessionId?{sessionId}:{})}));
  });
  return {
    // isolated: its own cookies and storage, like a different person on another computer.
    async newPage({isolated=false}={}){
      const context=isolated?(await send('Target.createBrowserContext')).browserContextId:undefined;
      const {targetId}=await send('Target.createTarget',{url:'about:blank',...(context?{browserContextId:context}:{})});
      const {sessionId}=await send('Target.attachToTarget',{targetId,flatten:true});
      return createPage((method,params)=>send(method,params,sessionId),listeners,sessionId);
    },
    async close(){
      try{await send('Browser.close');}catch{}
      socket.close();
      await new Promise(resolve=>{child.once('exit',resolve);setTimeout(resolve,3000);});
      if(child.exitCode===null) child.kill();
      for(let i=0;i<10;i++){try{rmSync(profile,{recursive:true,force:true});break;}catch{await wait(200);}}
    }
  };
}

async function createPage(send,listeners,sessionId){
  const errors=[];
  let loaded=null;
  listeners.add(message=>{
    if(message.sessionId!==sessionId) return;
    const {method,params}=message;
    if(method==='Runtime.exceptionThrown')
      errors.push(params.exceptionDetails.exception?.description||params.exceptionDetails.text);
    if(method==='Runtime.consoleAPICalled'&&params.type==='error')
      errors.push(params.args.map(arg=>arg.value??arg.description).join(' '));
    if(method==='Log.entryAdded'&&params.entry.level==='error'&&!/favicon/.test(params.entry.url||''))
      errors.push(params.entry.text+(params.entry.url?' ('+params.entry.url+')':''));
    // confirm()/alert() are answered "OK", as a user saving something would.
    if(method==='Page.javascriptDialogOpening') send('Page.handleJavaScriptDialog',{accept:true}).catch(()=>{});
    if(method==='Page.loadEventFired') loaded?.();
  });
  await send('Page.enable');await send('Runtime.enable');await send('Log.enable');
  const page={
    errors,
    async goto(url){
      const done=new Promise(resolve=>{loaded=resolve;});
      await send('Page.navigate',{url});
      await Promise.race([done,wait(15000)]);
    },
    // Runs an expression (may use await) in the page and returns its JSON value.
    async eval(expression){
      const {result,exceptionDetails}=await send('Runtime.evaluate',
        {expression:'(async()=>{'+expression+'\n})()',awaitPromise:true,returnByValue:true,userGesture:true});
      if(exceptionDetails) throw new Error('페이지 스크립트 오류: '+(exceptionDetails.exception?.description||exceptionDetails.text));
      return result.value;
    },
    async waitFor(expression,timeout=8000){
      const until=Date.now()+timeout;
      while(Date.now()<until){
        if(await page.eval('return Boolean('+expression+');')) return;
        await wait(100);
      }
      throw new Error('기다린 조건이 충족되지 않았습니다: '+expression);
    }
  };
  return page;
}
