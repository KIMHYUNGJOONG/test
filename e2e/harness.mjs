// Shared setup for the screen tests: a throwaway ledger server, API seeding, login through the real screen,
// and small helpers installed in the page for opening editors and filling fields.
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {once} from 'node:events';
import {application} from '../server.mjs';
import {launchBrowser} from './browser.mjs';

export const day='2026-11-20', next='2026-11-21';
export const admin={username:'e2eadmin',password:'e2e-test-only-pass-42'};

export async function startLedger(t,options={}){
  const dir=mkdtempSync(join(tmpdir(),'seaweed-e2e-'));
  const server=application(join(dir,'ledger.sqlite'),{accounts:true,...options});
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const url='http://127.0.0.1:'+server.address().port;
  let cookie='';
  const api=async(path,body,method=body===undefined?'GET':'POST')=>{
    const response=await fetch(url+'/api/'+path,{method,headers:{'Content-Type':'application/json',Origin:url,...(cookie?{Cookie:cookie}:{})},
      body:body===undefined?undefined:JSON.stringify(body)});
    cookie=response.headers.get('set-cookie')?.split(';')[0]||cookie;
    const data=await response.json();
    if(!response.ok) throw new Error(path+': '+data.error);
    return data;
  };
  await api('auth/setup',admin);
  const browser=await launchBrowser();
  t.after(async()=>{
    await browser.close();
    await new Promise(resolve=>server.close(resolve));
    rmSync(dir,{recursive:true,force:true});
  });
  return {url,api,browser};
}

// Purchase, sale, receipt, 임가공, work, expense and auction records so every screen has content.
export async function seedEverything(api){
  const box=(boxes,loose=0)=>({units:35,boxes,loose});
  await api('records/companyProfile',{name:'테스트수산',loadingContact:'담당자'});
  await api('records/purchaseItem',{name:'곱창김'});
  const kelp=await api('records/kelp',{date:day,item:'곱창김',producer:'생산자갑',region:'전남',port:'목포',weights:['240'],rate:10000,feeRequired:'지급 필요',feeRate:200});
  await api('records/green',{batch:kelp.batch,date:day,supplier:'파래상회',nets:'3',rate:5000});
  const production=await api('records/production',{batch:kelp.batch,date:day,product:'곱창김',producerName:'생산자갑',status:'생산중',...box(4)});
  const load=await api('records/load',{production:production.id,date:next,kind:'일반상차',method:'화물',purpose:'위탁판매',destination:'위탁처',
    vehicle:'12가3456',freightWeightClass:'1톤',freightRequired:'지급 필요',freightCost:50000,...box(2)});
  await api('records/sale',{load:load.id,date:next,kind:'위탁판매',quantity:35,rate:2000,commission:'5'});
  const direct=await api('records/sale',{production:production.id,date:day,kind:'공장 직판매',quantity:10,rate:1500});
  await api('records/receipt',{sale:direct.id,date:day,method:'현금',amount:5000});
  await api('records/purchasePayment',{purchase:kelp.id,date:day,method:'계좌이체',amount:5000});
  await api('records/contractProductItem',{name:'마른김'});
  const order=await api('records/contractOrder',{date:day,client:'임가공 의뢰인',product:'마른김',rawNets:'8.5'});
  const product=await api('records/contractProduct',{contractOrder:order.id,date:day,status:'생산중',...box(9)});
  const dispatch=await api('records/contractDispatch',{contractProduct:product.id,date:next,destination:'위탁처',purpose:'위탁판매',...box(5)});
  await api('records/contractSale',{contractDispatch:dispatch.id,date:next,quantity:60,rate:4000,commission:'2.5'});
  const fee=await api('records/contractFee',{contractOrder:order.id,date:next,settlementKind:'위탁판매',quantity:60,rate:600});
  await api('records/contractReceipt',{contractFee:fee.id,date:next,method:'계좌이체',amount:20000});
  const worker=await api('records/workCalendarWorker',{name:'근로자갑',dailyPay:100000});
  await api('records/workCalendarEntry',{date:day,shift:1,position:1,name:worker.name,workerId:worker.id,attendance:'체크'});
  await api('records/operatingExpense',{date:day,category:'수리비',amount:30000});
  await api('records/auctionKind',{name:'재래'});
  await api('auction-records',{date:day,lines:[{seller:'판매인갑',seaweedKind:'재래',quantity:'10',quantityUnit:'가마'}]});
  return {kelp,production,direct,order,dispatch,worker};
}

// Opens the app, logs in through the login form and installs window.__t helpers.
export async function openApp(browser,url,user=admin){
  const page=await browser.newPage();
  await page.goto(url+'/');
  await page.waitFor("document.querySelector('[data-account-form=\"login\"]')");
  await page.eval(`
    const form=document.querySelector('[data-account-form="login"]');
    form.elements.namedItem('username').value=${JSON.stringify(user.username)};
    form.elements.namedItem('password').value=${JSON.stringify(user.password)};
    form.querySelector('[type=submit]').click();`);
  await page.waitFor("!document.body.classList.contains('signed-out')");
  await installHelpers(page);
  return page;
}

export async function installHelpers(page){
  await page.eval(`
    const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
    const until=async(test,timeout=6000)=>{const end=Date.now()+timeout;while(Date.now()<end){if(test()) return true;await wait(50);}throw new Error('시간 초과: '+test);};
    window.__t={wait,until,
      async go(hash){location.hash=hash;await wait(400);await until(()=>document.querySelector('#content h1'));},
      // Clicks a hidden data-action button, as the app's own buttons do.
      async act(action,value){const b=document.createElement('button');b.dataset.action=action;b.dataset.value=value??'';b.hidden=true;
        document.body.append(b);b.click();b.remove();await wait(400);},
      async open(type,action='new'){await __t.act(action,type);await until(()=>document.getElementById('editor').open);return document.getElementById('form');},
      set(name,value){const f=document.getElementById('form').elements.namedItem(name);if(!f) throw new Error('입력칸 없음: '+name);
        f.value=value;f.dispatchEvent(new Event('input',{bubbles:true}));f.dispatchEvent(new Event('change',{bubbles:true}));return f.value;},
      invalid(){return [...document.getElementById('form').elements].filter(e=>e.willValidate&&!e.checkValidity()).map(e=>(e.name||e.id)+': '+e.validationMessage);},
      async submit(){const bad=__t.invalid();if(bad.length) throw new Error('입력 오류 '+bad.join(', '));
        const error=()=>document.querySelector('#form .alert')?.textContent.trim();
        document.getElementById('form').requestSubmit();
        await until(()=>!document.getElementById('editor').open||error());await wait(300);
        if(document.getElementById('editor').open) throw new Error('저장 실패: '+error());},
      notice(){return document.getElementById('notice').textContent;},
      closeAll(){for(const d of document.querySelectorAll('dialog[open]')) d.close();},
      async state(){return (await fetch('/api/state')).json();}
    };`);
}
