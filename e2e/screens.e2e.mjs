// Screen tests in a real headless browser (Edge or Chrome). Run with `npm run e2e`.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {startLedger,seedEverything,openApp,day} from './harness.mjs';

const pages=['home','purchase','manufacture','dispatch','sales','cash','stock','profit','data','operatingExpenses',
  'logs','company','backup','accounts','auctionDaily','workLog','contractProduction'];

test('모든 화면과 탭이 열리고 상세 보기와 등록 창이 오류 없이 열린다',async t=>{
  const {url,api,browser}=await startLedger(t);
  await seedEverything(api);
  const page=await openApp(browser,url);
  const report=await page.eval(`
    const pages=${JSON.stringify(pages)}, seen=[];
    for(const p of pages){
      await __t.go('#'+p);
      const tabSelector=p==='contractProduction'?'#nav [data-action="tab"]':'#content [role="tab"]';
      const tabs=[...document.querySelectorAll(tabSelector)].map(tab=>tab.dataset.value);
      for(const tab of tabs.length?tabs:['']){
        if(tab){document.querySelector(tabSelector+'[data-value="'+tab+'"]').click();await __t.wait(350);}
        const scope=document.getElementById('content'), entry={screen:p+(tab?'/'+tab:''),heading:scope.querySelector('h1')?.textContent};
        const view=scope.querySelector('[data-action="view"],[data-action="batch"],[data-action="view-statistics"]');
        if(view){view.click();await __t.wait(300);entry.detail=document.getElementById('details').open;__t.closeAll();}
        const add=scope.querySelector('[data-action="new"],[data-action="new-contract"]');
        if(add){add.click();await __t.wait(300);entry.editor=document.getElementById('editor').open;__t.closeAll();}
        seen.push(entry);
      }
    }
    return seen;`);
  assert.deepEqual(page.errors,[],'화면 오류');
  assert.ok(report.length>=45,'확인한 화면 수 '+report.length);
  for(const entry of report){
    assert.ok(entry.heading,entry.screen+' 제목 없음');
    if('detail' in entry) assert.equal(entry.detail,true,entry.screen+' 상세 보기');
    if('editor' in entry) assert.equal(entry.editor,true,entry.screen+' 등록 창');
  }
});

test('원초 매입부터 생산·판매·입금까지 화면에서 저장하고 자동 입력값을 채운다',async t=>{
  const {url,api,browser}=await startLedger(t);
  await api('records/purchaseItem',{name:'곱창김'});
  const page=await openApp(browser,url);
  const result=await page.eval(`
    const out={};
    await __t.go('#purchase');
    await __t.open('kelp');
    __t.set('date','${day}');__t.set('item','곱창김');__t.set('producer','생산자갑');__t.set('region','전남');
    __t.set('port','목포');__t.set('rate','10000');__t.set('feeRequired','지급 불필요');
    const weight=document.querySelector('#weights input');weight.value='240';weight.dispatchEvent(new Event('input',{bubbles:true}));
    await __t.submit();
    let s=await __t.state();
    const kelp=s.records.find(r=>r.type==='kelp');
    out.kelp={code:kelp.code,gross:s.calc[kelp.id].gross,batch:s.records.find(r=>r.id===kelp.batch)?.code};

    await __t.go('#manufacture');
    const production=await __t.open('production');
    __t.set('batch',kelp.batch);
    out.autoFill={producer:production.elements.namedItem('producerName').value,product:production.elements.namedItem('product').value};
    __t.set('date','${day}');__t.set('status','생산중');__t.set('units','35');__t.set('boxes','4');__t.set('loose','0');
    await __t.submit();
    s=await __t.state();
    const prod=s.records.find(r=>r.type==='production');
    out.production={code:prod.code,quantity:s.calc[prod.id].quantity};

    await __t.go('#sales');
    const sale=await __t.open('sale');
    __t.set('kind','공장 직판매');__t.set('production',prod.id);
    out.statusAtSale=sale.elements.namedItem('productionStatusAtSale')?.value;
    __t.set('date','${day}');__t.set('quantity','20');__t.set('rate','1500');
    await __t.submit();
    s=await __t.state();
    const saved=s.records.find(r=>r.type==='sale');
    out.sale={code:saved.code,gross:s.calc[saved.id].gross};

    await __t.go('#cash');
    await __t.open('receipt');
    __t.set('sale',saved.id);__t.set('method','계좌이체');__t.set('amount','30000');
    await __t.submit();
    s=await __t.state();
    out.receipt={status:s.calc[saved.id].status,balance:s.calc[saved.id].balance};
    return out;`);
  assert.deepEqual(page.errors,[]);
  assert.deepEqual(result.kelp,{code:'W01',gross:20000,batch:'20261120-001'});
  assert.deepEqual(result.autoFill,{producer:'생산자갑',product:'곱창김'});
  assert.deepEqual(result.production,{code:'PR01',quantity:140});
  assert.equal(result.statusAtSale,'생산중');
  assert.deepEqual(result.sale,{code:'S01',gross:30000});
  assert.deepEqual(result.receipt,{status:'입금완료',balance:0});
});

