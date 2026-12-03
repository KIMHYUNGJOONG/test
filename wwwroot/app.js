import {renderStaffRecords,renderTripDetail,createFreightReceiptViews,displayDateTime,expenseInPeriod} from './operations-views.js';
import {createContractBundleViews} from './contract-bundle-views.js';
import {createDocumentViews} from './document-views.js';
import {workMonthRange} from './payroll-views.js';
import {createWorkViews} from './work-views.js';
import {createContractViews} from './contract-views.js';
import {createReceiptViews} from './receipt-views.js';
import {createReceiptEditors} from './receipt-editors.js';
import {createFormSync} from './form-sync.js';
import {createPurchaseViews} from './purchase-views.js';
import {authField,renderAccountUsers,staffPermissionLabels} from './account-views.js';
import {renderAuctionSegmentCards,auctionPlacementText,auctionSegmentSheet,parseAuctionJson,parsePastedAuctionJson,duplicateAuctionCount as countAuctionDuplicates} from './auction-views.js';
import {createCommissionViews} from './commission-views.js';
import {renderStockPanel} from './stock-views.js';
import {schema,sections,dailyBatches,feeRequirement,referencesTo,workEmployment,operatingInvoiceStatuses,
  contractRecordTypes,contractHandoverHiddenFields,contractDispatchKind,contractConsigned} from './schema.js';
import {units,kelpAmounts,greenAmount,saleAmounts,scaled,completionStockOffset,contractCompletionOffset,workWage,
  auctionGapDays,auctionSegments,auctionPlacement,countPackedStock,shiftMinutes,workShiftSlots,workCalendarCopyCandidates,
  calendarPayroll,calendarPayrollReview,calendarWorkerKey,payrollSelectionVersion,workNameKey,consecutiveWorkPeriods,salariedAttendanceStatistics,commissionPayee,commissionPayeeKey,commissionGroupSales} from './calculations.js';
import {$,esc,fmt,ungroup,group,won,qty,todayInKorea,timeInKorea,receiptDateDefault,sum,table,empty,metric,action,editorHeading,status,searchText} from './ui-common.js';
const descriptions={
 home:'매입, 생산, 재고와 판매대금 현황을 확인하세요.',
 purchase:'관리번호별 원초·파래 매입, 대금 지급, 위판수수료를 확인하세요.',
 manufacture:'생산량과 진행 상태를 관리합니다.',
 dispatch:'출고량과 전달처를 기록합니다. 위탁 상차 수량은 위탁처 재고로 이동합니다.',
 sales:'위탁판매와 공장 직판매, 두 종류의 계산서를 관리합니다.',
 cash:'판매별 부분입금 및 미수금을 확인합니다.',
 stock:'공장창고·위탁처·기타 상차처 보유량과 반품을 관리합니다.',
 profit:'매입번호별 발생 손익, 실제 현금흐름과 생산비를 확인합니다.',
 logs:'등록·수정·삭제와 복원 작업의 변경이력을 확인합니다.',
 contractProduction:'의뢰받은 원초의 생산·출고·판매와 임가공료 정산을 관리합니다.',
 auctionDaily:'판매인과 원초 종류별로 최근 위판일과 경과 일수를 확인합니다.',
 data:'업무 자료를 조회하고 첨부파일과 백업을 관리합니다.',
};
const icons=['▦','◈','▤','▱','◇','₩','▥','◒','▣','≡'];
let state={records:[],calc:{},rows:[],stock:[]}, records=new Map();
let batchProducerNames=new Map();
let dashboardTask='';
let page='home', tab='', query='', batch='', from='', to='', completionFilter='', sort={key:'date',dir:-1};
let purchasePaymentFilter='';
let showEmptyStock=false;
const purchasePaymentStatuses=['미지급','일부 지급','지급 완료'];
let report=null, history=[], cursor, historyComplete=false;
let historyLoading=false, historyRequest=0, historyFilters={};
let editType, editRecord, editFields, feeOnly, invoiceOnly, detailRecordId, noticeTimer;
let contractProceedsMode='';
const feeField=f=>f.key.startsWith('fee');
const invoiceField=f=>f.key.startsWith('invoice');
const auctionFeeInvoiceLabel='위판수수료 계산서';
const legacyBatchInvoice=new Set(['issued','invoiceDate','issuer','invoiceAmount']);
const bucket={warehouse:'공장창고',consignment:'위탁처',inTransit:'기타 상차처'};
const calcLabels={weight:'중량 합계 (kg)',nets:'소수 망수',whole:'정수 망수',priceNets:'위판금액 적용 망수',fee:'위판수수료',gross:'총금액',net:'정산금액',paid:'지급합계',received:'입금합계',balance:'미지급금·미수금',quantity:'수량 (속)',stock:'잔여수량 (속)',commission:'위탁판매 수수료',status:'입금상태',destination:'상차처·위탁처',salesInvoices:'매출계산서 등록 건수',feeInvoices:'수수료 계산서 등록 건수'};
Object.assign(calcLabels,{warehouse:'공장창고 재고 (속)',consignment:'위탁 재고 (속)',handed:'의뢰인 인도 (속)',samples:'샘플 (속)',
  sold:'판매 기록 (속)',settledQuantity:'정산 수량 (속)',feeTotal:'임가공료 합계',invoiced:'계산서 발행 합계',
  saleKind:'판매 구분',availableSale:'남은 판매 기록 가능 수량 (속)'});
const monetary=new Set(['fee','gross','net','paid','received','balance','commission','feeTotal','invoiced']);
const calcText=(k,v)=>monetary.has(k)?won(v):typeof v==='number'?fmt(v):v;
const productionQuantityLabels={enteredQuantity:'입력 수량 (속)',earlySaleQuantity:'생산중 직판매 (속)',completionOffset:'완료 전 상차·반품·조정 순반영 (속)'};
const paymentLabel=r=>r?.type==='green'?'파래대금 지급':'원초대금 지급';
const paymentTabs={kelpPayments:'kelp',greenPayments:'green'};
const invoiceTabs={kelpInvoices:'kelp',greenInvoices:'green'};
const purchaseInvoiceLabel=type=>type==='green'?'파래 매입계산서':'원초 매입계산서';
const recordTypeLabel=r=>r.type==='purchasePayment'?paymentLabel(records.get(r.purchase)):
  schema[r.type]?.label||r.type;
const rlabel=r=>r?.code || r?.name || (r?recordTypeLabel(r)+' · '+(r.date||r.attachment?.name||r.id.slice(0,8)):'');
const canPay=r=>['kelp','green'].includes(r.type)&&state.calc[r.id]?.balance>0;
const parent=r=>records.get(state.calc[r.id]?.batchId);
const loadTripKey=row=>row.tripId||row.freightOwner||row.id;
const normalizedVehicle=value=>String(value||'').replace(/\s+/g,'').toUpperCase();
const list=(type)=>state.records.filter(r=>r.type===type);
const companyProfile=()=>list('companyProfile')[0];
const companyName=()=>companyProfile()?.name||'';
const companyPrintBrand=()=>companyName()?'<p>'+esc(companyName())+'</p>':'';
function acceptsProduction(batchId){
  const existing=list('production').filter(r=>r.batch===batchId);
  return !existing.length||existing.some(r=>r.status!=='생산완료');
}
function notify(message,ok=false){
  clearTimeout(noticeTimer);
  const n=$('notice'); n.textContent=message; n.hidden=false; n.className=ok?'ok':'';
  if(ok) noticeTimer=setTimeout(()=>n.hidden=true,4000);
}
// Proxies and crashed requests can answer with HTML or an empty body; turn those into a readable message.
async function readJson(response){
  try{return await response.json();}
  catch{return {error:'서버 응답을 읽지 못했습니다 (HTTP '+response.status+'). 잠시 뒤 다시 시도하세요.'};}
}
async function api(path,method='GET',data){
  const res=await fetch('/api/'+path,{method,...(data===undefined?{}:{headers:{'Content-Type':'application/json'},body:JSON.stringify(data)})});
  const payload=await readJson(res);
  if(res.status===401&&!path.startsWith('auth/')){
    currentUser=null;
    state={records:[],calc:{},rows:[],stock:[]};
    records.clear();
    for(const dialog of document.querySelectorAll('dialog[open]')) dialog.close();
    authScreen='login';
    showAuth('로그인 시간이 만료됐거나 계정 설정이 변경되었습니다.');
  }
  if(!res.ok) throw new Error(payload.error||'요청에 실패했습니다.');
  return payload;
}
let currentUser=null, setupKeyRequired=false, registrationOpen=true, accountUsers=[];
let authScreen='login';

function showAuth(message=''){
  document.body.classList.add('signed-out');
  $('account-bar').replaceChildren();
  const setup=authScreen==='setup', register=authScreen==='register', change=authScreen==='password';
  const title=setup?'첫 관리자 등록':register?'사용자 계정 신청':change?'비밀번호 변경':'로그인';
  $('content').innerHTML='<section class="panel auth-card"><h1>'+title+'</h1>'+
    '<p class="intro">'+(setup?'장부를 관리할 첫 관리자 아이디를 설정하세요.':register?
      '신청 후 관리자가 승인하고 업무 권한을 설정합니다.':change?'새 비밀번호를 설정한 뒤 업무 화면을 이용할 수 있습니다.':
      '김 생산·판매관리 장부에 접속합니다.')+'</p><form data-account-form="'+authScreen+'">'+
    '<p class="alert" role="alert">'+esc(message)+'</p><div class="fields">'+
    (change?authField('현재 비밀번호','currentPassword','password','current-password'):
      authField('아이디','username','text','username'))+
    authField(change?'새 비밀번호':'비밀번호','password','password',setup||register||change?'new-password':'current-password')+
    (setup&&setupKeyRequired?authField('설치 인증 암호','setupKey','password','off'):'')+
    '</div><div class="actions auth-actions"><button class="primary" type="submit">'+title+'</button>'+
    (setup?'':change?action('account-'+(currentUser?.mustChange?'logout':'back'),'',
      currentUser?.mustChange?'로그아웃':'업무 화면으로'):register||registrationOpen?action('account-screen',register?'login':'register',register?'로그인으로':'계정 신청'):'')+
    '</div></form></section>';
}
async function bootAccount(){
  const info=await api('auth/session');
  currentUser=info.user;
  setupKeyRequired=info.setupKeyRequired;
  registrationOpen=info.registration!==false;
  if(!currentUser||currentUser.mustChange){
    authScreen=currentUser?'password':info.setup?'setup':'login';
    showAuth();
    return;
  }
  document.body.classList.remove('signed-out');
  await refresh();
  await route();
}
// One account button that opens 비밀번호 변경 / 로그아웃, instead of three items in the top bar.
function accountToolbar(){
  $('account-bar').innerHTML='<details class="account-menu"><summary aria-label="계정 메뉴">'+esc(currentUser.username)+'</summary>'+
    '<div class="account-menu-items">'+action('account-password','','비밀번호 변경')+action('account-logout','','로그아웃')+'</div></details>';
}
function accountUserPanel(){return renderAccountUsers(accountUsers,currentUser,{esc,empty});}
function renderStaff(){
  $('workflow-nav').innerHTML='<a class="active" href="#staff">업무 등록</a>';
  $('nav').innerHTML='';
  $('nav').hidden=true;
  $('settings-nav').replaceChildren();
  $('nav-caption').hidden=true;
  $('mobile-brand').textContent=companyName()||'김 생산관리';
  document.querySelector('.brand').href='#staff';
  $('content').innerHTML='<div class="hero"><h1>업무 등록</h1></div><section class="panel"><div class="actions">'+
    currentUser.permissions.map(type=>action(type==='combinedSales'?'combined-sales':'new',type,'+ '+staffPermissionLabels[type],'primary')).join('')+
    '</div>'+(currentUser.permissions.length?'':empty('배정된 업무가 없습니다. 관리자에게 권한을 요청하세요.'))+'</section>'+
    '<section class="panel"><h2>내 등록 내역</h2><div class="actions" id="my-record-filters">'+
    '<label class="field">업무<select id="my-record-type"><option value="">전체</option>'+
    ['production','sale','contractProduct','contractSale'].map(type=>'<option value="'+type+'">'+esc(schema[type].label)+'</option>').join('')+
    '</select></label><label class="field">시작일<input id="my-record-from" type="date"></label>'+
    '<label class="field">종료일<input id="my-record-to" type="date"></label></div>'+
    '<div id="my-records" aria-live="polite">불러오는 중입니다.</div></section>';
  const outlet=$('my-records');
  api('my-records').then(rows=>{
    if(!outlet.isConnected) return;
    const update=()=>{
      const type=$('my-record-type').value, from=$('my-record-from').value, to=$('my-record-to').value;
      outlet.innerHTML=renderStaffRecords(rows,{type,from,to},{table,esc,qty,won,empty,schema});
    };
    $('my-record-filters').addEventListener('change',update);
    update();
  }).catch(error=>{if(outlet.isConnected) outlet.textContent=error.message;});
}
document.addEventListener('submit',async event=>{
  const form=event.target, mode=form.dataset.accountForm;
  if(!mode) return;
  event.preventDefault();
  const fields=new FormData(form), button=form.querySelector('[type="submit"]'), alert=form.querySelector('.alert');
  alert.textContent='';
  button.disabled=true;
  try{
    const id=mode==='delete'?fields.get('target'):form.dataset.accountId;
    if(mode==='reset'&&!confirm('이 계정의 비밀번호를 초기화할까요? 기존 로그인은 종료됩니다.')) return;
    if(mode==='delete'){
      const target=accountUsers.find(user=>String(user.id)===id&&user.id!==currentUser.id);
      if(!target) throw new Error('삭제할 계정을 선택하세요.');
      if(!confirm(target.username+' 계정을 삭제할까요? 해당 계정의 로그인은 종료됩니다.')) return;
    }
    const payload=mode==='access'?{active:fields.has('active'),role:fields.get('role'),permissions:fields.getAll('permissions')}:
      mode==='create'?{username:fields.get('username'),password:fields.get('password'),role:fields.get('role'),permissions:fields.getAll('permissions')}:
      Object.fromEntries(fields);
    await api(mode==='create'?'auth/users':id?'auth/users/'+id+'/'+mode:'auth/'+mode,'POST',payload);
    if(mode==='register'){authScreen='login';showAuth('계정을 신청했습니다. 승인 후 로그인하세요.');}
    else if(mode==='create'){
      accountUsers=(await api('auth/users')).users;
      render();
      notify(payload.username.trim().toLowerCase()+' 계정을 만들었습니다. 임시 비밀번호를 사용자에게 전달하세요.',true);
    }else if(id){
      accountUsers=(await api('auth/users')).users;
      render();
      notify(mode==='delete'?'계정을 삭제했습니다.':mode==='reset'?'비밀번호를 초기화했습니다.':'계정 권한을 저장했습니다.',true);
    }else await bootAccount();
  }catch(error){alert.textContent=error.message;}
  finally{button.disabled=false;}
});
async function refresh(){
  const range=from||to?{from,to}:null, reportPage=page;
  const includeReport=range&&['profit','stock'].includes(reportPage);
  const next=await api(includeReport?'state?'+new URLSearchParams({reportFrom:range.from,reportTo:range.to}):'state');
  const {periodReport,...nextState}=next;
  state=nextState;
  selectedAuctionGap=list('auctionSettings')[0]?.gapDays??auctionGapDays;
  records=new Map(state.records.map(r=>[r.id,r]));
  batchProducerNames=new Map();
  for(const row of state.records){
    if(row.type!=='kelp'||!row.producer) continue;
    if(!batchProducerNames.has(row.batch)) batchProducerNames.set(row.batch,new Set());
    batchProducerNames.get(row.batch).add(row.producer);
  }
  if(batch&&!records.has(batch)) batch='';
  $('today').textContent=state.today+' · 한국시간';
  $('connection').textContent='● 데이터베이스 연결됨';
  if(periodReport&&page===reportPage&&range.from===from&&range.to===to){
    ++reportRequest;report={...periodReport,range};reportStatus='';
  }else if(['profit','stock'].includes(page)) await refreshReport();
}
let reportRequest=0, reportStatus='';
async function refreshReport(){
  const request=++reportRequest, currentPage=page, range={from,to};
  reportStatus='';
  if(!range.from&&!range.to){report=null;return true;}
  reportStatus='loading';
  results();
  const params=new URLSearchParams({...range,summaryOnly:'1'});
  const current=()=>request===reportRequest&&currentPage===page&&from===range.from&&to===range.to;
  try{
    const response=await api('state?'+params);
    if(!current()) return false;
    report={...response,range};reportStatus='';
    return true;
  }catch(error){
    if(current()){reportStatus='failed';results();throw error;}
    return false;
  }
}

// Dashboard: the business in order (매입 → 생산 → 재고 → 판매 → 입금), then the work waiting today with its
// amount, then where the money stands and the latest 매입 관리번호 with their state.
function dashboard(){
  const rows=state.rows, recent=[...list('batch')].sort((a,b)=>b.date.localeCompare(a.date)).slice(0,6);
  const calcTotal=(entries,key)=>entries.reduce((n,row)=>n+BigInt(state.calc[row.id]?.[key]||0),0n);
  const unpricedSales=list('sale').filter(row=>state.calc[row.id]?.ratePending);
  const waitingLoads=list('production').filter(row=>state.calc[row.id]?.stock>0);
  const unpaidSales=list('sale').filter(row=>state.calc[row.id]?.balance>0);
  const unpaidPurchases=[...list('kelp'),...list('green')].filter(row=>state.calc[row.id]?.balance>0);
  const producing=list('production').filter(row=>row.status!=='생산완료').length;
  // [link, label, count, amount, button caption, money owed?]
  const tasks=[
    ['cash','판매 미수',unpaidSales.length,won(calcTotal(unpaidSales,'balance')),'입금 등록',true],
    ['purchase?tab=kelpPayments','매입대금 미지급',unpaidPurchases.length,won(calcTotal(unpaidPurchases,'balance')),'지급 등록',true],
    ['dispatch','상차 대기',waitingLoads.length,qty(calcTotal(waitingLoads,'stock')),'상차 등록'],
    ['sales?task=unpriced','단가 미정 판매',unpricedSales.length,qty(calcTotal(unpricedSales,'quantity')),'단가 입력'],
  ];
  // Work waiting to be done comes first and stands out; items with nothing to do are listed quietly underneath.
  const pending=tasks.filter(([,,count])=>count>0), idle=tasks.filter(([,,count])=>!count);
  const receivable=sum(rows,'receivable'), payable=sum(rows,'payable'), profit=sum(rows,'profit');
  const stage=(href,step,label,value,note,alert=false)=>'<a class="flow-stage'+(alert?' is-alert':'')+'" href="#'+href+'">'+
    '<small>'+step+' '+label+'</small><strong>'+esc(value)+'</strong><span>'+esc(note)+'</span></a>';
  const flow='<nav class="flow-strip" aria-label="업무 흐름">'+[
    stage('purchase','①','원초 매입',won(sum(rows,'kelp')+sum(rows,'green')),
      '매입 관리번호 '+fmt(rows.length)+'개'+(payable>0n?' · 미지급 '+won(payable):''),payable>0n),
    stage('manufacture','②','생산',qty(sum(rows,'production')),producing?'생산중 '+fmt(producing)+'건':'생산중 없음'),
    stage('stock','③','재고',qty(sum(rows,'warehouse')),'위탁처 '+qty(sum(rows,'consignment'))),
    stage('sales','④','판매',won(sum(rows,'net')),
      '판매총액 '+won(sum(rows,'gross'))+(unpricedSales.length?' · 단가 미정 '+fmt(unpricedSales.length)+'건':'')),
    stage('cash','⑤','입금',receivable>0n?'미수 '+won(receivable):'미수 없음','입금 합계 '+won(sum(rows,'received')),receivable>0n)
  ].join('')+'</nav>';
  const todo='<section class="panel todo-panel"><div class="section-head"><h2>처리할 업무'+
    (pending.length?' <span class="task-total">'+fmt(pending.reduce((n,[,,count])=>n+count,0))+'건</span>':'')+'</h2></div>'+
    (pending.length?'<ul class="todo-list">'+pending.map(([href,label,count,amount,go,owed])=>
      '<li><a href="#'+href+'"><span class="todo-count'+(owed?' is-bad':'')+'">'+fmt(count)+'</span>'+
      '<span class="todo-label">'+esc(label)+(amount?'<small>'+esc(amount)+'</small>':'')+'</span>'+
      '<span class="todo-go">'+esc(go)+' →</span></a></li>').join('')+'</ul>':
      '<p class="inline-note">지금 처리할 업무가 없습니다.</p>')+
    (idle.length?'<p class="todo-idle">처리할 것 없음: '+idle.map(([href,label])=>'<a href="#'+href+'">'+esc(label)+'</a>').join(' · ')+'</p>':'')+
    '</section>';
  const money='<section class="panel"><div class="section-head"><h2>정산 현황</h2><a href="#profit">손익 보기</a></div>'+
    [['발생 손익',won(profit),profit<0n],['실제 현금흐름',won(sum(rows,'cash')),false],['원초대금 미지급',won(payable),payable>0n],
     ['위판수수료 미지급',won(sum(rows,'auctionFee')-sum(rows,'auctionPaid')),false],['위탁판매 수수료',won(sum(rows,'commission')),false],
     ['샘플 사용',qty(sum(rows,'samples')),false]]
      .map(([k,v,bad])=>'<div class="summary-item"><span>'+k+'</span><strong'+(bad?' class="negative"':'')+'>'+v+'</strong></div>').join('')+'</section>';
  const recentPanel='<section class="panel"><div class="section-head"><h2>최근 매입 관리번호</h2><a href="#purchase">매입 내역 보기</a></div>'+
    (recent.length?table(['관리번호','매입일','처리 상태','매입원가','창고 재고','판매 미수'],recent.map(r=>{
      const t=rows.find(t=>t.id===r.id)||{};
      const owed=BigInt(t.receivable||0);
      return [action('batch',r.id,r.code),esc(r.date),status(state.calc[r.id]?.completion||'미완료'),
        won(BigInt(t.kelp||0)+BigInt(t.green||0)),qty(t.warehouse||0),owed>0n?'<strong class="negative">'+won(owed)+'</strong>':won(0)];
    })):empty('매입 관리번호를 등록하면 연결 내역이 여기에 표시됩니다.'))+'</section>';
  return flow+'<div class="split">'+todo+money+'</div>'+recentPanel;
}
function tabItems(types){
  const items=types.flatMap(t=>t==='purchasePayment'?[
    ...Object.entries(paymentTabs).map(([key,type])=>[key,paymentLabel({type})]),
    ['auctionFeePayments','위판수수료 지급내역'],
    ...Object.entries(invoiceTabs).map(([key,type])=>[key,purchaseInvoiceLabel(type)]),
    ['auctionFeeInvoices',auctionFeeInvoiceLabel]
  ]:[[t,page==='workLog'?(t==='workLog'?'일용직근로자':'급여근로자'):schema[t].label]]);
  if(page==='data') items.unshift(['purchaseStatistics','매입관리번호별 통계'],['all','전체 자료'],['tradeDocument','발행 문서']);
  if(page==='sales') items.push(['saleCommissionPayment','위탁판매 수수료 지급']);
  if(page==='dispatch') items.push(['freight','화물비 관리']);
  if(page==='auctionDaily') items.unshift(['auctionDaily','위판 간격 조회']);
  if(page==='profit') items.unshift(['profitSummary','손익 요약'],['profitCash','현금흐름']);
  if(page==='manufacture'){
    items[0]=['production','생산중'];
    items.push(['productionCompleted','생산완료'],['productionSummary','생산완료 집계']);
  }
  if(page==='cash'){
    items[0]=['receipt','미입금·잔금 있음'];
    items.push(['receiptCompleted','입금·정산 완료'],['receiptHistory','입금내역']);
  }
  return items;
}
// Pages with many tabs show a row of groups first; only the chosen group's tabs are shown underneath
// (the others stay in the tab list, hidden, so every tab keeps its id and link).
const tabGroups={
  purchase:[['매입',['batch','kelp','green']],['대금 지급',['kelpPayments','greenPayments','auctionFeePayments']],
    ['계산서',['kelpInvoices','greenInvoices','auctionFeeInvoices']]],
  sales:[['판매',['sale']],['계산서',['salesInvoice','feeInvoice']],['수수료 지급',['saleCommissionPayment']]]
};
function tabsFor(types){
  const items=tabItems(types);
  if(!items.length) return '';
  const groups=(tabGroups[page]||[]).map(([label,keys])=>[label,keys.filter(key=>items.some(([k])=>k===key))]).filter(([,keys])=>keys.length);
  const grouped=new Set(groups.flatMap(([,keys])=>keys));
  const active=groups.find(([,keys])=>keys.includes(tab));
  const button=([k,n])=>'<button type="button" class="secondary" role="tab" id="tab-'+k+'" aria-controls="work-tab-panel" tabindex="'+(k===tab?0:-1)+
    '" aria-selected="'+(k===tab)+'" data-action="tab" data-value="'+k+'"'+(grouped.has(k)&&!active?.[1].includes(k)?' hidden':'')+'>'+esc(n)+'</button>';
  const groupRow=groups.length?'<div class="tab-groups" role="group" aria-label="업무 묶음">'+groups.map(([label,keys])=>{
    const on=active?.[0]===label;
    return '<button type="button" class="tab-group" data-action="tab" data-value="'+(on?tab:keys[0])+'" aria-pressed="'+on+'">'+esc(label)+
      (keys.length>1?'<small>'+fmt(keys.length)+'</small>':'')+'</button>';
  }).join('')+'</div>':'';
  const single=groups.length&&active&&active[1].length===1&&items.every(([k])=>grouped.has(k));
  return groupRow+'<div class="tabs'+(groups.length?' sub-tabs':'')+(single?' is-single':'')+'" role="tablist" aria-label="업무 분류">'+items.map(button).join('')+'</div>';
}
// On phones the search conditions fold behind a "검색 조건" button (always shown on wider screens).
let filtersOpen=false;
// Period chips: one click picks a common range; the date fields below still take any range.
function periodOptions(){
  const today=state.today||todayInKorea(), [y,m]=today.split('-').map(Number);
  const pad=n=>String(n).padStart(2,'0'), monthEnd=(year,month)=>year+'-'+pad(month)+'-'+pad(new Date(year,month,0).getDate());
  const [ly,lm]=m===1?[y-1,12]:[y,m-1];
  return [['전체','',''],['이번 달',y+'-'+pad(m)+'-01',monthEnd(y,m)],['지난 달',ly+'-'+pad(lm)+'-01',monthEnd(ly,lm)],
    ['최근 3개월',(m<=2?y-1:y)+'-'+pad((m+9)%12+1)+'-01',monthEnd(y,m)],['올해',y+'-01-01',y+'-12-31']];
}
function periodChips(){
  return periodOptions().map(([label,start,end])=>{
    const on=from===start&&to===end;
    return '<button type="button" class="period-chip" data-action="set-period" data-value="'+start+'|'+end+'" aria-pressed="'+on+'">'+label+'</button>';
  }).join('')+(from||to?(periodOptions().some(([,start,end])=>from===start&&to===end)?'':'<span class="period-custom">'+esc((from||'처음')+' ~ '+(to||'오늘 이후'))+'</span>'):'');
}
async function applyPeriod(nextFrom,nextTo){
  if(nextFrom&&nextTo&&nextFrom>nextTo){notify('조회 시작일이 종료일보다 늦습니다.');return;}
  from=nextFrom;to=nextTo;
  const form=$('range');
  if(form){form.elements.from.value=from;form.elements.to.value=to;}
  if($('period-chips')) $('period-chips').innerHTML=periodChips();
  syncFilterToggle();
  if(['profit','stock'].includes(page)&&!await refreshReport()) return;
  results();
}
function syncFilterToggle(){
  const button=document.querySelector('.filter-toggle');
  if(button) button.textContent='검색 조건'+(query||batch||from||to||completionFilter||purchasePaymentFilter?' · 적용 중':'');
}
function filters(){
  const active=Boolean(query||batch||from||to||completionFilter||purchasePaymentFilter), open=filtersOpen||active;
  return '<div class="period-bar"><div class="period-chips" id="period-chips" role="group" aria-label="조회 기간">'+periodChips()+'</div>'+
    '<button type="button" class="secondary filter-toggle" data-action="toggle-filters" aria-controls="lookup-controls" aria-expanded="'+open+'">'+
    '검색 조건'+(active?' · 적용 중':'')+'</button>'+
    '<section id="lookup-controls" class="controls lookup-controls'+(open?' show':'')+'" aria-label="조회 조건"><div class="lookup-fields">'+
    '<label class="lookup-search">자료 검색<input class="query" id="query" type="search" placeholder="'+
    '번호, 생산자, 거래처, 품목 등" value="'+esc(query)+'"></label>'+
    (tab!=='auctionDaily'?'<label>관리번호<select id="batch-filter"><option value="">전체 관리번호</option>'+
    list('batch').map(r=>'<option value="'+r.id+'" '+(r.id===batch?'selected':'')+'>'+esc(r.code)+'</option>').join('')+'</select></label>':'')+
    (tab==='batch'?'<label>처리 상태<select id="completion-filter">'+[['','전체 처리 상태'],['미완료','미완료 내역'],['완료','완료 내역']].map(([value,label])=>
      '<option value="'+value+'" '+(completionFilter===value?'selected':'')+'>'+label+'</option>').join('')+'</select></label>':'')+
    (paymentTabs[tab]||tab==='auctionFeePayments'?'<label>지급 상태<select id="purchase-payment-filter"><option value="">전체 지급 상태</option>'+
      purchasePaymentStatuses.filter(label=>tab!=='auctionFeePayments'||label!=='일부 지급')
        .map(label=>'<option'+(purchasePaymentFilter===label?' selected':'')+'>'+label+'</option>').join('')+'</select></label>':'')+
    '</div>'+
    '<form id="range"><label>시작일<input type="date" name="from" value="'+esc(from)+'"></label><label>종료일<input type="date" name="to" value="'+esc(to)+'"></label>'+
    action('reset','','초기화')+'</form></section></div>';
}
function linkedSearchNames(row){
  if(!row) return [];
  const calc=state.calc[row.id]||{};
  const order=records.get(calc.contractOrderId||row.contractOrder);
  const batchId=calc.batchId||(row.type==='batch'?row.id:row.batch);
  return [row.producer,row.producerName,row.client,order?.client,...(batchProducerNames.get(batchId)||[])];
}
function matches(r,date=r.date){
  if(dashboardTask==='unpriced'&&r.type==='sale'&&!state.calc[r.id]?.ratePending) return false;
  if(batch&&!['workLog','workCalendarEntry','workCalendarWorker','workCalendarTime','workCalendarPayment',
    'workDayClose','auctionInterval','operatingExpense','operatingExpenseCategory'].includes(r.type)&&parent(r)?.id!==batch) return false;
  if((from||to)&&(!date||(from&&date<from)||(to&&date>to))) return false;
  if(!query.trim()) return true;
  return searchText(query,rlabel(r),schema[r.type].label,parent(r)?.code,...linkedSearchNames(r),
    r.type==='load'||r.type==='production'?receiptProducer(r):r.type==='sale'?saleProducerGroup(r)?.label:'',
    ...schema[r.type].fields.map(f=>plain(r,f)),...Object.values(state.calc[r.id]||{}));
}
const commissionSettlementLabel=value=>value==='수수료 필요 없음'?'수수료 정산 불필요':value;
function plain(r,f){
  if(f.key==='commissionSettlement') return commissionSettlementLabel(r[f.key]);
  if(r.type==='load'&&f.key==='freightPaid'&&records.get(r.id)===r&&state.calc[r.id]?.freightPaymentStatus)
    return freightPaymentLabel(r);
  const v=r[f.key];
  if(r.type==='contractOrder'&&f.key==='rawNets'&&v!==undefined) return group(v)+' '+(r.rawUnit||'망');
  if(r.type==='workLog'&&f.key==='employment') return workEmployment(v);
  if(r.type==='load'&&f.key==='production'&&records.has(v)) return purchaseLoadProductionLabel(records.get(v));
  if(f.type==='ref') return rlabel(records.get(v))||v;
  if(f.type==='file') return v?.name;
  if(f.type==='money' && v!==undefined) return won(v);
  if(f.type==='int'||f.type==='decimal') return group(v);
  return Array.isArray(v)?v.map(group).join(' / '):v;
}
const exportViews=new Map();
// Export is a secondary task: one 내보내기 ▾ menu, so the page's 등록 button stays the only strong action.
function exportButtons(key,params,getRows,caption='조회 결과'){
  exportViews.set(key,{params,getRows});
  return '<details class="row-more export-menu"><summary>내보내기</summary><div class="row-more-items">'+
    action('export-view',key+'|xlsx',caption+' Excel (.xlsx)')+action('export-view',key+'|csv',caption+' CSV (.csv)')+'</div></details>';
}
async function exportView(value){
  const [key,format]=value.split('|');
  const view=exportViews.get(key);
  if(!view) return;
  const response=await fetch('/api/export.'+format+'?'+new URLSearchParams(view.params),{
    method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({ids:view.getRows().map(row=>row.id)})
  });
  if(!response.ok) throw new Error((await readJson(response)).error||'내보내기에 실패했습니다.');
  const url=URL.createObjectURL(await response.blob());
  const link=document.createElement('a');
  link.href=url;link.download='seaweed-'+state.today+'.'+format;link.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
}
function visibleRecords(type,include=()=>true){
  const prod=page==='manufacture'&&type==='production', completed=tab==='productionCompleted';
  return (type==='all'?state.records:list(type)).filter(r=>include(r)&&
    (page!=='data'||(!state.calc[r.id]?.contractOrderId&&!['contractProductItem','contractFeeRate'].includes(r.type)))&&
    matches(r,prod&&completed?r.completedDate||r.date:r.date)&&
    (!prod||(r.status==='생산완료')===completed)&&
    (type!=='batch'||!completionFilter||state.calc[r.id]?.completion===completionFilter));
}
// Row buttons: clicking the row (or its name) opens the detail, so only 수정 stays visible;
// less frequent actions open from a 더보기 menu.
function rowActions(r,extra=''){
  return '<div class="actions row-actions" data-row-open="'+esc(r.id)+'">'+action('edit',r.id,'수정')+
    (extra?'<details class="row-more"><summary>더보기</summary><div class="row-more-items">'+extra+'</div></details>':'')+'</div>';
}
function recordTable(type,include=()=>true){
  const groupByProductionDate=page==='manufacture'&&type==='production';
  const productionComplete=tab==='productionCompleted';
  const showProductionBoxes=groupByProductionDate&&productionComplete;
  const dateOf=r=>groupByProductionDate&&productionComplete?r.completedDate||r.date:r.date;
  const rows=visibleRecords(type,include).sort((a,b)=>{
    const get=r=>sort.key==='completion'?state.calc[r.id]?.completion:sort.key==='batch'?parent(r)?.code:
      sort.key==='type'?schema[r.type].label:sort.key==='label'?rlabel(r):sort.key==='date'?dateOf(r):
      sort.key==='producerName'&&groupByProductionDate?receiptProducer(r):r[sort.key];
    return sort.dir*String(get(a)||'').localeCompare(String(get(b)||''),'ko',{numeric:true});
  });
  const showPurchaseProgress=page==='purchase'&&['batch','kelp','green'].includes(type);
  const purchasesByBatch=new Map();
  if(showPurchaseProgress&&type==='batch'){
    for(const purchase of state.records){
      if(!['kelp','green'].includes(purchase.type)) continue;
      if(!purchasesByBatch.has(purchase.batch)) purchasesByBatch.set(purchase.batch,[]);
      purchasesByBatch.get(purchase.batch).push(purchase);
    }
  }
  const showProducer=page==='purchase'&&type==='kelp';
  const showSaleRate=page==='sales'&&type==='sale';
  const groupByLoadDate=page==='dispatch'&&type==='load';
  const groupByPurchaseDate=page==='purchase'&&['batch','kelp','green'].includes(type);
  const dateLabel=groupByLoadDate?'상차일자':groupByProductionDate?(productionComplete?'생산완료일':'생산일'):
    groupByPurchaseDate?'매입일자':'일자';
  // A 매입 관리번호 row is its own number, so it needs no separate 관리번호 column; its 처리 현황 already says
  // what 주요 내역 would repeat.
  const ownBatch=type==='batch', progressOnly=showPurchaseProgress&&type==='batch';
  const headers=[['label','자료'],...(ownBatch?[]:[['batch','관리번호']]),...(groupByProductionDate?[['producerName','생산자']]:[]),['date',groupByLoadDate?'상차일·시각':type==='receipt'?'입금일·시각':dateLabel],
    ...(showProducer?[['producer','원초 생산자']]:[]),type==='batch'?['completion','처리 상태']:['type','구분'],
    ...(groupByLoadDate?[['vehicle','차량번호'],['boxes','박스·낱속 수량']]:[]),
    ...(showSaleRate?[['rate','속당 판매단가']]:[])];
  const columns=[...headers.map(([k,l])=>action('sort',k,l+(sort.key===k?(sort.dir>0?' ↑':' ↓'):''))),
    ...(showSaleRate?['생산자','판매 박스·낱속','총 판매 속수']:[]),
    ...(groupByLoadDate?['생산자']:[]),...(groupByProductionDate?['제품 구분','제품 중량']:[]),
    ...(showProductionBoxes?['최종 생산 박스·낱속']:[]),
    ...(showPurchaseProgress?['매입 처리 현황']:[]),...(progressOnly?[]:['주요 내역']),'관리'];
  const cells=r=>[
    '<button type="button" class="record-key" data-action="view" data-value="'+esc(r.id)+'">'+esc(rlabel(r))+'</button>',...(ownBatch?[]:[parent(r)?action('batch',parent(r).id,parent(r).code):'—']),
    ...(groupByProductionDate?[esc(receiptProducer(r))]:[]),
    esc(displayDateTime(dateOf(r),['load','receipt'].includes(r.type)?r.time:undefined)),...(showProducer?[esc(r.producer?.trim()||'미등록')]:[]),
    type==='batch'?status(state.calc[r.id]?.completion||'미완료'):
      esc(recordTypeLabel(r)),
    ...(groupByLoadDate?[esc(r.vehicle?.trim()||'미입력'),fmt(r.boxes)+'박스'+(r.loose?' '+qty(r.loose):''),esc(receiptProducer(r))]:[]),
    ...(groupByProductionDate?[esc(r.productStyle||'—'),r.productWeight?esc(group(r.productWeight))+' g/속':'—']:[]),
    ...(showProductionBoxes?[productionBoxQuantity(r)]:[]),
    ...(showSaleRate?[r.rate===undefined?status('미수 · 단가 미정'):won(r.rate)]:[]),
    ...(showSaleRate?[esc(receiptProducer(r)),receiptPackaging([r]),qty(r.quantity)]:[]),
    ...(showPurchaseProgress?[purchaseProgressView(r.type==='batch'?purchasesByBatch.get(r.id)||[]:[r],r.type==='batch',true)]:[]),
    ...(progressOnly?[]:[summary(r,showProducer)]),
    rowActions(r,
      (r.type==='load'?loadPrintActions(r)+(r.tripId&&!r.freightOwner&&!list('load').some(row=>row.freightOwner===r.id)&&
        list('load').filter(row=>row.tripId===r.tripId).length>1?action('split-load-trip',r.id,'운행에서 분리'):''):'')+
      (canPay(r)?action('related','purchasePayment|purchase|'+r.id,paymentLabel(r)+' 등록'):'')+
      (['kelp','green'].includes(r.type)&&state.calc[r.id]?.paid>0?action('view',r.id,'지급내역'):'')+
      (r.type==='kelp'?action('fee',r.id,'위판수수료'):'')+
      (r.type==='sale'&&state.calc[r.id]?.balance>0?action('offset-sale',r.id,'화물비 상계'):''))
  ];
  if(showSaleRate){
    const direction=sort.key==='batch'?sort.dir:-1;
    return ['공장 직판매','위탁판매'].map(kind=>{
      const renderBatches=entries=>{
        const byBatch=new Map();
        for(const sale of entries){
          const code=parent(sale)?.code||'미연결';
          if(!byBatch.has(code)) byBatch.set(code,[]);
          byBatch.get(code).push(sale);
        }
        return [...byBatch].sort(([a],[b])=>direction*a.localeCompare(b,'ko',{numeric:true})).map(([code,sales])=>{
          const totals=sales.map(r=>state.calc[r.id]);
          return '<section class="record-group"><h4>'+esc(code)+' <span>'+fmt(sales.length)+'건 · '+
            receiptPackaging(sales)+' · 판매총액 '+won(sum(totals,'gross'))+' · 정산금액 '+won(sum(totals,'settlementAmount'))+
            '</span></h4>'+table(columns,sales.map(cells),true)+'</section>';
        }).join('');
      };
      const entries=rows.filter(row=>row.kind===kind);
      return '<section class="record-group"><h2>'+kind+' <small>'+fmt(entries.length)+'건</small></h2>'+
        '<p class="inline-note">입금·상계 후 미수 잔액이 0원이면 완료로 표시합니다.</p>'+
        saleCompletionGroups(kind==='공장 직판매'?'factory':'consignment',entries,
          row=>state.calc[row.id]?.balance===0,renderBatches,['입금·정산 미완료','입금·정산 완료'],'판매대금 처리 상태')+'</section>';
    }).join('');
  }
  if(!rows.length) return empty();
  if(!groupByLoadDate&&!groupByProductionDate&&!groupByPurchaseDate) return table(columns,rows.map(cells),type==='receipt');
  const byDate=new Map();
  for(const row of rows){
    const date=dateOf(row);
    if(!byDate.has(date)) byDate.set(date,[]);
    byDate.get(date).push(row);
  }
  const direction=sort.key==='date'?sort.dir:-1;
  if(groupByPurchaseDate) return [...byDate].sort(([a],[b])=>direction*a.localeCompare(b)).map(([date,purchases])=>{
    const totals=purchases.map(r=>state.calc[r.id]);
    const quantity=type==='kelp'?'총중량 '+fmt(totals.reduce((weight,r)=>weight+r.weight,0))+'kg':
      type==='green'?'매입 망수 '+fmt(Number(purchases.reduce((total,r)=>total+scaled(r.nets),0n))/1000)+'망':'';
    const note=quantity?' · '+quantity+' · 매입금액 '+won(sum(totals,'gross')):'';
    return '<section class="record-group"><h3>'+esc(date)+' <span>'+fmt(purchases.length)+'건'+note+
      '</span></h3>'+table(columns,purchases.map(cells))+'</section>';
  }).join('');
  if(groupByProductionDate) return [...byDate].sort(([a],[b])=>direction*a.localeCompare(b)).map(([date,productions])=>
    '<section class="record-group"><h3>'+esc(date)+' <span>'+fmt(productions.length)+'건 · '+
    (productionComplete?'최종 생산 합계 ':'생산 합계 ')+qty(sum(productions.map(r=>state.calc[r.id]),'quantity'))+
    '</span></h3>'+table(columns,productions.map(cells))+'</section>').join('');
  const packages=loads=>{
    const loose=sum(loads,'loose');
    return fmt(sum(loads,'boxes'))+'박스'+(loose?' '+qty(loose):'');
  };
  const loadTotals=loads=>{
    const types=[
      ['판매',loads.filter(r=>['위탁판매','공장 직판매'].includes(r.purpose))],
      ['샘플',loads.filter(r=>r.purpose==='샘플')],
      ['기타 이동',loads.filter(r=>!['위탁판매','공장 직판매','샘플'].includes(r.purpose))]
    ].filter(([label,items])=>label!=='기타 이동'||items.length);
    const breakdown=types.map(([label,items])=>label+' '+packages(items)).join(' · ')+' · 합계 ';
    return fmt(loads.length)+'건 · '+breakdown+packages(loads)+' · 총 '+qty(sum(loads.map(r=>state.calc[r.id]),'quantity'));
  };
  return [...byDate].sort(([a],[b])=>direction*a.localeCompare(b)).map(([date,loads])=>{
    const byVehicle=new Map();
    for(const load of loads){
      const vehicle=load.method==='화물'?loadTripKey(load):normalizedVehicle(load.vehicle);
      if(!byVehicle.has(vehicle)) byVehicle.set(vehicle,[]);
      byVehicle.get(vehicle).push(load);
    }
    const vehicleCount=[...byVehicle.values()].filter(entries=>normalizedVehicle(entries[0].vehicle)).length;
    const vehicles=[...byVehicle].sort(([a],[b])=>Number(!a)-Number(!b)||a.localeCompare(b,'ko',{numeric:true}));
    return '<section class="record-group"><h3>'+esc(date)+' <span>차량 '+fmt(vehicleCount)+'대 · 상차 '+
      loadTotals(loads)+'</span></h3>'+vehicles.map(([,entries])=>
      '<section class="vehicle-group"><h4>'+esc('차량번호 '+(entries[0].vehicle?.trim()||'미입력')+' · '+(entries[0].time||'시각 미입력'))+
      ' <span>'+loadTotals(entries)+'</span></h4><div class="actions">'+action('view-load-trip',entries[0].id,'운행 상세')+'</div>'+table(columns,entries.map(cells),true)+'</section>').join('')+'</section>';
  }).join('');
}
// Shared with purchase-views.js, so it is declared before that module is created.
const saleCompletionSelection=new Map();
const purchaseViews=createPurchaseViews({V:{get state(){return state;},set state(value){state=value;},get page(){return page;},set page(value){page=value;},get report(){return report;},set report(value){report=value;},get from(){return from;},set from(value){from=value;},get to(){return to;},set to(value){to=value;},get tab(){return tab;},set tab(value){tab=value;},get purchasePaymentFilter(){return purchasePaymentFilter;},set purchasePaymentFilter(value){purchasePaymentFilter=value;},get detailRecordId(){return detailRecordId;},set detailRecordId(value){detailRecordId=value;}},
  rlabel,summary,statusGroupButtons,purchaseInvoiceLabel,list,matches,parent,exportButtons,saleCompletionSelection,auctionFeeInvoiceLabel,canPay,paymentLabel,companyPrintBrand});
