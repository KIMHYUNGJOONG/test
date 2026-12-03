// 임가공생산 화면: 의뢰·생산·상차·판매·재고·대금·임가공료 정산·자료 목록과 출력.
// Moved from app.js unchanged. app.js variables are read and written through V; app.js helpers arrive as deps.
import {displayDateTime} from './operations-views.js';
import {schema,contractDispatchKind,contractConsigned} from './schema.js';
import {searchText,esc,action,empty,fmt,won,qty,status,table,sum,metric,group} from './ui-common.js';

export function createContractViews({V,linkedSearchNames,list,packedBoxQuantity,rlabel,datedPurchaseTable,saleCompletionGroups,render,exportButtons,summary,pagePrimaryAction,printDocument,companyName,loadPrintSignatures,periodOptions}){
const contractNavigation=[
  ['contractDashboard','대시보드'],['contractOrder','임가공생산'],['contractProduct','생산관리'],['contractDispatch','상차관리'],['contractSale','판매관리'],
  ['contractStock','재고관리'],['contractFee','임가공료 정산'],['contractReceipt','입금관리'],['contractData','자료관리']
];
let contractOrderFilter='', contractNameQuery='', contractFrom='', contractTo='';
let contractFeeView='pending';
const contractCalc=row=>V.state.calc[row.id]||{};
const contractOrderOf=row=>V.records.get(contractCalc(row).contractOrderId);
const contractOrderLabel=row=>{const order=contractOrderOf(row);return order?order.code+' · '+order.client:'—';};
const contractRecordDate=row=>row.date||V.records.get(row.invoice)?.date||'';
const contractMatchesOrder=row=>(!contractOrderFilter||contractCalc(row).contractOrderId===contractOrderFilter)&&
  (!contractNameQuery||searchText(contractNameQuery,...linkedSearchNames(row)));
const contractTypesForRecord=(row,type)=>row.type===type&&contractMatchesOrder(row);
function contractRows(type){
  return list(type).filter(row=>contractTypesForRecord(row,type)&&
    (type!=='contractSale'||row.kind==='공장 직판매'||contractConsigned(V.records.get(row.contractDispatch)))&&(!contractFrom||row.date>=contractFrom)&&
    (!contractTo||row.date<=contractTo)).sort((a,b)=>b.date.localeCompare(a.date)||(a.code||'').localeCompare(b.code||'','ko',{numeric:true}));
}
function contractPanel(title,body,buttons=''){
  return '<section class="panel"><div class="section-head"><h2>'+esc(title)+'</h2><div class="actions">'+buttons+
    '</div></div>'+body+'</section>';
}
const contractNew=(type,label='+ 등록')=>action('new-contract',type,label,'primary');
function contractRowsTable(type,rows=contractRows(type)){
  if(!rows.length) return empty('조회 조건에 맞는 기록이 없습니다.');
  const showFactoryCommission=type==='contractFee'&&rows.some(row=>row.factoryCommission>0);
  const columns={
    contractOrder:['의뢰인·생산자','생산품목','맡긴 원초','속당 임가공 수수료','생산량','가공료 미수'],
    contractProduct:['생산품목','생산 상태','총생산량','공장창고 잔량'],
    contractDispatch:['상차 구분','상차 목적','위탁처','박스·낱속','총 속수','위탁·샘플 잔량'],
    contractSale:['판매 구분','생산자','구매자','판매 박스·낱속','총 판매 속수','판매금액','수수료','의뢰인 정산금액','판매대금 입금·송금'],
    contractReturn:['위탁 상차번호','반품 수량','비고'],
    contractStockAdjustment:['조정 대상','구분','수량','사유'],
    contractFee:['생산의뢰인','정산 구분','판매번호','정산 방식','정산 수량','속당 가공료','가공료',
      ...(showFactoryCommission?['공장 위탁수수료','정산 합계']:[]),'입금','판매대금 차감','미수','계산서 발행'],
    contractReceipt:['정산번호','입금방법','입금자','입금금액'],
    contractInvoice:['정산번호','공급받는 자','발행금액','승인번호'],
    contractTradeInvoice:['판매번호','계산서 구분','거래처','발행금액','승인번호']
  };
  const headers=['자료',type==='contractDispatch'?'상차일·시각':type==='contractReceipt'?'입금일·시각':'일자',...(type==='contractOrder'?[]:['임가공 의뢰번호']),...columns[type],'관리'];
  const cells=row=>{
    const a=contractCalc(row), order=contractOrderOf(row);
    const values={
      contractOrder:()=>[esc(row.client),esc(row.product),
        [row.rawWeight&&fmt(Number(row.rawWeight))+'kg',
          row.rawNets&&fmt(Number(row.rawNets))+(row.rawUnit||'망')].filter(Boolean).join(' · ')||'—',
        row.rate===undefined?'미지정':won(row.rate),qty(a.quantity),won(a.balance)],
      contractProduct:()=>[esc(order?.product),esc(row.status),qty(a.quantity),qty(a.stock)],
      contractDispatch:()=>[esc(contractDispatchKind(row)),esc(row.purpose),row.purpose==='의뢰인 인도'?'—':esc(row.destination),
        packedBoxQuantity(a.quantity,row.units),qty(a.quantity),contractConsigned(row)?qty(a.stock):'—'],
      contractSale:()=>[esc(a.saleKind)+(row.productionStatusAtSale?'<br><small>'+
        (row.productionStatusAtSale==='생산중'?'생산중 판매':'생산완료 후 판매')+'</small>':''),esc(order?.client||'—'),esc(row.buyer||'—'),
        packedBoxQuantity(row.quantity,row.packageUnits||V.records.get(row.contractProduct||row.contractDispatch)?.units||0),qty(row.quantity),
        a.ratePending?status('미수 · 단가 미정'):won(a.gross),a.commission==null?'—':won(a.commission),a.net==null?'—':won(a.net),
        [row.proceedsRecipient?esc(row.proceedsRecipient+' 입금'):'',row.proceedsAmount?esc(row.proceedsDate+' · '+won(row.proceedsAmount)+' · '+row.proceedsMethod):'',
          a.remittanceDue==null?'':'송금 대상 '+won(a.remittanceDue)].filter(Boolean).join('<br>')||'—'],
      contractStockAdjustment:()=>[esc(rlabel(V.records.get(row.contractProduct||row.contractDispatch))),esc(row.kind),qty(row.quantity),esc(row.memo)],
      contractReturn:()=>[esc(rlabel(V.records.get(row.contractDispatch))),qty(row.quantity),esc(row.memo||'—')],
      contractFee:()=>[esc(order?.client||'—'),
        esc(row.settlementKind||'미지정'),row.settledSale?action('view',row.settledSale,rlabel(V.records.get(row.settledSale))):'—',
        esc(contractFeeRoutingLabel(row)),qty(row.quantity),won(row.rate),won(a.processingFee),
        ...(showFactoryCommission?[row.factoryCommission>0?won(row.factoryCommission):'—',won(a.gross)]:[]),
        won(a.received),won(a.offset),won(a.balance),won(a.invoiced)],
      contractReceipt:()=>[esc(rlabel(V.records.get(row.contractFee))),esc(row.method),esc(row.payer||'—'),won(row.amount)],
      contractInvoice:()=>[esc(rlabel(V.records.get(row.contractFee))),esc(row.recipient),won(row.amount),esc(row.approval||'—')],
      contractTradeInvoice:()=>[esc(rlabel(V.records.get(row.contractSale))),esc(row.kind),esc(row.party),won(row.amount),esc(row.approval||'—')]
    }[type]();
    return [action('view',row.id,rlabel(row)),esc(displayDateTime(row.date,['contractDispatch','contractReceipt'].includes(type)?row.time:undefined)),...(type==='contractOrder'?[]:[esc(contractOrderLabel(row))]),
      ...values,action('edit',row.id,'수정')+(type==='contractDispatch'?action('print-contract-load',row.id,'PDF'):'')];
  };
  return ['contractDispatch','contractProduct'].includes(type)?datedPurchaseTable(rows,headers,cells,undefined,true):table(headers,rows.map(cells),true);
}
function contractStockPanel(){
  const locations=[
    ...list('contractProduct').filter(row=>contractTypesForRecord(row,'contractProduct')&&contractCalc(row).stock)
      .map(row=>[row,'공장창고']),
    ...list('contractDispatch').filter(row=>contractTypesForRecord(row,'contractDispatch')&&contractCalc(row).stock)
      .map(row=>[row,row.destination+(row.purpose==='샘플'?' · 샘플':'')])
  ];
  const stockTable=rows=>rows.length?table(['임가공 의뢰번호','생산·상차번호','보관 위치','박스·낱속','재고'],rows.map(([row,location])=>
    [esc(contractOrderLabel(row)),action('view',row.id,rlabel(row)),esc(location),
      packedBoxQuantity(contractCalc(row).stock,row.units),qty(contractCalc(row).stock)])):empty('남아 있는 재고가 없습니다.');
  return contractPanel('공장창고 재고',stockTable(locations.filter(([row])=>row.type==='contractProduct')))+
    contractPanel('위탁처·샘플 재고',stockTable(locations.filter(([row])=>row.type==='contractDispatch')))+
    contractPanel('위탁처 반품',contractRowsTable('contractReturn'),contractNew('contractReturn','+ 반품 등록'))+
    contractPanel('임가공 재고 조정',contractRowsTable('contractStockAdjustment'),contractNew('contractStockAdjustment','+ 재고 조정'));
}
function contractProceedsPanel(){
  const sales=contractRows('contractSale');
  const factory=sales.filter(row=>row.proceedsRecipient==='공장');
  const completed=row=>!contractCalc(row).ratePending&&(row.proceedsAmount||0)===contractCalc(row).proceedsExpected;
  const renderRows=rows=>table(['판매번호','판매 구분','판매일','생산자','판매 속수','입금처','받을 금액','입금일·시각','입금 합계','입금방법','미수 잔액','관리'],
    rows.map(row=>{
      const a=contractCalc(row), isFactory=row.proceedsRecipient==='공장', amount=row.proceedsAmount||0;
      return [action('view',row.id,row.code),esc(a.saleKind),esc(row.date),esc(contractOrderOf(row)?.client||'—'),qty(row.quantity),esc(row.proceedsRecipient||'미지정'),
        a.ratePending?status('단가 미정'):won(a.proceedsExpected),esc(displayDateTime(row.proceedsDate,row.proceedsTime)),isFactory?won(amount):'—',
        esc(row.proceedsMethod||'—'),isFactory&&!a.ratePending?won(a.proceedsExpected-amount):'—',
        isFactory&&!a.ratePending&&a.gross>0?(amount<a.proceedsExpected?action('contract-cash-add',row.id+'|deposit','+ 건별 입금','primary'):'')+action('contract-proceeds',row.id,amount?'입금 수정':'입금 기준 설정'):
          action('edit',row.id,a.ratePending?'단가 입력':'판매 수정')];
    }),true);
  const unassigned=sales.filter(row=>!row.proceedsRecipient);
  return contractPanel('공장 직판매·위탁판매 대금',
    '<p class="inline-note">공장으로 받은 판매대금과 임가공료 입금은 별도로 기록합니다.</p>'+
    saleCompletionGroups('contract-proceeds',factory,completed,renderRows,['미입금·잔금 있음','입금 완료'],'판매대금 입금 상태')+
    (unassigned.length?'<section class="record-group"><h3>입금처 미지정</h3>'+renderRows(unassigned)+'</section>':''));
}
function contractFeeRoutingLabel(row){
  if(row.settlementKind==='의뢰인 인도') return '인도 수량 기준 · 수수료만 정산';
  const sale=V.records.get(row.settledSale);
  if(sale?.proceedsRecipient==='의뢰인') return '의뢰인 직접 입금 · 수수료만 정산';
  return sale?.proceedsSettlement||'—';
}
function contractRemittancePanel(){
  const sales=contractRows('contractSale');
  const rows=sales.filter(row=>row.proceedsRecipient==='공장'&&row.proceedsAmount>0);
  const renderRows=entries=>table(['판매번호','판매 구분','의뢰인','입금일','입금 합계','의뢰인 송금 방식','임가공료 차감액','송금 대상액','실제 송금','송금 잔액','관리'],
    entries.map(row=>{
      const a=contractCalc(row);
      return [action('view',row.id,row.code),esc(a.saleKind),esc(contractOrderOf(row)?.client),esc(row.proceedsDate),won(row.proceedsAmount),
        esc(row.proceedsSettlement||'미지정'),won(row.feeOffset),a.remittanceDue==null?'—':won(a.remittanceDue),
        row.remittanceAmount?esc(row.remittanceDate+' · '+won(row.remittanceAmount)):'—',
        a.remittanceBalance==null?'—':won(a.remittanceBalance),
        (a.remittanceBalance>0?action('contract-cash-add',row.id+'|remittance','+ 건별 송금','primary'):'')+action('contract-remittance',row.id,a.remittanceDue==null?'송금 방식 등록':'송금 정산 수정')];
    }),true);
  return contractPanel('의뢰인 송금 정산',
    '<p class="inline-note">입금관리에서 기록한 판매대금의 송금 방식과 가공료 차감액을 정합니다.</p>'+
    saleCompletionGroups('contract-remittance',rows,row=>contractCalc(row).remittanceBalance===0,renderRows,
      ['송금 미완료','송금 완료'],'의뢰인 송금 상태'));
}
function contractTradeInvoicePanel(){
  const sales=contractRows('contractSale').filter(row=>contractCalc(row).tradeInvoiceRequired);
  const kinds=[['의뢰인 매입','매입계산서 수취','tradePurchaseCount'],['위탁거래 매출','매출계산서 등록','tradeSalesCount']];
  const worklist=sales.length?table(['판매번호','의뢰인','의뢰인 매입 세금계산서','위탁거래 매출 세금계산서'],sales.map(row=>[
    action('view',row.id,row.code),esc(contractOrderOf(row)?.client),
    ...kinds.map(([kind,label,key])=>status(contractCalc(row)[key]?fmt(contractCalc(row)[key])+'건 기록':'미등록')+
      action('contract-trade-invoice',row.id+'|'+kind,label))
  ])):empty('공장 전액 입금 후 의뢰인 전액 송금 방식인 위탁판매가 없습니다.');
  return contractPanel('위탁거래 세금계산서',worklist+contractRowsTable('contractTradeInvoice'));
}
function contractFeeTargets(){
  const sales=contractRows('contractSale').map(row=>{
    const a=contractCalc(row);
    return {row,order:contractOrderOf(row),kind:row.kind==='공장 직판매'?'공장 직판매':'위탁판매',
      remaining:row.quantity-(a.settledFeeQuantity||0),date:row.date};
  });
  const handovers=new Map();
  for(const row of contractRows('contractDispatch')){
    if(row.purpose!=='의뢰인 인도') continue;
    const order=contractOrderOf(row);
    if(order&&!handovers.has(order.id)) handovers.set(order.id,{row,order,kind:'의뢰인 인도',date:row.date});
  }
  for(const target of handovers.values()){
    const fees=list('contractFee').filter(row=>row.contractOrder===target.order.id&&row.settlementKind==='의뢰인 인도');
    target.remaining=BigInt(contractCalc(target.order).handed)-sum(fees,'quantity');
  }
  return [...sales,...handovers.values()].filter(target=>target.remaining>0)
    .sort((a,b)=>b.date.localeCompare(a.date)||(a.row.code||'').localeCompare(b.row.code||'','ko',{numeric:true}));
}
function contractFeeGroups(entries,orderOf,render){
  const groups=new Map();
  for(const entry of entries){
    const order=orderOf(entry);
    const key=order?.id||'unlinked';
    if(!groups.has(key)) groups.set(key,{label:[order?.code||'미연결',order?.client].filter(Boolean).join(' · '),items:[]});
    groups.get(key).items.push(entry);
  }
  return [...groups.values()].map(({label,items})=>'<section class="record-group"><h3>'+esc(label)+
    ' <span>'+fmt(items.length)+'건</span></h3>'+render(items)+'</section>').join('');
}
function contractFeeOverview(){
  const orders=list('contractOrder').filter(contractMatchesOrder).sort((a,b)=>b.code.localeCompare(a.code,'ko',{numeric:true}));
  const byOrder=new Map(orders.map(order=>[order.id,[]]));
  for(const sale of list('contractSale')){
    if(sale.proceedsRecipient!=='공장'||!sale.proceedsAmount) continue;
    byOrder.get(contractCalc(sale).contractOrderId)?.push(sale);
  }
  const lines=items=>items.map(([label,value])=>'<div class="contract-fee-summary-line"><span>'+esc(label)+
    '</span> <strong>'+esc(value)+'</strong></div>').join('');
  const rows=orders.map(order=>{
    const a=contractCalc(order);
    const remaining=BigInt(a.quantity)-BigInt(a.settledQuantity);
    const estimate=remaining===0n?won(0):order.rate===undefined?'단가 미지정':won(remaining*BigInt(order.rate));
    const sales=byOrder.get(order.id);
    const remittances=sales.map(contractCalc);
    const pending=sales.filter(sale=>contractCalc(sale).remittanceDue==null);
    return [
      action('view',order.id,order.code)+'<br>'+esc(order.client),
      lines([['총 생산',qty(a.quantity)],['정산 등록',qty(a.settledQuantity)],['미정산',qty(remaining)]]),
      lines([['미정산 예상액',estimate],['정산 등록액',won(a.feeTotal)],['수령·상계',won(BigInt(a.received)+BigInt(a.offset||0))],
        ['받을 가공료',won(a.balance)]]),
      lines([['송금 대상액',won(sum(remittances,'remittanceDue'))],['실제 송금액',won(sum(sales,'remittanceAmount'))],
        ['남은 송금액',won(sum(remittances,'remittanceBalance'))],
        ...(pending.length?[['송금액 미확정',fmt(pending.length)+'건 · 공장 입금 '+won(sum(pending,'proceedsAmount'))]]:[])])
    ];
  });
  return contractPanel('의뢰번호별 정산 현황',
    '<p class="inline-note">의뢰별 누계입니다. 기간 조건은 아래 상세 목록에 적용됩니다. 미정산 예상액은 등록된 속당 단가 기준입니다.</p>'+
    (rows.length?table(['임가공 의뢰번호·의뢰인','생산·정산 수량','가공료','의뢰인 송금'],rows):
      empty('조회 조건에 맞는 임가공 의뢰가 없습니다.')));
}
function contractFeeWorkspace(){
  const fees=contractRows('contractFee');
  const targets=contractFeeTargets();
  const tabs=[['pending','정산 대상 '+fmt(targets.length)+'건'],['history','정산 내역 '+fmt(fees.length)+'건'],['documents','송금·계산서']];
  const navigation=contractFeeOverview()+'<div class="tab-groups" role="group" aria-label="임가공료 정산 화면">'+tabs.map(([key,label])=>
    '<button type="button" class="tab-group" aria-pressed="'+(key===contractFeeView)+
    '" data-action="contract-fee-view" data-value="'+key+'">'+label+'</button>').join('')+'</div>';
  if(contractFeeView==='history'){
    const amounts=fees.map(contractCalc);
    return navigation+'<div class="metrics">'+metric('가공료 정산 합계',won(sum(amounts,'gross')))+
      metric('실제 입금',won(sum(amounts,'received')),'판매대금 상계 '+won(sum(amounts,'offset')))+
      metric('가공료 미수',won(sum(amounts,'balance')))+'</div>'+contractPanel('등록한 정산',
        fees.length?contractFeeGroups(fees,contractOrderOf,entries=>contractRowsTable('contractFee',entries)):
          empty('등록한 정산이 없습니다.'));
  }
  if(contractFeeView==='documents') return navigation+contractRemittancePanel()+contractTradeInvoicePanel()+
    contractPanel('임가공료 계산서',contractRowsTable('contractInvoice'),contractNew('contractInvoice','+ 계산서 등록'))+contractExpensesNote();
  const renderTargets=entries=>table(['정산 대상','임가공 의뢰번호','생산의뢰인','입금처','미정산 수량·단가',''],entries.map(({row,order,kind,remaining})=>[
    esc(kind)+' '+action('view',row.id,row.code)+'<br><small>'+esc(row.date)+'</small>',
    esc(order?.code||'—'),esc(order?.client||'—'),
    esc(kind==='의뢰인 인도'?'—':row.proceedsRecipient||'미지정'),
    qty(remaining)+'<br><small>'+(order?.rate===undefined?'단가 미지정':won(order.rate)+'/속')+'</small>',
    action(kind==='의뢰인 인도'?'contract-fee-for-handover':'contract-fee-for-sale',row.id,'정산하기','primary')
  ]));
  const list=targets.length?contractFeeGroups(targets,target=>target.order,renderTargets):empty('현재 조회 조건에 맞는 미정산 대상이 없습니다.');
  return navigation+'<section class="panel">'+list+'</section>';
}
function contractExpensesNote(){
  return '<p class="inline-note">공장 공동 경비는 <a href="#operatingExpenses">소모품비·경비</a>에서 관리합니다.</p>';
}
function contractDataPanel(){
  const rows=V.state.records.filter(row=>contractCalc(row).contractOrderId&&
    contractMatchesOrder(row)&&
    (!contractFrom||contractRecordDate(row)>=contractFrom)&&(!contractTo||contractRecordDate(row)<=contractTo))
    .sort((a,b)=>contractRecordDate(b).localeCompare(contractRecordDate(a))||a.revision-b.revision);
  const buttons=exportButtons('contract-data',{scope:'contract'},()=>rows)+
    (contractOrderFilter?action('print-contract-order',contractOrderFilter,'의뢰별 PDF'):'');
  return contractPanel('연결 자료',rows.length?table(['일자','임가공 의뢰번호','구분','자료','내역'],rows.map(row=>[
    esc(contractRecordDate(row)||'—'),esc(contractOrderLabel(row)),esc(schema[row.type].label),action('view',row.id,rlabel(row)),summary(row)
  ])):empty('조회 조건에 맞는 임가공 자료가 없습니다.'),buttons);
}
function contractResults(){
  if(contractFrom&&contractTo&&contractFrom>contractTo) return empty('종료일은 시작일과 같거나 이후여야 합니다.');
  if(V.tab==='contractStock') return contractStockPanel();
  if(V.tab==='contractData') return contractDataPanel();
  if(V.tab==='contractProduct'){
    const rows=contractRows(V.tab);
    return contractPanel('생산 내역',contractSummary(V.tab,rows)+saleCompletionGroups('contract-production',rows,row=>row.status==='생산완료',
      entries=>contractRowsTable(V.tab,entries),['생산중','생산완료'],'생산 상태'),contractNew(V.tab,'+ 생산 등록'));
  }
  if(V.tab==='contractFee') return contractFeeWorkspace();
  if(V.tab==='contractReceipt'){
    const fees=contractRows('contractFee');
    const worklist=rows=>rows.length?table(['임가공 의뢰번호','정산번호','정산 구분','상태','입금액','판매대금 차감','미수금','관리'],rows.map(row=>{
      const a=contractCalc(row);
      return [esc(contractOrderLabel(row)),action('view',row.id,rlabel(row)),esc(row.settlementKind||'미지정'),status(a.status),won(a.received),won(a.offset),won(a.balance),
        a.balance?action('related','contractReceipt|contractFee|'+row.id,'+ 입금 등록'):'—'];
    })):empty('조회 조건에 맞는 내역이 없습니다.');
    return contractProceedsPanel()+
    contractPanel('미입금·잔금 있음',worklist(fees.filter(row=>contractCalc(row).balance>0)),
      action('contract-bundle','receipt','묶음 입금'))+
    contractPanel('입금·정산 완료',worklist(fees.filter(row=>contractCalc(row).balance===0)))+
    contractPanel('임가공료 입금 내역',contractRowsTable(V.tab));
  }
  if(V.tab==='contractSale'){
    const rows=contractRows(V.tab);
    const direct=rows.filter(row=>row.kind==='공장 직판매');
    const consigned=rows.filter(row=>row.kind!=='공장 직판매');
    const group=(key,label,entries)=>'<section class="record-group"><h3>'+label+' <span>'+fmt(entries.length)+'건</span></h3>'+
      saleCompletionGroups(key,entries,row=>row.rate!==undefined,items=>contractRowsTable(V.tab,items),['단가 미정','단가 확정'],'판매단가 상태')+'</section>';
    return contractPanel('판매관리',
      contractSummary(V.tab,rows)+'<p class="inline-note">단가가 확정되면 완료로 표시합니다. 위탁판매에는 샘플 판매를 포함합니다.</p>'+
      group('contract-factory','공장 직판매',direct)+group('contract','위탁판매',consigned),
      action('contract-bundle','sale','묶음 판매'));
  }
  const bundle=V.tab==='contractDispatch'?action('contract-bundle','dispatch','묶음 화물상차'):'';
  return contractPanel(contractNavigation.find(([key])=>key===V.tab)?.[1]||schema[V.tab].label,
    contractSummary(V.tab,contractRows(V.tab))+contractRowsTable(V.tab),bundle+(pagePrimaryAction('contractProduction',V.tab)?'':contractNew(V.tab)));
}
// Dashboard: 의뢰 → 생산 → 재고 → 판매 → 가공료 입금 in order, the work waiting with its amount, then the
// state of 상차·판매 and the latest 의뢰 — the same layout as the 매입생산 dashboard.
function contractDashboard(){
  const orders=[...list('contractOrder')].sort((a,b)=>b.date.localeCompare(a.date)||b.code.localeCompare(a.code));
  const totals=orders.map(contractCalc);
  const products=list('contractProduct');
  const sales=list('contractSale').filter(row=>row.kind==='공장 직판매'||contractConsigned(V.records.get(row.contractDispatch)));
  const factory=sales.filter(row=>row.kind==='공장 직판매');
  const pending=sales.filter(row=>contractCalc(row).ratePending);
  const calcTotal=(rows,key)=>rows.reduce((n,row)=>n+BigInt(contractCalc(row)[key]||0),0n);
  const unpaidOrders=orders.filter(row=>contractCalc(row).balance>0);
  const waitingLoads=products.filter(row=>contractCalc(row).stock>0);
  const unpaidProceeds=factory.filter(row=>{const a=contractCalc(row);return !a.ratePending&&a.gross>0&&(row.proceedsAmount||0)<a.proceedsExpected;});
  const owedRemittance=sales.filter(row=>contractCalc(row).remittanceBalance>0);
  const targets=contractFeeTargets();
  const producing=products.filter(row=>row.status!=='생산완료').length;
  const balance=sum(totals,'balance'), salesTotal=calcTotal(sales,'gross');
  const href=tab=>'#contractProduction?tab='+tab;
  // [tab, label, count, amount, button caption, money owed?]
  const tasks=[
    ['contractReceipt','임가공료 미수',unpaidOrders.length,won(calcTotal(unpaidOrders,'balance')),'입금 등록',true],
    ['contractReceipt','판매대금 미입금',unpaidProceeds.length,
      won(unpaidProceeds.reduce((n,row)=>n+BigInt(contractCalc(row).proceedsExpected||0)-BigInt(row.proceedsAmount||0),0n)),'입금 등록',true],
    ['contractFee','의뢰인 송금 남음',owedRemittance.length,won(calcTotal(owedRemittance,'remittanceBalance')),'송금 등록',true],
    ['contractFee','임가공료 미정산',targets.length,qty(targets.reduce((n,target)=>n+BigInt(target.remaining||0),0n)),'정산하기'],
    ['contractDispatch','상차 대기',waitingLoads.length,qty(calcTotal(waitingLoads,'stock')),'상차 등록'],
    ['contractSale','단가 미정 판매',pending.length,qty(sum(pending,'quantity')),'단가 입력']
  ];
  const todo=tasks.filter(([,,count])=>count>0), idle=tasks.filter(([,,count])=>!count);
  const stage=(tab,step,label,value,note,alert=false)=>'<a class="flow-stage'+(alert?' is-alert':'')+'" href="'+href(tab)+'">'+
    '<small>'+step+' '+label+'</small><strong>'+esc(value)+'</strong><span>'+esc(note)+'</span></a>';
  const flow='<nav class="flow-strip" aria-label="임가공 업무 흐름">'+[
    stage('contractOrder','①','임가공 의뢰',fmt(orders.length)+'건','의뢰인 '+fmt(new Set(orders.map(row=>row.client)).size)+'명'),
    stage('contractProduct','②','생산',qty(sum(totals,'quantity')),producing?'생산중 '+fmt(producing)+'건':'생산중 없음'),
    stage('contractStock','③','재고',qty(sum(totals,'warehouse')),'위탁처 '+qty(sum(totals,'consignment'))),
    stage('contractSale','④','판매',won(salesTotal),'의뢰인 정산 '+won(calcTotal(sales,'net'))+(pending.length?' · 단가 미정 '+fmt(pending.length)+'건':'')),
    stage('contractReceipt','⑤','임가공료 입금',balance>0n?'미수 '+won(balance):'미수 없음',
      '정산 '+won(sum(totals,'feeTotal'))+' · 입금 '+won(sum(totals,'received')),balance>0n)
  ].join('')+'</nav>';
  const todoPanel='<section class="panel todo-panel"><div class="section-head"><h2>처리할 업무'+
    (todo.length?' <span class="task-total">'+fmt(todo.reduce((n,[,,count])=>n+count,0))+'건</span>':'')+'</h2></div>'+
    (todo.length?'<ul class="todo-list">'+todo.map(([tab,label,count,amount,go,owed])=>
      '<li><a href="'+href(tab)+'"><span class="todo-count'+(owed?' is-bad':'')+'">'+fmt(count)+'</span>'+
      '<span class="todo-label">'+esc(label)+'<small>'+esc(amount)+'</small></span><span class="todo-go">'+esc(go)+' →</span></a></li>').join('')+'</ul>':
      '<p class="inline-note">지금 처리할 업무가 없습니다.</p>')+
    (idle.length?'<p class="todo-idle">처리할 것 없음: '+idle.map(([tab,label])=>'<a href="'+href(tab)+'">'+esc(label)+'</a>').join(' · ')+'</p>':'')+
    '</section>';
  const flowPanel='<section class="panel"><div class="section-head"><h2>상차·판매 현황</h2><a href="'+href('contractSale')+'">판매 보기</a></div>'+[
      ['의뢰인 인도',qty(sum(totals,'handed'))],
      ['공장 직판매',qty(sum(factory,'quantity'))],
      ['위탁·샘플 판매',qty(sum(sales,'quantity')-sum(factory,'quantity'))],
      ['임가공료 정산 수량',qty(sum(totals,'settledQuantity'))],
      ['의뢰인 판매 정산금액',won(calcTotal(sales,'net'))]
    ].map(([label,value])=>'<div class="summary-item"><span>'+esc(label)+'</span><strong>'+esc(value)+'</strong></div>').join('')+'</section>';
  const recent='<section class="panel"><div class="section-head"><h2>최근 임가공 의뢰</h2><a href="'+href('contractOrder')+'">의뢰 내역 보기</a></div>'+
    (orders.length?table(['의뢰번호','의뢰일','생산자','품목','총생산량','공장창고 재고','임가공료 미수'],orders.slice(0,6).map(row=>{
      const a=contractCalc(row), owed=BigInt(a.balance||0);
      return [action('view',row.id,row.code),esc(row.date),esc(row.client),esc(row.product),qty(a.quantity),qty(a.warehouse||0),
        owed>0n?'<strong class="negative">'+won(owed)+'</strong>':won(0)];
    })):empty('등록된 임가공 의뢰가 없습니다.'))+'</section>';
  return flow+'<div class="split">'+todoPanel+flowPanel+'</div>'+recent;
}
function contractWorkspace(){
  if(V.tab==='contractDashboard') return contractDashboard();
  if(contractOrderFilter&&!V.records.has(contractOrderFilter)) contractOrderFilter='';
  const options=list('contractOrder').sort((a,b)=>b.code.localeCompare(a.code)).map(row=>
    '<option value="'+esc(row.id)+'"'+(row.id===contractOrderFilter?' selected':'')+'>'+
      esc(row.code+' · '+row.client+' · '+row.product)+'</option>').join('');
  const active=Boolean(contractNameQuery||contractOrderFilter||contractFrom||contractTo);
  return '<div class="period-bar"><div class="period-chips" id="contract-period-chips" role="group" aria-label="조회 기간">'+contractPeriodChips()+'</div>'+
    '<button type="button" class="secondary filter-toggle" data-action="toggle-filters" aria-controls="lookup-controls" aria-expanded="'+active+'">'+
    '검색 조건'+(active?' · 적용 중':'')+'</button>'+
    '<section id="lookup-controls" class="controls lookup-controls'+(active?' show':'')+'" aria-label="임가공 조회 조건"><div class="lookup-fields">'+
    '<label class="lookup-search">생산자·의뢰인 검색<input id="contract-name-query" type="search" placeholder="이름 검색" value="'+esc(contractNameQuery)+'"></label>'+
    '<label>임가공 의뢰<select id="contract-order-filter"><option value="">전체 의뢰</option>'+options+'</select></label>'+
    '<label>시작일<input id="contract-from" type="date" value="'+esc(contractFrom)+'"></label>'+
    '<label>종료일<input id="contract-to" type="date" value="'+esc(contractTo)+'"></label></div></section></div>'+
    '<div id="contract-results">'+contractResults()+'</div>';
}
// Same period chips as the 매입생산 lists; a range typed into the date fields shows beside them.
function contractPeriodChips(){
  const options=periodOptions();
  return options.map(([label,start,end])=>'<button type="button" class="period-chip" data-action="set-contract-period" data-value="'+start+'|'+end+
    '" aria-pressed="'+(contractFrom===start&&contractTo===end)+'">'+label+'</button>').join('')+
    ((contractFrom||contractTo)&&!options.some(([,start,end])=>contractFrom===start&&contractTo===end)?
      '<span class="period-custom">'+esc((contractFrom||'처음')+' ~ '+(contractTo||'오늘 이후'))+'</span>':'');
}
// Summary strip over a list, as on the 매입생산 lists: row count and the quantity or money that matters.
function contractSummary(type,rows){
  if(!rows.length) return '';
  const total=key=>rows.reduce((n,row)=>n+BigInt(contractCalc(row)[key]||0),0n);
  const cell=(label,value,tone='')=>'<div class="list-summary-item'+(tone?' '+tone:'')+'"><small>'+esc(label)+'</small><strong>'+esc(value)+'</strong></div>';
  const owed=(label,value)=>cell(label,won(value),value>0n?'is-bad':'');
  const cells={
    contractOrder:()=>[cell('임가공 의뢰',fmt(rows.length)+'건'),cell('생산량',qty(total('quantity'))),cell('공장창고 재고',qty(total('warehouse'))),owed('임가공료 미수',total('balance'))],
    contractProduct:()=>[cell('생산',fmt(rows.length)+'건'),cell('생산량',qty(total('quantity'))),cell('공장창고 잔량',qty(total('stock')))],
    contractDispatch:()=>[cell('상차',fmt(rows.length)+'건'),cell('상차 수량',qty(total('quantity'))),cell('위탁·샘플 잔량',qty(total('stock')))],
    contractSale:()=>{const pending=rows.filter(row=>contractCalc(row).ratePending);
      return [cell('판매',fmt(rows.length)+'건'),cell('판매금액',won(total('gross'))),cell('의뢰인 정산금액',won(total('net'))),
        cell('단가 미정',fmt(pending.length)+'건',pending.length?'is-warn':'')];}
  }[type];
  return cells?'<div class="list-summary">'+cells().join('')+'</div>':'';
}
function printContractOrder(order){
  const a=contractCalc(order);
  const related=V.state.records.filter(row=>row.id!==order.id&&contractCalc(row).contractOrderId===order.id)
    .sort((x,y)=>contractRecordDate(x).localeCompare(contractRecordDate(y)));
  printDocument('<article class="load-print-sheet work-pay-print"><header><p>'+(companyName()?esc(companyName())+' · ':'')+esc(order.code)+
    '</p><h1>임가공 의뢰 내역</h1></header>'+
    '<p>'+esc(order.date+' · '+order.client+' · '+order.product)+'</p>'+
    '<p>생산 '+qty(a.quantity)+' · 공장창고 재고 '+qty(a.warehouse)+' · 위탁 재고 '+qty(a.consignment)+'</p>'+
    '<p>임가공료 '+won(a.feeTotal)+' · 입금 '+won(a.received)+' · 미수 '+won(a.balance)+'</p>'+
    (related.length?table(['일자','구분','관리번호','내역'],related.map(row=>[
      esc(contractRecordDate(row)),esc(schema[row.type].label),esc(row.code||'—'),summary(row)
    ])):empty('연결된 내역이 없습니다.'))+'</article>','임가공 의뢰 내역 '+order.code);
}
function printContractLoad(dispatch){
  const rows=dispatch.contractGroup?list('contractDispatch').filter(row=>row.contractGroup===dispatch.contractGroup):[dispatch];
  const title=rows.length>1?'임가공 묶음 화물상차':'임가공 상차 내역';
  const details=table(['상차번호','상차일·시각','임가공 의뢰번호','상차 구분','전달처','박스·낱속','총 속수'],rows.map(row=>[
    esc(row.code),esc(displayDateTime(row.date,row.time)),esc(contractOrderLabel(row)),esc(contractDispatchKind(row)),
    esc(row.purpose==='의뢰인 인도'?'의뢰인 인도':row.destination),packedBoxQuantity(contractCalc(row).quantity,row.units),
    qty(contractCalc(row).quantity)
  ]));
  printDocument('<article class="load-print-sheet work-pay-print"><header><p>'+(companyName()?esc(companyName())+' · ':'')+esc(dispatch.code)+
    '</p><h1>'+title+'</h1></header>'+(dispatch.vehicle&&dispatch.purpose!=='의뢰인 인도'?'<p>차량번호 '+esc(dispatch.vehicle)+'</p>':'')+
    details+'<p>상차 합계 '+qty(sum(rows.map(contractCalc),'quantity'))+'</p>'+loadPrintSignatures()+'</article>',title+' '+dispatch.code);
}
return {contractPeriodChips,contractNavigation,contractCalc,contractOrderOf,contractOrderLabel,contractRecordDate,contractTypesForRecord,contractNew,contractWorkspace,contractFeeTargets,contractFeeWorkspace,contractResults,printContractOrder,printContractLoad,vars:{get contractOrderFilter(){return contractOrderFilter;},set contractOrderFilter(value){contractOrderFilter=value;},get contractNameQuery(){return contractNameQuery;},set contractNameQuery(value){contractNameQuery=value;},get contractFrom(){return contractFrom;},set contractFrom(value){contractFrom=value;},get contractTo(){return contractTo;},set contractTo(value){contractTo=value;},get contractFeeView(){return contractFeeView;},set contractFeeView(value){contractFeeView=value;}}};
}