test('묶음 입금을 배분해 저장하고 묶음 정정으로 금액을 고친다',async t=>{
  const {url,api,browser}=await startLedger(t);
  const batch=await api('records/batch',{date:day,issued:'미발행'});
  const production=await api('records/production',{batch:batch.id,date:day,product:'김',status:'생산중',units:35,boxes:4,loose:0});
  const first=await api('records/sale',{production:production.id,date:day,kind:'공장 직판매',quantity:10,rate:1000});
  const second=await api('records/sale',{production:production.id,date:day,kind:'공장 직판매',quantity:20,rate:1000});
  const page=await openApp(browser,url);
  const result=await page.eval(`
    const out={};
    await __t.go('#cash');
    document.querySelector('[data-action="combined-receipts"]').click();
    await __t.until(()=>document.getElementById('editor').open);
    __t.set('method','계좌이체');
    const total=document.getElementById('bulk-receipt-amount');total.value='25,000';total.dispatchEvent(new Event('input',{bubbles:true}));
    document.querySelector('#form [data-action="allocate-receipts"]').click();await __t.wait(300);
    out.allocated=[...document.querySelectorAll('#form [data-receipt-amount]')].map(field=>field.value);
    await __t.submit();
    let s=await __t.state();
    out.afterSave=['${first.id}','${second.id}'].map(id=>s.calc[id].balance);
    const receipt=s.records.find(r=>r.type==='receipt'&&r.amount===15000);
    await __t.act('edit',receipt.id);
    await __t.until(()=>document.getElementById('editor').open);
    const line=[...document.querySelectorAll('#form [data-receipt-correction]')].find(field=>field.value==='15,000');
    line.value='20,000';line.dispatchEvent(new Event('input',{bubbles:true}));
    await __t.submit();
    s=await __t.state();
    out.afterCorrection=['${first.id}','${second.id}'].map(id=>s.calc[id].balance);
    return out;`);
  assert.deepEqual(page.errors,[]);
  assert.deepEqual(result,{allocated:['10,000','15,000'],afterSave:[0,5000],afterCorrection:[0,0]});
});

test('임가공 판매와 원초 매입계산서를 화면에서 저장한다',async t=>{
  const {url,api,browser}=await startLedger(t);
  const seeded=await seedEverything(api);
  const page=await openApp(browser,url);
  const result=await page.eval(`
    const out={};
    await __t.go('#contractProduction?tab=contractSale');
    await __t.open('contractSale','new-contract');
    __t.set('contractDispatch','${seeded.dispatch.id}');
    out.kind=document.getElementById('form').elements.namedItem('kind')?.value;
    __t.set('date','2026-11-21');__t.set('quantity','10');__t.set('rate','3000');
    await __t.submit();
    let s=await __t.state();
    out.contractSales=s.records.filter(r=>r.type==='contractSale').map(r=>r.code+':'+s.calc[r.id].gross);
    await __t.go('#purchase?tab=kelpInvoices');
    document.querySelector('#results [data-action="purchase-invoice"]').click();
    await __t.until(()=>document.getElementById('editor').open);
    __t.set('invoiceStatus','발행');__t.set('invoiceDate','2026-11-22');__t.set('invoiceIssuer','목포수협');__t.set('invoiceAmount','20,000');
    await __t.submit();
    s=await __t.state();
    const kelp=s.records.find(r=>r.type==='kelp');
    out.invoice=[kelp.invoiceStatus,kelp.invoiceAmount];
    return out;`);
  assert.deepEqual(page.errors,[]);
  assert.equal(result.kind,'위탁판매');
  assert.deepEqual(result.contractSales,['IS01:240000','IS02:30000']);
  assert.deepEqual(result.invoice,['발행',20000]);
});