const {invoiceChecklist,invoiceState,purchaseProgressView,invoiceChecklistDetail,batchPurchasePaymentDetail,batchProfitDetail,datedPurchaseTable,purchaseInvoicePanel,auctionFeePaymentPanel,auctionFeeInvoicePanel,purchasePaymentPanel,freightPaymentLabel,freightPanel,purchaseStatistics,purchaseStatisticsPanel,purchaseStatisticsReport,viewPurchaseStatistics}=purchaseViews;
function summary(r,producerShown=false){
  const a=state.calc[r.id]||{};
  const values={
    batch:r.type==='batch'?invoiceChecklist(r.id).map(([name,entries,key])=>{
      const counts=new Map();
      for(const entry of entries){const value=invoiceState(entry,key);counts.set(value,(counts.get(value)||0)+1);}
      return name+' '+([...counts].map(([value,count])=>value+' '+fmt(count)+'건').join(' / ')||'해당 없음');
    }):[],
    kelp:[r.item,producerShown?'':r.producer,r.broker,fmt(a.weight)+'kg','매입 '+won(a.gross),
      '위판수수료 '+(feeRequirement(r)==='지급 필요'?won(a.fee):'해당 없음'),'지급 '+won(a.paid),'미지급 '+won(a.balance)],
    purchaseItem:[r.name],
    auctionKind:[r.name],
    green:[r.supplier,won(a.gross),'지급 '+won(a.paid),'미지급 '+won(a.balance)],
    production:[r.product,r.producerName||'혼합 생산',r.status,(r.status==='생산완료'?'최종 생산량 ':'생산량 ')+qty(a.quantity),
      a.earlySaleQuantity?'생산중 판매 '+qty(a.earlySaleQuantity):'','창고 '+qty(a.stock)],
    load:[r.destination,r.purpose,r.sampleTiming||r.dispatchTiming,r.freightOwner?'공동화물 '+rlabel(records.get(r.freightOwner)):'',qty(a.quantity),a.stock===undefined?'':
      (r.purpose==='샘플'?'위탁처 샘플 잔량 ':r.purpose==='위탁판매'?'위탁처 판매 전 잔량 ':'상차처 잔여 ') + qty(a.stock)],
    sale:[saleProducerGroup(r)?.label,r.kind,r.buyer||a.destination,a.ratePending?'':won(a.settlementAmount),a.status,a.ratePending?'':'미수 '+won(a.balance)],
    receipt:[rlabel(records.get(r.sale)),receiptProducer(records.get(r.sale)),r.payer?'입금자 '+r.payer:'',
      r.payerDiffers==='다름'?'구매자와 다름':'',r.method,won(r.amount)],
    purchasePayment:[rlabel(records.get(r.purchase)),r.method,won(r.amount)],
    salesInvoice:[r.supplier,r.recipient,r.approval,won(r.amount)],
    feeInvoice:[r.supplier,r.recipient,r.approval,won(r.amount)],
    saleCommissionPayment:[rlabel(records.get(r.sale)),r.commissionPaymentScope,r.commissionPaymentGroup?.slice(0,8),r.method,won(r.amount)],
    adjustment:[r.kind,qty(r.quantity),r.memo],
    expense:[r.item,won(r.amount),'지급 '+won(r.paid)],
    contractOrder:[r.client,r.product,qty(a.quantity),'미수 '+won(a.balance)],
    contractProductItem:[r.name],
    contractProduct:[r.status,qty(a.quantity),'공장창고 재고 '+qty(a.stock)],
    contractDispatch:[contractDispatchKind(r),r.purpose,r.sampleTiming,r.purpose==='의뢰인 인도'?'':r.destination,qty(a.quantity)],
    contractSale:[a.saleKind,qty(r.quantity),a.gross==null?'':won(a.gross),r.proceedsRecipient?'입금처 '+r.proceedsRecipient:'',
      r.proceedsAmount?won(r.proceedsAmount)+' 입금':'' ],
    contractReturn:[qty(r.quantity),r.memo],
    contractFee:[r.settlementKind||'정산 구분 미지정',qty(r.quantity),won(a.gross),'미수 '+won(a.balance)],
    contractReceipt:[won(r.amount),r.method,r.payer],
    contractInvoice:[r.recipient,won(r.amount),r.approval],
    contractTradeInvoice:[r.kind,r.party,won(r.amount),r.approval],
    auctionInterval:[r.seller,r.seaweedKind,fmt(Number(r.quantity))+' '+r.quantityUnit],
    workCalendarEntry:[r.name,workShiftSlots[r.shift-1]?.label,'근로자 '+r.position,r.attendance||'체크'],
    workCalendarWorker:[r.name,r.dailyPay===undefined?'':won(r.dailyPay)],
    salariedShift:[r.shift,r.name,r.shiftStart+'~'+r.shiftEnd,r.task],
    salariedWorkerStart:['급여근로자 '+r.worker,r.date],
    salariedWorkerName:['급여근로자 '+r.worker,r.name],
    salariedAttendance:['근로자 '+r.worker,r.shift+' 근무'],
    workCalendarTime:[r.kind,r.time],
    workCalendarPayment:[r.name,won(r.amount),r.paidDate],
    operatingExpense:[r.category,r.item,r.vendor,won(r.amount),r.paymentDate,r.invoiceState||'미처리',r.invoiceProcessedDate],
    operatingExpenseCategory:[r.name,r.requiresKind],
    workDayClose:['일당 계산 완료'],
    workLog:[r.name,r.task,won(a.gross),'지급 '+won(a.paid),'미지급 '+won(a.balance)],
    file:[r.attachment?.name,rlabel(records.get(r.invoice))]
  }[r.type];
  // Types without an entry (회사 정보, 매입 관리번호, 발행 문서 등) show no one-line summary instead of breaking the list.
  return '<span>'+(values||[]).filter(Boolean).map(esc).join(' · ')+'</span>';
}
function reportRangeLabel(){
  return report?.range?'<p class="inline-note">적용 기간 '+esc((report.range.from||'시작일 제한 없음')+' ~ '+(report.range.to||'종료일 제한 없음'))+'</p>':'';
}
function stockPanel(){
  return renderStockPanel({view:report||state,report,records,batch,query,to,batchProducerNames,showEmptyStock,
    list,receiptProducer,searchText,bucket,fmt,qty,sum,metric,action,table,esc,status,empty});
}
function profitPanel(cash=false){
  const rows=(report||state).rows.filter(r=>(!batch||r.id===batch)&&(!query||searchText(query,r.code,...(batchProducerNames.get(r.id)||[]))))
    .sort((a,b)=>b.code.localeCompare(a.code,'ko',{numeric:true}));
  const cost=entries=>sum(entries,'kelp')+sum(entries,'green')+sum(entries,'auctionFee')+sum(entries,'productionCost')+sum(entries,'freightCost');
  const paid=entries=>sum(entries,'purchasePaid')+sum(entries,'auctionPaid')+sum(entries,'productionPaid')+sum(entries,'freightPaid')+sum(entries,'commissionCashPaid');
  const result=value=>'<strong'+(value<0?' class="negative"':'')+'>'+won(value)+'</strong>';
  const metrics=cash?metric('실제 입금',won(sum(rows,'received')))+metric('실제 지급',won(paid(rows)),'화물비 현금 지급 포함')+
    metric('순현금흐름',won(sum(rows,'cash')),'실제 입금 − 실제 지급',true):
    metric('순매출',won(sum(rows,'net')),'판매총액 − 위탁판매 수수료')+
    metric('원가·비용',won(cost(rows)),'원초·파래·위판수수료·생산비·화물비')+
    metric('발생 손익',won(sum(rows,'profit')),'순매출 − 원가·비용',true);
  const columns=cash?['매입관리번호','실제 입금','실제 지급','순현금흐름','매입 미지급','판매 미수']:
    ['매입관리번호','판매총액','위탁판매 수수료','순매출','원가·비용','발생 손익'];
  const note=cash?'기간 조회 시 입금·지급은 실제 입출금일을 적용합니다. 미수·미지급은 조회 기간 판매·매입의 현재 잔액입니다.':
    '화물비는 상차일 기준이며 묶음 화물비는 상차 속수에 비례해 배분합니다.';
  return '<div class="metrics">'+metrics+'</div><section class="panel profit-totals"><h2>매입관리번호별 '+(cash?'현금흐름':'손익 요약')+'</h2>'+
    '<p class="inline-note">'+note+'</p>'+
    (rows.length?table(columns,rows.map(r=>[action('batch',r.id,r.code),...(cash?
      [won(r.received),won(paid([r])),result(r.cash),won(r.payable),won(r.receivable)]:
      [won(r.gross),won(r.commission),won(r.net),won(cost([r])),result(r.profit)])])):empty())+'</section>';
}
function backupPanel(){
  return '<section class="panel"><h2>자료 내보내기</h2><div class="actions"><a class="button secondary" href="/api/export.xlsx?scope=purchase">Excel 다운로드</a><a class="button secondary" href="/api/export.csv?scope=purchase">CSV 다운로드</a></div></section>'+
   '<section class="panel"><h2>자동 백업</h2><div id="auto-backup-status" aria-live="polite">불러오는 중입니다.</div></section>'+
   '<section class="panel"><h2>백업 및 복원</h2><p class="inline-note">백업 파일에는 업무 자료, 변경이력, 계산서 첨부 원본이 포함됩니다. 복원하면 현재 업무 자료가 선택한 백업으로 교체됩니다.</p>'+
   '<div class="actions">'+action('download-json-backup','','장부 JSON 백업','primary')+'<a class="button secondary" href="/api/backup.sqlite">계정 포함 SQLite 백업</a><input aria-label="복원할 장부 JSON 백업" type="file" id="restore-file" accept=".json,application/json">'+action('restore','','JSON 복원 검토','danger')+'</div><div id="restore-review" aria-live="polite"></div><p class="inline-note">장부 JSON은 이 화면에서 복원합니다. 계정이 포함된 SQLite 백업은 서버에서 복원합니다.</p></section>';
}
const koreaTimestamp=iso=>new Date(iso).toLocaleString('sv-SE',{timeZone:'Asia/Seoul'}).slice(0,16);
async function loadBackupStatus(){
  const outlet=$('auto-backup-status');
  if(!outlet) return;
  try{
    const info=await api('backup-status');
    if(!outlet.isConnected) return;
    if(!info.enabled){outlet.innerHTML='<p class="inline-note">자동 백업이 꺼져 있습니다. 서버의 LEDGER_BACKUP 설정을 확인하세요.</p>';return;}
    const latest=info.backups[0];
    outlet.innerHTML='<p>'+esc(info.intervalHours)+'시간마다 자동으로 백업하고 최근 '+esc(info.keep)+'개를 보관합니다. 계정은 포함되며 로그인 세션은 제외됩니다.</p>'+
      '<p>최근 백업: '+(latest?esc(koreaTimestamp(latest.at))+' · '+esc(latest.name)+' · '+fmt(Math.ceil(latest.size/1024))+'KB':'아직 없음')+'</p>'+
      (info.error?'<p class="alert" role="alert">최근 자동 백업 실패 ('+esc(koreaTimestamp(info.error.at))+'): '+esc(info.error.message)+'</p>':'')+
      '<p class="inline-note">저장 위치: '+esc(info.dir)+' · 보관 중 '+fmt(info.backups.length)+'개. 같은 디스크 고장에 대비해 이 폴더를 다른 장치에도 복사해 두세요.</p>'+
      '<div class="actions">'+action('run-auto-backup','','지금 백업','secondary')+'</div>';
  }catch(error){if(outlet.isConnected) outlet.textContent=error.message;}
}
function auditPanel(){
  const rows=history;
  return '<section class="panel audit-panel"><h2>변경이력</h2><form id="history-filters" class="controls">'+
    [['q','관리번호·내용','search'],['actor','작업자','search'],['from','시작일','date'],['to','종료일','date']]
      .map(([key,label,type])=>'<label class="field">'+label+'<input name="'+key+'" type="'+type+'" value="'+esc(historyFilters[key]||'')+'"></label>').join('')+
    '<button type="submit" class="primary">이력 검색</button></form>'+
    (rows.length?rows.map(h=>'<details><summary><span class="audit-summary"><strong>'+esc(rlabel(h.after||h.before)||h.id||h.action)+'</strong>'+
      '<span class="audit-operation">'+esc(h.action)+(h.actor?' · '+esc(h.actor):'')+(h.imported?' · 백업에서 가져온 기록':'')+'</span><time datetime="'+esc(h.at)+'">'+
      esc(new Date(h.at).toLocaleString('ko-KR',{timeZone:'Asia/Seoul'}))+'</time></span></summary>'+
      '<h3>변경 전</h3>'+auditRecord(h.before)+'<h3>변경 후</h3>'+auditRecord(h.after)+'</details>').join(''):empty())+
    (historyLoading?'<p class="inline-note" role="status">변경이력을 불러오는 중입니다.</p>':
      !historyComplete?action('more','','이전 이력 불러오기'):'')+'</section>';
}
function auditRecord(r){
  if(r?.type==='accountAudit') return table(['아이디','역할','계정 상태','업무 권한','임시 비밀번호 상태'],[[
    esc(r.name),r.role==='admin'?'관리자':'일반 사용자',r.active?'활성':'비활성',
    esc(r.permissions.map(right=>staffPermissionLabels[right]||right).join(' · ')||'—'),
    r.mustChange?'변경 필요':'—'
  ]]);
  return r&&Object.hasOwn(schema,r.type)?fieldGrid(r):'<p class="subtle">없음</p>';
}
const panelTitle=t=>t==='all'?'전체 자료':schema[t]?.label||'';
function packedBoxQuantity(quantity,units){
  const count=BigInt(quantity), size=BigInt(units);
  if(!size) return qty(count)+' (낱속)';
  const loose=count%size;
  return fmt(count/size)+'박스'+(loose?' '+qty(loose):'');
}
function saleCompletionGroups(group,rows,isComplete,renderRows,labels=['미완료','완료'],groupLabel='판매 완료 상태'){
  const groups=[false,true].map(completed=>{
    const entries=rows.filter(row=>isComplete(row)===completed);
    return {entries,key:completed?'complete':'pending',label:labels[Number(completed)]};
  });
  return statusGroupButtons(group,groups,renderRows,groupLabel);
}
function statusGroupButtons(group,groups,renderRows,groupLabel){
  const previous=saleCompletionSelection.get(group);
  const selected=groups.some(({key})=>key===previous)?previous:groups[0].key;
  const buttons=groups.map(({entries,key,label})=>
    '<button type="button" class="'+(key===selected?'primary':'secondary')+'" data-action="sale-completion" data-value="'+key+
    '" aria-controls="sale-completion-'+group+'-'+key+'" aria-pressed="'+(key===selected)+'">'+
    label+' '+fmt(entries.length)+'건</button>').join('');
  const panels=groups.map(({entries,key})=>
    '<div id="sale-completion-'+group+'-'+key+'" data-sale-completion-panel="'+key+'"'+(key===selected?'':' hidden')+'>'+
    (entries.length?renderRows(entries,key):empty('조회 조건에 맞는 내역이 없습니다.'))+'</div>').join('');
  return '<div data-sale-completion-group="'+group+'"><div class="actions status-switch" role="group" aria-label="'+esc(groupLabel)+'">'+
    buttons+'</div>'+panels+'</div>';
}
function dispatchQueuePanel(){
  const stock=row=>state.calc[row.id]?.stock??0;
  const waiting=list('production').filter(row=>stock(row)>0&&matches(row)).sort((a,b)=>
    b.date.localeCompare(a.date)||a.code.localeCompare(b.code,'ko',{numeric:true}));
  const completed=list('load').filter(load=>{
    const production=records.get(load.production);
    return production&&(matches(load)||matches(production,load.date));
  }).sort((a,b)=>b.date.localeCompare(a.date)||a.code.localeCompare(b.code,'ko',{numeric:true}));
  const columns=['생산번호','매입관리번호','생산자','생산 상태'];
  const productionCells=row=>[
    action('view',row.id,row.code),esc(parent(row)?.code||'—'),esc(receiptProducer(row)),status(row.status)
  ];
  const renderWaiting=entries=>{
    const bySize=new Map();
    let totalBoxes=0n, totalLoose=0n, totalUnits=0n;
    for(const row of entries){
      const size=BigInt(row.units||0), units=BigInt(stock(row));
      const {boxes,loose}=countPackedStock(units,size);
      if(!bySize.has(size)) bySize.set(size,{boxes:0n,loose:0n});
      const group=bySize.get(size);
      group.boxes+=boxes;
      group.loose+=loose;
      totalBoxes+=boxes;
      totalLoose+=loose;
      totalUnits+=units;
    }
    const packaging=(boxes,loose)=>fmt(boxes)+'박스'+(loose?' + 낱속 '+qty(loose):'');
    const summary='<div class="metrics">'+
      metric('전체 상차대기',packaging(totalBoxes,totalLoose),'총 '+qty(totalUnits),true)+
      [...bySize].sort(([a],[b])=>Number(a-b)).map(([size,{boxes,loose}])=>
        metric(size?'박스당 '+qty(size):'포장 규격 미등록',packaging(boxes,loose))).join('')+'</div>';
    return summary+datedPurchaseTable(entries,
      [...columns,'공장창고 재고 (박스·낱속)','공장창고 재고 (속)','관리'],
      row=>[...productionCells(row),packedBoxQuantity(stock(row),row.units),qty(stock(row)),
        action('related','load|production|'+row.id,'상차 등록','primary')]);
  };
  const renderCompleted=entries=>datedPurchaseTable(entries,
    ['상차번호',...columns,'차량번호','상차수량 (박스·낱속)','상차수량 (속)','상차명세서'],
    load=>[action('view',load.id,load.code),...productionCells(records.get(load.production)),
      esc(load.vehicle?.trim()||'미입력'),packedBoxQuantity(state.calc[load.id]?.quantity??0,load.units),
      qty(state.calc[load.id]?.quantity??0),'<div class="actions">'+loadPrintActions(load)+'</div>']);
  return '<section class="panel"><h2>공장창고 재고별 상차 현황</h2>'+
    '<p class="inline-note">상차대기는 공장창고 잔량이 있는 생산 건을 생산일별로 표시합니다. 상차완료는 저장된 상차 내역을 상차일별로 표시합니다. 부분 상차 후 남은 수량은 상차대기에 표시됩니다.</p>'+
    statusGroupButtons('dispatch-queue',[
      {key:'pending',label:'상차대기',entries:waiting},{key:'complete',label:'상차완료',entries:completed}
    ],(entries,key)=>key==='complete'?renderCompleted(entries):renderWaiting(entries),'상차 상태')+'</section>';
}
function saleStockLabel(count,packageUnits,source){
  const size=Number(ungroup(packageUnits)||source?.units||0);
  return qty(count)+(Number.isSafeInteger(size)&&size>0&&size<=1_000_000_000_000?
    ' ('+(count<0?'-':'')+packedBoxQuantity(Math.abs(count),size)+')':'');
}
function productionBoxQuantity(production){
  return packedBoxQuantity(state.calc[production.id].quantity,production.units)+
    (production.units?' <small>(박스당 '+qty(production.units)+')</small>':'');
}
function productionSummaryPanel(){
  const productionsByBatch=new Map();
  const rawByBatch=new Map();
  for(const r of state.records){
    const grouped=r.type==='production'?productionsByBatch:r.type==='kelp'?rawByBatch:null;
    if(!grouped) continue;
    if(!grouped.has(r.batch)) grouped.set(r.batch,[]);
    grouped.get(r.batch).push(r);
  }
  const totalsByBatch=new Map(state.rows.map(row=>[row.id,row]));
  const rows=list('batch').filter(r=>{
    const productions=productionsByBatch.get(r.id);
    return productions?.every(p=>p.status==='생산완료')&&
      productions.some(p=>matches(p,p.completedDate||p.date));
  }).sort((a,b)=>b.code.localeCompare(a.code,'ko',{numeric:true}));
  return '<section class="panel"><h2>생산완료 집계</h2>'+
    '<p class="inline-note">연결된 생산 건이 모두 완료된 매입관리번호를 집계합니다. 매입 망수에는 위판금액 계산에 적용한 망수를 사용합니다.</p>'+
    (rows.length?table(['매입관리번호','생산자','제품 구분·중량','총 생산속수','박스·낱속 환산','매입 망수','1망당 생산량','원초 매입원가','중개수수료','파래대금','원초 원가 합계','1속당 원가'],rows.map(r=>{
      const totals=totalsByBatch.get(r.id);
      const quantity=BigInt(totals.production);
      const byPackageSize=new Map();
      const descriptions=new Set();
      const producers=new Set();
      for(const production of productionsByBatch.get(r.id)){
        producers.add(receiptProducer(production));
        const size=BigInt(production.units);
        byPackageSize.set(size,(byPackageSize.get(size)||0n)+BigInt(state.calc[production.id].quantity));
        if(production.productStyle||production.productWeight)
          descriptions.add([production.productStyle,production.productWeight&&group(production.productWeight)+' g/속'].filter(Boolean).join(' · '));
      }
      const packaging=[...byPackageSize].map(([size,count])=>size>0n?
        fmt(count/size)+'박스'+(count%size?' '+qty(count%size):'')+' <small>(박스당 '+qty(size)+')</small>':
        qty(count)+' <small>(낱속)</small>').join('<br>');
      const raw=rawByBatch.get(r.id)||[];
      const nets=raw.reduce((sum,p)=>sum+(state.calc[p.id]?.priceNets??0),0);
      const cost=BigInt(totals.kelp)+BigInt(totals.auctionFee)+BigInt(totals.green);
      const unitCost=quantity?(cost*100n+quantity/2n)/quantity:null;
      const unitAmount=unitCost===null||!raw.length?'—':
        fmt(unitCost/100n)+(unitCost%100n?'.'+String(unitCost%100n).padStart(2,'0'):'')+'원';
      const feeUnconfirmed=raw.some(p=>feeRequirement(p)==='지급 필요'&&!state.calc[p.id]?.fee);
      return [action('batch',r.id,r.code),[...producers].map(esc).join('<br>'),[...descriptions].map(esc).join('<br>')||'—',qty(quantity),packaging,nets?fmt(nets)+'망':'—',
        nets&&quantity?(Number(quantity)/nets).toLocaleString('ko-KR',{maximumFractionDigits:2})+'속':'—',
        won(totals.kelp),won(totals.auctionFee)+(feeUnconfirmed?'<br><small>수수료 확인 필요</small>':''),
        won(totals.green),won(cost),unitAmount];
    })):empty('조회 조건에 맞는 생산완료 건이 없습니다.'))+'</section>';
}
const receiptViews=createReceiptViews({V:{get records(){return records;},set records(value){records=value;},get history(){return history;},set history(value){history=value;},get state(){return state;},set state(value){state=value;}},
  saleProducerGroup,parent,list,matches,statusGroupButtons,recordTable});
