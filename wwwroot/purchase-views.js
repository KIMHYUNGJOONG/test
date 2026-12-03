// 매입생산 화면: 계산서 확인표·매입 진행, 원초·파래 대금 지급, 매입계산서, 위판수수료, 화물비, 매입 통계.
// Moved from app.js unchanged. app.js variables are read and written through V; app.js helpers arrive as deps.
import {feeRequirement} from './schema.js';
import {scaled} from './calculations.js';
import {won,fmt,esc,action,status,table,group,sum,metric,empty,qty,$} from './ui-common.js';

export function createPurchaseViews({V,rlabel,summary,statusGroupButtons,purchaseInvoiceLabel,list,matches,parent,exportButtons,saleCompletionSelection,auctionFeeInvoiceLabel,canPay,paymentLabel,companyPrintBrand}){
function invoiceChecklist(batchId){
  const purchases=V.state.records.filter(r=>r.batch===batchId);
  const raw=purchases.filter(r=>r.type==='kelp');
  return [
    ['원초',raw,'invoiceStatus'],
    ['파래',purchases.filter(r=>r.type==='green'),'invoiceStatus'],
    ['중매인 수수료',raw,'feeInvoiceStatus']
  ];
}
function invoiceState(entry,key){
  if(key==='feeInvoiceStatus'){
    const requirement=feeRequirement(entry);
    if(requirement==='지급 불필요') return '해당 없음';
  }
  if(key==='invoiceStatus'&&entry.type==='kelp'&&entry.invoiceStatus==='발행'&&
    entry.invoiceAmount!==V.state.calc[entry.id]?.gross&&!entry.invoiceDifferenceReason) return '발행 · 차액 사유 확인 필요';
  return entry[key]||'미발행';
}
function purchaseProgress(purchase){
  const amounts=V.state.calc[purchase.id];
  const raw=purchase.type==='kelp';
  const needed=raw&&feeRequirement(purchase)==='지급 필요';
  const balance=amounts.balance;
  const invoice=invoiceState(purchase,'invoiceStatus');
  const feeInvoice=invoiceState(purchase,'feeInvoiceStatus');
  return [
    [raw?'원초대금':'파래대금',balance>0?(amounts.paid>0?'일부 지급':'미지급')+' '+won(balance):'지급 완료',balance>0],
    ...(raw?[['위판수수료',!needed?'해당 없음':purchase.feePaid==='지급'?'지급 완료 '+won(amounts.fee):
      '미지급'+(amounts.fee>0?' '+won(amounts.fee):' · 금액 확인 필요'),needed&&purchase.feePaid!=='지급']]:[]),
    [raw?'원초 계산서':'파래 계산서',invoice,invoice!=='발행'],
    ...(raw?[['수수료 계산서',feeInvoice,needed&&feeInvoice!=='발행']]:[])
  ];
}
// compact (lists): one line such as "미처리 4건 · 완료 2건" that opens to the full list; detail views show it all.
function purchaseProgressView(purchases, grouped=false, compact=false){
  if(!purchases.length) return '<span class="subtle">매입 내역 없음</span>';
  let entries=purchases.flatMap(purchaseProgress);
  const allSteps=entries.length, openSteps=entries.filter(([,,incomplete])=>incomplete).length;
  if(grouped){
    const pending=new Map();
    for(const [label,,incomplete] of entries){
      if(incomplete) pending.set(label,(pending.get(label)||0)+1);
    }
    entries=pending.size?[...pending].map(([label,count])=>[label,'미처리 '+fmt(count)+'건',true]):
      [['매입 관련 업무','처리 완료',false]];
  }
  entries.sort((a,b)=>Number(b[2])-Number(a[2]));
  const list='<ul class="purchase-progress">'+entries.map(([label,value,incomplete])=>
    '<li class="'+(incomplete?'pending':'')+'"><strong>'+esc(label)+'</strong> '+esc(value)+'</li>').join('')+'</ul>';
  if(!compact||entries.length<=2) return list;
  if(!openSteps) return '<span class="progress-done">처리 완료</span>';
  return '<details class="progress-summary"><summary><span class="progress-open">미처리 '+fmt(openSteps)+'건</span>'+
    '<span class="progress-closed"> · 완료 '+fmt(allSteps-openSteps)+'건</span></summary>'+list+'</details>';
}
function invoiceChecklistDetail(r){
  const rows=invoiceChecklist(r.id).flatMap(([label,entries,key])=>entries.length?entries.map(entry=>[
    esc(label),action('view',entry.id,rlabel(entry)),status(invoiceState(entry,key)),
    invoiceState(entry,key)==='해당 없음'?'—':action(key==='feeInvoiceStatus'?'auction-fee-invoice':'purchase-invoice',entry.id,'수정')
  ]):[[esc(label),'—',status('해당 없음'),'—']]);
  return '<h3>매입계산서 발행 현황</h3>'+table(['구분','매입 건','발행 여부','관리'],rows);
}
function batchPurchasePaymentDetail(batchId){
  const totals=V.state.rows.find(row=>row.id===batchId);
  if(!totals) return '';
  const [raw,green,fee,purchasePaid,feePaid]=['kelp','green','auctionFee','purchasePaid','auctionPaid']
    .map(key=>BigInt(totals[key]));
  const total=raw+green+fee;
  const paid=purchasePaid+feePaid;
  return '<h3>매입금액 및 지급 현황</h3><dl class="detail-grid">'+[
    ['원초 매입금액',raw],
    ['파래 매입금액',green],
    ['위판수수료',fee],
    ['최종 지급금액',total],
    ['실제 지급 합계',paid],
    ['남은 지급금액',total-paid]
  ].map(([label,amount])=>'<div><dt>'+label+'</dt><dd><strong>'+won(amount)+'</strong></dd></div>').join('')+'</dl>';
}
function batchProfitDetail(batchId){
  const period = V.page==='profit'&&V.report&&(V.from||V.to);
  const row=(period?report:V.state).rows.find(r=>r.id===batchId);
  if(!row) return '';
  const cost=BigInt(row.kelp)+BigInt(row.green)+BigInt(row.auctionFee)+BigInt(row.productionCost)+BigInt(row.freightCost||0);
  const amounts=[
    ['판매총액',row.gross],['위탁판매 수수료',row.commission],['순매출',row.net],
    ['원초 매입원가',row.kelp],['파래 매입원가',row.green],['위판수수료',row.auctionFee],
    ['생산비',row.productionCost],['화물비',row.freightCost],['원가·비용 합계',cost],['발생 손익',row.profit],['실제 현금흐름',row.cash]
  ];
  const range=period?(V.from||'시작일 제한 없음')+' ~ '+(V.to||'종료일 제한 없음'):'전체 기간';
  if(V.page==='profit'&&V.tab==='profitCash'){
    const cash=[
      ['판매대금 실제 입금',row.received],['원초·파래대금 지급',row.purchasePaid],
      ['위판수수료 지급',row.auctionPaid],['생산비 지급',row.productionPaid],['화물비 실제 지급',row.freightPaid],['위탁판매 수수료 별도 지급',row.commissionCashPaid],
      ['순현금흐름',row.cash],['매입대금 미지급',row.payable],['판매 미수',row.receivable]
    ];
    return '<h3>현금흐름 상세</h3><p class="inline-note">'+esc(range)+'</p><dl class="detail-grid">'+cash.map(([label,value])=>
      '<div><dt>'+label+'</dt><dd><strong>'+won(value)+'</strong></dd></div>').join('')+'</dl>';
  }
  return '<h3>손익 계산 내역</h3><p class="inline-note">'+esc(range)+' · 발생 손익 = 순매출 − 원가·비용 합계</p>'+
    '<dl class="detail-grid">'+amounts.map(([label,value])=>
      '<div><dt>'+label+'</dt><dd><strong>'+won(value)+'</strong></dd></div>').join('')+'</dl>';
}
function datedPurchaseTable(rows,columns,cells,note,mobile=false){
  const byDate=new Map();
  for(const row of rows){
    if(!byDate.has(row.date)) byDate.set(row.date,[]);
    byDate.get(row.date).push(row);
  }
  return [...byDate].sort(([a],[b])=>b.localeCompare(a)).map(([date,entries])=>
    '<section class="record-group"><h3>'+esc(date)+' <span>'+fmt(entries.length)+'건'+
    (note?' · '+note(entries):'')+'</span></h3>'+table(columns,entries.map(cells),mobile)+'</section>').join('');
}
function purchaseStatusGroups(group,groupLabel,groups,renderRows,summary){
  return statusGroupButtons(group,groups.map(([label,entries],index)=>({key:String(index),label,entries})),
    entries=>'<p class="inline-note">'+esc(summary(entries))+'</p>'+renderRows(entries),groupLabel);
}
function purchaseInvoicePanel(type){
  const title=purchaseInvoiceLabel(type);
  const rows=list(type).filter(r=>matches(r)).sort((a,b)=>b.date.localeCompare(a.date)||a.code.localeCompare(b.code));
  const issued=r=>r.invoiceStatus==='발행';
  const summary=entries=>'발행금액 '+won(sum(entries.filter(issued),'invoiceAmount'));
  const renderRows=entries=>datedPurchaseTable(entries,['매입 건','매입관리번호','매입일',...(type==='kelp'?['원초 생산자']:[]),'발행 여부','발행일자','발행처','발행금액',...(type==='kelp'?['위판금액','차액·사유']:[]),'관리'],r=>[
      action('view',r.id,rlabel(r)),esc(parent(r)?.code||'—'),esc(r.date),
      ...(type==='kelp'?[esc(r.producer?.trim()||'미등록')]:[]),status(r.invoiceStatus||'미발행'),
      esc(r.invoiceDate||'—'),esc(r.invoiceIssuer||'—'),r.invoiceAmount===undefined?'—':won(r.invoiceAmount),
      ...(type==='kelp'?[won(V.state.calc[r.id]?.gross),r.invoiceStatus==='발행'&&r.invoiceAmount!==undefined?
        esc(won(r.invoiceAmount-V.state.calc[r.id].gross)+(r.invoiceDifferenceReason?' · '+r.invoiceDifferenceReason:r.invoiceAmount!==V.state.calc[r.id].gross?' · 사유 확인 필요':'')):'—']:[]),
      action('purchase-invoice',r.id,r.invoiceStatus==='발행'?'수정':'계산서 등록','primary')
    ],summary);
  return '<section class="panel"><div class="section-head"><h2>'+title+'</h2><div class="actions">'+
    exportButtons('purchase-invoice',{type,view:'purchaseInvoice'},()=>rows.filter(row=>issued(row)===(saleCompletionSelection.get(type+'-invoice')==='1')))+'</div></div>'+
    purchaseStatusGroups(type+'-invoice','계산서 발행 상태',
      [['미발행',rows.filter(r=>!issued(r))],['발행',rows.filter(issued)]],renderRows,summary)+'</section>';
}
function auctionFeePaymentPanel(){
  const rows=list('kelp').filter(r=>feeRequirement(r)==='지급 필요').map(r=>{
    const paid=r.feePaid==='지급';
    return {r,paid,date:paid?r.feeDate:r.date,fee:V.state.calc[r.id].fee,label:paid?'지급 완료':'미지급'};
  }).filter(({r,date,label})=>matches(r,date)&&(!V.purchasePaymentFilter||label===V.purchasePaymentFilter))
    .sort((a,b)=>Number(a.paid)-Number(b.paid)||b.date.localeCompare(a.date)||a.r.code.localeCompare(b.r.code,'ko',{numeric:true}));
  const paid=rows.filter(row=>row.paid), unpaid=rows.filter(row=>!row.paid);
  const summary=entries=>(entries[0].paid?'지급 ':'미지급 ')+won(sum(entries,'fee'));
  const renderRows=entries=>datedPurchaseTable(entries,['매입 건','매입관리번호','매입일','중매인','원초 생산자','위판수수료','지급 상태','지급일','지급방법','관리'],
      ({r,paid,fee,label})=>[
        action('view',r.id,rlabel(r)),esc(parent(r)?.code||'—'),esc(r.date),esc(r.broker||'—'),esc(r.producer||'—'),
        !paid&&fee===0?'금액 확인 필요':won(fee),
        '<ul class="purchase-progress"><li'+(paid?'':' class="pending"')+'>'+label+'</li></ul>',
        paid?esc(r.feeDate):'—',paid?esc(r.feeMethod):'—',
        action(paid?'fee':'register-auction-fee-payment',r.id,paid?'수정':'지급 등록',paid?'secondary':'primary')
      ],summary);
  return '<div class="metrics">'+metric('위판수수료 총 지급 합계',won(sum(paid,'fee')),'조회 조건 기준 · '+fmt(paid.length)+'건')+
    metric('위판수수료 미지급 합계',won(sum(unpaid,'fee')),'조회 조건 기준 · '+fmt(unpaid.length)+'건')+'</div>'+
    '<section class="panel"><h2>위판수수료 지급내역</h2>'+
    '<p class="inline-note">조회 기간은 지급 완료 건의 지급일과 미지급 건의 매입일에 적용합니다.</p>'+
    purchaseStatusGroups('auction-fee-payment','위판수수료 지급 상태',[['미지급',unpaid],['지급완료',paid]],renderRows,summary)+'</section>';
}
function auctionFeeInvoicePanel(){
  const rows=list('kelp').filter(r=>matches(r)).sort((a,b)=>b.date.localeCompare(a.date)||a.code.localeCompare(b.code,'ko',{numeric:true}));
  const invoiceStatus=r=>invoiceState(r,'feeInvoiceStatus');
  const summary=entries=>'발행금액 '+won(sum(entries.filter(r=>invoiceStatus(r)==='발행'),'feeInvoiceAmount'));
  const renderRows=entries=>datedPurchaseTable(entries,['매입 건','매입관리번호','매입일','원초 생산자','중매인','위판수수료','발행 여부','발행일자','발행처','발행금액','관리'],r=>{
      const issued=invoiceState(r,'feeInvoiceStatus');
      return [action('view',r.id,rlabel(r)),esc(parent(r)?.code||'—'),esc(r.date),esc(r.producer?.trim()||'미등록'),esc(r.broker||'—'),
        won(V.state.calc[r.id].fee),status(issued),esc(issued==='발행'?r.feeInvoiceDate:'—'),
        esc(issued==='발행'?r.feeInvoiceIssuer:'—'),issued==='발행'?won(r.feeInvoiceAmount):'—',
        issued==='해당 없음'?'—':action('auction-fee-invoice',r.id,issued==='발행'?'수정':'계산서 등록')];
    },summary);
  const groups=['미발행','발행','해당 없음'].map(label=>[label,rows.filter(r=>invoiceStatus(r)===label)]);
  return '<section class="panel"><h2>'+auctionFeeInvoiceLabel+'</h2>'+
    purchaseStatusGroups('auction-fee-invoice','계산서 발행 상태',
      groups.filter(([label,entries])=>label!=='해당 없음'||entries.length),renderRows,summary)+'</section>';
}
function purchasePaymentStatus({balance,paid}){
  if(balance<=0) return '지급 완료';
  return paid>0?'일부 지급':'미지급';
}
function purchasePaymentPanel(type){
  const isGreen=type==='green';
  const rows=list(type).filter(r=>matches(r)&&
    (!V.purchasePaymentFilter||purchasePaymentStatus(V.state.calc[r.id])===V.purchasePaymentFilter))
    .sort((a,b)=>b.date.localeCompare(a.date)||a.code.localeCompare(b.code,'ko',{numeric:true}));
  const amountsSummary=entries=>{
    const totals=entries.map(r=>V.state.calc[r.id]);
    return '지급 '+won(sum(totals,'paid'))+' · 미지급 '+won(sum(totals,'balance'));
  };
  const renderRows=entries=>datedPurchaseTable(entries,['매입 건','매입관리번호','매입일',...(isGreen?['공급처']:['원초 생산자','중매인']),
      isGreen?'파래대금':'원초대금','지급 합계','미지급 잔액','지급 상태','관리'],r=>{
      const amounts=V.state.calc[r.id];
      return [action('view',r.id,rlabel(r)),esc(parent(r)?.code||'—'),esc(r.date),
        ...(isGreen?[esc(r.supplier||'—')]:[esc(r.producer||'—'),esc(r.broker||'—')]),
        won(amounts.gross),won(amounts.paid),won(amounts.balance),
        '<ul class="purchase-progress"><li'+(canPay(r)?' class="pending"':'')+'>'+purchasePaymentStatus(amounts)+'</li></ul>',
        '<div class="actions">'+(canPay(r)?action('related','purchasePayment|purchase|'+r.id,'지급 등록','primary'):'')+
        (amounts.paid>0?action('view',r.id,'지급내역'):'')+'</div>'];
    },amountsSummary);
  const groups=[['미지급·잔금 있음',rows.filter(canPay)],['지급완료',rows.filter(row=>!canPay(row))]];
  return '<section class="panel"><div class="section-head"><h2>'+paymentLabel({type})+'</h2><div class="actions">'+
    exportButtons('purchase-payment',{type:'purchasePayment',purchaseType:type},()=>{
      const purchases=new Set(rows.filter(row=>canPay(row)!==(saleCompletionSelection.get(type+'-payment')==='1')).map(row=>row.id));
      return list('purchasePayment').filter(row=>purchases.has(row.purchase));
    },'조회 대상 지급내역')+'</div></div>'+
    purchaseStatusGroups(type+'-payment','대금 지급 상태',groups,renderRows,amountsSummary)+'</section>';
}
function freightPaymentLabel(row){
  const a=V.state.calc[row.id];
  if(a?.freightPaymentStatus==='일부 상계') return '일부 상계 · 잔액 '+won(a.freightBalance);
  if(a?.freightCashPaid&&row.freightPaidDate) return '화물비 '+a.freightPaymentStatus+' · '+row.freightPaidDate;
  return a?.freightPaymentStatus?.includes('완료')?'화물비 '+a.freightPaymentStatus:a?.freightPaymentStatus||'지급 필요 여부 확인';
}
function freightPanel(){
  const loads=list('load').filter(r=>r.method==='화물');
  const matchingOwners=new Set(loads.filter(r=>matches(r)).map(r=>V.state.calc[r.id]?.freightSourceId||r.id));
  const rows=loads.filter(r=>matchingOwners.has(r.id)&&!r.freightOwner&&
    (!V.state.calc[r.id]?.freightSourceId||V.state.calc[r.id].freightSourceId===r.id));
  const required=rows.filter(r=>r.freightRequired==='지급 필요');
  const amounts=required.map(r=>V.state.calc[r.id]);
  const isComplete=r=>Boolean(r.freightCost)&&V.state.calc[r.id].freightBalance===0;
  const pending=value=>'<ul class="purchase-progress"><li class="pending">'+esc(value)+'</li></ul>';
  const section=(title,entries)=>'<section class="panel"><h2>'+esc(title)+'</h2>'+
    (entries.length?table(['상차번호','상차일','전달처','화물차 중량','화물비','지급 상태','매입계산서','관리'],entries.map(r=>{
      const needed=r.freightRequired==='지급 필요';
      const check=r.freightRequired==='지급 불필요'?status('해당 없음'):pending('지급 필요 여부 확인');
      return [action('view',r.id,rlabel(r)),esc(r.date),esc(r.destination),
        esc(r.freightWeightClass||(r.freightWeight?group(r.freightWeight)+' kg':'—')),needed?(r.freightCost>0?won(r.freightCost):'금액 확인 필요'):'—',
        needed?(isComplete(r)?status(freightPaymentLabel(r)):pending(freightPaymentLabel(r))):check,
        needed?(r.freightInvoiceStatus==='발행'?status('발행 · '+r.freightInvoiceDate):pending('미발행')):status('해당 없음'),
        action('edit',r.id,'화물비 관리')];
    })):empty('조회 조건에 맞는 화물 상차가 없습니다.'))+'</section>';
  const other=rows.filter(r=>r.freightRequired!=='지급 필요');
  return '<div class="metrics">'+metric('화물비 실제 지급 합계',won(sum(amounts,'freightCashPaid')))+
    metric('판매대금 상계 합계',won(sum(amounts,'freightOffset')))+
    metric('화물비 미지급 합계',won(sum(amounts,'freightBalance')))+'</div>'+
    section('미지급·잔금 있음',required.filter(r=>!isComplete(r)))+
    section('지급·상계 완료',required.filter(isComplete))+
    (other.length?section('지급 필요 여부 확인·해당 없음',other):'');
}
function purchaseStatistics(totals,linked){
  const raw=linked.filter(r=>r.type==='kelp');
  const green=linked.filter(r=>r.type==='green');
  const production=linked.filter(r=>r.type==='production');
  const purchaseAmount=BigInt(totals.kelp)+BigInt(totals.green)+BigInt(totals.auctionFee);
  const unitWon=(amount,count)=>count>0?won((BigInt(amount)+BigInt(count)/2n)/BigInt(count)):'—';
  const nets=raw.reduce((sum,r)=>sum+(V.state.calc[r.id]?.priceNets??0),0);
  const products=[...new Set(production.map(r=>[r.productStyle||r.product,
    r.productWeight?group(r.productWeight)+' g/속':''].filter(Boolean).join(' · ')))].filter(Boolean);
  const producers=[...new Set(raw.map(r=>r.producer?.trim()).filter(Boolean))];
  const greenNets=green.reduce((total,r)=>total+scaled(r.nets),0n);
  return {totals,purchaseAmount,products,producers,
    greenNets:fmt(Number(greenNets)/1000)+'망',
    stage:production.length?(production.every(r=>r.status==='생산완료')?'생산완료':'생산중'):'생산 기록 없음',
    nets:nets?fmt(nets)+'망':'—',
    yield:nets&&totals.production?(totals.production/nets).toLocaleString('ko-KR',{maximumFractionDigits:2})+'속':'—',
    rawUnitCost:raw.length?unitWon(purchaseAmount,totals.production):'—',
    fullUnitCost:raw.length?unitWon(purchaseAmount+BigInt(totals.productionCost),totals.production):'—',
    salesUnitPrice:unitWon(totals.gross,totals.sold)};
}
function purchaseStatisticsPanel(){
  const batches=list('batch').filter(r=>matches(r)).sort((a,b)=>b.code.localeCompare(a.code,'ko',{numeric:true}));
  const linkedByBatch=new Map(), totalsByBatch=new Map(V.state.rows.map(row=>[row.id,row]));
  for(const row of V.state.records){
    const id=V.state.calc[row.id]?.batchId;
    if(!id) continue;
    if(!linkedByBatch.has(id)) linkedByBatch.set(id,[]);
    linkedByBatch.get(id).push(row);
  }
  const reports=batches.map(r=>purchaseStatistics(totalsByBatch.get(r.id),linkedByBatch.get(r.id)||[]));
  const allTotals=reports.map(r=>r.totals);
  return '<div class="metrics">'+metric('전체 매입금액',won(sum(reports,'purchaseAmount')))+
    metric('판매총액',won(sum(allTotals,'gross')))+metric('발생 손익',won(sum(allTotals,'profit')),'조회된 관리번호 합계',true)+'</div>'+
    '<section class="panel statistics-panel"><h2>매입관리번호별 통계</h2>'+
    '<p class="inline-note">매입일로 관리번호를 찾습니다. 각 번호의 통계는 연결된 전체 내역을 기준으로 합니다.</p>'+
    (reports.length?table(['매입관리번호','생산자','제품 구분·중량','총 생산속수','매입 망수','1망당 생산량','1속당 원가',
      '1속당 판매원가','평균 판매단가','매입금액','판매총액','발생 손익','보고서'],reports.map(data=>{
      const r=data.totals;
      return [action('view-statistics',r.id,r.code),esc(data.producers.join(', ')||'—'),
        (data.products.map(esc).join('<br>')||'—')+'<br><small>'+esc(data.stage)+'</small>',
        qty(r.production),data.nets,data.yield,data.rawUnitCost,data.fullUnitCost,
        data.salesUnitPrice,won(data.purchaseAmount),won(r.gross),'<strong'+(r.profit<0?' class="negative"':'')+'>'+won(r.profit)+'</strong>',
        action('print-statistics',r.id,'PDF 출력')];
    })):empty('조회할 매입관리번호가 없습니다.'))+'</section>';
}
function purchaseStatisticsReport(r){
  const totals=V.state.rows.find(row=>row.id===r.id);
  const linked=V.state.records.filter(row=>V.state.calc[row.id]?.batchId===r.id);
  const data=purchaseStatistics(totals,linked);
  const sales=linked.filter(row=>row.type==='sale');
  const receipts=linked.filter(row=>row.type==='receipt');
  const bankReceipts=sum(receipts.filter(row=>['계좌이체','이체','은행이체'].includes(row.method.replace(/\s/g,''))),'amount');
  const cashReceipts=sum(receipts.filter(row=>row.method.trim()==='현금'),'amount');
  const otherReceipts=BigInt(totals.received)-bankReceipts-cashReceipts;
  const saleRows=[['위탁판매','위탁판매'],['공장 직판매','공장 직판']].map(([kind,label])=>{
    const entries=sales.filter(row=>row.kind===kind);
    return [label,fmt(entries.length)+'건',qty(sum(entries,'quantity')),won(sum(entries.map(row=>V.state.calc[row.id]),'gross'))];
  });
  const grid=(title,items)=>'<section class="statistics-block"><h2>'+title+'</h2><dl class="detail-grid">'+
    items.map(([label,value])=>'<div><dt>'+label+'</dt><dd>'+esc(value)+'</dd></div>').join('')+'</dl></section>';
  return '<article class="load-print-sheet statistics-report"><header>'+companyPrintBrand()+'<h1>매입관리번호별 통계</h1>'+
    '<p>'+esc(r.code)+' · 매입일 '+esc(r.date)+' · '+esc(data.stage)+'</p></header>'+
    grid('금액 요약',[
      ['전체 매입금액',won(data.purchaseAmount)],['판매총액',won(totals.gross)],
      ['발생 손익',won(totals.profit)],['실제 입금 합계',won(totals.received)],
      ['계좌이체 입금',won(bankReceipts)],['현금 입금',won(cashReceipts)],
      ...(otherReceipts?[['기타 입금',won(otherReceipts)]]:[]),
      ['위탁판매 수수료',won(totals.commission)],['순매출',won(totals.net)]
    ])+
    grid('매입 원가 내역',[
      ['원초 매입금액',won(totals.kelp)],['파래 매입금액',won(totals.green)],
      ['파래 매입 망수',data.greenNets],['위판수수료',won(totals.auctionFee)],
      ['생산비',won(totals.productionCost)],['화물비',won(totals.freightCost)]
    ])+
    grid('생산 및 원가',[
      ['원초 생산자',data.producers.join(', ')||'—'],['제품 구분·중량',data.products.join(' / ')||'—'],
      ['총 생산속수',qty(totals.production)],['원초 매입 망수',data.nets],['1망당 생산량',data.yield],
      ['1속당 원가',data.rawUnitCost],['1속당 판매원가 (생산비 포함)',data.fullUnitCost]
    ])+
    '<section class="statistics-block"><h2>판매 내역</h2>'+
    table(['판매 구분','건수','판매수량','판매금액'],saleRows)+
    '<p class="statistics-average">1속당 평균 판매단가 <strong>'+data.salesUnitPrice+'</strong></p></section>'+
    '<p class="inline-note">전체 매입금액 = 원초·파래 매입금액 + 위판수수료. 1속당 원가 = 전체 매입금액 ÷ 총 생산속수. 판매원가는 생산비를 포함합니다. 평균 판매단가 = 판매총액 ÷ 판매 속수.</p></article>';
}
function viewPurchaseStatistics(r){
  V.detailRecordId=r.id;
  $('detail-content').innerHTML='<div class="dialog-head"><h2 id="detail-title">'+esc(r.code)+' 통계</h2><div class="actions">'+
    action('print-statistics',r.id,'PDF 출력')+action('close-details','','닫기')+'</div></div>'+
    '<div class="dialog-body">'+purchaseStatisticsReport(r)+'</div>';
  if(!$('details').open) $('details').showModal();
}
return {invoiceChecklist,invoiceState,purchaseProgressView,invoiceChecklistDetail,batchPurchasePaymentDetail,batchProfitDetail,datedPurchaseTable,purchaseInvoicePanel,auctionFeePaymentPanel,auctionFeeInvoicePanel,purchasePaymentPanel,freightPaymentLabel,freightPanel,purchaseStatistics,purchaseStatisticsPanel,purchaseStatisticsReport,viewPurchaseStatistics,vars:{}};
}