test('근무표에 근로자를 넣고 체크해 급여를 계산하고 지급 완료로 기록한다',async t=>{
  const {url,api,browser}=await startLedger(t);
  const worker=await api('records/workCalendarWorker',{name:'테스트근로자',dailyPay:100000});
  const page=await openApp(browser,url);
  const result=await page.eval(`
    await __t.go('#workLog');
    const month=document.getElementById('blank-work-month');month.value='2026-11';month.dispatchEvent(new Event('input',{bubbles:true}));
    await __t.until(()=>document.querySelector('[data-calendar-slot="${day}|1|1"]'));
    for(const shift of [1,2]){
      const slot=document.querySelector('[data-calendar-slot="${day}|'+shift+'|1"]');
      const select=slot.querySelector('[data-calendar-name]');select.value='${worker.id}';select.dispatchEvent(new Event('change',{bubbles:true}));
      await __t.until(()=>!slot.querySelector('[data-calendar-check]').disabled);
      const check=slot.querySelector('[data-calendar-check]');check.checked=true;check.dispatchEvent(new Event('change',{bubbles:true}));
      await __t.until(()=>!check.disabled);await __t.wait(200);
    }
    const unpaid=document.querySelector('[data-work-pay-date="${day}"]').textContent;
    document.querySelector('[data-action="select-work-pay-period"]').click();await __t.wait(200);
    document.getElementById('work-pay-status').value='지급 완료';
    document.getElementById('work-paid-date').value='${day}';
    document.querySelector('[data-action="mark-work-pay"]').click();
    await __t.until(()=>/지급 완료/.test(document.querySelector('[data-work-pay-date="${day}"]').textContent));
    return {unpaid,paid:document.querySelector('[data-work-pay-date="${day}"]').textContent};`);
  assert.deepEqual(page.errors,[]);
  assert.match(result.unpaid,/미지급 100,000원/);
  assert.match(result.paid,/지급 완료.*100,000원/);
});

test('관리자가 계정을 만들고 전체 자료 목록이 회사 정보까지 보여 준다',async t=>{
  const {url,api,browser}=await startLedger(t,{allowRegistration:false});
  await seedEverything(api);
  const page=await openApp(browser,url);
  const result=await page.eval(`
    await __t.go('#accounts');
    const form=document.querySelector('[data-account-form="create"]');
    form.elements.namedItem('username').value='staff01';form.elements.namedItem('password').value='temporary-pass-1';
    for(const box of form.querySelectorAll('[name="permissions"]')) box.checked=box.value==='sale';
    form.querySelector('[type=submit]').click();
    await __t.until(()=>document.querySelector('[data-account-user="staff01"]'));
    const users=(await (await fetch('/api/auth/users')).json()).users;
    await __t.go('#data?tab=all');
    const rows=[...document.querySelectorAll('#content tbody tr')];
    return {user:users.find(u=>u.username==='staff01'),rows:rows.length,company:rows.some(row=>/회사 정보/.test(row.textContent))};`);
  assert.deepEqual(page.errors,[]);
  assert.deepEqual([result.user.active,result.user.mustChange,result.user.permissions],[true,true,['sale']]);
  assert.ok(result.rows>=20);
  assert.equal(result.company,true);
  // The new staff member must replace the temporary password before using the app.
  const staffPage=await browser.newPage({isolated:true});
  await staffPage.goto(url+'/');
  await staffPage.waitFor("document.querySelector('[data-account-form=\"login\"]')");
  await staffPage.eval(`const f=document.querySelector('[data-account-form="login"]');f.elements.namedItem('username').value='staff01';
    f.elements.namedItem('password').value='temporary-pass-1';f.querySelector('[type=submit]').click();`);
  await staffPage.waitFor("document.querySelector('[data-account-form=\"password\"]')");
});

test('보안 정책에서 사진 미리보기(blob:)는 보이고 data: 이미지는 막힌다',async t=>{
  const {url,browser}=await startLedger(t);
  const page=await openApp(browser,url);
  const result=await page.eval(`
    const png=Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='),c=>c.charCodeAt(0));
    const load=src=>new Promise(resolve=>{const img=new Image();img.onload=()=>resolve('loaded');img.onerror=()=>resolve('blocked');img.src=src;});
    return {blob:await load(URL.createObjectURL(new Blob([png],{type:'image/png'}))),
      data:await load('data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==')};`);
  assert.deepEqual(result,{blob:'loaded',data:'blocked'});
  // The browser reports the blocked data: image as a CSP violation; that one is expected here.
  assert.ok(page.errors.every(message=>/Content Security Policy|img-src/.test(message)),page.errors.join('\n'));
});