const {receiptProducer,purchaseLoadProductionLabel,receiptLoadDate,receiptPackaging,purchaseSaleKinds,receiptBySaleKind}=receiptViews;
// 위판일계산: 판매인·원초 종류별 위판일을 구간으로 묶어 보여 줍니다(위판장 참고용, 휴대전화와 인쇄 겸용).
let auctionSearch='', auctionKindFilter='', auctionReportDate;
function nextAuctionReportDate(){
  const date=new Date(state.today+'T00:00:00Z');
  date.setUTCDate(date.getUTCDate()+1);
  return date.toISOString().slice(0,10);
}
const duplicateAuctionCount=(date,lines)=>countAuctionDuplicates(list('auctionInterval'),date,lines);
const validAuctionGap=value=>Number.isSafeInteger(value)&&value>=1&&value<=3650;
let selectedAuctionGap=auctionGapDays;
const auctionGapNote=()=>'같은 판매인·원초 종류에서 앞 위판일과 '+fmt(selectedAuctionGap)+'일 이상 벌어지면 새 구간으로 나눕니다. '+
  '구간에는 실제 판매한 날짜와 횟수만 표시하고, 새 구간에는 이전 구간 시작일·종료일로부터 며칠 만인지 표시합니다.';
function auctionSegmentList(){
  const query=auctionSearch.trim();
  const groups=auctionSegments(list('auctionInterval'),selectedAuctionGap)
    .filter(group=>(!auctionKindFilter||group.seaweedKind===auctionKindFilter)&&(!query||searchText(query,group.seller)))
    .sort((a,b)=>b.latest.localeCompare(a.latest)||a.seller.localeCompare(b.seller,'ko'));
  return '<p class="inline-note auction-count">'+fmt(groups.length)+'명·종류</p>'+renderAuctionSegmentCards(groups,state.today);
}
function auctionDailyPanel(){
  const kinds=list('auctionKind').map(row=>row.name).sort((a,b)=>a.localeCompare(b,'ko'));
  return '<section class="panel"><div class="section-head"><h2>판매인별 위판 구간</h2><div class="actions">'+
    action('register-auctions','','+ 위판 기록 등록','primary')+'</div></div><div class="fields auction-filters">'+
    '<div class="auction-filter-stack"><div class="field"><label for="auction-seller-search">원초 판매인 검색</label><input id="auction-seller-search" type="search" '+
      'placeholder="이름 일부" autocomplete="off" value="'+esc(auctionSearch)+'"></div>'+
    '<div class="field"><label for="auction-gap-days">구간 기준 (일)</label><input id="auction-gap-days" type="number" min="1" max="3650" step="1" required value="'+
      selectedAuctionGap+'" aria-describedby="auction-gap-note auction-gap-error"></div></div>'+
    '<div class="field"><label for="auction-kind-filter">원초 종류</label><select id="auction-kind-filter"><option value="">전체</option>'+
      kinds.map(name=>'<option'+(name===auctionKindFilter?' selected':'')+'>'+esc(name)+'</option>').join('')+'</select>'+
      action('manage-items','auctionKind','원초 종류 관리')+'</div></div>'+
    '<p class="inline-note" id="auction-gap-note">'+esc(auctionGapNote())+'</p>'+
    '<p class="alert" id="auction-gap-error" role="alert"></p>'+
    '<div id="auction-segment-list" aria-live="polite">'+auctionSegmentList()+'</div></section>'+
    '<section class="panel"><div class="section-head"><h2>위판 구간표 출력</h2><div class="actions">'+
    '<label class="field">출력할 위판일<input type="date" id="auction-report-date" required value="'+
    esc(auctionReportDate??nextAuctionReportDate())+'"></label>'+
    action('print-auction-report','','PDF 출력')+'</div></div>'+
    '<p class="inline-note">그날 위판표에 있는 판매인마다 현재 구간(몇 회째), 이전 구간, 이전 구간 시작일·종료일로부터 며칠 만인지를 한 장에 출력합니다. 출력할 날짜의 위판표를 먼저 등록하세요.</p></section>'+
    '<section class="panel"><h2>위판 기록</h2>'+
    '<div id="auction-record-table">'+auctionRecordTable(list('auctionInterval'))+'</div></section>'+auctionImportHistory();
}
function auctionImportHistory(){
  const imports=list('auctionImport').sort((a,b)=>b.importedAt.localeCompare(a.importedAt));
  return '<section class="panel"><h2>JSON 가져오기 이력</h2>'+
    (imports.length?table(['위판일','원본 파일','등록 행 수','등록 시각','등록자'],imports.map(row=>[
      esc(row.date),esc(row.fileName),fmt(row.count),esc(new Date(row.importedAt).toLocaleString('ko-KR',{timeZone:'Asia/Seoul'})),
      esc(row.importedBy||'—')
    ])):empty('등록된 가져오기 이력이 없습니다.'))+'</section>';
}
function printAuctionReport(){
  const input=$('auction-report-date');
  if(!input.reportValidity()) return;
  const date=input.value;
  // Count only up to the chosen day, and keep the 판매인·종류 that appear on that day's 위판표.
  const groups=auctionSegments(list('auctionInterval').filter(row=>row.date<=date),selectedAuctionGap)
    .filter(group=>group.latest===date).sort((a,b)=>a.seller.localeCompare(b.seller,'ko')||a.seaweedKind.localeCompare(b.seaweedKind,'ko'));
  if(!groups.length){notify('선택한 날짜의 위판표를 먼저 등록하세요.');return;}
  printDocument(auctionSegmentSheet(groups,date,selectedAuctionGap,companyPrintBrand()),'위판 구간표 '+date);
}
function auctionRecordTable(records){
  const rows=records.filter(r=>matches(r));
  const placed=new Map(auctionSegments(records,selectedAuctionGap).flatMap(group=>group.segments.flatMap(segment=>
    segment.entries.map(entry=>[entry.id,fmt(segment.number)+'구간 '+fmt(entry.visit)+'회째']))));
  return rows.length?datedPurchaseTable(rows,['원초 판매인','원초 종류','위판 수량','구간','비고','관리'],r=>[
      esc(r.seller),esc(r.seaweedKind),fmt(Number(r.quantity))+' '+esc(r.quantityUnit),esc(placed.get(r.id)||'—'),esc(r.memo||'—'),action('view',r.id,'보기')
    ]):empty(records.length?'조회 조건에 맞는 위판 기록이 없습니다.':'등록된 위판 기록이 없습니다.');
}function auctionRegistration(){
  delete $('form').dataset.auctionSource;
  editType='auctionRegistration';editRecord=null;feeOnly=false;invoiceOnly='';
  $('form').innerHTML=editorHeading('위판 기록 등록')+
    '<div class="dialog-body"><div class="alert" id="form-error" role="alert"></div>'+
    '<div class="actions" id="auction-entry-modes">'+[['manual','직접 입력'],['image','사진'],['file','JSON 파일'],['text','JSON 붙여넣기']].map(([mode,label])=>'<button type="button" data-entry-mode="'+mode+'" aria-pressed="'+(mode==='manual')+'">'+label+'</button>').join('')+'</div>'+
    '<div class="actions" data-auction-import="image" hidden><label class="field">위판표 사진 (JPG·PNG)<input type="file" id="auction-image" accept="image/jpeg,image/png"></label>'+
    action('import-auction-image','','사진에서 불러오기')+'</div><p class="inline-note" id="auction-image-status" aria-live="polite"></p>'+
    '<div class="actions" data-auction-import="file" hidden><label class="field">위판 기록 JSON<input type="file" id="auction-json" accept=".json,application/json"></label>'+
    action('import-auction-json','','JSON 파일 불러오기')+'</div>'+
    '<div data-auction-import="text" hidden><label class="field">위판 기록 JSON<textarea id="auction-json-text" rows="5" spellcheck="false"></textarea></label>'+
    action('import-auction-json','text','붙여넣은 JSON 불러오기')+'</div>'+
    '<p class="inline-note" id="auction-json-status" aria-live="polite"></p>'+
    '<details id="auction-image-preview" hidden><summary>원본 사진 확인</summary><img alt="업로드한 위판표"></details>'+
    '<label id="auction-image-review" hidden><input type="checkbox" id="auction-image-reviewed"> 확인 표시가 붙은 항목을 원본과 대조했습니다.</label>'+
    '<p class="preview" id="auction-import-summary" aria-live="polite"></p><label class="field">위판일<input id="auction-registration-date" type="date" required value="'+
    esc(todayInKorea())+'"></label><div id="auction-registration-lines"></div>'+
    '<div class="actions">'+action('add-auction-line','','+ 행 추가')+
    action('manage-items','auctionKind','원초 종류 관리')+'</div></div>'+
    '<div class="dialog-foot">'+action('close-editor','','취소')+'<button class="primary" type="submit">저장</button></div>';
  $('auction-entry-modes').onclick=event=>{
    const mode=event.target.dataset.entryMode;if(!mode) return;
    $('auction-entry-modes').querySelectorAll('button').forEach(button=>button.setAttribute('aria-pressed',String(button.dataset.entryMode===mode)));
    $('form').querySelectorAll('[data-auction-import]').forEach(section=>section.hidden=section.dataset.auctionImport!==mode);
  };
  addAuctionLine();
  $('editor').showModal();
}
function updateAuctionLines(){
  const lines=[...$('auction-registration-lines').children], date=$('auction-registration-date').value;
  const totals=new Map();
  let count=0;
  for(const row of lines){
    const field=key=>row.querySelector('[data-auction-field='+key+']').value;
    const quantity=ungroup(field('quantity'));
    if(!field('seller').trim()||!field('seaweedKind')||!/^[0-9]+(?:\.[0-9]{1,3})?$/.test(quantity)||Number(quantity)<=0) continue;
    count++;const key=field('seaweedKind')+' · '+field('quantityUnit');
    totals.set(key,(totals.get(key)||0n)+scaled(quantity));
  }
  const overall=new Map();
  for(const [key,total] of totals){const unit=key.split(' · ').at(-1);overall.set(unit,(overall.get(unit)||0n)+total);}
  $('auction-import-summary').textContent=count?[date,fmt(count)+'건',...[...totals].map(([key,total])=>{const [kind,unit]=key.split(' · ');return kind+' '+fmt(Number(total)/1000)+unit;}),
    '합계 '+[...overall].map(([unit,total])=>fmt(Number(total)/1000)+unit).join(' / ')].join(' · '):'';
  const entries=list('auctionInterval');
  for(const [index,line] of lines.entries()){
    line.querySelector('h3').firstChild.textContent=(index+1)+'번째 기록 ';
    line.querySelector('button').disabled=lines.length===1;
    line.querySelector('output').textContent=auctionPlacementText(auctionPlacement(entries,{date,
      seller:line.querySelector('[data-auction-field="seller"]').value,
      seaweedKind:line.querySelector('[data-auction-field="seaweedKind"]').value},selectedAuctionGap));
  }
  $('form').querySelector('[data-action="add-auction-line"]').disabled=lines.length>=100;
}
function addAuctionLine(value={},refreshLines=true){
  const container=$('auction-registration-lines');
  container.insertAdjacentHTML('beforeend','<section class="record-group"><h3>위판 기록 '+
    action('remove-auction-line','','행 삭제')+'</h3><div class="fields">'+
    '<label class="field">원초 판매인<input required maxlength="1000" data-auction-field="seller" value="'+esc(value.seller)+'"></label>'+
    '<label class="field">원초 종류<select required data-auction-field="seaweedKind">'+itemOptions(value.seaweedKind,'auctionKind')+'</select></label>'+
    '<label class="field">위판 수량<input required inputmode="decimal" data-group data-auction-field="quantity" value="'+esc(group(value.quantity))+'"></label>'+
    '<label class="field">수량 단위<select data-auction-field="quantityUnit">'+
    auctionUnits(value.quantityUnit).map(unit=>'<option'+(value.quantityUnit===unit?' selected':'')+'>'+esc(unit)+'</option>').join('')+
    '</select></label><label class="field wide">비고<input maxlength="1000" data-auction-field="memo" value="'+esc(value.memo||'')+'"></label></div>'+(value.note?'<p class="inline-note">'+esc(value.note)+'</p>':'')+'<output class="preview"></output></section>');
  if(refreshLines) updateAuctionLines();
  return container.lastElementChild;
}
function auctionUnits(current){
  return schema.auctionInterval.fields.find(f=>f.key==='quantityUnit').options
    .filter(unit=>unit!=='망'||current==='망');
}
async function importAuctionJson(button){
  const textInput=button.dataset.value==='text', file=$('auction-json').files[0];
  const container=$('auction-registration-lines'), status=$('auction-json-status');
  const pasted=textInput?$('auction-json-text').value.trim():'';
  if(textInput?(!pasted||new TextEncoder().encode(pasted).length>1024*1024):(!file||file.size>1024*1024)){
    status.textContent=textInput?'1MB 이하의 JSON 텍스트를 붙여넣으세요.':'1MB 이하의 JSON 파일을 선택하세요.';
    return;
  }
  button.disabled=true;
  try{
    const options={kinds:new Set(itemNames('auctionKind')),ungroup,auctionUnits};
    const found=textInput?parsePastedAuctionJson(pasted,options):parseAuctionJson(await file.text(),options);
    if(!container.isConnected||!$('editor').open) return;
    if([...container.querySelectorAll('input[data-auction-field], select[data-auction-field="seaweedKind"]')].some(field=>field.value)&&
      !confirm('현재 입력한 행을 JSON 내용으로 바꿀까요?')) return;
    $('auction-registration-date').value=found.date;
    container.replaceChildren();
    for(const line of found.lines) addAuctionLine(line,false);
    updateAuctionLines();
    $('form').dataset.auctionSource='json';
    $('form').dataset.auctionFileName=textInput?'붙여넣은 JSON':file.name;
    $('auction-image-preview').hidden=true;
    $('auction-image-review').hidden=true;
    $('auction-image-reviewed').checked=false;
    $('auction-image-reviewed').required=false;
    $('auction-image-status').textContent='';
    const duplicates=duplicateAuctionCount(found.date,found.lines);
    status.textContent=fmt(found.lines.length)+'행을 불러왔습니다. 내용 확인 후 저장하세요.'+
      (duplicates?' 동일한 행 '+fmt(duplicates)+'건이 있습니다. 중복 여부를 확인하세요.':'');
  }catch(error){
    status.textContent=error instanceof SyntaxError?'JSON 형식을 확인하세요.':error.message;
  }finally{button.disabled=false;}
}
async function importAuctionImage(button){
  const file=$('auction-image').files[0], status=$('auction-image-status'), container=$('auction-registration-lines');
  if(!file||file.size>5*1024*1024){status.textContent='5MB 이하의 JPG 또는 PNG 사진을 선택하세요.';return;}
  if([...container.querySelectorAll('input[data-auction-field], select[data-auction-field="seaweedKind"]')].some(field=>field.value)){
    if(!confirm('현재 입력한 행을 사진에서 읽은 내용으로 바꿀까요?')) return;
  }
  button.disabled=true;
  const controls=[$('auction-image'),$('auction-json'),$('auction-json-text'),...$('form').querySelectorAll('[data-action="import-auction-json"]'),$('auction-registration-date'),...container.querySelectorAll('input,select,button'),
    $('form').querySelector('[data-action="add-auction-line"]'),$('form').querySelector('[type=submit]')];
  const enabled=controls.filter(control=>!control.disabled);
  for(const control of enabled) control.disabled=true;
  status.textContent='위판표를 읽는 중입니다.';
  try{
    const dataUrl=await new Promise((resolve,reject)=>{
      const reader=new FileReader();
      reader.onload=()=>resolve(reader.result);
      reader.onerror=()=>reject(new Error('사진 파일을 읽지 못했습니다.'));
      reader.readAsDataURL(file);
    });
    const found=await api('auction-image','POST',{image:dataUrl.split(',')[1]});
    if(!container.isConnected||!$('editor').open) return;
    $('auction-registration-date').value=found.date;
    container.replaceChildren();
    for(const line of found.lines) addAuctionLine(line,false);
    updateAuctionLines();
    delete $('form').dataset.auctionSource;
    $('auction-json-status').textContent='';
    const original=$('auction-image-preview'), preview=original.querySelector('img');
    // A blob: URL is shown under the CSP (img-src 'self' blob:); data: URLs are blocked.
    if(preview.src.startsWith('blob:')) URL.revokeObjectURL(preview.src);
    preview.src=URL.createObjectURL(file);
    original.hidden=false;
    const review=$('auction-image-reviewed');
    review.checked=false;
    review.required=found.lines.some(line=>line.note)||Boolean(found.warnings?.length);
    $('auction-image-review').hidden=!review.required;
    status.textContent=fmt(found.lines.length)+'행을 불러왔습니다. '+(found.date?'':'위판일을 읽지 못했습니다. 날짜를 입력하세요. ')+
      (found.printedTotal?'인식된 표 합계 '+fmt(Number(found.printedTotal))+' · ':'')+
      '위판일, 성명, 종류, 수량을 원본과 확인한 뒤 저장하세요. '+(found.warnings||[]).join(' ');
  }catch(error){status.textContent=error.message;}
  finally{
    button.disabled=false;
    for(const control of enabled) control.disabled=false;
    if(container.isConnected) updateAuctionLines();
  }
}
function workDuration(minutes){
  return minutes===null?'—':fmt(Math.floor(minutes/60))+'시간'+(minutes%60?' '+fmt(minutes%60)+'분':'');
}
function results(){
  const out=$('results');
  if(!out) return;
  if(['stock','profit'].includes(page)&&reportStatus){
    out.innerHTML='<section class="panel"><p role="status">'+(reportStatus==='loading'?'선택 기간 조회 중입니다.':'선택 기간을 불러오지 못했습니다. 다시 조회해 주세요.')+'</p></section>';
    return;
  }
  if(tab==='history') {out.innerHTML=auditPanel();return;}
  if(tab==='auctionDaily'){out.innerHTML=auctionDailyPanel();return;}
  if(tab==='tradeDocument'){out.innerHTML=tradeDocumentsPanel();return;}
  if(tab==='purchaseStatistics'){out.innerHTML=purchaseStatisticsPanel();return;}
  if(tab==='profitSummary'||tab==='profitCash'){out.innerHTML=reportRangeLabel()+profitPanel(tab==='profitCash');return;}
  if(['receipt','receiptCompleted','receiptHistory'].includes(tab)){out.innerHTML=receiptBySaleKind(tab);return;}
  if(tab==='productionSummary'){out.innerHTML=productionSummaryPanel();return;}
  if(tab==='productionCompleted'){
    out.innerHTML='<section class="panel"><h2>생산완료</h2><p class="inline-note">기존 기록에 생산완료일이 없으면 생산일로 묶습니다.</p>'+
      recordTable('production')+'</section>';
    return;
  }
  if(tab==='saleCommissionPayment'){
    const sales=list('sale').filter(row=>row.kind==='위탁판매'&&matches(row));
    const renderRows=entries=>table(['판매번호','생산자','판매 구분','박스당 작업 속수','판매 속수·박스','판매금액','위탁처·중개인','수수료 수령처','지급 방식','수수료','별도 지급액','별도 미지급액','관리'],entries.map(row=>{
      const a=state.calc[row.id], load=records.get(row.load);
      return [action('view',row.id,row.code),esc(receiptProducer(row)),commissionSaleKinds([row]),commissionWorkUnits([row]),commissionSaleQuantity([row]),a.ratePending?'단가 미정':won(a.gross),esc([load?.destination,load?.broker].filter(Boolean).join(' · ')||'—'),esc(payeeLabel(commissionPayeeKey(load,row))||'—'),
        esc(commissionSettlementLabel(row.commissionSettlement)||(a.commission?'판매대금에서 차감':'미설정')),a.ratePending?'판매단가 미정':won(a.commission),won(a.commissionPaid),won(a.commissionBalance),
        a.commissionBalance>0?action('related','saleCommissionPayment|sale|'+row.id,'지급 등록','primary'):row.commissionSettlement==='수수료 필요 없음'?action('edit',row.id,'설정 변경'):!a.commission||row.commissionSettlement!=='별도 지급'?action('setup-sale-commission',row.id,'수수료 설정'):action('view',row.id,'내역 보기')];
    }),['판매번호','생산자','판매 구분','박스당 작업 속수','판매 속수·박스','판매금액','수수료','별도 미지급액','관리']);
    out.innerHTML='<section class="panel"><h2>위탁판매 수수료 지급</h2>'+
      '<p class="inline-note">수수료율을 입력하면 금액을 자동 계산합니다. 금액을 바꾸려면 직접 입력을 선택하세요. 별도 지급으로 저장하면 지급을 등록할 수 있습니다. 수수료가 없는 건은 수수료 정산 불필요로 저장하세요.</p>'+
      statusGroupButtons('sale-commission',[
        {key:'pending',label:'미지급·잔금 있음',entries:sales.filter(row=>state.calc[row.id].commissionBalance>0)},
        {key:'unconfigured',label:'수수료 설정 필요',entries:sales.filter(row=>row.commissionSettlement!=='수수료 필요 없음'&&!state.calc[row.id].commission)},
        {key:'complete',label:'별도 지급 완료',entries:sales.filter(row=>row.commissionSettlement==='별도 지급'&&state.calc[row.id].commission>0&&state.calc[row.id].commissionBalance===0)},
        {key:'withheld',label:'판매대금에서 차감',entries:sales.filter(row=>row.commissionSettlement!=='별도 지급'&&state.calc[row.id].commission>0)},
        {key:'none',label:commissionSettlementLabel('수수료 필요 없음'),entries:sales.filter(row=>row.commissionSettlement==='수수료 필요 없음')}
      ],(entries,key)=>key==='pending'?commissionGroupsPanel(entries,renderRows):renderRows(entries),'수수료 지급 상태')+'</section>'+
      '<section class="panel"><h2>별도 지급 내역</h2>'+commissionPaymentHistory()+'</section>';
    return;
  }
  if(tab==='freight'){out.innerHTML=freightPanel();return;}
  if(tab==='auctionFeePayments'){out.innerHTML=auctionFeePaymentPanel();return;}
  if(tab==='auctionFeeInvoices'){out.innerHTML=auctionFeeInvoicePanel();return;}
  if(paymentTabs[tab]){out.innerHTML=purchasePaymentPanel(paymentTabs[tab]);return;}
  if(invoiceTabs[tab]){out.innerHTML=purchaseInvoicePanel(invoiceTabs[tab]);return;}
  const type=tab;
  const title=page==='manufacture'&&tab==='production'?'생산중':panelTitle(tab);
  out.innerHTML=(page==='stock'?reportRangeLabel()+stockPanel():'')+(page==='dispatch'&&type==='load'?dispatchQueuePanel():'')+
    '<section class="panel"><div class="section-head"><h2>'+esc(title)+'</h2><div class="actions">'+
    (schema[type]||type==='all'?exportButtons('records',{type},()=>visibleRecords(type)):'')+
    (page==='sales'&&type==='sale'?action('combined-sales','','생산자별 묶음 판매'):'')+
    (page==='dispatch'&&type==='load'?action('combined-load','','묶음 화물상차')+action('regroup-loads','','기존 상차 운행 묶기'):'')+
    (schema[type]&&!pagePrimaryAction(page,tab)?action('new',tab,'+ 등록','primary'):'')+'</div></div>'+
    (schema[type]?listSummary(type,visibleRecords(type)):'')+recordTable(type)+'</section>';
}
// Summary strip over a list: how many rows the current filters show and the money or quantity that matters for this kind.
function listSummary(type,rows){
  const total=key=>{try{return rows.reduce((n,r)=>n+BigInt(state.calc[r.id]?.[key]||0),0n);}catch{return null;}};
  const cell=(label,value,tone='')=>value===null?'':'<div class="list-summary-item'+(tone?' '+tone:'')+'"><small>'+esc(label)+'</small><strong>'+esc(value)+'</strong></div>';
  const owed=(label,key)=>{const value=total(key);return cell(label,value===null?null:won(value),value>0n?'is-bad':'');};
  const cells={
    batch:[cell('관리번호',fmt(rows.length)+'개'),cell('미완료',fmt(rows.filter(r=>state.calc[r.id]?.completion!=='완료').length)+'개',
      rows.some(r=>state.calc[r.id]?.completion!=='완료')?'is-warn':'')],
    kelp:[cell('매입',fmt(rows.length)+'건'),cell('매입금액',won(total('gross'))),cell('지급',won(total('paid'))),owed('미지급','balance')],
    green:[cell('매입',fmt(rows.length)+'건'),cell('매입금액',won(total('gross'))),cell('지급',won(total('paid'))),owed('미지급','balance')],
    production:[cell('생산',fmt(rows.length)+'건'),cell('생산량',qty(total('quantity'))),cell('창고 재고',qty(total('stock')))],
    load:[cell('상차',fmt(rows.length)+'건'),cell('상차 수량',qty(total('quantity')))],
    sale:[cell('판매',fmt(rows.length)+'건'),cell('정산금액',won(total('settlementAmount'))),cell('입금',won(total('received'))),owed('미수','balance')]
  }[type];
  if(!cells||!rows.length) return '';
  return '<div class="list-summary">'+cells.join('')+'</div>';
}
const workViews=createWorkViews({getState:()=>state,getRecords:()=>records,list,notify,api,refresh,render,periodOptions,
  printDocument:(...args)=>printDocument(...args),companyName});
const {workCalendarPanel,salariedWorkPanel}=workViews;
let restoreReview=null;
let expenseBasis='occurred';
let operatingExpenseRange, operatingExpenseCategory='', operatingExpenseInvoice='';
function operatingExpenseCategoryOptions(selected,firstLabel){
  const names=list('operatingExpenseCategory').map(row=>row.name);
  if(selected&&!names.includes(selected)) names.push(selected);
  return '<option value="">'+firstLabel+'</option>'+names.map(name=>
    '<option'+(name===selected?' selected':'')+'>'+esc(name)+'</option>').join('');
}
function operatingExpenseResults(){
  const {from,to}=operatingExpenseRange;
  if(from&&to&&from>to) return empty('종료일은 시작일과 같거나 이후여야 합니다.');
  const rows=list('operatingExpense').filter(row=>
    expenseInPeriod(row,{from,to},expenseBasis)&&
      (!operatingExpenseCategory||row.category===operatingExpenseCategory)&&
      (!operatingExpenseInvoice||(row.invoiceState||'미처리')===operatingExpenseInvoice));
  const items=new Map();
  for(const row of rows){
    const key=JSON.stringify([row.category,row.item||'']);
    if(!items.has(key)) items.set(key,{category:row.category,item:row.item,records:[]});
    items.get(key).records.push(row);
  }
  const groups=[...items.values()].sort((a,b)=>
    a.category.localeCompare(b.category,'ko',{numeric:true})||
      (a.item||'').localeCompare(b.item||'','ko',{numeric:true}));
  const invoicePending=rows.filter(row=>!row.invoiceState||row.invoiceState==='미처리').length;
  return '<div class="metrics">'+metric('경비 합계',won(sum(rows,'amount')))+metric('등록 건수',fmt(rows.length)+'건')+
    metric('계산서 미처리',fmt(invoicePending)+'건')+'</div>'+
    '<section class="panel"><h2>경비 내역</h2>'+
    (rows.length?datedPurchaseTable(rows,
    ['발생일','품목','종류·품목명','거래처','금액','입금일','계산서 처리','처리일','비고','관리'],r=>[
      esc(r.date),esc(r.category),esc(r.item||'—'),esc(r.vendor||'—'),won(r.amount),esc(r.paymentDate||'—'),
      status(r.invoiceState||'미처리'),
      esc(r.invoiceProcessedDate||'—'),esc(r.memo||'—'),
      action('view',r.id,'보기')+action('edit',r.id,'수정')
    ],undefined,['품목','거래처','금액','계산서 처리','관리']):empty('등록된 경비 내역이 없습니다.'))+'</section>'+
    '<details class="panel expense-breakdown"><summary>품목별 합계</summary>'+
    (groups.length?table(['품목','종류·품목명','건수','합계'],groups.map(group=>[
      esc(group.category),esc(group.item||'—'),fmt(group.records.length)+'건',won(sum(group.records,'amount'))
    ])):empty('선택한 조건에 해당하는 경비가 없습니다.'))+'</details>'
;
}
function operatingExpensesPanel(){
  operatingExpenseRange??=workMonthRange(state.today.slice(0,7));
  const active=Boolean(operatingExpenseCategory||operatingExpenseInvoice||expenseBasis!=='occurred');
  return '<div class="period-bar"><div class="period-chips" id="expense-period-chips" role="group" aria-label="조회 기간">'+expensePeriodChips()+'</div>'+
    '<button type="button" class="secondary filter-toggle" data-action="toggle-filters" aria-controls="lookup-controls" aria-expanded="'+active+'">'+
    '검색 조건'+(active?' · 적용 중':'')+'</button>'+
    '<section id="lookup-controls" class="controls lookup-controls'+(active?' show':'')+'" aria-label="경비 조회 조건"><div class="lookup-fields">'+
    '<label>기간 기준<select id="operating-expense-basis"><option value="occurred">발생일</option><option value="billing"'+(expenseBasis==='billing'?' selected':'')+'>집계 귀속일·월</option></select></label>'+
    '<fieldset class="expense-period"><legend>조회 기간</legend>'+
    '<label>시작일<input type="date" id="operating-expense-from" value="'+esc(operatingExpenseRange.from)+'"></label>'+
    '<label>종료일<input type="date" id="operating-expense-to" value="'+esc(operatingExpenseRange.to)+'"></label></fieldset>'+
    '<label>품목<select id="operating-expense-category">'+operatingExpenseCategoryOptions(operatingExpenseCategory,'전체 품목')+'</select></label>'+
    '<label>계산서 처리<select id="operating-expense-invoice"><option value="">전체 상태</option>'+
    operatingInvoiceStatuses.map(value=>'<option'+(value===operatingExpenseInvoice?' selected':'')+'>'+esc(value)+'</option>').join('')+
    '</select></label></div><div class="actions lookup-actions">'+action('manage-items','operatingExpenseCategory','품목 관리')+'</div></section></div>'+
    '<div id="operating-expense-results">'+operatingExpenseResults()+'</div>';
}
// Period chips for 소모품비·경비, the same ones as on the other lists.
function expensePeriodChips(){
  const {from:start,to:end}=operatingExpenseRange||{from:'',to:''}, options=periodOptions();
  return options.map(([label,from,to])=>'<button type="button" class="period-chip" data-action="set-expense-period" data-value="'+from+'|'+to+
    '" aria-pressed="'+(start===from&&end===to)+'">'+label+'</button>').join('')+
    ((start||end)&&!options.some(([,from,to])=>start===from&&end===to)?'<span class="period-custom">'+esc((start||'처음')+' ~ '+(end||'오늘 이후'))+'</span>':'');
}
const contractViews=createContractViews({V:{get state(){return state;},set state(value){state=value;},get records(){return records;},set records(value){records=value;},get tab(){return tab;},set tab(value){tab=value;}},
  linkedSearchNames,list,packedBoxQuantity,rlabel,datedPurchaseTable,saleCompletionGroups,render,exportButtons,summary,pagePrimaryAction,printDocument:(...args)=>printDocument(...args),companyName,loadPrintSignatures:(...args)=>loadPrintSignatures(...args),periodOptions});
const {contractNavigation,contractCalc,contractOrderOf,contractOrderLabel,contractRecordDate,contractTypesForRecord,contractNew,contractWorkspace,contractFeeTargets,contractFeeWorkspace,contractResults,printContractOrder,printContractLoad}=contractViews;
const {contractBundleEditor,syncContractBundle,contractBundleInput,updateContractBundleTotal,fillContractBundle}=
  createContractBundleViews({
    beginEdit:()=>{editType='contractBundle';editRecord=null;feeOnly=false;invoiceOnly='';contractProceedsMode='';},
    getRecord:id=>records.get(id),list,contractTypesForRecord,contractCalc,contractOrderOf,
    rlabel,contractOrderLabel,packedBoxQuantity,combinedLoadWhole
  });
function companyPanel(){
  const profile=companyProfile();
  return '<section class="panel"><div class="section-head"><h2>사업자 정보</h2><div class="actions">'+
    (profile?action('edit',profile.id,'회사 정보 수정','primary'):action('new','companyProfile','+ 회사 등록','primary'))+
    '</div></div>'+(profile?fieldGrid(profile):empty('등록된 회사 정보가 없습니다.'))+'</section>';
}
function pagePrimaryAction(page,tab){
  if(page==='operatingExpenses') return action('new-operating-expense','','+ 경비 등록','primary');
  if(page==='dispatch'&&tab==='load') return action('new','load','+ 상차 등록','primary');
  if(page==='manufacture'&&tab==='production') return action('new','production','+ 생산 등록','primary');
  if(page==='sales'&&tab==='sale') return action('new','sale','+ 판매 등록','primary');
  if(page==='contractProduction'){
    const captions={contractOrder:'+ 임가공생산 등록',contractProduct:'+ 생산 등록',
      contractDispatch:'+ 상차 등록',contractSale:'+ 판매 등록',contractReceipt:'+ 입금 등록'};
    if(captions[tab]) return contractNew(tab,captions[tab]);
  }
  return '';
}
function render(){
  $('company-brand').textContent=companyName()||'김 생산관리';
  document.title=[companyName(),'김 생산·판매관리'].filter(Boolean).join(' | ');
  accountToolbar();
  if(currentUser.role!=='admin'){renderStaff();return;}
  const section=sections.find(s=>s[0]===page);
  const contract=page==='contractProduction';
  const heading=contract?(contractNavigation.find(([key])=>key===tab)?.[1]||section[1]):section[1];
  const intro=contract&&tab!=='contractOrder'?'':descriptions[page];
  const workspaceName=contract?'임가공생산':(['home','purchase','manufacture','dispatch','sales','cash','stock','profit','data'].includes(page)?'매입생산':'');
  const standalone=['auctionDaily','workLog','operatingExpenses','logs','company','backup','accounts'].includes(page);
  // Top bar: the business areas. Sidebar: the current area's menu, then the 관리 (settings) group.
  $('workflow-nav').innerHTML=[['purchase','매입생산',!contract&&!standalone],['contractProduction','임가공생산',contract],
    ['auctionDaily','위판일계산',page==='auctionDaily'],['workLog','근무일지',page==='workLog'],
    ['operatingExpenses','소모품비·경비',page==='operatingExpenses']]
    .map(([key,label,active])=>'<a href="#'+key+'"'+(active?' class="active" aria-current="true"':'')+'>'+label+'</a>').join('');
  $('settings-nav').innerHTML='<p class="nav-caption">관리</p>'+[['logs','전체 로그관리','☰'],['company','회사등록','⌂'],
    ['backup','백업 및 복원','⟲'],['accounts','사용자 관리','◉']].map(([key,label,icon])=>
    '<a href="#'+key+'"'+(page===key?' class="active" aria-current="page"':'')+'><span class="nav-icon" aria-hidden="true">'+icon+'</span>'+label+'</a>').join('');
  document.querySelector('.brand').href=contract?'#contractProduction':'#home';
  $('mobile-brand').textContent=companyName()||'김 생산관리';
  const menuName=contract?'임가공생산':standalone?'':'매입생산';
  $('nav-caption').textContent=menuName?menuName+' 메뉴':'';
  $('nav-caption').hidden=!menuName;
  $('nav').hidden=standalone;
  $('nav').innerHTML=contract?contractNavigation.map(([key,label])=>
    '<a href="#contractProduction" data-action="tab" data-value="'+key+'"'+
    (tab===key?' class="active" aria-current="page"':'')+'>'+label+'</a>').join(''):standalone?'':sections.map(([key,label],i)=>{
    if(['contractProduction','auctionDaily','workLog','operatingExpenses','logs','company','backup','accounts'].includes(key)) return '';
    return '<a href="#'+key+'" class="'+(page===key?'active':'')+'" '+(page===key?'aria-current="page"':'')+
      '><span class="nav-icon" aria-hidden="true">'+icons[i]+'</span>'+label+'</a>';
  }).join('');
  // One-line header: area › title, the page's explanation folded behind ⓘ, and the page's one primary action.
  $('content').innerHTML='<div class="hero"><div class="hero-title">'+(workspaceName?'<span class="workspace-label">'+workspaceName+'</span>':'')+
    '<h1>'+esc(heading)+'</h1>'+(intro?'<details class="row-more hero-info"><summary aria-label="화면 설명">ⓘ</summary>'+
    '<div class="row-more-items"><p class="intro">'+esc(intro)+'</p></div></details>':'')+'</div>'+pagePrimaryAction(page,tab)+'</div>'+
    (dashboardTask==='unpriced'?'<p class="inline-note">단가 미정 판매를 조회 중입니다. <a href="#sales">전체 판매 보기</a></p>':'')+
    (page==='workLog'?tabsFor(section[2])+(tab==='salariedShift'?salariedWorkPanel():workCalendarPanel()):
      page==='company'?companyPanel():
      page==='backup'?backupPanel():
      page==='accounts'?accountUserPanel():
      page==='operatingExpenses'?operatingExpensesPanel():
      contract?contractWorkspace():
      page==='home'?dashboard():tabsFor(section[2])+
      (tab==='history'?'<div id="results"></div>':filters()+'<div id="results"></div>'));
  // Tab rows scroll sideways on phones: bring the selected tab (and area) into view without moving the page.
  for(const [row,selected] of [[document.querySelector('#content .tabs'),'[aria-selected="true"]'],[$('workflow-nav'),'.active']]){
    const item=row?.querySelector(selected);
    if(item&&row.scrollWidth>row.clientWidth) row.scrollLeft=item.offsetLeft-row.offsetLeft-(row.clientWidth-item.offsetWidth)/2;
  }
  const panel=$('results');
  if(page==='backup') loadBackupStatus();
  if(page==='workLog'){
    const tabs=$('content').querySelector('[role="tablist"]');
    if(tabs){
      const body=document.createElement('div');
      body.id='work-tab-panel';
      for(const child of [...$('content').children].slice([...$('content').children].indexOf(tabs)+1)) body.append(child);
      tabs.after(body);
    }
  }
  const tabPanel=page==='workLog'?$('work-tab-panel'):panel;
  if(tabPanel&&$('tab-'+tab)){
    if(tabPanel===panel)$('tab-'+tab).parentElement.querySelectorAll('[role="tab"]').forEach(button=>button.setAttribute('aria-controls','results'));
    tabPanel.setAttribute('role','tabpanel');
    tabPanel.setAttribute('aria-labelledby','tab-'+tab);
  }
  results();
}
const dateTimeKeys=[['date','time'],['proceedsDate','proceedsTime'],['date','shiftStart','shiftEnd']];
// Editor sections: after the form is built, its existing field boxes are moved into titled groups.
// Elements are moved, not rebuilt, so the sync* helpers that find fields by name keep working.
// Anything not listed (helper outputs, mode selectors) stays with the field just before it.
const editorSections={
  kelp:[['매입 정보',['batch','code','date','item','producer','region','port','broker']],['중량',['weights']],
    ['금액·위판수수료',['priceMode','pricePrecision','rate','feeRequired']],['비고',['memo']]],
  green:[['매입 정보',['batch','code','date','supplier']],['수량·금액',['nets','rate']],['비고',['memo']]],
  production:[['생산 정보',['batch','code','date','status','completedDate','completionQuantityBasis','productStyle','productWeight']],
    ['생산 수량',['units','boxes','loose']],['비고',['memo']]],
  load:[['상차 정보',['production','code','date','time','kind','dispatchTiming','sampleTiming','purpose']],
    ['전달처·수량',['method','carrier','trackingNumber','destination','broker','units','boxes','loose','vehicle']],
    ['화물비',['freightWeightClass','freightRequired','freightCost','freightPaid','freightPaidDate','freightPaidMethod',
      'freightInvoiceStatus','freightInvoiceDate','freightInvoiceIssuer','freightInvoiceAmount']],['비고',['memo']]],
  sale:[['판매 정보',['code','kind','production','load','date','buyer','productionStatusAtSale','linked-producer','sale-consignor']],
    ['수량·금액',['sale-package-size','sale-boxes','sale-loose','packageUnits','quantity','rate']],
    ['위탁판매 수수료',['sale-commission-mode','commission','commissionAmount','commissionSettlement','sale-payee-mode','commissionPayee','commissionPayeeId']],
    ['비고',['memo']]]
};
function sectionEditor(type,form){
  const config=editorSections[type], grid=form.querySelector('.dialog-body > .fields');
  if(!config||!grid) return;
  const sectionOf=new Map(config.flatMap(([,keys],index)=>keys.map(key=>[key,index])));
  // A field box is identified by its control's name, or else by the first id inside it (e.g. the 중량 list #weights).
  const keyOf=element=>element.querySelector('[name]:not([type="hidden"])')?.name||element.querySelector('[name]')?.name||
    element.querySelector('[id]')?.id||element.id;
  const buckets=config.map(()=>[]);
  let current=0;
  for(const element of [...grid.children]){
    const index=sectionOf.get(keyOf(element));
    if(index!==undefined) current=index;
    buckets[current].push(element);
  }
  const sections=config.map(([title],index)=>{
    const section=document.createElement('section');
    section.className='form-section';
    section.innerHTML='<h3>'+esc(title)+'</h3><div class="fields"></div>';
    section.lastElementChild.append(...buckets[index]);
    return section;
  }).filter(section=>section.lastElementChild.children.length);
  grid.replaceWith(...sections);
}
function groupDateTimeFields(form){
  for(const keys of dateTimeKeys){
    const fields=keys.map(key=>form.elements.namedItem(key)?.closest('.field'));
    const parent=fields[0]?.parentElement;
    if(!parent?.classList.contains('fields')||fields.some(field=>field?.parentElement!==parent)) continue;
    const group=document.createElement('div');
    group.className='date-time-fields';
    parent.prepend(group);
    group.append(...fields);
  }
}
function fieldGrid(r,show=()=>true){
  const fields=schema[r.type].fields.filter(f=>show(f)&&r[f.key]!==undefined);
  const paired=new Set();
  const cell=f=>'<div><dt>'+esc(f.label)+'</dt><dd>'+esc(plain(r,f))+'</dd></div>';
  const content=fields.map(field=>{
    if(paired.has(field.key)) return '';
    const keys=dateTimeKeys.find(keys=>keys[0]===field.key&&keys.slice(1).some(key=>fields.some(f=>f.key===key)));
    if(!keys) return cell(field);
    for(const key of keys.slice(1)) paired.add(key);
    return '<div class="date-time-fields">'+keys.map(key=>fields.find(f=>f.key===key)).filter(Boolean).map(cell).join('')+'</div>';
  }).join('');
  return '<dl class="detail-grid">'+content+'</dl>';
}
const {printDocument,loadPrintActions,detailedLoadPrintContent,compactLoadPrintContent,loadPrintSignatures}=createDocumentViews({
  getRecord:id=>records.get(id),getCalc:id=>state.calc[id],
  companyProfile,companyPrintBrand,parent,receiptProducer,notify
});
function workRateEditor(seed){
  const rows=state.records.filter(row=>['workCalendarEntry','workCalendarPayment'].includes(row.type)&&row.attendance!=='미체크'&&
    row.date===seed.date&&calendarWorkerKey(row)===calendarWorkerKey(seed));
  editType='workRateCorrection';editRecord=seed;
  const form=$('form');
  form.dataset.workRevisions=JSON.stringify(rows.map(row=>row.revision).sort((a,b)=>a-b));
  const rates=[...new Set(rows.map(row=>row.dailyPay).filter(rate=>rate!==undefined))];
  form.innerHTML=editorHeading('근무일 적용 일급 정정')+
    '<div class="dialog-body"><p class="alert" id="form-error" role="alert"></p><p>'+
    esc(seed.date+' · '+seed.name)+' · 기존 적용 일급 '+rates.map(won).join(' / ')+'</p>'+
    '<p class="inline-note">해당 날짜의 근무와 급여 기록에 적용합니다. 기존 지급액은 보존됩니다.</p>'+
    '<label class="field">정정 일급<input name="dailyPay" type="number" min="0" step="1" required></label>'+
    '<output id="work-rate-preview" class="preview" aria-live="polite"></output></div>'+ 
    '<div class="dialog-foot">'+action('close-editor','','취소')+'<button type="submit" class="primary">저장</button></div>';
  const {shifts,paid}=calendarPayroll(rows,seed.date,seed.date)[0];
  const amount=form.elements.namedItem('dailyPay');
  const show=()=>{
    const gross=amount.value===''?null:Math.round(Number(amount.value)*shifts.size/2);
    $('work-rate-preview').textContent='적용 교대 '+fmt(shifts.size)+'건 · 기지급 '+won(paid)+
      (gross===null?'':' · 정정 후 급여 '+won(gross)+(gross<paid?' · 지급액보다 작아 저장할 수 없습니다.':' · 남은 금액 '+won(gross-paid)));
  };
  amount.addEventListener('input',show);
  show();
  $('editor').showModal();
}
function legacyWorkLinkEditor(seedDate=''){
  const workers=list('workCalendarWorker');
  if(!workers.length) return notify('근로자 목록을 먼저 등록하세요.');
  editType='legacyWorkLink';editRecord=null;contractProceedsMode='';
  $('form').innerHTML=editorHeading('기존 이름 기록을 근로자와 연결')+
    '<div class="dialog-body"><p class="alert" id="form-error" role="alert"></p>'+
    '<p class="inline-note">선택한 날 같은 이름으로 기록된 근무와 지급 자료를 해당 근로자에게 연결합니다. 기존 일급 기록이 없으면 현재 등록 일급을 사용합니다.</p>'+
    '<div class="fields"><label class="field">근무일<input type="date" name="date" value="'+esc(seedDate)+'" required></label>'+
    '<label class="field">근로자<select name="workerId" required><option value="">선택</option>'+
    workers.map(row=>'<option value="'+esc(row.id)+'">'+esc(row.name+' · '+row.id.slice(0,8))+'</option>').join('')+
    '</select></label></div><output id="legacy-work-preview" class="preview">근무일과 근로자를 선택하면 연결 전후 급여를 확인할 수 있습니다.</output></div><div class="dialog-foot">'+action('close-editor','','취소')+
    '<button type="submit" class="primary">연결</button></div>';
  $('editor').showModal();
}
function showTripDetail(row){
  const loads=list('load').filter(item=>loadTripKey(item)===loadTripKey(row));
  $('detail-content').innerHTML='<div class="dialog-head"><h2 id="detail-title">상차 운행 상세</h2>'+
    '<div class="actions">'+loadPrintActions(row)+action('close-details','','닫기')+'</div></div>'+
    '<div class="dialog-body">'+renderTripDetail(row,loads,{table,esc,qty,won,fmt,sum,action})+'</div>';
  if(!$('details').open) $('details').showModal();
}
function loadRegroupEditor(){
  const rows=list('load').filter(row=>row.method==='화물'&&row.vehicle&&matches(row))
    .sort((a,b)=>b.date.localeCompare(a.date)||a.vehicle.localeCompare(b.vehicle,'ko'));
  if(rows.length<2) return notify('조회한 화물 상차가 2건 이상이어야 합니다.');
  editType='loadRegroup';editRecord=null;contractProceedsMode='';
  $('form').innerHTML=editorHeading('기존 상차 운행 묶기')+
    '<div class="dialog-body"><p class="alert" id="form-error" role="alert"></p>'+
    '<p class="inline-note">같은 상차일·차량번호·하차지의 상차를 선택하세요. 연결된 묶음상차도 함께 적용합니다.</p>'+
    table(['선택','상차번호','상차일','차량','하차지'],rows.map(row=>[
      '<input type="checkbox" name="tripLoad" value="'+esc(row.id)+'" aria-label="'+esc(row.code)+' 선택">',
      esc(row.code),esc(row.date),esc(row.vehicle),esc(row.destination)
    ]))+'</div><div class="dialog-foot">'+action('close-editor','','취소')+
    '<button type="submit" class="primary">운행 묶기</button></div>';
  $('editor').showModal();
}
function printLoad(r,compact=false){
  const loads=r.method==='화물'?list('load').filter(item=>item.method==='화물'&&loadTripKey(item)===loadTripKey(r))
    .sort((a,b)=>a.code.localeCompare(b.code,'ko',{numeric:true})):[r];
  const label=loads.length>1?r.date+' '+r.vehicle:r.code;
  printDocument(compact?compactLoadPrintContent(loads):detailedLoadPrintContent(loads),
    '상차명세서 '+(compact?'간략 ':'상세 ')+label);
}
function contractCashEditor(sale,kind,original){
  const deposit=kind==='deposit', calc=contractCalc(sale);
  const outstanding=deposit?calc.proceedsExpected-(sale.proceedsAmount||0):calc.remittanceBalance;
  const balance=outstanding==null?null:outstanding+(original?.amount||0);
  if(!(balance>0)) return notify('등록할 잔액이 없습니다.');
  contractProceedsMode='';
  editType='contractCashMovement';
  editRecord=sale;
  const form=$('form');
  form.dataset.cashKind=kind;
  form.dataset.cashCorrects=original?.id||'';
  form.innerHTML=editorHeading(original?'입금·송금 거래 정정':deposit?'임가공 판매대금 건별 입금':'의뢰인 건별 송금')+
    '<div class="dialog-body"><p class="alert" id="form-error" role="alert"></p>'+
    '<p class="inline-note">'+esc(sale.code)+' · 남은 금액 '+won(balance)+'</p>'+
    '<div class="fields"><label class="field">거래일<input name="date" type="date" required value="'+esc(original?.date||todayInKorea())+'"></label>'+
    '<label class="field">이번 거래 금액<input name="amount" type="number" inputmode="numeric" min="1" max="'+balance+'" value="'+esc(original?.amount)+'" required></label>'+
    (deposit?'<label class="field">입금방법<select name="method">'+['계좌이체','현금','기타'].map(method=>
      '<option'+(original?.method===method?' selected':'')+'>'+method+'</option>').join('')+'</select></label>':'')+
    (original?'<label class="field">정정 사유<input name="reason" required maxlength="1000"></label>':'')+
    '<output class="preview wide" id="cash-balance-preview" data-available="'+balance+'">저장 후 예상 잔액 '+won(balance-(original?.amount||0))+'</output>'+
    '</div></div><div class="dialog-foot">'+action('close-editor','','취소')+'<button class="primary" type="submit">저장</button></div>';
  if(!$('editor').open) $('editor').showModal();
}
function contractCashHistory(sale){
  const entries=list('contractCashEntry').filter(row=>row.contractSale===sale.id)
    .sort((a,b)=>b.date.localeCompare(a.date)||b.revision-a.revision);
  return entries.length?'<h3>판매대금 입금·송금 거래 내역</h3>'+table(['거래일','구분','금액','방법','정정 사유','관리'],
    entries.map(row=>[esc(row.date),esc(row.movement),won(row.amount),esc(row.method||'—'),esc(row.reason||'—'),
      ['공장 입금','의뢰인 송금'].includes(row.movement)&&!entries.some(item=>item.corrects===row.id)?
        action('contract-cash-correct',row.id,'정정'):'—']),true):'';
}
let tradeDocumentStatus='';
function tradeDocumentsPanel(){
  const rows=visibleRecords('tradeDocument').filter(row=>!tradeDocumentStatus||Boolean(row.cancelledDate)===(tradeDocumentStatus==='cancelled')).sort((a,b)=>b.date.localeCompare(a.date)||b.revision-a.revision);
  return '<section class="panel"><div class="section-head"><h2>발행 문서</h2>'+
    '<label class="field">발행 상태<select id="trade-document-status"><option value="">전체</option>'+
    [['active','발행 완료'],['cancelled','발행 취소']].map(([key,label])=>'<option value="'+key+'"'+
      (tradeDocumentStatus===key?' selected':'')+'>'+label+'</option>').join('')+'</select></label></div>'+
    (rows.length?table(['문서번호','문서 구분','발행일','받는 분','금액','발행 상태','관리'],rows.map(row=>[
      esc(row.documentNumber||'기존 발행'),tradeDocumentTitle(row),esc(row.date),esc(row.recipient),won(row.amount),
      status(row.cancelledDate?'발행 취소':'발행 완료'),action('view',row.id,'보기')
    ]),['문서번호','받는 분','금액','발행 상태','관리']):empty('조회 조건에 맞는 발행 문서가 없습니다.'))+'</section>';
}
function tradeDocumentTitle(row){
  return row.receipt?'입금 영수증':'거래명세서';
}
function printTradeDocument(row){
  const title=tradeDocumentTitle(row)+(row.cancelledDate?' · 발행 취소':'');
  printDocument('<article class="load-print-sheet"><header><p>'+esc(row.issuer)+'</p><h1>'+title+'</h1></header>'+
    '<p class="document-reference">'+esc(row.documentNumber||'기존 발행')+' · '+esc(row.date)+'</p>'+
    '<section><h2>공급자 · 받는 분</h2>'+fieldGrid(row,field=>['issuer','representative','businessNumber','address','phone','businessType','businessItem','recipient'].includes(field.key))+'</section>'+
    '<section><h2>'+(row.receipt?'입금 내역':'거래 내역')+'</h2>'+
    fieldGrid(row,field=>['sourceCode','item','quantity','rate','memo','cancelledDate','cancelReason'].includes(field.key))+'</section>'+
    '<p class="document-total"><span>'+(row.receipt?'입금 합계':'거래 합계')+'</span><strong>'+esc(won(row.amount))+'</strong></p></article>',title+' '+row.date,row.id);
}
function invoiceAmountText(label,issued,expected){
  const difference=expected-issued;
  return label+' '+won(issued)+' / '+won(expected)+' · '+
    (difference>0?'남은 금액 '+won(difference):difference<0?'초과 '+won(-difference):'금액 일치');
}
function detail(r){
  const freightPair=freightReceiptPair(r);
  const receiptId=freightPair?.cash?.id||(r.type==='receipt'&&r.method!=='화물비 상계'?r.id:null);
  const cancelledReceipt=receiptId?list('tradeDocument').filter(doc=>doc.receipt===receiptId&&doc.cancelledDate).sort((a,b)=>b.revision-a.revision)[0]:null;
  const issuedReceipt=list('tradeDocument').find(doc=>!doc.cancelledDate&&doc.receipt&&(doc.receipt===freightPair?.cash?.id||r.type==='receipt'&&doc.receipt===r.id));
  detailRecordId=r.id;
  const a=state.calc[r.id]||{};
  const labels=r.type==='production'?{...calcLabels,...productionQuantityLabels,
    quantity:r.status==='생산완료'?'최종 생산량 (속)':'생산량 (속)'}:calcLabels;
  const values=Object.entries(a).filter(([k,v])=>labels[k]&&v!==null&&(r.type!=='kelp'||k!=='fee'));
  const relevant=r.type==='contractOrder'?state.records.filter(x=>x.id!==r.id&&contractCalc(x).contractOrderId===r.id):
    r.type==='batch'?state.records.filter(x=>x.id!==r.id&&parent(x)?.id===r.id):
    referencesTo(state.records,r.id);
  const relatedActions=Object.entries(schema).filter(([type])=>type!=='contractCashEntry').flatMap(([t,s])=>s.fields.filter(f=>f.type==='ref'&&!['freightOwner','freightLoad','proceedsFee','settledSale'].includes(f.key)&&[f.options].flat().includes(r.type)&&
    (t!=='tradeDocument'||!relevant.some(row=>row.type==='tradeDocument'&&!row.cancelledDate))&&
    (t!=='purchasePayment'||canPay(r))&&(t!=='load'||state.calc[r.id]?.stock>0)&&
    (t!=='feeInvoice'||r.commissionSettlement!=='수수료 필요 없음')&&(t!=='saleCommissionPayment'||a.commissionBalance>0)&&(t!=='production'||acceptsProduction(r.id))&&(t!=='receipt'||a.balance>0)&&(t!=='contractTradeInvoice'||a.tradeInvoiceRequired)&&
    (!['contractSale','contractReturn'].includes(t)||(t==='contractSale'&&r.type==='contractProduct'?
      r.status==='생산중'||a.stock>0:contractConsigned(r)&&a.availableSale>0))&&
    (t!=='contractDispatch'||contractCalc(r).stock>0)&&(t!=='contractReceipt'||contractCalc(r).balance>0))
    .map(f=>action('related',[t,f.key,r.id].join('|'),'+ '+(t==='tradeDocument'?(r.type==='receipt'?'입금 영수증 발행':'거래명세서 발행'):t==='purchasePayment'?paymentLabel(r):s.label))));
  $('detail-content').innerHTML='<div class="dialog-head"><h2 id="detail-title">'+esc(rlabel(r))+'</h2><div class="actions">'+
    (r.type==='contractOrder'?action('print-contract-order',r.id,'의뢰별 PDF'):'')+
    (r.type==='contractDispatch'?action('print-contract-load',r.id,'PDF 출력'):'')+
    (r.type==='load'?loadPrintActions(r)+(r.tripId&&!r.freightOwner&&!list('load').some(row=>row.freightOwner===r.id)&&
      list('load').filter(row=>row.tripId===r.tripId).length>1?action('split-load-trip',r.id,'운행에서 분리'):''):'')+(r.type==='tradeDocument'?action('print-trade-document',r.id,'PDF 출력')+(r.cancelledDate?action('replace-trade-document',r.id,'대체 발행'):action('cancel-trade-document',r.id,'발행 취소','danger')):'')+action('close-details','','닫기')+'</div></div>'+
    '<div class="dialog-body"><p class="subtle">'+esc(schema[r.type].label)+'</p>'+
    (r.type==='tradeDocument'?'<div class="actions">'+
      [[r.sale,'원본 판매 보기'],[r.receipt,'원본 입금 보기'],[r.replaces,'이전 문서 보기']]
        .filter(([id])=>records.has(id)).map(([id,label])=>action('view',id,label)).join('')+'</div>':'')+
    (r.type==='batch'?batchProfitDetail(r.id)+batchPurchasePaymentDetail(r.id):'')+
    (['kelp','green'].includes(r.type)?'<h3>매입 처리 현황</h3>'+purchaseProgressView([r]):'')+
    fieldGrid(r,f=>(r.type!=='kelp'||!feeField(f))&&(r.type!=='contractOrder'||f.key!=='rawUnit')&&
      (r.type!=='contractDispatch'||r.purpose!=='의뢰인 인도'||!contractHandoverHiddenFields.includes(f.key)))+
    (['kelp','green'].includes(r.type)?'<div class="actions">'+action('purchase-invoice',r.id,purchaseInvoiceLabel(r.type))+'</div>':'')+
    (r.type==='kelp'?'<div class="actions">'+action('fee',r.id,'위판수수료')+
      (feeRequirement(r)==='지급 필요'?action('auction-fee-invoice',r.id,auctionFeeInvoiceLabel):'')+'</div>':'')+
    (r.type==='batch'&&a.steps?'<h3>처리 상태 '+status(a.completion)+'</h3>'+
      table(['업무 단계','처리 상태'],Object.entries(a.steps).map(([name,value])=>[esc(name),status(value)])):'')+
    (r.type==='batch'?invoiceChecklistDetail(r):'')+
    (values.length?'<h3>자동 계산</h3><dl class="detail-grid">'+values.map(([k,v])=>
      '<div><dt>'+labels[k]+'</dt><dd>'+esc(calcText(k,v))+'</dd></div>').join('')+'</dl>':'')+
    (freightPair?'<p class="inline-note">통장 입금 '+won(freightPair.cash?.amount||0)+' · 화물비 상계 '+won(freightPair.offset.amount)+' · 정산 합계 '+won(BigInt(freightPair.cash?.amount||0)+BigInt(freightPair.offset.amount))+'</p>':'')+
    (issuedReceipt?'<p class="inline-note">입금 일자나 금액을 정정하려면 발행한 영수증을 먼저 취소한 뒤 대체 발행하세요.</p>'+action('view',issuedReceipt.id,'발행 영수증 보기'):cancelledReceipt?action('replace-trade-document',cancelledReceipt.id,'대체 영수증 발행'):'')+
    (r.type==='contractSale'?contractCashHistory(r):'')+
    (r.type==='sale'?'<p class="inline-note">'+
      (a.ratePending?'판매단가 확정 후 계산서 금액을 대조합니다.':
        invoiceAmountText('매출계산서',a.salesInvoiceAmount,a.gross)+
        (r.kind==='위탁판매'&&a.commission?' · '+invoiceAmountText('수수료 매입계산서',a.feeInvoiceAmount,a.commission):''))+'</p>':'')+
    (r.type==='file'?'<a class="button secondary" href="/api/file/'+r.id+'">첨부 다운로드</a>':'')+
    (relevant.length||relatedActions.length?'<h3>연결 자료</h3><div class="actions">'+relatedActions.join('')+'</div>'+
      (relevant.length?table(['자료','구분','일자','내역'],relevant.map(x=>[action('view',x.id,rlabel(x)),esc(recordTypeLabel(x)),esc(x.date||'—'),summary(x)])): ''):'')+'</div>'+
    '<div class="dialog-foot">'+(r.type==='tradeDocument'||freightPair||r.commissionPaymentGroup?'':action('delete',r.id,'삭제','danger'))+
    (r.type==='receipt'&&r.receiptGroup?action('correct-receipt-group',r.id,'묶음 입금 정정','primary'):freightPair?action('correct-freight-receipt',r.id,'입금·상계 정정','primary'):r.commissionPaymentGroup?action('correct-commission-group',r.commissionPaymentGroup,'묶음 정정','primary'):r.type==='tradeDocument'||r.type==='contractCashEntry'||r.type==='contractSale'&&r.kind!=='공장 직판매'&&!contractConsigned(records.get(r.contractDispatch))?'':action('edit',r.id,'수정','primary'))+'</div>';
  if(!$('details').open) $('details').showModal();
}
function weightRow(v=''){
  return '<li><div class="weight-row"><input aria-label="중량 kg" data-weight data-group type="text" inputmode="decimal" required value="'+esc(group(v))+'">'+action('remove-weight','','행 삭제')+'</div></li>';
}
function inputField(f,value,editing){
  if(editType==='production'&&f.key==='batch') return productionBatchField(value,editing);
  if(['contractFee','contractOrder'].includes(editType)&&f.key==='rate') return '<select id="field-rate" name="rate"'+
    (f.optional?'':' required')+'>'+itemOptions(value==null?'':String(value),'contractFeeRate')+
    '</select>'+action('manage-items','contractFeeRate','수수료 목록 관리')+
    (editType==='contractOrder'&&editing?'<label class="field">단가 적용 범위<select id="contract-rate-scope"><option value="default">앞으로 적용할 기본 단가</option>'+
      '<option value="unsettled">기본 단가 및 입금·상계·계산서 미처리 정산</option></select></label>':
      editType==='contractFee'?'<label class="inline-note"><input type="checkbox" id="contract-fee-default-rate"> 의뢰 기본 단가에도 적용</label>':'');
  const name=' name="'+f.key+'" id="field-'+f.key+'"', required=f.optional?'':' required';
  if(editType==='contractOrder'&&f.key==='product') return '<select'+name+required+'>'+
    itemOptions(value,'contractProductItem')+'</select>'+(!editing?action('manage-items','contractProductItem','품목 관리'):'');
  if(editType==='operatingExpense'&&f.key==='category') return '<select'+name+required+'>'+
    operatingExpenseCategoryOptions(value,'품목 선택')+'</select>';
  if(editType==='operatingExpense'&&f.key==='item') return '<input'+name+
    ' maxlength="1000" list="expense-item-names" value="'+esc(value)+'"><datalist id="expense-item-names"></datalist>';
  if(editType==='salariedShift'&&f.key==='name'){
    const workers=[...new Set(list('salariedShift').map(row=>row.name))].sort((a,b)=>a.localeCompare(b,'ko'));
    return '<input'+name+required+' maxlength="1000" list="salaried-worker-names" value="'+esc(value)+'">'+
      '<datalist id="salaried-worker-names">'+workers.map(worker=>'<option value="'+esc(worker)+'"></option>').join('')+'</datalist>';
  }
  if(editType==='sale'&&f.key==='commissionPayeeId') return '<select'+name+'><option value="">직접 입력·기존 수령처 사용</option>'+list('commissionPayeeItem').map(row=>'<option value="'+esc(row.id)+'"'+(value===row.id?' selected':'')+'>'+esc(row.name)+'</option>').join('')+'</select>'+action('manage-items','commissionPayeeItem','수령처 목록 관리');
  if(editType==='kelp'&&f.key==='item') return '<select'+name+required+'>'+itemOptions(value)+'</select>'+action('manage-items','','품목 관리');
  if(editType==='auctionInterval'&&f.key==='seaweedKind') return '<select'+name+required+'>'+
    itemOptions(value,'auctionKind')+'</select>'+action('manage-items','auctionKind','원초 종류 관리');
  if(f.type==='weights') return '<ol class="weights numbered-weights" id="weights" aria-label="중량 입력행">'+(value||['']).map(weightRow).join('')+'</ol>'+action('add-weight','','+ 중량 행')+'<output id="weight-total" aria-live="polite"></output>';
  if(f.type==='file') return '<input'+name+' type="file" accept="'+
    (editType==='companyProfile'?'image/png,image/jpeg,image/webp':'application/pdf,image/png,image/jpeg,image/webp')+'"'+(editing?'':required)+'>'+(value?'<small>현재 첨부 '+esc(value.name)+' · 파일을 선택하면 교체됩니다.</small>':'');
  if(f.type==='ref'||Array.isArray(f.options)){
    const choices=f.type==='ref'?state.records.filter(r=>[f.options].flat().includes(r.type)&&
      (f.key!=='proceedsFee'||contractCalc(r).contractOrderId===contractCalc(editing).contractOrderId)&&
      (editType!=='file'||r.id===value||(page==='contractProduction')===Boolean(contractCalc(r).contractOrderId))&&
      (!contractRecordTypes.includes(editType)||r.id===value||!contractViews.vars.contractOrderFilter||contractCalc(r).contractOrderId===contractViews.vars.contractOrderFilter)&&
      (editType!=='contractDispatch'||r.id===value||contractCalc(r).stock>0)&&
      (editType!=='contractStockAdjustment'||r.type!=='contractDispatch'||contractConsigned(r))&&
      (editType!=='contractReceipt'||r.id===value||contractCalc(r).balance>0)&&
      (editType!=='contractInvoice'||r.id===value||contractCalc(r).gross>contractCalc(r).invoiced)&&
      (editType!=='contractTradeInvoice'||r.id===value||contractCalc(r).tradeInvoiceRequired)&&
      (f.key!=='settledSale'||r.id===value||r.kind==='공장 직판매'||contractConsigned(records.get(r.contractDispatch)))&&
      (!['contractSale','contractReturn'].includes(editType)||f.key==='proceedsFee'||r.id===value||
        (editType==='contractSale'&&r.type==='contractProduct'?r.status==='생산중'||contractCalc(r).stock>0:
          contractCalc(r).availableSale>0&&contractConsigned(r)))&&
      (editType!=='purchasePayment'||f.key!=='purchase'||canPay(r))&&
      (editType!=='receipt'||f.key!=='sale'||state.calc[r.id]?.balance>0||r.id===editing?.sale)&&
      (editType!=='saleCommissionPayment'||state.calc[r.id]?.commissionBalance>0||r.id===editing?.sale)&&
      (!['load','sale'].includes(editType)||f.key!=='production'||state.calc[r.id]?.stock>0||r.id===editing?.production)&&
      (editType!=='sale'||f.key!=='load'||['위탁판매','샘플'].includes(r.purpose)&&
        (state.calc[r.id]?.stock>0||r.id===editing?.load))).map(r=>[r.id,
      editType==='load'&&f.key==='production'?purchaseLoadProductionLabel(r):
      editType==='sale'&&['production','load'].includes(f.key)?purchaseSaleSourceLabel(r):rlabel(r)+
      (contractCalc(r).contractOrderId?(r.type==='contractOrder'?' · '+r.client+' · '+r.product:
        (r.type==='contractDispatch'?' · '+r.purpose:'')+' · '+contractOrderLabel(r)):
      parent(r)&&r.type!=='batch'?' · '+parent(r).code:'')]):f.options.map(s=>
        [s,f.key==='productionStatusAtSale'?(s==='생산중'?'생산중 판매':'생산후 판매'):
          f.key==='commissionSettlement'?commissionSettlementLabel(s):s]);
    if(f.type==='text'&&value&&!f.options.includes(value)) choices.push([value,value+' (기존)']);
    const placeholder=['load','sale'].includes(editType)&&f.key==='production'&&!choices.length?'공장창고 재고가 있는 생산 건 없음':'선택';
    return '<select'+name+required+'>'+(f.key==='feeRequired'&&editing?'':'<option value="">'+placeholder+'</option>')+choices.map(([k,l])=>'<option value="'+esc(k)+'" '+(k===value?'selected':'')+'>'+esc(l)+'</option>').join('')+'</select>';
  }
  if(f.key==='memo') return '<textarea'+name+required+' rows="2" maxlength="1000">'+esc(value)+'</textarea>';
  const numeric=['int','money','decimal'].includes(f.type), type=['date','time','month'].includes(f.type)?f.type:'text';
  return '<input'+name+' type="'+type+'" value="'+esc(numeric?group(value):value)+'"'+
    (f.type==='code'&&!editing?' placeholder="비워두면 자동 부여"':required)+
    (numeric?' data-group inputmode="'+(f.type==='decimal'?'decimal':'numeric')+'"':' maxlength="1000"')+'>';
}
function itemOptions(selected,type='purchaseItem'){
  const names=itemNames(type);
  if(selected&&!names.includes(selected)) names.push(selected);
  return '<option value="">'+(['purchaseItem','contractProductItem'].includes(type)?'품목':schema[type].label)+' 선택</option>'+names.map(name=>
    '<option value="'+esc(name)+'" '+(name===selected?'selected':'')+'>'+
    esc(type==='contractFeeRate'?won(Number(name)):name)+'</option>').join('');
}
function itemNames(type){
  const names=list(type).map(r=>r.name);
  if(type==='auctionKind') names.push(...list('auctionInterval').map(r=>r.seaweedKind));
  if(type==='contractProductItem') names.push(...list('contractOrder').map(r=>r.product));
  return [...new Set(names)].sort((a,b)=>a.localeCompare(b,'ko',{numeric:type==='contractFeeRate'}));
}
let editingItem, itemType='purchaseItem';
function setItemEditor(item){
  editingItem=item;
  $('item-name').value=item?.name||'';
  $('worker-daily-pay-field').hidden=itemType!=='workCalendarWorker';
  $('worker-daily-pay').value=item?.dailyPay===undefined?'':group(item.dailyPay);
  $('expense-category-kind-field').hidden=itemType!=='operatingExpenseCategory';
  $('expense-category-kind').checked=item?.requiresKind==='필수';
  $('item-submit').textContent=item?'수정 저장':'추가';
  $('item-error').textContent='';
}
function itemManagerList(){
  const items=list(itemType), label=schema[itemType].label;
  const workerList=itemType==='workCalendarWorker';
  const expenseList=itemType==='operatingExpenseCategory';
  if(workerList) items.sort((a,b)=>a.name.localeCompare(b.name,'ko',{numeric:true}));
  $('worker-bulk-pay-form').hidden=!workerList||!items.length;
  $('item-title').textContent=label+' 관리';
  document.querySelector('label[for="item-name"]').textContent=schema[itemType].fields[0].label;
  const legacy=['auctionKind','contractProductItem'].includes(itemType)?
    itemNames(itemType).filter(name=>!items.some(r=>r.name===name)):[];
  $('item-list').innerHTML=items.length||legacy.length?table([esc(label),...(workerList?['일 급여']:expenseList?['종류 입력']:[]),'관리'],[...items.map(r=>[
    esc(itemType==='contractFeeRate'?won(Number(r.name)):r.name),...(workerList?[r.dailyPay===undefined?'—':won(r.dailyPay)]:expenseList?[esc(r.requiresKind||'선택')]:[]),
    '<div class="actions">'+action('edit-item',r.id,'수정')+action('remove-item',r.id,'삭제','danger')+'</div>'
  ]),...legacy.map(name=>[esc(name),action('register-legacy-kind',name,'관리 목록에 추가')])]):empty('등록된 '+label+'이 없습니다.');
}
async function refreshItems(selected,previous){
  if(itemType==='auctionKind'&&previous&&auctionKindFilter===previous) auctionKindFilter=selected;
  if(itemType==='operatingExpenseCategory'&&previous&&operatingExpenseCategory===previous) operatingExpenseCategory=selected;
  await refresh();render();itemManagerList();
  if(['workCalendarWorker','operatingExpenseCategory'].includes(itemType)) return;
  if(itemType==='contractFeeRate'){
    if(['contractFee','contractOrder'].includes(editType)&&$('editor').open){
      const field=$('field-rate');
      const next=previous&&field.value!==previous?field.value:selected;
      const saved=editRecord?.rate===undefined?'':String(editRecord.rate);
      field.innerHTML=itemOptions(next===saved||itemNames(itemType).includes(next)?next:'',itemType);
      preview();
    }
    return;
  }
  if(itemType==='contractProductItem'){
    if(editType==='contractOrder'&&$('editor').open){
      const field=$('field-product');
      const next=previous&&field.value!==previous?field.value:selected;
      field.innerHTML=itemOptions(itemNames(itemType).includes(next)?next:'',itemType);
      if(previous&&editRecord?.product===previous) editRecord=records.get(editRecord.id);
    }
    return;
  }
  if(itemType==='auctionKind'&&editType==='auctionRegistration'&&$('editor').open){
    const names=itemNames(itemType);
    for(const select of $('auction-registration-lines').querySelectorAll('[data-auction-field="seaweedKind"]')){
      const value=previous&&select.value===previous?selected:select.value;
      select.innerHTML=itemOptions(names.includes(value)?value:'',itemType);
    }
    updateAuctionLines();
    return;
  }
  if(itemType==='commissionPayeeItem'&&editType==='sale'){
    const field=$('field-commissionPayeeId');
    const current=field?.value;
    if(field){field.innerHTML='<option value="">직접 입력·기존 수령처 사용</option>'+list('commissionPayeeItem').map(row=>'<option value="'+esc(row.id)+'">'+esc(row.name)+'</option>').join('');
      field.value=list('commissionPayeeItem').find(row=>row.name===selected)?.id||current||'';}
    return;
  }
  const key=itemType==='auctionKind'?'seaweedKind':'item', field=$('field-'+key);
  if(!field) return;
  const keep=selected===editRecord?.[key]||itemNames(itemType).includes(selected);
  field.innerHTML=itemOptions(keep?selected:'',itemType);
  if(key==='seaweedKind'){
    if(previous&&editRecord?.seaweedKind===previous) editRecord=records.get(editRecord.id);
    preview();
  }
}
for(const id of ['worker-daily-pay','worker-bulk-pay']){
  $(id).addEventListener('change',e=>{e.target.value=group(e.target.value.trim());});
}
function readWorkerDailyPay(field){
  const rate=ungroup(field.value).trim();
  if(!rate) return undefined;
  if(!/^\d+$/.test(rate)) throw new Error('일 급여는 원 단위 정수로 입력하세요.');
  return Number(rate);
}
$('worker-bulk-pay-form').addEventListener('submit',async e=>{
  e.preventDefault();
  const button=e.currentTarget.querySelector('button'), field=$('worker-bulk-pay');
  $('item-error').textContent='';
  try{
    const dailyPay=readWorkerDailyPay(field), workerCount=list('workCalendarWorker').length;
    if(dailyPay===undefined) throw new Error('공통 일 급여를 입력하세요.');
    if(!confirm('근로자 '+fmt(workerCount)+'명의 일 급여를 '+won(dailyPay)+'으로 변경할까요?')) return;
    button.disabled=true;
    const workerVersion=list('workCalendarWorker').map(row=>row.id+':'+row.revision).sort().join(',');
    const result=await api('work-calendar-daily-pay','POST',{dailyPay,workerCount,workerVersion});
    await refreshItems();
    field.value='';
    setItemEditor();
    notify(result.changed?fmt(result.changed)+'명의 일 급여를 변경했습니다.':'모든 근로자에게 이미 적용된 금액입니다.',true);
  }catch(error){$('item-error').textContent=error.message;}
  finally{button.disabled=false;}
});
$('item-form').addEventListener('submit',async e=>{
  e.preventDefault();
  const current=editingItem, button=$('item-submit');
  button.disabled=true;$('item-error').textContent='';
  try{
    const input={name:$('item-name').value,revision:current?.revision};
    if(itemType==='workCalendarWorker'){
      input.dailyPay=readWorkerDailyPay($('worker-daily-pay'));
    }
    if(itemType==='operatingExpenseCategory') input.requiresKind=$('expense-category-kind').checked?'필수':'선택';
    const saved=await api('records/'+itemType+(current?'/'+current.id:''),current?'PUT':'POST',
      input);
    await refreshItems(saved.name,current?.name);setItemEditor();
  }catch(e){$('item-error').textContent=e.message;}
  finally{button.disabled=false;}
});
const defaultFreightRates={'1톤':190000,'5톤':270000};
function setFreightRate(weight,cost,needed){
  if(needed) cost.value=group(defaultFreightRates[weight.value]??'');
}
function combinedLoadEditor(){
  editType='combinedLoad'; editRecord=null; feeOnly=false; invoiceOnly='';
  const eligible=list('production').filter(p=>state.calc[p.id]?.stock>0);
  const field=(key,label,control)=>'<div class="field"><label for="combined-load-'+key+'">'+label+'</label>'+control+'</div>';
  const input=(key,attributes='')=>'<input id="combined-load-'+key+'" name="'+key+'" '+attributes+'>';
  const select=(key,options)=>'<select id="combined-load-'+key+'" name="'+key+'" required>'+
    options.map(value=>'<option>'+value+'</option>').join('')+'</select>';
  $('form').innerHTML=editorHeading('묶음 화물상차 등록')+
    '<div class="dialog-body"><div class="alert" id="form-error" role="alert"></div><div class="fields">'+
    '<div class="date-time-fields">'+field('date','상차일',input('date','type="date" required value="'+esc(todayInKorea())+'"'))+
    field('time','상차 시각 (선택)',input('time','type="time" value="'+esc(timeInKorea())+'"'))+'</div>'+
    field('vehicle','차량번호',input('vehicle','maxlength="1000"'))+
    field('destination','위탁처',input('destination','required maxlength="1000"'))+
    field('broker','위탁판매 중개인',input('broker','maxlength="1000"'))+
    field('freightWeightClass','화물차 중량',select('freightWeightClass',['5톤','1톤','기타']))+
    field('freightRequired','화물비 지급 필요 여부',select('freightRequired',['지급 필요','지급 불필요']))+
    field('freightCost','화물비용',input('freightCost','inputmode="numeric" data-group'))+
    field('memo','비고',input('memo','maxlength="1000"'))+'</div>'+
    '<p class="inline-note">생산중인 건은 일반 물량과 샘플을 따로 입력하세요. 전체 전량 적용은 입력된 샘플을 제외한 나머지를 일반 물량으로 채웁니다.</p>'+
    '<div class="actions">'+action('combined-load-full','','전체 전량 적용')+'</div>'+
    (eligible.length?table(['매입관리번호','생산번호','생산 상태','공장창고 재고','재고 박스·낱속','박스당 속 수','일반 박스','일반 낱속','샘플 박스','샘플 낱속'],eligible.map(p=>[
      esc(parent(p)?.code||'—'),esc(purchaseLoadProductionLabel(p,false)),esc(p.status),qty(state.calc[p.id].stock),
      packedBoxQuantity(state.calc[p.id].stock,p.units),p.units?qty(p.units):'낱속만',
      '<input inputmode="numeric" data-group data-load-boxes="'+esc(p.id)+'" aria-label="'+esc(p.code+' 일반 박스 수')+'"'+(p.units?'':' disabled')+'>',
      '<input inputmode="numeric" data-group data-load-loose="'+esc(p.id)+'" aria-label="'+esc(p.code+' 일반 낱속 수량')+'">',
      p.status==='생산중'?'<input inputmode="numeric" data-group data-load-sample-boxes="'+esc(p.id)+
        '" aria-label="'+esc(p.code+' 샘플 박스 수')+'"'+(p.units?'':' disabled')+'>':'—',
      p.status==='생산중'?'<input inputmode="numeric" data-group data-load-sample-loose="'+esc(p.id)+
        '" aria-label="'+esc(p.code+' 샘플 낱속 수량')+'">':'—'
    ])):empty('공장창고 재고가 남은 생산 건이 없습니다.'))+
    '<output class="preview" id="combined-load-total" aria-live="polite"></output>'+
    '</div><div class="dialog-foot">'+action('close-editor','','취소')+
    '<button class="primary" type="submit">묶음 상차 저장</button></div>';
  syncCombinedLoadFreight(true);
  updateCombinedLoadTotal();
  $('editor').showModal();
}
function syncCombinedLoadFreight(useDefault){
  const fields=$('form').elements;
  const weight=fields.namedItem('freightWeightClass'), cost=fields.namedItem('freightCost');
  const needed=fields.namedItem('freightRequired').value==='지급 필요';
  cost.closest('.field').hidden=!needed;
  cost.disabled=!needed;
  if(useDefault||(needed&&!cost.value)) setFreightRate(weight,cost,needed);
}
function combinedLoadWhole(value,label){
  const raw=ungroup(value).trim();
  if(!/^\d+$/.test(raw)||!Number.isSafeInteger(Number(raw))) throw new Error(label+'에 0 이상의 정수를 입력하세요.');
  return Number(raw);
}
function combinedLoadLines(form){
  const looseByProduction=new Map([...form.querySelectorAll('[data-load-loose]')].map(el=>[el.dataset.loadLoose,el]));
  const sampleBoxesByProduction=new Map([...form.querySelectorAll('[data-load-sample-boxes]')].map(el=>[el.dataset.loadSampleBoxes,el]));
  const sampleLooseByProduction=new Map([...form.querySelectorAll('[data-load-sample-loose]')].map(el=>[el.dataset.loadSampleLoose,el]));
  return [...form.querySelectorAll('[data-load-boxes]')].map(el=>{
    const production=el.dataset.loadBoxes;
    const boxes=combinedLoadWhole(el.value.trim()||'0','박스 수');
    const loose=combinedLoadWhole(looseByProduction.get(production).value.trim()||'0','낱속 수량');
    const size=records.get(production).units;
    const sampleBoxes=combinedLoadWhole(sampleBoxesByProduction.get(production)?.value.trim()||'0','샘플 박스 수');
    const sampleLoose=combinedLoadWhole(sampleLooseByProduction.get(production)?.value.trim()||'0','샘플 낱속 수량');
    const quantity=units({units:size,boxes,loose});
    const sampleQuantity=units({units:size,boxes:sampleBoxes,loose:sampleLoose});
    return {production,quantity,boxes,loose,sampleQuantity,sampleBoxes,sampleLoose};
  }).filter(row=>row.quantity||row.sampleQuantity);
}
function updateCombinedLoadTotal(){
  const output=$('combined-load-total');
  try{
    const lines=combinedLoadLines($('form'));
    const sampleBoxes=sum(lines,'sampleBoxes'), sampleLoose=sum(lines,'sampleLoose');
    output.textContent='총 박스 '+fmt(sum(lines,'boxes')+sampleBoxes)+'박스 · 낱속 '+qty(sum(lines,'loose')+sampleLoose)+
      ' · 총 적재 수량 '+qty(sum(lines,'quantity')+sum(lines,'sampleQuantity'))+
      ' · 샘플 '+fmt(sampleBoxes)+'박스 '+qty(sampleLoose);
  }catch(error){output.textContent=error.message;}
}
function combinedLoadInput(form){
  const text=key=>form.elements.namedItem(key).value.trim();
  const lines=combinedLoadLines(form).map(({production,quantity,sampleQuantity})=>({production,quantity,sampleQuantity}));
  if(lines.reduce((count,line)=>count+Number(line.quantity>0)+Number(line.sampleQuantity>0),0)<2)
    throw new Error('묶음 상차할 일반 또는 샘플 물량을 두 건 이상 입력하세요.');
  const freightRequired=text('freightRequired');
  return {date:text('date'),time:text('time'),vehicle:text('vehicle'),destination:text('destination'),broker:text('broker'),
    freightWeightClass:text('freightWeightClass'),freightRequired,memo:text('memo'),
    freightCost:freightRequired==='지급 필요'&&text('freightCost')?combinedLoadWhole(text('freightCost'),'화물비'):undefined,lines};
}
function saleBuyerInput(id,value=''){
  const names=[...new Set(list('sale').map(r=>r.buyer?.trim()).filter(Boolean))]
    .sort((a,b)=>a.localeCompare(b,'ko'));
  return '<input id="'+id+'" name="buyer" maxlength="1000" list="sale-buyer-options" value="'+esc(value??'')+
    '" placeholder="선택 또는 직접 입력">'+
    '<datalist id="sale-buyer-options">'+names.map(name=>'<option value="'+esc(name)+'"></option>').join('')+'</datalist>';
}
function combinedSalesLoads(){
  return list('load').filter(r=>['위탁판매','샘플'].includes(r.purpose)&&state.calc[r.id]?.stock>0);
}
function saleProducerGroup(source){
  const linked=source?.type==='sale'?records.get(source.load||source.production):source;
  const production=linked?.type==='load'?records.get(linked.production):linked;
  if(production?.type!=='production') return null;
  const purchase=parent(production);
  return production.producerName?{key:'producer:'+production.producerName,label:production.producerName}:
    purchase?{key:'mixed:'+purchase.id,label:'혼합 생산 · '+purchase.code}:null;
}
function saleSeaweedKind(source){
  const production=source.type==='load'?records.get(source.production):source;
  return [...new Set([production?.productStyle?.trim(),production?.product?.trim()].filter(Boolean))].join(' / ')||
    '김 종류 미등록';
}
function purchaseSaleSourceLabel(source){
  const producer=receiptProducer(source), item=saleSeaweedKind(source);
  return (source.type==='production'?[source.code,producer,item]:[parent(source)?.code,producer,item,source.code])
    .filter(Boolean).join(' · ');
}
function saleRegistrationGroup(source){
  const producer=saleProducerGroup(source);
  if(!producer) return null;
  const purchase=parent(source), item=saleSeaweedKind(source);
  return {key:JSON.stringify([purchase?.id,producer.key,item]),
    label:[purchase?.code,receiptProducer(source),item].filter(Boolean).join(' · ')};
}
function saleProducerOptions(sources,selected='',groupFor=saleProducerGroup){
  const groups=new Map();
  for(const source of sources){
    const group=groupFor(source);
    if(group) groups.set(group.key,group.label);
  }
  const choices=[...groups].sort((a,b)=>a[1].localeCompare(b[1],'ko',{numeric:true}));
  const current=groups.has(selected)?selected:choices.length===1?choices[0][0]:'';
  return '<option value="">생산자 선택</option>'+choices.map(([key,label])=>
    '<option value="'+esc(key)+'"'+(key===current?' selected':'')+'>'+esc(label)+'</option>').join('');
}
function combinedSalesEditor(){
  editType='combinedSales'; editRecord=null; feeOnly=false; invoiceOnly='';
  const loads=combinedSalesLoads().filter(r=>!batch||parent(r)?.id===batch);
  $('form').innerHTML=editorHeading('생산자별 묶음 판매 등록')+
    '<div class="dialog-body"><div class="alert" id="form-error" role="alert"></div><div class="fields">'+
    '<div class="field"><label for="combined-producer">생산자</label><select id="combined-producer" name="group" required>'+
    saleProducerOptions(loads)+'</select></div>'+
    '<div class="field"><label for="combined-date">판매일</label><input id="combined-date" name="date" type="date" value="'+esc(todayInKorea())+'" required></div>'+
    '<div class="field"><label for="combined-buyer">실제 구매자 (선택)</label>'+saleBuyerInput('combined-buyer')+'</div>'+
    '<div class="field"><label for="combined-rate">공통 속당 단가</label><input id="combined-rate" name="rate" inputmode="numeric" data-group>'+
    action('combined-apply-rate','','전체 단가 적용')+'</div></div>'+
    '<p class="inline-note">판매할 박스 수와 낱속, 속당 단가를 입력하세요. 전체 단가를 적용한 뒤에도 상차별 단가를 수정할 수 있습니다.</p>'+
    '<div class="actions">'+action('combined-full-quantity','','전체 전량 적용')+
    action('combined-clear-quantity','','수량 비우기')+'</div>'+
    '<div id="combined-loads"></div><output class="preview" id="combined-sales-total" aria-live="polite"></output></div>'+
    '<div class="dialog-foot">'+action('close-editor','','취소')+
    '<button type="submit" class="primary">묶음 저장</button></div>';
  syncCombinedSalesLoads();
  $('editor').showModal();
}
function syncCombinedSalesLoads(){
  const selected=$('combined-producer').value;
  const loads=combinedSalesLoads().filter(r=>(!batch||parent(r)?.id===batch)&&saleProducerGroup(r)?.key===selected)
    .sort((a,b)=>a.code.localeCompare(b.code,'ko',{numeric:true}));
  const numberInput=(key,label,load,mode='numeric')=>'<input data-group data-line-field="'+key+'" data-load="'+esc(load.id)+
    '" aria-label="'+esc(load.code+' '+label)+'" inputmode="'+mode+'"'+(key==='boxes'&&!load.units?' disabled':'')+'>';
  $('combined-loads').innerHTML=loads.length?table(['매입관리번호','생산자','김 종류','상차번호','위탁처','상차 구분','남은 수량','박스당 속 수','판매 박스 수','낱속 수량','속당 단가','수수료율 (%)'],loads.map(r=>{
    const stock=state.calc[r.id]?.stock??0;
    const size=r.units;
    const stockLabel=size?fmt(Math.floor(stock/size))+'박스'+(stock%size?' '+qty(stock%size):''):qty(stock);
    const saleFields=[numberInput('boxes','판매 박스 수',r),numberInput('loose','낱속 수량',r)+action('combined-full-quantity',r.id,'전량'),
      numberInput('rate','속당 단가',r),numberInput('commission','수수료율',r,'decimal')];
    return [esc(parent(r)?.code||'—'),esc(receiptProducer(r)),esc(saleSeaweedKind(r)),esc(r.code),esc(r.destination),r.purpose==='샘플'?'샘플상차':'위탁판매',
      stockLabel,size?qty(size):'낱속만',...saleFields];
  })):empty(selected?'조회할 위탁 상차나 샘플상차가 없습니다.':'생산자 또는 혼합 생산을 선택하세요.');
  updateCombinedSalesTotal();
}
function setCombinedSaleQuantities(actionName,loadId){
  const error=$('form-error');
  error.textContent='';
  const inputs=[...$('combined-loads').querySelectorAll('[data-line-field="boxes"],[data-line-field="loose"]')]
    .filter(input=>!loadId||input.dataset.load===loadId);
  if(!inputs.length){error.textContent='판매할 수 있는 상차가 없습니다.';return;}
  for(const input of inputs){
    const {load,lineField}=input.dataset;
    const size=records.get(load)?.units||0;
    const stock=state.calc[load]?.stock??0;
    input.value=actionName==='combined-clear-quantity'||input.disabled?'':group(lineField==='boxes'?
      Math.floor(stock/size):size?stock%size:stock);
  }
  updateCombinedSalesTotal();
}
function applyCombinedSaleRate(){
  const error=$('form-error');
  error.textContent='';
  const rate=ungroup($('combined-rate').value).trim();
  if(!/^\d+$/.test(rate)||!Number.isSafeInteger(Number(rate))||Number(rate)>1_000_000_000_000){
    error.textContent='공통 속당 단가에 0 이상 1조 이하의 정수를 입력하세요.';
    return;
  }
  const inputs=$('combined-loads').querySelectorAll('[data-line-field="rate"]');
  if(!inputs.length){error.textContent='판매할 수 있는 상차가 없습니다.';return;}
  for(const input of inputs) input.value=group(rate);
  updateCombinedSalesTotal();
}
function combinedSaleLines(form){
  const read=input=>ungroup(input.value).trim();
  const rows=new Map();
  for(const input of form.querySelectorAll('[data-line-field]')){
    const {load,lineField}=input.dataset;
    if(!rows.has(load)) rows.set(load,{load});
    rows.get(load)[lineField]=read(input);
  }
  const lines=[];
  for(const row of rows.values()){
    const load=records.get(row.load);
    const boxes=combinedLoadWhole(row.boxes||'0',load.code+' 판매 박스 수');
    const loose=combinedLoadWhole(row.loose||'0',load.code+' 낱속 수량');
    const quantity=units({units:load.units,boxes,loose});
    if(!quantity) continue;
    lines.push({...row,quantity,boxes,loose});
  }
  return lines;
}
function updateCombinedSalesTotal(){
  const output=$('combined-sales-total');
  try{
    const lines=combinedSaleLines($('form'));
    const commonRate=ungroup($('combined-rate').value).trim();
    let gross=0n, missingRates=0;
    for(const row of lines){
      const rate=row.rate||commonRate;
      if(!rate){missingRates++;continue;}
      gross+=BigInt(row.quantity)*BigInt(combinedLoadWhole(rate,records.get(row.load).code+' 속당 단가'));
    }
    output.textContent='박스 합계 '+fmt(sum(lines,'boxes'))+'박스 · 낱속 합계 '+qty(sum(lines,'loose'))+
      ' · 총 판매 수량 '+qty(sum(lines,'quantity'))+' · 판매금액 합계 '+won(gross)+
      (missingRates?' (단가 미입력 '+fmt(missingRates)+'건 제외)':'');
  }catch(error){output.textContent=error.message;}
}
function combinedSalesInput(form){
  const commonRate=ungroup(form.elements.namedItem('rate').value).trim();
  const lines=combinedSaleLines(form).map(row=>({
    load:row.load,quantity:row.quantity,
    rate:row.rate||commonRate?combinedLoadWhole(row.rate||commonRate,records.get(row.load).code+' 속당 단가'):undefined,
    commission:row.commission||undefined
  }));
  if(!lines.length) throw new Error('판매할 박스 수 또는 낱속을 입력하세요.');
  return {group:form.elements.namedItem('group').value,date:form.elements.namedItem('date').value,
    buyer:form.elements.namedItem('buyer').value.trim(),lines};
}
const {commissionSaleKinds,commissionWorkUnits,commissionSaleQuantity,commissionGroupsPanel,commissionGroupEditor}=createCommissionViews({
  commissionGroupSales,commissionPayee,commissionPayeeKey,payeeLabel,receiptProducer,receiptPackaging,statusGroupButtons,notify,getState:()=>state,getRecord:id=>records.get(id),beginEdit:()=>{editType='commissionGroup';editRecord=null;feeOnly=false;invoiceOnly='';contractProceedsMode='';}});
function payeeLabel(key){return key?.startsWith('payee:')?records.get(key.slice(6))?.name||'미등록':key;}
function commissionPaymentHistory(){
  const visible=visibleRecords('saleCommissionPayment'), groups=new Map();
  for(const row of visible){
    const key=row.commissionPaymentGroup||row.id;
    if(!groups.has(key)) groups.set(key,row);
  }
  return groups.size?table(['지급일','수수료 수령처','정산 기준','지급방법','묶음 전체 지급액','검색 결과 지급액','판매별 배분','관리'],
    [...groups.values()].sort((a,b)=>b.date.localeCompare(a.date)).map(row=>{
      const grouped=row.commissionPaymentGroup;
      const payments=grouped?list('saleCommissionPayment').filter(item=>item.commissionPaymentGroup===grouped):[row];
      const sales=payments.map(item=>records.get(item.sale));
      return [esc(row.date),esc(row.commissionPayee||commissionPayee(records.get(sales[0]?.load),sales[0])||'미등록'),
        esc(row.commissionPaymentScope==='매입생산 관리번호별'?'매입관리번호별':row.commissionPaymentScope||'판매 건별'),esc(row.method),won(sum(payments,'amount')),won(sum(visible.filter(item=>(item.commissionPaymentGroup||item.id)===(grouped||row.id)),'amount')),
        '<details><summary>'+fmt(payments.length)+'건</summary>'+payments.map(item=>action('view',item.id,records.get(item.sale)?.code+' · '+won(item.amount))).join('')+'</details>',
        grouped?action('correct-commission-group',grouped,'묶음 정정'):action('edit',row.id,'수정')];
    }),true):empty('지급 내역이 없습니다.');
}
function correctCommissionGroup(id){
  const rows=list('saleCommissionPayment').filter(row=>row.commissionPaymentGroup===id), first=rows[0];
  if(!first) return;
  const sale=records.get(first.sale), scope=first.commissionPaymentScope==='상차별'?'load':'batch';
  const payee=first.commissionPayeeKey||first.commissionPayee||commissionPayeeKey(records.get(sale.load),sale);
  commissionGroupEditor(JSON.stringify({scope,id:first.commissionSourceId||(scope==='load'?sale.load:parent(sale)?.id),payee,selected:first.commissionEligibleSales||rows.map(row=>row.sale)}),{id,rows});
}
const {freightReceiptPair,freightReceiptCorrection}=createFreightReceiptViews({
  list,getRecord:id=>records.get(id),notify,beginEdit:cash=>{editType='freightReceiptCorrection';editRecord=cash;},preview
});
const receiptEditors=createReceiptEditors({V:{get editType(){return editType;},set editType(value){editType=value;},get editRecord(){return editRecord;},set editRecord(value){editRecord=value;},get records(){return records;},set records(value){records=value;},get feeOnly(){return feeOnly;},set feeOnly(value){feeOnly=value;},get invoiceOnly(){return invoiceOnly;},set invoiceOnly(value){invoiceOnly=value;},get state(){return state;},set state(value){state=value;}},
  list,receiptProducer,preview,combinedLoadWhole,purchaseSaleKinds,matches,receiptLoadDate,receiptPackaging,parent});
const {editReceiptGroup,receiptGroupChanges,combinedReceiptEditor,updateCombinedReceipt,allocateCombinedReceipts,combinedReceiptInput}=receiptEditors;
const contractProceedsFields={
  'contract-proceeds':['proceedsBasis','proceedsDate','proceedsTime','proceedsAmount','proceedsMethod'],
  'contract-remittance':['proceedsSettlement','proceedsFee','feeOffset','remittanceDate','remittanceAmount']
};
const contractSalePaymentDetails=Object.values(contractProceedsFields).flat();
function editor(type,r=null,seed={},mode=''){
  $('form').dataset.replaces=type==='tradeDocument'?seed.replaces||'':'';
  editType=type;editRecord=r;feeOnly=mode==='fee';
  contractProceedsMode=Object.hasOwn(contractProceedsFields,mode)?mode:'';
  invoiceOnly=mode==='auction-fee-invoice'?'feeInvoice':mode==='invoice'?'invoice':'';
  editFields=schema[type].fields.filter(f=>{
    if(['saleGroup','receiptGroup','contractGroup','commissionEligibleSales','commissionPayeeKey','commissionSourceId'].includes(f.key)) return false;
    if(type==='contractFee'&&!r&&f.key==='code') return false;
    if(type==='contractSale'){
      if(f.key==='proceedsBasis'&&r?.kind==='공장 직판매') return false;
      const keys=contractProceedsFields[contractProceedsMode];
      if(keys?!keys.includes(f.key):contractSalePaymentDetails.includes(f.key)) return false;
    }
    if(type==='operatingExpense'&&['billingDate','billingMonth'].includes(f.key)) return false;
    if(type==='contractOrder'&&!r&&f.key==='code') return false;
    if(type==='auctionInterval'&&f.key==='importKey') return false;
    if(type==='tradeDocument'&&!['sale','receipt','date','recipient','memo'].includes(f.key)) return false;
    if(type==='load'&&['buyer','driver','freightWeight','freightOwner','tripId'].includes(f.key)) return false;
    if(type==='batch') return !legacyBatchInvoice.has(f.key)&&(r||f.key!=='code');
    if(type==='kelp'||type==='green') return invoiceOnly?f.key.startsWith(invoiceOnly):feeOnly?feeField(f)&&!f.key.startsWith('feeInvoice'):
      !invoiceField(f)&&(!feeField(f)||(type==='kelp'&&!r&&f.key==='feeRequired'));
    return true;
  });
  if(type==='load'){
    const destinationFields=['broker','units','boxes','loose'];
    const adjacent=destinationFields.map(key=>editFields.find(f=>f.key===key));
    editFields=editFields.flatMap(f=>f.key==='destination'?[f,...adjacent]:destinationFields.includes(f.key)?[]:[f]);
  }
  if(type==='contractDispatch'){
    const method=editFields.find(f=>f.key==='method'), vehicle=editFields.find(f=>f.key==='vehicle');
    editFields=editFields.flatMap(f=>f.key==='purpose'?[f,method]:f.key==='units'?[vehicle,f]:
      f.key==='method'||f.key==='vehicle'?[]:[f]);
  }
  const purchase=type==='purchasePayment'?records.get(r?.purchase||seed.purchase):null;
  const linked=type==='batch'&&r?referencesTo(state.records,r.id):[];
  const deletionNote=linked.length?'<p class="inline-note">연결된 자료 '+fmt(linked.length)+'건이 있어 삭제할 수 없습니다. '+
    linked.slice(0,3).map(row=>esc(recordTypeLabel(row)+' '+rlabel(row))).join(', ')+(linked.length>3?' 외 '+fmt(linked.length-3)+'건':'')+'</p>':'';
  const sourceType=purchase?.type||seed.purchaseType;
  const heading=contractProceedsMode?(contractProceedsMode==='contract-remittance'?'의뢰인 송금 정산':'판매대금 입금')+' · '+r.code:
    feeOnly?'위판수수료 · '+r.code:invoiceOnly?(invoiceOnly==='feeInvoice'?auctionFeeInvoiceLabel:purchaseInvoiceLabel(type))+' · '+r.code:
    (sourceType?paymentLabel({type:sourceType}):schema[type].label)+(r?' 수정':' 등록');
  const feeParties=(feeOnly||invoiceOnly==='feeInvoice')?'<dl class="detail-grid">'+
    [['중개인',r.broker],['원초 생산자',r.producer]].map(([label,value])=>
      '<div><dt>'+label+'</dt><dd>'+esc(value?.trim()||'미등록')+'</dd></div>').join('')+'</dl>':'';
  const contractSaleForm=type==='contractSale'&&!contractProceedsMode;
  const contractSaleMemo=contractSaleForm?editFields.find(field=>field.key==='memo'):null;
  const newFeeTarget=type==='contractFee'&&!r&&(seed.settledSale||seed.settlementKind==='의뢰인 인도');
  const feeOrder=newFeeTarget?records.get(seed.contractOrder):null;
  const feeSale=newFeeTarget?records.get(seed.settledSale):null;
  $('form').innerHTML=editorHeading(heading)+
    '<div class="dialog-body"><div class="alert" id="form-error" role="alert"></div>'+
    '<p class="required-note"><span aria-hidden="true">*</span> 표시는 꼭 입력해야 하는 항목입니다.</p>'+deletionNote+feeParties+
    (newFeeTarget?'<p class="inline-note">'+esc([seed.settlementKind,feeOrder?.client,feeSale?.code||feeOrder?.code].filter(Boolean).join(' · '))+'</p>':'')+
    (contractProceedsMode==='contract-proceeds'?'<p class="inline-note">'+esc(contractOrderLabel(r))+' · 판매금액 '+won(contractCalc(r).gross)+
      ' · 여러 번 입금된 경우 누적 입금액과 최근 입금일을 입력하세요.</p>':'')+
    (contractProceedsMode==='contract-remittance'?'<p class="inline-note">'+esc(contractOrderLabel(r))+' · 판매대금 입금 합계 '+won(r.proceedsAmount)+'</p>':'')+
    (type==='load'&&r?.freightOwner?'<p class="inline-note">공동화물 대표 '+esc(records.get(r.freightOwner)?.code||'')+
      '에서 위탁처, 차량 정보와 화물비를 관리합니다.</p>':'')+
    (type==='purchasePayment'&&sourceType!=='green'?'<dl class="detail-grid" id="payment-purchase-summary" hidden></dl>':'')+
    (type==='batch'&&!r?'<p class="inline-note">매입관리번호는 매입일별로 001, 002 순서로 자동 부여됩니다. 같은 날 여러 번 매입해도 생산·판매·정산을 함께 관리할 건은 기존 번호에 연결하세요. 별도로 관리할 건은 새 번호를 등록하세요.</p>':'')+'<div class="fields">'+editFields.map(f=>{
      if(f===contractSaleMemo||(contractSaleForm&&f.key==='proceedsRecipient')) return '';
      if(type==='production'&&['producerName','product'].includes(f.key))
        return '<input type="hidden" name="'+f.key+'">';
      const blankDefault=['productionStatusAtSale','sampleTiming','dispatchTiming','freightWeightClass','productStyle','category','settlementKind',
        'proceedsRecipient','remittanceDate'].includes(f.key)||
        (type==='contractProduct'&&f.key==='completionQuantityBasis');
      const defaultValue=f.key==='workUnits'?'1':blankDefault?'':f.key==='date'?
        (type==='kelp'?records.get(seed.batch||batch)?.date||todayInKorea():todayInKorea()):
        f.type==='time'&&f.key==='time'?timeInKorea():f.type==='select'?f.options[0]:f.key==='boxes'||f.key==='loose'||f.key==='feeRate'?0:'';
      const receiptDefault=!r&&type==='saleCommissionPayment'&&f.key==='amount'&&seed.sale?state.calc[seed.sale]?.commissionBalance:
        !r&&['receipt','contractReceipt'].includes(type)?
        (f.key==='method'?'계좌이체':f.key==='date'?
          receiptDateDefault(records.get(seed.sale||seed.contractFee)?.date):f.key==='time'?timeInKorea():undefined):
        contractProceedsMode==='contract-proceeds'&&!r?.proceedsAmount?
          (f.key==='proceedsDate'?receiptDateDefault(r?.date):f.key==='proceedsTime'?timeInKorea():undefined):undefined;
      const value=type==='contractDispatch'&&f.key==='kind'?(r?contractDispatchKind(r):'일반상차'):
        type==='contractSale'&&f.key==='kind'?(r?.kind||seed.kind||(seed.contractProduct?'공장 직판매':'위탁판매')):
        type==='contractOrder'&&f.key==='rawUnit'?r?.rawUnit||'망':
        type==='operatingExpense'&&f.key==='invoiceState'?r?.invoiceState||'미처리':
        type==='workLog'&&f.key==='employment'?workEmployment(r?.employment??seed.employment):
        f.key==='feeRequired'?(r?feeRequirement(r):''):
        seed[f.key]??receiptDefault??
        (r?(r[f.key]??(['invoiceStatus','feeInvoiceStatus'].includes(f.key)?'미발행':'')):
          (type==='contractProduct'&&f.key==='units'?0:f.key==='batch'&&batch?batch:defaultValue));
      const field=type==='purchasePayment'&&f.key==='purchase'&&sourceType?{...f,options:sourceType}:
        type==='contractFee'&&f.key==='settlementKind'&&(!r||r.settlementKind)?{...f,optional:false}:
        type==='receipt'&&f.key==='method'?{...f,label:'입금·정산방법',
          options:[...schema.purchasePayment.fields.find(field=>field.key==='method').options,'화물비 상계']}:
        type==='kelp'&&!r&&['item','feeRequired'].includes(f.key)?{...f,optional:false}:
        type==='auctionInterval'&&f.key==='quantityUnit'?{...f,options:auctionUnits(value)}:
        (type==='operatingExpense'&&f.key==='invoiceState'||type==='contractDispatch'&&f.key==='kind')?{...f,optional:false}:f;
      const control=type==='sale'&&f.key==='commissionAmount'?
        inputField({...field,label:'위탁판매 수수료 (원)'},value,r):
        type==='receipt'&&f.key==='freightLoad'?'<select id="field-freightLoad" name="freightLoad"></select>':
        type==='sale'&&f.key==='buyer'?saleBuyerInput('field-buyer',value):
        type==='receipt'&&f.key==='payerDiffers'?
        '<input type="checkbox" id="field-payerDiffers" name="payerDiffers" value="다름"'+(value==='다름'?' checked':'')+'>':
        ['load','contractDispatch'].includes(type)&&f.key==='units'?
        '<output id="field-units"></output><input type="hidden" name="units">':
        type==='kelp'&&f.key==='batch'?'<select id="field-batch" name="batch"></select>':
        purchase&&f.key==='purchase'?'<output id="field-purchase">'+esc([purchase.code,parent(purchase)?.code].filter(Boolean).join(' · '))+
          '</output><input type="hidden" name="purchase" value="'+esc(purchase.id)+'">':inputField(field,value|| (value===0?0:undefined),r);
      const label=type==='sale'&&f.key==='commissionAmount'?'위탁판매 수수료 (원)':sourceType&&f.key==='purchase'?(sourceType==='green'?'파래 매입 관리번호':'원초 매입 관리번호'):
        (type==='sale'&&f.key==='buyer'||['sale','contractSale'].includes(type)&&f.key==='rate')?field.label+' (선택)':field.label;
      const mode=contractProceedsMode==='contract-proceeds'&&f.key==='proceedsAmount'?
        '<div class="field"><label for="proceeds-amount-mode">입금금액 선택</label><select id="proceeds-amount-mode">'+
        '<option value="full">전액 입금</option><option value="manual"'+
        (r.proceedsAmount>0&&r.proceedsAmount!==contractCalc(r).proceedsExpected?' selected':'')+
        '>직접 입력</option></select></div>':
        ['purchasePayment','receipt','contractReceipt'].includes(type)&&f.key==='amount'?
        '<div class="field"><label for="payment-amount-mode">'+(type==='purchasePayment'?'지급금액':'입금금액')+
        ' 선택</label><select id="payment-amount-mode"><option value="manual">직접 입력</option><option value="full">'+
        (type==='purchasePayment'?'전액 지급':'전액 입금')+'</option></select></div>':'';
      const commissionMode=type==='sale'&&f.key==='commission'?
        '<div class="field" id="sale-commission-mode-field"><label for="sale-commission-mode">수수료 금액 입력 방식</label>'+
        '<select id="sale-commission-mode"><option value="rate">수수료율 자동 계산</option><option value="manual"'+
        (r?.commissionAmount!==undefined?' selected':'')+'>직접 입력</option></select></div>':'';
      const payeeMode=type==='sale'&&f.key==='commissionPayee'?
        '<div class="field" id="sale-payee-mode-field"><label for="sale-payee-mode">수수료 수령처 지정</label>'+
        '<select id="sale-payee-mode"><option value="linked">상차 자료에서 가져오기</option><option value="list"'+(r?.commissionPayeeId?' selected':'')+
        '>목록에서 선택</option><option value="manual"'+(!r?.commissionPayeeId&&r?.commissionPayee?' selected':'')+
        '>직접 입력</option></select><output id="sale-payee-preview" aria-live="polite"></output></div>':'';
      const savedAccount=type==='purchasePayment'&&!r&&f.key==='accountHolder'?'<div class="field wide" id="saved-payment-account" hidden></div>':'';
      const looseQuantityField='<div class="field"><label for="sale-loose">낱속 수량</label><input id="sale-loose" inputmode="numeric" data-group></div>';
      const swapSaleQuantity=contractSaleForm&&f.key==='quantity';
      const recipientBelowLoose=swapSaleQuantity?
        '<div class="field"><label for="field-proceedsRecipient">판매대금 입금처</label>'+
        inputField(editFields.find(field=>field.key==='proceedsRecipient'),seed.proceedsRecipient??r?.proceedsRecipient,r)+
        '</div>':'';
      const packaging=['sale','contractSale'].includes(type)&&f.key==='quantity'?
        '<div class="field wide"><output id="sale-package-size" aria-live="polite"></output></div>'+
        '<div class="field"><label for="sale-boxes">박스 수</label><input id="sale-boxes" inputmode="numeric" data-group></div>'+
        (swapSaleQuantity?'':looseQuantityField):'';
      const wide=['memo','weights','file'].includes(f.type)||f.key==='memo'||(type==='load'&&f.key==='destination');
      const loadQuantitySummary=type==='load'&&f.key==='boxes'?
        '<output id="load-quantity-summary" class="load-quantity-summary" for="field-boxes field-loose" aria-live="polite"></output>':'';
      const contractFullLoad=type==='contractDispatch'&&!r&&f.key==='boxes'?
        '<button type="button" class="secondary" id="contract-dispatch-full" data-action="contract-dispatch-full">전량 등록</button>':'';
      const consignor=type==='sale'&&f.key==='buyer'?
        '<div class="field" id="sale-consignor-field" hidden><label for="sale-consignor">위탁처</label><output class="linked-party" id="sale-consignor"></output></div>':'';
      const producer=(type==='sale'&&f.key==='buyer'||type==='receipt'&&f.key==='sale')?
        '<div class="field"><label for="linked-producer">생산자</label><output class="linked-party" id="linked-producer" aria-live="polite"></output></div>':'';
      const producerFilter=type==='sale'&&f.key==='kind'?
        '<div class="field wide"><label for="sale-producer-filter">판매할 생산자</label><select id="sale-producer-filter" required></select></div>':'';
      const saleTotalField='<div class="field"><label for="contract-sale-total">판매대금 합계</label>'+
        '<input type="text" id="contract-sale-total" readonly></div>';
      if(contractSaleForm&&f.key==='rate')
        return '<div class="field"><label for="field-rate">'+esc(label)+'</label>'+control+
          '<div class="field" id="contract-sale-payment-summary">'+saleTotalField+'</div></div>';
      if(type==='contractFee'&&f.key==='factoryCommission')
        return '<details class="field wide" id="contract-factory-commission"'+(Number(value)>0?' open':'')+
          '><summary>공장 위탁수수료 입력</summary><div class="field"><label for="field-factoryCommission">'+esc(label)+
          '</label>'+control+'<small class="inline-note">공장이 별도로 받기로 한 위탁수수료를 입력합니다.</small></div></details>';
      const settlementRouting=type==='contractFee'&&f.key==='settledSale'?
        '<div class="field wide" id="contract-fee-routing" hidden'+(newFeeTarget?' data-compact="true"':'')+
        '><p class="inline-note" id="contract-fee-sale-info"></p>'+
        '<div class="fields"><div class="field"><label for="contract-fee-recipient">판매대금 입금처</label>'+
        '<select id="contract-fee-recipient"><option value="">선택</option><option>공장</option><option>의뢰인</option></select></div>'+
        '<div class="field"><label for="contract-fee-method">수수료 정산 방식</label><select id="contract-fee-method">'+
        '<option value="">선택</option><option>가공료 차감 후 송금</option><option>전액 송금 후 가공료 별도 정산</option>'+
        '</select></div></div><p class="inline-note" id="contract-fee-route-note"></p></div>':'';
      if(newFeeTarget&&f.key==='memo')
        return '<details class="field wide"><summary>비고</summary><div class="field"><label for="field-memo">비고 입력</label>'+control+'</div></details>';
      const pinned=newFeeTarget&&['contractOrder','settlementKind','settledSale'].includes(f.key);
      return mode+commissionMode+payeeMode+savedAccount+(type==='sale'?producer+consignor:'')+packaging+
        '<div class="field '+(wide?'wide':'')+(pinned?' contract-fee-fixed':'')+'"><label for="field-'+f.key+'">'+esc(label)+'</label>'+
        (contractFullLoad?'<div class="contract-dispatch-box-input">'+control+contractFullLoad+'</div>':control)+loadQuantitySummary+
        (type==='load'&&f.key==='freightPaid'?'<output id="load-freight-offset-status" class="linked-party" hidden></output>':'')+'</div>'+ 
        settlementRouting+(swapSaleQuantity?'<div class="field">'+looseQuantityField+recipientBelowLoose+'</div>':'')+
        producerFilter+(type==='receipt'?producer:'');
    }).join('')+'</div>'+
    (contractSaleMemo?'<div class="field contract-sale-memo"><label for="field-memo">비고</label>'+
      inputField(contractSaleMemo,seed.memo??r?.memo,r)+'</div>':'')+
    (type==='receipt'?'<div id="receipt-deduction" class="panel"><label><input type="checkbox" id="receipt-deduct"> 입금 전 화물비 공제</label>'+
      '<div id="receipt-deduct-fields" class="fields" hidden><label class="field">연결 화물 운행<select id="receipt-deduct-load"></select></label>'+
      '<label class="field">화물비 공제액<input id="receipt-deduct-amount" inputmode="numeric" data-group></label>'+
      '<p class="inline-note field wide" id="receipt-deduct-note"></p></div></div>':'')+
    (type==='companyProfile'&&r?.attachment?'<label class="field"><span><input type="checkbox" id="company-clear-signature"> 기존 서명 삭제</span></label>':'')+
    '</div>'+
    // The calculated result (amounts, quantities) sits next to 저장 so it is visible without scrolling.
    '<div class="dialog-foot"><output class="preview" id="preview" aria-live="polite"></output>'+(r&&type!=='companyProfile'&&!feeOnly&&!invoiceOnly&&!contractProceedsMode&&!linked.length?action('delete',r.id,'삭제','danger'):'')+action('close-editor','','취소')+'<button class="primary" type="submit">저장</button></div>';
  groupDateTimeFields($('form'));
  if(!feeOnly&&!invoiceOnly&&!contractProceedsMode) sectionEditor(type,$('form'));
  if(type==='kelp'&&!feeOnly&&!invoiceOnly){
    syncPurchaseDate(r?.batch||seed.batch||batch);
    syncPricePrecision();
  }
  if(type==='production') syncProductionProduct();
  if(['production','contractProduct'].includes(type)) syncProductionBasis();
  if(type==='operatingExpense'){syncOperatingExpenseItem();syncOperatingExpenseInvoice();}
  if(['contractDispatch','contractInvoice'].includes(type)) syncContractEditor();
  if(type==='contractDispatch') syncContractDispatchPurpose();
  if(type==='contractSale'){
    if(contractProceedsMode==='contract-remittance') syncContractProceedsFields();
    else if(contractProceedsMode==='contract-proceeds') syncContractProceedsAmount();
    else if(!contractProceedsMode) syncContractSaleFields();
  }
  if(type==='contractFee') syncContractFeeSale();
  if(type==='purchasePayment') syncPaymentPurchase();
  if(type==='load') syncLoadFields();
  if(type==='sale') syncSaleFields();
  if(type==='receipt'){
    syncLinkedProducer(records.get($('field-sale').value),'판매번호');
    syncReceiptDate();
    syncReceiptFreight(r?.freightLoad);
  }
  if(feeOnly) syncFeeRequirement();
  syncActionDates();
  $('editor').showModal(); preview();
}
const formSync=createFormSync({V:{get feeOnly(){return feeOnly;},set feeOnly(value){feeOnly=value;},get invoiceOnly(){return invoiceOnly;},set invoiceOnly(value){invoiceOnly=value;},get editType(){return editType;},set editType(value){editType=value;},get records(){return records;},set records(value){records=value;},get editRecord(){return editRecord;},set editRecord(value){editRecord=value;},get batch(){return batch;},set batch(value){batch=value;},get state(){return state;},set state(value){state=value;},get editFields(){return editFields;},set editFields(value){editFields=value;}},
  list,contractCalc,contractOrderOf,preview,acceptsProduction,receiptProducer,saleProducerGroup,saleRegistrationGroup,saleProducerOptions,itemOptions,contractOrderLabel,summary,parent});
const {syncActionDates,syncContractEditor,fillContractDispatchQuantity,syncContractDispatchPurpose,syncContractReceiptAmount,syncOperatingExpenseItem,syncOperatingExpenseInvoice,productionBatchField,syncProductionProduct,syncProductionBasis,saleSourceId,syncLinkedProducer,syncSaleFields,syncContractProceedsAmount,contractProceedsExpected,syncContractFeeSale,syncContractProceedsFields,syncContractSaleFields,syncSaleQuantity,syncLoadFields,paymentAccountFields,syncPaymentPurchase,syncReceiptDate,syncReceiptDeduction,syncReceiptFreight,syncPaymentAmount,syncFeeRequirement,newBatchOption,syncPurchaseDate,syncPricePrecision}=formSync;
$('form').addEventListener('change',e=>{
  if(['feePaid','invoiceStatus','feeInvoiceStatus','freightPaid','freightInvoiceStatus','invoiceState'].includes(e.target.name))
    syncActionDates();
  if(editType==='contractSale'&&contractProceedsMode){
    if(contractProceedsMode==='contract-remittance') syncContractProceedsFields();
    if(e.target.id==='proceeds-amount-mode'||e.target.name==='proceedsBasis') syncContractProceedsAmount();
    preview();
    return;
  }
  if(editType==='contractBundle'&&['client','purpose'].includes(e.target.name)) syncContractBundle();
  if(contractRecordTypes.includes(editType)){
    syncContractEditor(e.target.name);
    if(editType==='contractFee'&&(['contractOrder','settlementKind','settledSale'].includes(e.target.name)||
      ['contract-fee-recipient','contract-fee-method'].includes(e.target.id))) syncContractFeeSale(e.target.name);
    if(editType==='contractDispatch'&&['kind','purpose','contractProduct','method'].includes(e.target.name)) syncContractDispatchPurpose();
    if(editType==='contractSale'&&['kind','contractDispatch','contractProduct'].includes(e.target.name))
      syncContractSaleFields(e.target.name);
    if(editType==='contractReceipt'&&(e.target.name==='contractFee'||e.target.id==='payment-amount-mode')) syncContractReceiptAmount();
    preview();
  }
  if(editType==='operatingExpense'&&e.target.name==='category') syncOperatingExpenseItem();
  if(editType==='operatingExpense'&&e.target.name==='invoiceState') syncOperatingExpenseInvoice();
  if(editType==='auctionRegistration') updateAuctionLines();
  if(editType==='combinedReceipts'&&(e.target.dataset.receiptSelect||['bulk-deduct-sale','bulk-deduct-load'].includes(e.target.id))) updateCombinedReceipt();
  if(editType==='combinedLoad'&&['freightWeightClass','freightRequired'].includes(e.target.name))
    syncCombinedLoadFreight(e.target.name==='freightWeightClass');
  if(editType==='load'&&e.target.name==='freightWeightClass'){
    const fields=$('form').elements;
    setFreightRate(e.target,fields.namedItem('freightCost'),fields.namedItem('freightRequired').value==='지급 필요');
  }
  if(editType==='combinedSales'&&e.target.id==='combined-producer') syncCombinedSalesLoads();
  if(editType==='sale'&&(['kind','production','load','commissionSettlement','commissionPayee','commissionPayeeId'].includes(e.target.name)||['sale-producer-filter','sale-commission-mode','sale-payee-mode'].includes(e.target.id))){
    syncSaleFields(e.target.name||'producer');preview();
  }
  if(editType==='load'&&['production','date','kind','method','purpose'].includes(e.target.name)){syncLoadFields(e.target.name);preview();}
  if(editType==='load'&&['freightRequired','freightPaid','freightInvoiceStatus','freightCost'].includes(e.target.name)){
    syncLoadFields();
    const fields=$('form').elements;
    const cost=fields.namedItem('freightCost');
    if(e.target.name==='freightRequired'&&!cost.value)
      setFreightRate(fields.namedItem('freightWeightClass'),cost,e.target.value==='지급 필요');
  }
  if(editType==='production'&&e.target.name==='batch') syncProductionProduct();
  if(['production','contractProduct'].includes(editType)&&['status','completionQuantityBasis','completedDate'].includes(e.target.name)){
    syncProductionBasis();preview();
  }
  if(editType==='kelp'&&!feeOnly&&e.target.name==='date') syncPurchaseDate('');
  if(editType==='kelp'&&e.target.name==='priceMode'){syncPricePrecision();preview();}
  if(feeOnly&&e.target.name==='feeRequired'){syncFeeRequirement();preview();}
  if(editType==='receipt'&&['sale','method','freightLoad'].includes(e.target.name)){
    if(e.target.name!=='freightLoad') syncReceiptFreight();
    syncPaymentAmount();preview();
  }
  if(['purchasePayment','receipt'].includes(editType)&&(e.target.id==='payment-amount-mode'||['purchase','sale'].includes(e.target.name))){
    if(e.target.name==='purchase') syncPaymentPurchase();
    if(e.target.name==='sale'){
      syncLinkedProducer(records.get(e.target.value),'판매번호');
      syncReceiptDate();
    }
    syncPaymentAmount();preview();
  }
});
function preview(){
  if(editType==='receiptGroupCorrection'){
    let cash=0n, offset=0n;const balances=new Map();
    for(const el of $('form').querySelectorAll('[data-receipt-correction]')){
      const row=records.get(el.dataset.receiptCorrection), digits=ungroup(el.value), amount=/^\d+$/.test(digits)?BigInt(digits):0n;
      if(row.method==='화물비 상계') offset+=amount;else cash+=amount;
      balances.set(row.sale,(balances.get(row.sale)??BigInt(state.calc[row.sale].balance))+BigInt(row.amount)-amount);
    }
    for(const output of $('form').querySelectorAll('[data-receipt-balance]')) output.textContent=won(balances.get(output.dataset.receiptBalance));
    $('receipt-group-totals').textContent='실제 통장 입금 '+won(cash)+' · 화물비 공제 '+won(offset)+' · 정산 합계 '+won(cash+offset);
    return;
  }
  if(editType==='freightReceiptCorrection'){
    const form=$('form');
    const amount=key=>{const value=ungroup(form.elements.namedItem(key)?.value||'');return /^[0-9]+$/.test(value)?BigInt(value):0n;};
    const link=JSON.parse(form.dataset.freightCorrection), cash=records.get(link.cashId), offset=records.get(link.offsetId);
    const sale=state.calc[offset.sale], freight=state.calc[offset.freightLoad];
    const cashDelta=cash?amount('cashAmount')-BigInt(cash.amount):0n, offsetDelta=amount('offsetAmount')-BigInt(offset.amount);
    $('freight-correction-preview').textContent='판매 미수 '+won(sale.balance)+' → '+won(BigInt(sale.balance)-cashDelta-offsetDelta)+
      ' · 화물비 잔액 '+won(freight.freightBalance)+' → '+won(BigInt(freight.freightBalance)-offsetDelta);
    return;
  }
  if(editType==='receipt') syncReceiptDeduction();
  if(editType==='legacyWorkLink'){
    const form=$('form'), output=$('legacy-work-preview');
    const fields=new FormData(form), date=fields.get('date'), workerId=fields.get('workerId');
    if(!output) return;
    output.textContent=date&&workerId?'계산 중입니다.':'근무일과 근로자를 선택하면 연결 전후 급여를 확인할 수 있습니다.';
    if(!date||!workerId) return;
    api('work-calendar-link-person','POST',{date,workerId,preview:true}).then(result=>{
      if(output.isConnected&&form.elements.date.value===date&&form.elements.workerId.value===workerId)
        output.textContent='연결 '+fmt(result.count)+'건 · 적용 일급 '+(result.dailyPay==null?'미등록':won(result.dailyPay))+
          ' · 연결 전 '+(result.beforeGross==null?'미확정':won(result.beforeGross))+
          ' · 연결 후 '+(result.afterGross==null?'미확정':won(result.afterGross))+' · 기존 지급 '+won(result.paid);
    }).catch(error=>{if(output.isConnected&&form.elements.date.value===date&&form.elements.workerId.value===workerId) output.textContent=error.message;});
    return;
  }
  if(editType==='contractCashMovement'){
    const output=$('cash-balance-preview'), amount=$('form').elements.namedItem('amount');
    if(output&&amount) output.textContent='저장 후 예상 잔액 '+won(Number(output.dataset.available)-Number(amount.value||0));
    return;
  }
  if(['contractCashMovement','loadRegroup','legacyWorkLink','workRateCorrection'].includes(editType)) return;
  const form=$('form'), s=k=>form.elements.namedItem(k)?.value, n=k=>Number(ungroup(s(k))||0);
  if(editType==='contractSale'&&contractProceedsMode){
    if(contractProceedsMode==='contract-proceeds')
      $('preview').textContent='받을 금액 '+won(contractProceedsExpected())+' · 판매대금 미수 잔액 '+won(contractProceedsExpected()-n('proceedsAmount'));
    else {
      const method=s('proceedsSettlement'), deduct=method==='가공료 차감 후 송금';
      $('preview').textContent=!method?'송금 방식을 선택하세요.':deduct&&!n('feeOffset')?'가공료 차감액을 입력하세요.':
        '의뢰인 송금 대상액 '+won(editRecord.proceedsAmount-(deduct?n('feeOffset'):0))+
        ' · 실제 송금 후 잔액 '+won(editRecord.proceedsAmount-(deduct?n('feeOffset'):0)-n('remittanceAmount'));
    }
    return;
  }
  if(contractRecordTypes.includes(editType)){
    const direct=editType==='contractSale'&&s('kind')==='공장 직판매';
    const product=records.get(s('contractProduct')), dispatch=direct?undefined:records.get(s('contractDispatch'));
    const order=records.get(s('contractOrder')), fee=records.get(s('contractFee'));
    let message='';
    if(['contractProduct','contractDispatch'].includes(editType)){
      const entered=n('units')*n('boxes')+n('loose');
      message='수량 '+qty(entered);
      if(editType==='contractProduct'&&(s('status')==='생산중'||s('completionQuantityBasis')==='실물 수량')){
        const inProgress=s('status')==='생산중';
        const offset=contractCompletionOffset(editRecord?.id,s('completedDate'),state.records,inProgress);
        message=(inProgress?'공장창고 실물 수량 ':'완료 시 실물 수량 ')+qty(entered)+' · 생산중 상차·반품 순반영 '+qty(offset)+
          ' · 총생산량 '+qty(entered+offset);
      }
      if(product){
        const previous=editRecord?.contractProduct===product.id?contractCalc(editRecord).quantity:0;
        const wasEarly=editRecord?.kind==='샘플상차'?editRecord.sampleTiming==='생산중 샘플상차':
          editRecord?.dispatchTiming?editRecord.dispatchTiming==='생산중':
            product.status==='생산중'||editRecord?.date<=product.completedDate;
        const early=s('kind')==='샘플상차'?s('sampleTiming')==='생산중 샘플상차':s('dispatchTiming')==='생산중';
        const physical=product.status==='생산중'||product.completionQuantityBasis==='실물 수량';
        const stock=contractCalc(product).stock;
        message+=' · 현재 공장창고 재고 '+qty(stock)+' · 저장 후 예상 재고 '+
          qty(stock+(physical&&wasEarly?0:previous)-(physical&&early?0:entered));
      }
    }
    if(dispatch){
      const available=contractCalc(dispatch).availableSale+
        (editRecord?.contractDispatch===dispatch.id?editRecord.quantity:0);
      const label=count=>editType==='contractSale'?saleStockLabel(count,s('packageUnits'),dispatch):qty(count);
      message='현재 위탁처 재고 '+label(contractCalc(dispatch).availableSale)+' · 저장 후 예상 재고 '+label(available-n('quantity'));
      if(editType==='contractSale'&&!s('rate')) message+=' · 미수 · 단가 미정';
      if(editType==='contractSale'&&s('rate')&&n('quantity')>0){
        try{
          const amounts=saleAmounts({quantity:n('quantity'),rate:n('rate'),commission:ungroup(s('commission'))});
          message+=' · 판매금액 '+won(amounts.gross)+' · 수수료 '+won(amounts.commission)+' · 정산금액 '+won(amounts.net);
        }catch(error){message+=' · '+error.message;}
      }
    }
    const saleTotal=editType==='contractSale'?$('contract-sale-total'):null;
    if(direct){
      const total=s('rate')?won(n('quantity')*n('rate')):'단가 미정';
      if(saleTotal) saleTotal.value=total;
      message=s('rate')?'판매금액 '+total:'미수 · 단가 미정';
      if(product){
        const physical=product.status==='생산중'||product.completionQuantityBasis==='실물 수량';
        const stock=contractCalc(product).stock;
        const previous=editRecord?.contractProduct===product.id&&
          !(physical&&editRecord.productionStatusAtSale==='생산중')?editRecord.quantity:0;
        const deduction=physical&&s('productionStatusAtSale')==='생산중'?0:n('quantity');
        const label=count=>saleStockLabel(count,s('packageUnits'),product);
        message+=' · 현재 공장창고 재고 '+label(stock)+' · 저장 후 예상 재고 '+label(stock+previous-deduction);
      }
    }
    if(editType==='contractFee') message=(s('settlementKind')?s('settlementKind')+' · ':'')+'임가공료 '+won(n('quantity')*n('rate'))+
      (s('settlementKind')==='위탁판매'&&n('factoryCommission')?' · 공장 위탁수수료 '+won(n('factoryCommission'))+
        ' · 정산 합계 '+won(n('quantity')*n('rate')+n('factoryCommission')):'')+(order?
      ' · 미정산 생산량 '+qty(contractCalc(order).quantity-contractCalc(order).settledQuantity+
        (editRecord?.contractOrder===order.id?editRecord.quantity:0)):'')+
      (s('settlementKind')==='의뢰인 인도'?' · 자동 입력된 정산 수량은 수정할 수 있습니다.':'');
    if(editType==='contractFee'&&$('contract-fee-recipient').value==='공장'){
      const sale=records.get(s('settledSale')), method=$('contract-fee-method').value;
      if(sale?.proceedsAmount&&method){
        const isOffset=method==='가공료 차감 후 송금';
        const feeTotal=n('quantity')*n('rate')+(s('settlementKind')==='위탁판매'?n('factoryCommission'):0);
        const remaining=Math.max(0,feeTotal-(editRecord?contractCalc(editRecord).received||0:0));
        const offset=isOffset?Math.min(remaining,sale.proceedsAmount):0;
        message+=' · 예상 상계 '+won(offset)+' · 의뢰인 송금 대상 '+won(sale.proceedsAmount-offset)+
          ' · 별도 받을 가공료 '+won(remaining-offset);
      }
    }
    if(fee){
      const original=editRecord?.contractFee===fee.id?editRecord.amount:0;
      const balance=contractCalc(fee).balance+original;
      message=editType==='contractReceipt'?'임가공료 미수 '+won(balance)+' · 저장 후 잔액 '+won(balance-n('amount')):
        '계산서 미발행 금액 '+won(contractCalc(fee).gross-contractCalc(fee).invoiced+original);
    }
    $('preview').textContent=message;
    return;
  }
  if(editType==='salariedShift'){
    const minutes=shiftMinutes(s('shiftStart'),s('shiftEnd'));
    $('preview').textContent=minutes?'근무시간 '+workDuration(minutes):
      minutes===0?'시작 시각과 종료 시각을 다르게 입력하세요.':'';
    return;
  }
  if(editType==='auctionInterval'){
    $('preview').textContent=auctionPlacementText(auctionPlacement(list('auctionInterval').filter(r=>r.id!==editRecord?.id),
      {date:s('date'),seller:s('seller'),seaweedKind:s('seaweedKind')},selectedAuctionGap));
    return;
  }
  if(editType==='workLog'){
    const duration=shiftMinutes(s('shiftStart'),s('shiftEnd'));
    const shift=duration?'교대 '+workDuration(duration)+' · ':'';
    if(s('employment')==='급여제'){
      $('preview').textContent=shift+'급여제 근무기록 · 이 건은 일당 집계에서 제외됩니다.';
      return;
    }
    try{
      const wage=workWage({workUnits:ungroup(s('workUnits'))||'0',rate:n('rate')});
      $('preview').textContent=shift+'계산 일당 '+won(wage)+' · 미지급 잔액 '+won(wage-n('paid'));
    }catch{$('preview').textContent='근무 일수와 금액을 확인하세요.';}
    return;
  }
  if(invoiceOnly){
    if(invoiceOnly==='feeInvoice'){
      $('preview').textContent='위판수수료 '+won(state.calc[editRecord.id]?.fee);
    }else if(editType==='kelp'){
      const gross=state.calc[editRecord.id]?.gross??0;
      const comparing=s('invoiceStatus')==='발행'&&s('invoiceAmount')!=='';
      const diff=n('invoiceAmount')-gross;
      form.elements.namedItem('invoiceDifferenceReason').required=comparing&&diff!==0;
      $('preview').textContent='위판금액 '+won(gross)+(comparing?' · 발행금액 '+won(n('invoiceAmount'))+
        ' · 차액 '+won(diff)+(diff?' · 차이 사유를 입력하세요.':''):'');
    }
    return;
  }
  let description='';
  try {
    if(editType==='kelp'){
      if(feeOnly&&s('feeRequired')!=='지급 필요'){
        $('preview').textContent='수수료 지급 및 계산서 해당 없음';
        return;
      }
      const weights=feeOnly?editRecord.weights:[...form.querySelectorAll('[data-weight]')].map(el=>ungroup(el.value)||'0');
      if(!feeOnly){
        const total=weights.reduce((sum,value)=>/^\d+(\.\d{1,3})?$/.test(value)?sum+scaled(value):sum,0n);
        $('weight-total').textContent='전체 중량 합계 '+fmt(Number(total)/1000)+' kg';
      }
      const a=kelpAmounts({weights,priceMode:s('priceMode'),pricePrecision:s('pricePrecision'),feeMode:s('feeMode'),rate:n('rate'),feeRate:n('feeRate')});
      description='중량 '+fmt(a.weight)+'kg · 소수 '+fmt(a.nets)+'망 · 정수 '+fmt(a.whole)+'망'+
        (feeOnly?' · 위판수수료 '+won(a.fee):' · 적용 '+fmt(a.priceNets)+'망 · 위판금액 '+won(a.gross));
    }else if(editType==='green'){
      description='매입총금액 '+won(greenAmount({nets:ungroup(s('nets'))||'0',rate:n('rate')}));
    }else if(['production','load'].includes(editType)){
      const totalQuantity=units({units:n('units'),boxes:n('boxes'),loose:n('loose')});
      description=editType==='production'?'총수량 '+qty(totalQuantity):'';
      if(editType==='load') $('load-quantity-summary').textContent='박스 합계 '+fmt(n('boxes'))+'박스 · 낱속 '+qty(n('loose'))+
        ' · 총 상차수량 '+qty(totalQuantity);
      if(editType==='production'&&s('status')==='생산중'){
        const entered=totalQuantity;
        const early=state.calc[editRecord?.id]?.earlySaleQuantity??0;
        description='공장창고 입력 수량 '+qty(entered)+' · 생산중 직판매 '+qty(early)+' · 총생산량 '+qty(BigInt(entered)+BigInt(early));
      }
      if(editType==='production'&&s('status')==='생산완료'){
        const entered=totalQuantity;
        const early=state.calc[editRecord?.id]?.earlySaleQuantity??0;
        const physical=s('completionQuantityBasis')==='실물 수량';
        const offset=physical?completionStockOffset(editRecord?.id,s('completedDate'),state.records):0;
        description=(physical?'완료 시 실물 수량 ':'입력한 생산량 ')+qty(entered)+' · 생산중 판매 '+qty(early)+
          (physical?' · 완료 전 상차·반품·조정 순반영 '+qty(offset):'')+
          ' · 최종 생산량 '+qty(BigInt(entered)+(physical?BigInt(early)+BigInt(offset):0n));
        if(physical) description+=' · 상차 시점과 완료일까지의 반품·조정을 기준으로 계산합니다.';
      }
      if(editType==='load'&&s('production')){
        const stock=state.calc[s('production')]?.stock??0;
        description='현재 공장창고 재고 '+qty(stock);
        if(!editRecord&&s('dispatchTiming')==='생산완료 후'&&s('kind')!=='샘플상차')
          description+=' · 예상 상차 후 재고 '+qty(stock-totalQuantity);
        if(s('kind')==='샘플상차'&&s('sampleTiming')) description+=' · '+s('sampleTiming');
      }
    }else if(editType==='sale'){
      const consignment=s('kind')==='위탁판매';
      const automatic=$('sale-commission-mode').value==='rate';
      const a=saleAmounts({quantity:n('quantity'),rate:n('rate'),commission:consignment&&automatic?ungroup(s('commission')):'0',
        commissionAmount:consignment&&!automatic&&s('commissionAmount')!==''?n('commissionAmount'):undefined,
        commissionSettlement:s('commissionSettlement')});
      if(automatic) $('field-commissionAmount').value=s('rate')&&s('quantity')?group(a.commission):'';
      description=s('rate')?'판매총금액 '+won(a.gross)+(consignment?' · 위탁수수료 '+won(a.commission)+' · 정산금액 '+won(s('commissionSettlement')==='별도 지급'?a.gross:a.net):''):
        '미수 · 단가 미정';
      const source=saleSourceId(form.elements);
      if(source){
        const linked=records.get(source);
        const physical=linked?.type==='production'&&(linked.status==='생산중'||linked.completionQuantityBasis==='실물 수량');
        if(!consignment){
          description+=' · '+(s('productionStatusAtSale')==='생산중'?'생산중 판매':'생산후 판매');
        }
        const stock=state.calc[source]?.stock??0;
        const sameSource=(editRecord?.load||editRecord?.production)===source;
        const previous= sameSource&&!(physical&&editRecord.productionStatusAtSale==='생산중')?editRecord.quantity:0;
        const deduction=physical&&s('productionStatusAtSale')==='생산중'?0:n('quantity');
        const stockLabel=count=>saleStockLabel(count,s('packageUnits'),linked);
        description+=' · 현재 판매 재고 '+stockLabel(stock)+' · 저장 후 예상 재고 '+stockLabel(stock+previous-deduction);
      }
    }else if(['receipt','purchasePayment'].includes(editType)){
      const key=editType==='receipt'?'sale':'purchase';
      const a=state.calc[s(key)];
      if(a) description='저장 후 잔액 '+won(a.balance+(editRecord?.[key]===s(key)?editRecord.amount:0)-n('amount'));
    }
  }catch{
    if(editType==='load') $('load-quantity-summary').textContent='';
    description='계산 미리보기를 표시하려면 숫자 형식과 범위를 확인하세요.';
  }
  $('preview').textContent=description;
}
async function toBase64(file){
  if(file.size>5*1024*1024) throw new Error('첨부파일은 5MB까지 등록할 수 있습니다.');
  const bytes=new Uint8Array(await file.arrayBuffer());
  let binary='';
  for(let i=0;i<bytes.length;i+=8192) binary+=String.fromCharCode(...bytes.subarray(i,i+8192));
  return {name:file.name,mime:file.type,data:btoa(binary)};
}
$('form').addEventListener('input',e=>{
  const el=e.target;
  if(!e.isComposing&&el.hasAttribute('data-group')){
    const offset=ungroup(el.value.slice(0,el.selectionStart)).length;
    const formatted=group(el.value);
    if(formatted!==el.value){
      el.value=formatted;
      let cursor=0,characters=0;
      while(cursor<formatted.length&&characters<offset){
        if(formatted[cursor]!==',') characters++;
        cursor++;
      }
      el.setSelectionRange(cursor,cursor);
    }
  }
  if(['sale','contractSale'].includes(editType)&&(['quantity','packageUnits'].includes(el.name)||el.id==='sale-boxes'||el.id==='sale-loose')) syncSaleQuantity(el);
  if(editType==='combinedLoad'&&(el.dataset.loadBoxes||el.dataset.loadLoose||el.dataset.loadSampleBoxes||el.dataset.loadSampleLoose))
    updateCombinedLoadTotal();
  if(editType==='combinedSales'&&(el.id==='combined-rate'||['boxes','loose','rate'].includes(el.dataset.lineField)))
    updateCombinedSalesTotal();
  if(editType==='combinedReceipts'&&(el.dataset.receiptAmount||el.id==='bulk-deduct-amount')) updateCombinedReceipt();
  if(editType==='auctionRegistration') updateAuctionLines();
  else if(editType==='contractBundle') updateContractBundleTotal();
  else if(!['combinedSales','combinedLoad','combinedReceipts','commissionGroup'].includes(editType)) preview();
});
$('form').addEventListener('invalid',event=>{
  const field=event.target, wrapper=field.closest('label.field,.field');
  if(!wrapper||wrapper.querySelector('.field-validation')) return;
  const error=document.createElement('small');
  error.className='field-validation';
  error.textContent=field.validationMessage;
  wrapper.append(error);
  field.setAttribute('aria-invalid','true');
},true);
$('form').addEventListener('input',event=>{
  const field=event.target;
  if(!field.validity?.valid) return;
  field.closest('label.field,.field')?.querySelector('.field-validation')?.remove();
  field.removeAttribute('aria-invalid');
});
$('form').addEventListener('submit',async e=>{
  e.preventDefault();
  const form=e.currentTarget, button=form.querySelector('[type=submit]');
  const caption=button.textContent;
  button.disabled=true; button.textContent='저장 중…'; $('form-error').textContent='';
  $('form-error').setAttribute('tabindex','-1');
  try {
    if(editType==='workRateCorrection'){
      const result=await api('work-calendar-correct-rate','POST',{id:editRecord.id,revision:editRecord.revision,
        revisions:JSON.parse(form.dataset.workRevisions),dailyPay:Number(new FormData(form).get('dailyPay'))});
      $('editor').close();await refresh();render();notify(fmt(result.count)+'건의 일급을 정정했습니다.',true);
      return;
    }
    if(editType==='legacyWorkLink'){
      const result=await api('work-calendar-link-person','POST',Object.fromEntries(new FormData(form)));
      $('editor').close();await refresh();render();notify(fmt(result.count)+'건을 연결했습니다.',true);
      return;
    }
    if(editType==='loadRegroup'){
      const result=await api('load-trip','POST',{ids:new FormData(form).getAll('tripLoad')});
      $('editor').close();await refresh();render();notify(fmt(result.count)+'건을 같은 운행으로 묶었습니다.',true);
      return;
    }
    if(editType==='contractCashMovement'){
      const fields=new FormData(form);
      await api('records/contractSale/'+editRecord.id,'PUT',{revision:editRecord.revision,cashMovement:{
        kind:form.dataset.cashKind,date:fields.get('date'),amount:Number(fields.get('amount')),method:fields.get('method'),
        corrects:form.dataset.cashCorrects||undefined,reason:fields.get('reason')||undefined
      }});
      $('editor').close();await refresh();render();notify('거래 내역을 저장했습니다.',true);
      return;
    }
    if(editType==='contractBundle'){
      const payload=contractBundleInput();
      if(!payload.lines.length) throw new Error('묶음 등록할 수량 또는 입금액을 입력하세요.');
      const saved=await api('contract-bundle','POST',payload);
      $('editor').close();
      await refresh();render();
      notify(fmt(saved.length)+'건을 묶음으로 저장했습니다.',true);
      return;
    }
    if(editType==='auctionRegistration'){
      const lines=[...$('auction-registration-lines').children].map(line=>
        Object.fromEntries([...line.querySelectorAll('[data-auction-field]')].map(field=>[
          field.dataset.auctionField,field.hasAttribute('data-group')?ungroup(field.value):field.value
        ])));
      const date=$('auction-registration-date').value;
      const duplicates=duplicateAuctionCount(date,lines);
      if(duplicates&&!confirm('동일한 위판 기록 '+fmt(duplicates)+'건이 있습니다. 중복으로 저장할까요?')) return;
      const saved=await api('auction-records','POST',{date,lines,source:form.dataset.auctionSource,fileName:form.dataset.auctionFileName});
      $('editor').close();
      await refresh();render();
      notify('위판 기록 '+fmt(saved.length)+'건을 저장했습니다.',true);
      return;
    }
    if(editType==='receiptGroupCorrection'){
      await api('receipt-group','PUT',{group:editRecord.receiptGroup,date:form.elements.namedItem('date').value,lines:receiptGroupChanges(form)});
      $('editor').close();if($('details').open) $('details').close();
      await refresh();render();notify('묶음 입금을 정정했습니다.',true);
      return;
    }
    if(editType==='freightReceiptCorrection'){
      const values=new FormData(form);
      const amount=key=>Number(ungroup(values.get(key)));
      const corrected=await api('freight-deduction','PUT',{...JSON.parse(form.dataset.freightCorrection),date:values.get('date'),cashAmount:amount('cashAmount'),offsetAmount:amount('offsetAmount')});
      $('editor').close();if($('details').open) $('details').close();
      await refresh();render();
      if(corrected.cash&&records.has(corrected.cash.id)) detail(records.get(corrected.cash.id));
      notify('입금·화물비 상계 내역을 정정했습니다.',true);
      return;
    }
    if(editType==='commissionGroup'){
      const values=new FormData(form);
      const saved=await api('commission-payment-group','POST',{...JSON.parse(form.dataset.commissionGroup),
        date:values.get('date'),method:values.get('method'),amount:Number(ungroup(values.get('amount'))),memo:values.get('memo')||undefined});
      $('editor').close();
      await refresh();render();notify('판매 '+fmt(saved.length)+'건에 수수료 지급을 반영했습니다.',true);
      return;
    }
    if(editType==='combinedReceipts'){
      const saved=await api('combined-receipts','POST',combinedReceiptInput(form));
      $('editor').close();
      await refresh();render();
      notify('판매 '+fmt(saved.length)+'건의 입금을 저장했습니다.',true);
      return;
    }
    if(editType==='combinedLoad'){
      const saved=await api('combined-load','POST',combinedLoadInput(form));
      $('editor').close();
      await refresh();render();
      notify('상차 '+fmt(saved.length)+'건과 공동 화물 정보를 저장했습니다.',true);
      return;
    }
    if(editType==='combinedSales'){
      const saved=await api('combined-sales','POST',combinedSalesInput(form));
      $('editor').close();
      await refresh();render();
      notify('상차 '+fmt(saved.length)+'건의 판매를 저장했습니다.',true);
      return;
    }
    const data={revision:editRecord?.revision};
    if(editType==='tradeDocument'&&form.dataset.replaces) data.replaces=form.dataset.replaces;
    if(editType==='companyProfile'&&$('company-clear-signature')?.checked) data.clearSignature=true;
    if(editType==='contractFee') data.updateDefaultRate=$('contract-fee-default-rate')?.checked===true;
    if(editType==='contractOrder'&&editRecord) data.rateUpdateScope=$('contract-rate-scope')?.value||'default';
    if(editType==='load'){
      data.boxes=0;
      data.loose=0;
    }
    if(editType==='contractSale'&&contractProceedsMode){
      const visible=contractProceedsFields[contractProceedsMode];
      for(const {key} of schema.contractSale.fields){
        if(!visible.includes(key)&&editRecord[key]!==undefined) data[key]=editRecord[key];
      }
    }
    if(editType==='operatingExpense'&&editRecord?.billingDate) data.billingDate=editRecord.billingDate;
    if(editType==='load'&&editRecord?.buyer) data.buyer=editRecord.buyer;
    if(editType==='load'&&editRecord?.driver) data.driver=editRecord.driver;
    if(editType==='load'&&editRecord?.freightWeight) data.freightWeight=editRecord.freightWeight;
    if(editType==='production'&&!form.elements.namedItem('product').value)
      throw new Error('연결된 원초 매입에 원초품목을 먼저 등록하세요.');
    if(['kelp','green'].includes(editType)&&editRecord){
      const visible=new Set(editFields.map(f=>f.key));
      for(const f of schema[editType].fields){
        if(!visible.has(f.key)&&editRecord[f.key]!==undefined) data[f.key]=editRecord[f.key];
      }
    }
    for(const f of editFields){
      if(f.type==='weights'){data[f.key]=[...form.querySelectorAll('[data-weight]')].map(el=>ungroup(el.value));continue;}
      const el=form.elements.namedItem(f.key);
      if(['contractDispatch','contractSale','contractFee'].includes(editType)&&el.disabled) continue;
      if(editType==='receipt'&&(el.disabled||f.key==='payerDiffers'&&!el.checked)) continue;
      if(editType==='load'&&f.key.startsWith('freight')&&el.disabled) continue;
      if(editType==='load'&&el.disabled&&['carrier','trackingNumber','sampleTiming','dispatchTiming'].includes(f.key)) continue;
      if(editType==='load'&&el.disabled&&['broker','driver','vehicle'].includes(f.key)){
        const condition=f.key==='broker'?'purpose':'method';
        if(editRecord?.[condition]===form.elements.namedItem(condition).value&&editRecord?.[f.key])
          data[f.key]=editRecord[f.key];
        continue;
      }
      if((editType==='sale'||['completionQuantityBasis','completedDate'].includes(f.key))&&el.disabled) continue;
      if(editType==='sale'&&f.key==='commissionAmount'&&el.readOnly) continue;
      if(editType==='kelp'&&f.key==='batch'&&el.value===newBatchOption){
        data.newBatch=true;
        continue;
      }
      if(f.type==='file'){if(el.files[0]) data[f.key]=await toBase64(el.files[0]);continue;}
      if(el.value!==''){
        const value=el.hasAttribute('data-group')?ungroup(el.value):el.value;
        if(['money','int'].includes(f.type)){
          if(!/^\d+$/.test(value)) throw new Error(f.label+'에 정수를 입력하세요.');
          data[f.key]=Number(value);
        }else data[f.key]=value;
      }
    }
    if(editType==='receipt'&&$('receipt-deduct')?.checked){
      const load=records.get($('receipt-deduct-load').value);
      if(!load) throw new Error('공제할 화물 운행을 선택하세요.');
      data.freightDeduction={id:load.id,revision:load.revision,amount:Number(ungroup($('receipt-deduct-amount').value)),reclassify:load.freightPaid==='지급'};
    }
    if(editType==='sale'&&data.kind==='공장 직판매'&&!data.production) data.load=saleSourceId(form.elements);
    if(editType==='contractFee'&&data.settledSale){
      const sale=records.get(data.settledSale);
      data.settlementRouting={saleRevision:sale.revision,recipient:$('contract-fee-recipient').value,
        method:$('contract-fee-method').value};
    }
    if(editType==='contractSale'&&editRecord&&!contractProceedsMode){
      const stored=contractSalePaymentDetails.filter(key=>editRecord[key]!==undefined);
      if(stored.length&&data.kind!==(editRecord.kind||'위탁판매'))
        throw new Error('입금·정산 정보가 연결된 건의 판매 구분은 변경할 수 없습니다.');
      for(const key of stored) data[key]=editRecord[key];
    }
    if(feeOnly&&feeRequirement(editRecord)==='지급 필요'&&editRecord.feePaid==='지급'&&data.feeRequired==='지급 불필요'){
      const fee=state.calc[editRecord.id]?.fee??0;
      if(!confirm('이미 지급한 위판수수료 '+won(fee)+'이 손익과 실제 현금흐름 집계에서 제외됩니다. 지급 불필요로 변경할까요?')) return;
      data.confirmPaidFeeChange=true;
    }
    const saved=await api('records/'+editType+(editRecord?'/'+editRecord.id:''),editRecord?'PUT':'POST',data);
    $('editor').close();
    const reopen=(feeOnly||invoiceOnly)&&$('details').open?detailRecordId:null;
    if(!reopen&&$('details').open) $('details').close();
    await refresh(); render();
    if(reopen&&records.has(reopen)) detail(records.get(reopen));
    if(currentUser?.role==='staff')$('my-records')?.scrollIntoView({block:'nearest'});
    notify(feeOnly?'위판수수료 지급 필요 여부를 저장했습니다.':editType==='load'?saved.code+' 상차를 저장했습니다.':'저장했습니다.',true);
  }catch(e){
    if($('editor').open){$('form-error').textContent=e.message;$('form-error').focus();}
    else notify(e.message);
  }finally{button.disabled=false;button.textContent=caption;}
});
async function moreHistory(reset=false){
  if(historyLoading&&!reset) return;
  if(reset){history=[];cursor=undefined;historyComplete=false;}
  if(historyComplete) return;
  const request=++historyRequest;
  historyLoading=true;
  if(page==='logs') results();
  const params=new URLSearchParams(historyFilters);
  if(cursor) params.set('before',cursor);
  try{
    const rows=await api('history?'+params);
    if(request!==historyRequest) return;
    history.push(...rows);
    cursor=rows.at(-1)?.sequence;
    historyComplete=rows.length<100;
  }catch(error){
    if(request===historyRequest) throw error;
  }finally{
    if(request===historyRequest){
      historyLoading=false;
      if(page==='logs') results();
    }
  }
}
async function route(){
  if(!currentUser||currentUser.mustChange||document.body.classList.contains('signed-out')) return;
  if(currentUser.role!=='admin'){page='staff';render();return;}
  const [routeName,routeQuery='']=location.hash.slice(1).split('?');
  page=routeName;
  const params=new URLSearchParams(routeQuery);
  dashboardTask=params.get('task')||'';
  if(dashboardTask==='expense-invoice'&&page==='operatingExpenses'){operatingExpenseRange={from:'',to:''};operatingExpenseCategory='';operatingExpenseInvoice='미처리';}
  const section=sections.find(s=>s[0]===page)||sections[0];
  page=section[0];tab=page==='logs'?'history':page==='data'?'purchaseStatistics':page==='profit'?'profitSummary':
    page==='auctionDaily'?'auctionDaily':page==='contractProduction'?'contractDashboard':section[2][0]||'';
  for(const group of ['sale-commission','commission-scope']){
    saleCompletionSelection.delete(group);
    if(params.has(group)) saleCompletionSelection.set(group,params.get(group));
  }
  const requestedTab=params.get('tab');
  const availableTabs=page==='contractProduction'?contractNavigation:tabItems(section[2]);
  if(availableTabs.some(([key])=>key===requestedTab)) tab=requestedTab;
  reportRequest++;reportStatus='';
  query=''; batch=''; from=''; to=''; completionFilter=''; purchasePaymentFilter=''; report=null; sort={key:'date',dir:-1};
  setMenuOpen(false);
  if(page==='accounts'){
    try{accountUsers=(await api('auth/users')).users;render();}
    catch(error){notify(error.message);}
  }else if(page==='logs'){
    const loadHistory=moreHistory(true);
    render();
    try{await loadHistory;}catch(error){if(page==='logs') notify(error.message);}
  }else render();
}
function focusPageTitle(){
  const title=$('content').querySelector('h1');
  if(!title) return;
  title.tabIndex=-1;
  title.focus({preventScroll:true});
}
window.addEventListener('hashchange',async ()=>{
  await route();
  if(currentUser&&!document.body.classList.contains('signed-out')) focusPageTitle();
});
for(const id of ['editor','details']) $(id).addEventListener('close',()=>{
  requestAnimationFrame(()=>{
    if(document.activeElement===document.body&&!document.querySelector('dialog[open]')) focusPageTitle();
  });
});
// On phones the sidebar is a slide-out drawer; tapping outside it or pressing Esc closes it.
function setMenuOpen(open){
  $('sidebar').classList.toggle('open',open);
  $('sidebar-backdrop').hidden=!open;
  $('toggle').setAttribute('aria-expanded',String(open));
}
$('toggle').addEventListener('click',()=>setMenuOpen(!$('sidebar').classList.contains('open')));
$('sidebar-backdrop').addEventListener('click',()=>setMenuOpen(false));
document.addEventListener('keydown',event=>{
  if(event.key!=='Escape') return;
  if($('sidebar').classList.contains('open')){setMenuOpen(false);$('toggle').focus();}
  for(const menu of document.querySelectorAll('.account-menu[open],.row-more[open]')) menu.removeAttribute('open');
});
// Pop-up menus (account, a row's 더보기) close when clicking anywhere else or choosing an item; one is open at a time.
document.addEventListener('click',event=>{
  for(const menu of document.querySelectorAll('.account-menu[open],.row-more[open]')){
    const inside=menu.contains(event.target);
    if(!inside||event.target.closest('.row-more-items [data-action],.account-menu-items [data-action]')) menu.removeAttribute('open');
  }
});
document.addEventListener('toggle',event=>{
  const menu=event.target;
  if(!menu.matches?.('.row-more')||!menu.open) return;
  for(const other of document.querySelectorAll('.row-more[open]')) if(other!==menu) other.removeAttribute('open');
  // Lists scroll sideways inside .table-wrap, which would clip the menu: place it against the window instead.
  const items=menu.querySelector('.row-more-items'), anchor=menu.querySelector('summary').getBoundingClientRect();
  items.style.position='fixed';
  const below=anchor.bottom+4+items.offsetHeight<=window.innerHeight;
  items.style.top=(below?anchor.bottom+4:Math.max(8,anchor.top-4-items.offsetHeight))+'px';
  // The page title's ⓘ opens rightwards from the icon; row and export menus line up with their button's right edge.
  const start=menu.classList.contains('hero-info')?anchor.left:anchor.right-items.offsetWidth;
  items.style.left=Math.min(window.innerWidth-items.offsetWidth-8,Math.max(8,start))+'px';
  items.style.right='auto';
},true);
// Clicking anywhere on a list row (or a phone card) opens that row's detail, unless the click was on
// something of its own: a button, link, field or menu. The row's own 보기 target is, in order: the record its
// row buttons belong to, its name or code link, or a 보기 button in the row.
document.addEventListener('click',event=>{
  const row=event.target.closest('#content .table-wrap tbody tr, #content .mobile-records article');
  if(!row||event.target.closest('button,a,input,select,textarea,label,summary,details,[contenteditable]')) return;
  if(getSelection()?.toString()) return;
  const own=row.querySelector('[data-row-open]');
  const target=own?row.querySelector('[data-action="view"][data-value="'+CSS.escape(own.dataset.rowOpen)+'"]'):
    row.querySelector('td>button:is([data-action="view"],[data-action="batch"]), dd>button:is([data-action="view"],[data-action="batch"])')||
    row.querySelector('.actions>button[data-action="view"]');
  if(own&&!target){const record=records.get(own.dataset.rowOpen);if(record) detail(record);return;}
  target?.click();
});
// On phones the screen's one register button sits at the bottom, within thumb reach: the page title's button,
// or else the first 등록 button of the list. Re-chosen whenever the content is redrawn.
function dockPrimaryAction(){
  const content=$('content');
  const chosen=content.querySelector('.hero>button.primary')||
    content.querySelector('.panel>.section-head .actions>button.primary:is([data-action="new"],[data-action="new-contract"],[data-action^="new-"],[data-action^="register-"])');
  for(const button of content.querySelectorAll('.mobile-dock')) if(button!==chosen) button.classList.remove('mobile-dock');
  chosen?.classList.add('mobile-dock');
  document.body.classList.toggle('has-mobile-dock',Boolean(chosen));
}
let dockFrame=0;
new MutationObserver(()=>{cancelAnimationFrame(dockFrame);dockFrame=requestAnimationFrame(dockPrimaryAction);})
  .observe($('content'),{childList:true,subtree:true});
// A window-placed menu would drift away from its row while scrolling, so scrolling closes it.
document.addEventListener('scroll',()=>{
  for(const menu of document.querySelectorAll('.row-more[open]')) menu.removeAttribute('open');
},true);
document.addEventListener('change',async e=>{
  if(e.target.id==='auction-gap-days'){
    const value=e.target.valueAsNumber, valid=validAuctionGap(value);
    e.target.setAttribute('aria-invalid',String(!valid));
    $('auction-gap-error').textContent=valid?'':'1~3,650일 사이 정수를 입력하세요. 현재 적용 기준은 '+fmt(selectedAuctionGap)+'일입니다.';
    if(!valid||selectedAuctionGap===value) return;
    const target=e.target, setting=list('auctionSettings')[0];
    target.disabled=true;
    try{
      const saved=await api('records/auctionSettings'+(setting?'/'+setting.id:''),setting?'PUT':'POST',
        {gapDays:value,revision:setting?.revision});
      state.records=state.records.filter(row=>row.type!=='auctionSettings').concat(saved);
      selectedAuctionGap=saved.gapDays;
    }catch(error){
      if(target.isConnected){target.value=selectedAuctionGap;$('auction-gap-error').textContent=error.message;}
      return;
    }finally{target.disabled=false;}
    if(!target.isConnected) return;
    $('auction-gap-note').textContent=auctionGapNote();
    $('auction-segment-list').innerHTML=auctionSegmentList();
    $('auction-record-table').innerHTML=auctionRecordTable(list('auctionInterval'));
  }
});
document.addEventListener('input',e=>{
  if(['contract-name-query','contract-order-filter','contract-from','contract-to'].includes(e.target.id)){
    contractViews.vars.contractNameQuery=$('contract-name-query').value.trim();
    contractViews.vars.contractOrderFilter=$('contract-order-filter').value;
    contractViews.vars.contractFrom=$('contract-from').value;
    contractViews.vars.contractTo=$('contract-to').value;
    $('contract-results').innerHTML=contractResults();
    if($('contract-period-chips')) $('contract-period-chips').innerHTML=contractViews.contractPeriodChips();
  }
  if(['operating-expense-from','operating-expense-to'].includes(e.target.id)){
    operatingExpenseRange={from:$('operating-expense-from').value,to:$('operating-expense-to').value};
    $('operating-expense-results').innerHTML=operatingExpenseResults();
    $('expense-period-chips').innerHTML=expensePeriodChips();
  }
  if(e.target.id==='restore-file'){restoreReview=null;$('restore-review').replaceChildren();}
  if(e.target.id==='operating-expense-basis'){
    expenseBasis=e.target.value;
    $('operating-expense-results').innerHTML=operatingExpenseResults();
  }
  if(e.target.id==='operating-expense-category'){
    operatingExpenseCategory=e.target.value;
    $('operating-expense-results').innerHTML=operatingExpenseResults();
  }
  if(e.target.id==='operating-expense-invoice'){
    operatingExpenseInvoice=e.target.value;
    $('operating-expense-results').innerHTML=operatingExpenseResults();
  }
  workViews.handleInput(e.target);
  if(['account-name-filter','account-state-filter'].includes(e.target.id)){
    const name=$('account-name-filter').value.trim().toLowerCase(), status=$('account-state-filter').value;
    for(const row of document.querySelectorAll('[data-account-user]'))
      row.hidden=!(row.dataset.accountUser.toLowerCase().includes(name)&&(!status||row.dataset.accountState===status));
  }
  if(e.target.id==='trade-document-status'){tradeDocumentStatus=e.target.value;results();$('trade-document-status')?.focus();}
  if(e.target.id==='auction-report-date') auctionReportDate=e.target.value;
  if(['auction-seller-search','auction-kind-filter'].includes(e.target.id)){
    if(e.target.id==='auction-seller-search') auctionSearch=e.target.value; else auctionKindFilter=e.target.value;
    $('auction-segment-list').innerHTML=auctionSegmentList();
  }
  if(e.target.id==='query'){
    query=e.target.value;
    if(tab==='history'){
      const pos=e.target.selectionStart; results(); $('query').focus(); $('query').setSelectionRange(pos,pos);
    }else results();
  }
  if(e.target.id==='batch-filter'){batch=e.target.value;results();}
  if(e.target.id==='completion-filter'){completionFilter=e.target.value;results();}
  if(e.target.id==='purchase-payment-filter'){purchasePaymentFilter=e.target.value;results();}
  if(e.target.id==='show-empty-stock'){showEmptyStock=e.target.checked;results();$('show-empty-stock')?.focus();}
});
document.addEventListener('submit',async e=>{
  if(e.target.id==='history-filters'){
    e.preventDefault();
    const next=Object.fromEntries(new FormData(e.target));
    if(next.from&&next.to&&next.from>next.to){notify('조회 시작일이 종료일보다 늦습니다.');return;}
    historyFilters=Object.fromEntries(Object.entries(next).map(([key,value])=>[key,value.trim()]));
    try{await moreHistory(true);}catch(error){notify(error.message);}
    document.querySelector('#history-filters button')?.focus();
    return;
  }
  if(e.target.id!=='range') return;
  e.preventDefault();
  const f=e.target.elements;
  try{await applyPeriod(f.from.value,f.to.value);}catch(e){notify(e.message);}
});
// Choosing a date applies it straight away; there is no separate 조회 button.
document.addEventListener('change',async event=>{
  const form=event.target.form;
  if(form?.id!=='range'||!['from','to'].includes(event.target.name)) return;
  try{await applyPeriod(form.elements.from.value,form.elements.to.value);}catch(e){notify(e.message);}
});
document.addEventListener('change',event=>{
  if(editType==='receipt'&&['receipt-deduct','receipt-deduct-load','receipt-deduct-amount','field-date'].includes(event.target.id)){
    syncReceiptDeduction(['receipt-deduct','receipt-deduct-load'].includes(event.target.id));
    syncPaymentAmount();preview();
  }
});
document.addEventListener('keydown',event=>{
  const current=event.target.closest('[role="tab"]');
  if(!current||!['ArrowLeft','ArrowRight','Home','End'].includes(event.key)) return;
  const tabs=[...current.parentElement.querySelectorAll('[role="tab"]:not([hidden])')];
  const index=tabs.indexOf(current);
  const next=event.key==='Home'?0:event.key==='End'?tabs.length-1:
    (index+tabs.length+(event.key==='ArrowRight'?1:-1))%tabs.length;
  event.preventDefault();
  tabs[next].click();
});
document.addEventListener('click',async e=>{
  const b=e.target.closest('[data-action]');
  if(!b) return;
  const {action:a,value:v}=b.dataset, r=records.get(v);
  try{
    switch(a){
      case 'sale-completion': {
        const group=b.closest('[data-sale-completion-group]');
        const key=group.dataset.saleCompletionGroup;
        saleCompletionSelection.set(key,v);
        if(['sale-commission','commission-scope'].includes(key)){
          const params=new URLSearchParams(location.hash.split('?')[1]||'');
          params.set(key,v);window.history.replaceState(null,'','#'+page+'?'+params);
        }
        for(const button of group.querySelectorAll(':scope > .status-switch > [data-action="sale-completion"]')){
          const selected=button===b;
          button.setAttribute('aria-pressed',String(selected));
          button.classList.toggle('primary',selected);
          button.classList.toggle('secondary',!selected);
        }
        for(const panel of group.querySelectorAll(':scope > [data-sale-completion-panel]'))
          panel.hidden=panel.dataset.saleCompletionPanel!==v;
        break;
      }
      case 'tab':
        e.preventDefault();
        tab=v;
        const pageParams=new URLSearchParams(location.hash.split('?')[1]||'');
        pageParams.set('tab',tab);
        window.history.replaceState(null,'','#'+page+'?'+pageParams);
        if(tab==='auctionFeePayments'&&purchasePaymentFilter==='일부 지급') purchasePaymentFilter='';
        render();
        $('tab-'+tab)?.focus();
        break;
      case 'batch': detail(r);break;
      case 'view': if(r) detail(r);break;
      case 'view-statistics': if(r?.type==='batch') viewPurchaseStatistics(r);break;
      case 'export-view': await exportView(v);break;
      case 'cancel-trade-document': {
        if(r?.type!=='tradeDocument'||r.cancelledDate) break;
        const cancelReason=prompt('발행 취소 사유를 입력하세요.');
        if(!cancelReason?.trim()) break;
        await api('records/tradeDocument/'+r.id,'PUT',{revision:r.revision,cancelReason});
        await refresh();render();detail(records.get(r.id));notify('문서를 발행 취소했습니다.',true);
        break;
      }
      case 'replace-trade-document':
        if(r?.type==='tradeDocument'&&r.cancelledDate)
          editor('tradeDocument',null,{sale:r.sale,receipt:r.receipt,recipient:r.recipient,replaces:r.id});
        break;
      case 'print-trade-document': if(r?.type==='tradeDocument') printTradeDocument(r);break;
      case 'print-statistics': if(r?.type==='batch') printDocument(purchaseStatisticsReport(r),'매입관리번호별 통계 '+r.code);break;
      case 'print-auction-report': printAuctionReport();break;
      case 'print-load': if(r?.type==='load') printLoad(r);break;
      case 'print-load-compact': if(r?.type==='load') printLoad(r,true);break;
      case 'correct-receipt-group': editReceiptGroup(r);break;
      case 'correct-freight-receipt': freightReceiptCorrection(r);break;
      case 'cancel-commission-group': {
        const form=$('form'), data=JSON.parse(form.dataset.commissionGroup);
        const reason=window.prompt('묶음 지급 취소 사유를 입력하세요.');
        if(!reason?.trim()) break;
        await api('commission-payment-group','POST',{...data,date:form.elements.date.value,amount:0,cancelReason:reason});
        $('editor').close();if($('details').open)$('details').close();await refresh();render();notify('묶음 지급을 취소했습니다.',true);
        break;
      }
      case 'correct-commission-group': correctCommissionGroup(v);break;
      case 'commission-group': commissionGroupEditor(v);break;
      case 'setup-sale-commission': if(r?.kind==='위탁판매'){editor('sale',r,{commissionSettlement:'별도 지급'});($('sale-commission-mode')?.value==='manual'?$('field-commissionAmount'):$('field-commission'))?.focus();}break;
      case 'edit': if(r?.type==='receipt'&&r.receiptGroup) editReceiptGroup(r);else if(freightReceiptPair(r)) freightReceiptCorrection(r);else if(r?.commissionPaymentGroup) correctCommissionGroup(r.commissionPaymentGroup);else editor(r.type,r);break;
      case 'fee': editor('kelp',r,{},'fee');break;
      case 'register-auction-fee-payment':
        if(r?.type==='kelp'&&feeRequirement(r)==='지급 필요'&&r.feePaid!=='지급') editor('kelp',r,{feePaid:'지급'},'fee');
        break;
      case 'purchase-invoice': editor(r.type,r,{},'invoice');break;
      case 'auction-fee-invoice': if(r?.type==='kelp'&&feeRequirement(r)==='지급 필요') editor('kelp',r,{},a);break;
      case 'account-screen': authScreen=v;showAuth();break;
      case 'toggle-filters':
        filtersOpen=!filtersOpen;
        $('lookup-controls')?.classList.toggle('show',filtersOpen);
        b.setAttribute('aria-expanded',String(filtersOpen));
        break;
      case 'account-password': authScreen='password';showAuth();break;
      case 'account-back': document.body.classList.remove('signed-out');await route();break;
      case 'account-logout': await api('auth/logout','POST');location.reload();break;
      case 'new': editor(v);break;
      case 'new-contract':
        editor(v,null,contractViews.vars.contractOrderFilter&&['contractProduct','contractFee'].includes(v)?{contractOrder:contractViews.vars.contractOrderFilter}:{});
        break;
      case 'contract-cash-correct':
        if(r?.type==='contractCashEntry'){
          const sale=records.get(r.contractSale);
          if(sale) contractCashEditor(sale,r.movement==='공장 입금'?'deposit':'remittance',r);
        }
        break;
      case 'contract-cash-add': {
        const [id,kind]=v.split('|'), sale=records.get(id);
        if(sale?.type==='contractSale') contractCashEditor(sale,kind);
        break;
      }
      case 'contract-proceeds':
        if(r?.type==='contractSale'&&r.proceedsRecipient==='공장'&&!contractCalc(r).ratePending)
          editor('contractSale',r,{},'contract-proceeds');
        break;
      case 'contract-remittance':
        if(r?.type==='contractSale'&&r.proceedsRecipient==='공장'&&r.proceedsAmount>0)
          editor('contractSale',r,{},'contract-remittance');
        break;
      case 'contract-fee-for-sale': {
        if(r?.type!=='contractSale') break;
        const a=contractCalc(r), quantity=r.quantity-(a.settledFeeQuantity||0);
        if(quantity<=0){notify('판매 수량에 대한 가공료가 이미 정산되었습니다.');break;}
        editor('contractFee',null,{contractOrder:a.contractOrderId,settledSale:r.id,
          settlementKind:r.kind==='공장 직판매'?'공장 직판매':'위탁판매',quantity,date:receiptDateDefault(r.date)});
        break;
      }
      case 'contract-fee-for-handover': {
        const target=contractFeeTargets().find(item=>item.row.id===v&&item.kind==='의뢰인 인도');
        if(!target) break;
        editor('contractFee',null,{contractOrder:target.order.id,settlementKind:target.kind,
          quantity:Number(target.remaining),date:receiptDateDefault(target.date)});
        break;
      }
      case 'contract-fee-view':
        contractViews.vars.contractFeeView=v;
        $('contract-results').innerHTML=contractFeeWorkspace();
        $('contract-results').querySelector('[data-action="contract-fee-view"][aria-pressed="true"]')?.focus();
        break;
      case 'contract-trade-invoice': {
        const [id,kind]=v.split('|'), sale=records.get(id);
        if(!sale||!contractCalc(sale).tradeInvoiceRequired) break;
        editor('contractTradeInvoice',null,{contractSale:id,kind,
          party:kind==='의뢰인 매입'?contractOrderOf(sale)?.client:records.get(sale.contractDispatch)?.destination});
        break;
      }
      case 'contract-bundle': contractBundleEditor(v);break;
      case 'contract-bundle-full': fillContractBundle();break;
      case 'contract-dispatch-full': if(editType==='contractDispatch'&&!editRecord) fillContractDispatchQuantity();break;
      case 'print-contract-load': if(r?.type==='contractDispatch') printContractLoad(r);break;
      case 'print-contract-order': if(r?.type==='contractOrder') printContractOrder(r);break;
      case 'remove-salaried-name': {
        const field=$('salaried-name-'+v);
        if(!field||field.readOnly) break;
        field.value='';
        field.dispatchEvent(new Event('change',{bubbles:true}));
        break;
      }
      case 'new-operating-expense':
        editor('operatingExpense',null,{category:operatingExpenseCategory||undefined});
        break;
      default: if(await workViews.handleAction(a,v,b)) break;
      case 'register-auctions': auctionRegistration();break;
      case 'import-auction-json': await importAuctionJson(b);break;
      case 'import-auction-image': await importAuctionImage(b);break;
      case 'add-auction-line': addAuctionLine().querySelector('input').focus();break;
      case 'remove-auction-line': b.closest('.record-group').remove();updateAuctionLines();break;
      case 'combined-receipts': combinedReceiptEditor(v);break;
      case 'allocate-receipts':
        $('form-error').textContent='';
        try{allocateCombinedReceipts(v==='full');}catch(error){$('form-error').textContent=error.message;}
        break;
      case 'offset-sale':
        editor('receipt',null,{sale:v,method:'화물비 상계'});
        $('payment-amount-mode').value='full';
        syncPaymentAmount();preview();
        break;
      case 'combined-sales': combinedSalesEditor();break;
      case 'move-work-date': {
        const field=$('mobile-work-date');
        const date=new Date(field.value+'T00:00:00Z');
        date.setUTCDate(date.getUTCDate()+Number(v));
        const chosen=date.toISOString().slice(0,10);
        if(chosen>=field.min&&chosen<=field.max){
          field.value=chosen;
          field.dispatchEvent(new Event('input',{bubbles:true}));
        }
        break;
      }
      case 'correct-work-rate': if(r) workRateEditor(r);break;
      case 'link-legacy-work': legacyWorkLinkEditor(v);break;
      case 'split-load-trip':
        if(r?.type==='load'&&confirm(r.code+' 상차를 별도 운행으로 분리할까요?')){
          await api('load-trip/split','POST',{id:r.id,revision:r.revision});
          await refresh();render();detail(records.get(r.id));notify('운행에서 분리했습니다.',true);
        }
        break;
      case 'view-load-trip':
        if(r?.type==='load') showTripDetail(r);
        break;
      case 'regroup-loads': loadRegroupEditor();break;
      case 'combined-load': combinedLoadEditor();break;
      case 'combined-load-full': {
        const samples=new Map(combinedLoadLines($('form')).map(row=>[row.production,row.sampleQuantity]));
        for(const input of $('form').querySelectorAll('[data-load-boxes],[data-load-loose]')){
          const id=input.dataset.loadBoxes||input.dataset.loadLoose;
          const size=records.get(id)?.units||0;
          const stock=Math.max(0,(state.calc[id]?.stock??0)-(samples.get(id)||0));
          input.value=input.dataset.loadBoxes?(size?group(Math.floor(stock/size)):''):group(size?stock%size:stock);
        }
        updateCombinedLoadTotal();
        break;
      }
      case 'combined-apply-rate': applyCombinedSaleRate();break;
      case 'combined-full-quantity': case 'combined-clear-quantity':
        setCombinedSaleQuantities(a,v);break;
      case 'related': {const [t,k,id]=v.split('|');editor(t,null,{[k]:id});break;}
      case 'apply-payment-account': {
        const fields=$('form').elements;
        if(!r||editType!=='purchasePayment'||editRecord) break;
        fields.namedItem('method').value='계좌이체';
        for(const key of paymentAccountFields) fields.namedItem(key).value=r[key];
        $('saved-payment-account').dataset.applied='true';
        fields.namedItem('accountHolder').focus();
        break;
      }
      case 'close-editor': $('editor').close();break;
      case 'close-details': $('details').close();break;
      case 'add-weight': $('weights').insertAdjacentHTML('beforeend',weightRow());$('weights').lastElementChild.querySelector('input').focus();break;
      case 'remove-weight': if($('weights').children.length>1) b.closest('li').remove();else b.closest('.weight-row').querySelector('input').value='';preview();break;
      case 'manage-items':
        itemType=v||'purchaseItem';$('worker-bulk-pay').value='';setItemEditor();itemManagerList();$('item-manager').showModal();break;
      case 'register-legacy-kind': setItemEditor();$('item-name').value=v;$('item-name').focus();break;
      case 'close-items': $('item-manager').close();break;
      case 'reset-item': setItemEditor();break;
      case 'edit-item': setItemEditor(r);$('item-name').focus();break;
      case 'remove-item':
        if(!confirm(r.name+'을(를) '+schema[itemType].label+' 목록에서 삭제할까요?')) return;
        b.disabled=true;$('item-error').textContent='';
        try{
          const key=itemType==='auctionKind'?'seaweedKind':itemType==='contractProductItem'?'product':itemType==='contractFeeRate'?'rate':'item';
          const selected=$('field-'+key)?.value||'';
          await api('records/'+itemType+'/'+r.id,'DELETE',{revision:r.revision});
          if(itemType==='auctionKind'&&auctionKindFilter===r.name) auctionKindFilter='';
          if(itemType==='operatingExpenseCategory'&&operatingExpenseCategory===r.name) operatingExpenseCategory='';
          await refreshItems(selected);
          if(editingItem?.id===r.id) setItemEditor();
        }catch(e){$('item-error').textContent=e.message;}
        finally{b.disabled=false;}
        break;
      case 'sort': sort=sort.key===v?{key:v,dir:-sort.dir}:{key:v,dir:1};results();break;
      case 'set-expense-period': {
        const [from,to]=v.split('|');
        operatingExpenseRange={from,to};
        $('operating-expense-from').value=from;$('operating-expense-to').value=to;
        $('operating-expense-results').innerHTML=operatingExpenseResults();
        $('expense-period-chips').innerHTML=expensePeriodChips();
        break;
      }
      case 'set-contract-period': {
        const [start,end]=v.split('|');
        contractViews.vars.contractFrom=start;contractViews.vars.contractTo=end;
        $('contract-from').value=start;$('contract-to').value=end;
        $('contract-results').innerHTML=contractResults();
        $('contract-period-chips').innerHTML=contractViews.contractPeriodChips();
        break;
      }
      case 'set-period': {const [start,end]=v.split('|');await applyPeriod(start,end);break;}
      case 'reset': reportRequest++;reportStatus='';query='';batch='';from='';to='';completionFilter='';purchasePaymentFilter='';report=null;render();break;
      case 'more': await moreHistory();break;
      case 'delete':
        if(!confirm(rlabel(r)+' 자료를 삭제할까요?'+
          (r.type==='load'&&list('load').some(row=>row.freightOwner===r.id)?
            '\n삭제되면 남은 묶음상차 중 한 건이 공동화물 대표가 됩니다.':''))) return;
        b.disabled=true;
        try{await api('records/'+r.type+'/'+r.id,'DELETE',{revision:r.revision});}
        catch(e){if($('editor').open) $('form-error').textContent=e.message;else if($('details').open){const alert=document.createElement('p');alert.className='alert';alert.textContent=e.message;$('detail-content').querySelector('.dialog-body').prepend(alert);}else notify(e.message);return;}
        finally{b.disabled=false;}
        if($('editor').open) $('editor').close();if($('details').open) $('details').close();
        await refresh();render();notify('삭제했습니다.',true);break;
      case 'run-auto-backup': {
        b.disabled=true;
        try{await api('backup-now','POST',{});}
        finally{b.disabled=false;}
        await loadBackupStatus();
        notify('백업을 만들었습니다.',true);
        break;
      }
      case 'download-json-backup': {
        b.disabled=true;
        try{
          const response=await fetch('/api/backup');
          if(!response.ok) throw new Error((await readJson(response)).error||'백업에 실패했습니다.');
          const url=URL.createObjectURL(await response.blob());
          const link=document.createElement('a');
          link.href=url;link.download='seaweed-'+state.today+'.json';link.click();
          setTimeout(()=>URL.revokeObjectURL(url),1000);
        }finally{b.disabled=false;}
        break;
      }
      case 'restore': {
        const file=$('restore-file').files[0];
        if(!file) throw new Error('복원할 백업 파일을 선택하세요.');
        if(file.size>100_000_000) throw new Error('복원 파일은 100MB까지 처리할 수 있습니다.');
        let backup;
        try{backup=JSON.parse(await file.text());}catch{throw new Error('읽을 수 있는 장부 JSON 파일을 선택하세요.');}
        if(backup?.format!==1||!Array.isArray(backup.records)||!Array.isArray(backup.history)) throw new Error('장부 JSON 백업 형식을 확인하세요.');
        b.disabled=true;
        try{
          const fileInput=$('restore-file');
          const review=await api('restore-preview','POST',backup);
          if(fileInput!==$('restore-file')||fileInput.files[0]!==file) break;
          restoreReview={file,backup};
          $('restore-review').innerHTML='<section class="preview"><strong>'+esc(file.name)+'</strong><p>백업 생성 '+esc(review.exportedAt||'기록 없음')+' · 현재 업무 자료 '+fmt(review.currentCount)+'건 → 백업 업무 자료 '+fmt(review.count)+'건 · 변경 이력 '+fmt(review.historyCount)+'건</p>'+action('apply-restore','','현재 장부를 백업으로 교체','danger')+'</section>';
        }finally{b.disabled=false;}
        break;
      }
      case 'apply-restore': {
        if(!restoreReview||$('restore-file')?.files[0]!==restoreReview.file) throw new Error('파일을 다시 검토하세요.');
        b.disabled=true;
        try{const result=await api('restore','POST',restoreReview.backup);restoreReview=null;await refresh();render();notify(fmt(result.count)+'건을 복원했습니다.',true);}
        finally{b.disabled=false;}
        break;
      }
    }
  }catch(e){notify(e.message);}
});
try {await bootAccount();}
catch(error){showAuth(error.message);}
