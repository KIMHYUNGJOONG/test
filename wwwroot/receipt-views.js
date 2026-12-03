// 입금관리 화면: 판매 구분별 입금 대상·완료·이력 목록과 입금 상태 표시.
// Moved from app.js unchanged. app.js variables are read and written through V; app.js helpers arrive as deps.
import {group,fmt,qty,sum,table,action,esc,won,status,empty} from './ui-common.js';


export function createReceiptViews({V,saleProducerGroup,parent,list,matches,statusGroupButtons,recordTable}){
function receiptProducer(sale){
  const group=saleProducerGroup(sale);
  if(!group) return '미등록';
  if(!group.key.startsWith('mixed:')) return group.label;
  const batchId=parent(sale)?.id;
  const names=[...new Set(list('kelp').filter(r=>r.batch===batchId).map(r=>r.producer).filter(Boolean))];
  return '혼합 생산'+(names.length?' · '+names.join(', '):'');
}
function purchaseLoadProductionLabel(production,includePurchase=true){
  return [production.code,includePurchase?parent(production)?.code:null,receiptProducer(production)]
    .filter(Boolean).join(' · ');
}
function receiptLoadDate(sale){
  return V.records.get(sale.load)?.date||'—';
}
function receiptPackaging(sales){
  let boxes=0n, loose=0n;
  for(const sale of sales){
    const source=V.records.get(sale.load||sale.production);
    const size=BigInt(sale.packageUnits??source?.units??0);
    const quantity=BigInt(sale.quantity);
    if(size){boxes+=quantity/size;loose+=quantity%size;}
    else loose+=quantity;
  }
  return fmt(boxes)+'박스'+(loose?' '+qty(loose):'');
}
function receiptCompletionStatus(amounts){
  if(amounts.some(a=>a.ratePending)) return '미수 · 단가 미정';
  if(sum(amounts,'balance')>0n) return '미수 있음';
  if(sum(amounts,'settlementAmount')===0n) return '입금 대상 없음';
  if(sum(amounts,'saleOffset')===0n) return '통장 입금 완료';
  return sum(amounts,'cashReceived')>0n?'판매대금 정산 완료 · 입금+상계':'판매대금 정산 완료 · 상계';
}
const purchaseSaleKinds=['공장 직판매','위탁판매'];
function receiptBySaleKind(view){
  const history=view==='receiptHistory', completed=view==='receiptCompleted';
  const rows=list(history?'receipt':'sale').filter(r=>matches(r));
  const groups=purchaseSaleKinds.map((kind,index)=>({
    key:String(index), label:kind, entries:rows.filter(row=>history?V.records.get(row.sale)?.kind===kind:
      row.kind===kind&&(V.state.calc[row.id]?.balance===0)===completed)
  }));
  return statusGroupButtons('purchase-'+view,groups,entries=>{
    if(history){
      const ids=new Set(entries.map(row=>row.id));
      return '<section class="panel"><h2>판매대금 입금내역</h2>'+recordTable('receipt',row=>ids.has(row.id))+'</section>';
    }
    return receiptWorklist(completed,entries[0].kind);
  },'판매 구분');
}
function receiptWorklist(completed,kind){
  const sales=list('sale').filter(r=>r.kind===kind&&matches(r));
  const rows=sales.filter(r=>(V.state.calc[r.id]?.balance===0)===completed)
    .sort((a,b)=>b.date.localeCompare(a.date)||b.code.localeCompare(a.code,'ko',{numeric:true}));
  const totalsByBatch=new Map();
  for(const sale of sales){
    const purchase=parent(sale);
    if(!purchase) continue;
    if(!totalsByBatch.has(purchase.id)) totalsByBatch.set(purchase.id,[]);
    totalsByBatch.get(purchase.id).push(V.state.calc[sale.id]);
  }
  const batchTotals=[...totalsByBatch].filter(([,amounts])=>(!amounts.some(a=>a.ratePending)&&sum(amounts,'balance')===0n)===completed)
    .sort(([a],[b])=>V.records.get(b).code.localeCompare(V.records.get(a).code,'ko',{numeric:true}));
  const groups=new Map();
  for(const r of rows){
    if(!r.saleGroup) continue;
    if(!groups.has(r.saleGroup)) groups.set(r.saleGroup,[]);
    groups.get(r.saleGroup).push(r);
  }
  const grouped=[...groups].filter(([,sales])=>sales.length>1);
  const factoryPending=!completed&&kind==='공장 직판매';
  const saleTable=entries=>table(['판매번호',...(factoryPending?
    ['구매자','구매수량 (박스·낱속 / 총 속수)','생산자','매입관리번호','판매일','속당 판매단가']:
    ['생산자','매입관리번호','상차일','판매일',completed?'판매 박스':'판매 수량 (박스·낱속 / 총 속수)','속당 판매단가','실제 구매자']),'정산금액',
    ...(completed?['실제 입금액','화물비 상계액','완료 상태']:['미수 잔액']),'관리'],
    entries.map(r=>[action('view',r.id,r.code),...(factoryPending?
      [esc(r.buyer||'미등록'),receiptPackaging([r])+' / '+qty(r.quantity),esc(receiptProducer(r)),esc(parent(r)?.code||'—'),
        esc(r.date),r.rate===undefined?'단가 미정':won(r.rate)]:
      [esc(receiptProducer(r)),esc(parent(r)?.code||'—'),esc(receiptLoadDate(r)),esc(r.date),
        receiptPackaging([r])+(completed?'':' / '+qty(r.quantity)),r.rate===undefined?'단가 미정':won(r.rate),esc(r.buyer||'—')]),
      r.rate===undefined?'—':won(V.state.calc[r.id].settlementAmount),...(completed?[won(V.state.calc[r.id].cashReceived),won(V.state.calc[r.id].saleOffset),
        status(receiptCompletionStatus([V.state.calc[r.id]]))]:[r.rate===undefined?status('미수 · 단가 미정'):won(V.state.calc[r.id].balance)]),'<div class="actions">'+
      (completed?action('view',r.id,'입금내역 보기'):r.rate===undefined?action('edit',r.id,'단가 입력'):
        action('related','receipt|sale|'+r.id,'개별 입금','primary'))+'</div>']),true);
  const completedByBatch=new Map();
  if(completed) for(const row of rows){
    const code=parent(row)?.code||'미연결';
    if(!completedByBatch.has(code)) completedByBatch.set(code,[]);
    completedByBatch.get(code).push(row);
  }
  const individualList=completed?[...completedByBatch].sort(([a],[b])=>b.localeCompare(a,'ko',{numeric:true}))
    .map(([code,entries])=>'<section class="record-group"><h3>'+esc(code)+' <span>'+fmt(entries.length)+
      '건 · 판매 박스 합계 '+receiptPackaging(entries)+'</span></h3>'+saleTable(entries)+'</section>').join(''):saleTable(rows);
  return '<section class="panel"><div class="section-head"><h2>'+(completed?'입금·정산 완료':'입금 처리 대상')+'</h2>'+
    (!completed&&rows.some(row=>V.state.calc[row.id].balance>0)?action('combined-receipts',kind,'묶음 입금 등록','primary'):'')+'</div>'+
    (completed?'<p class="inline-note">통장 입금 완료는 전액 입금, 판매대금 정산 완료는 화물비 상계를 포함해 잔액이 0원인 상태입니다.</p>':'')+
    (batchTotals.length?'<h3>매입관리번호별 입금 합계</h3>'+
      '<p class="inline-note">'+(completed?'미수 잔액이 0원인 관리번호를 표시합니다.':
        '미수 잔액이 남은 관리번호를 표시합니다. 합계에는 해당 번호의 입금 완료 판매도 포함됩니다.')+'</p>'+
      table(['매입관리번호','판매총액','정산금액','실제 입금 합계','화물비 상계 합계','미수 잔액 합계','상태'],
        batchTotals.map(([id,amounts])=>[action('batch',id,V.records.get(id).code),
          ...['gross','settlementAmount','cashReceived','saleOffset','balance'].map(key=>won(sum(amounts,key))),
          status(receiptCompletionStatus(amounts))])):'')+
    (!completed&&grouped.length?'<h3>묶음 판매 미수 내역</h3>'+table(['판매번호 묶음','상차일','생산자','박스 합계','속당 판매단가','미수 잔액','관리'],
      grouped.map(([id,sales])=>[esc(sales.map(r=>r.code).join(', ')),esc([...new Set(sales.map(receiptLoadDate))].sort().join(', ')),
        esc([...new Set(sales.map(receiptProducer))].join(' / ')),receiptPackaging(sales),
        sales.map(r=>esc(r.code)+' '+(r.rate===undefined?'단가 미정':won(r.rate))).join('<br>'),
        won(sum(sales.map(r=>V.state.calc[r.id]),'balance'))+(sales.some(r=>r.rate===undefined)?' + 미정':''),
        sales.some(r=>V.state.calc[r.id].balance>0)?action('combined-receipts',id,'이 묶음 입금'):'—'])):'')+
    (rows.length?'<h3>'+(completed?'개별 판매 완료 내역':'개별 판매 미수 내역')+'</h3>'+individualList:
      empty(completed?'입금·정산이 완료된 판매 건이 없습니다.':'미수 잔액이 남은 판매 건이 없습니다.'))+'</section>';
}
return {receiptProducer,purchaseLoadProductionLabel,receiptLoadDate,receiptPackaging,purchaseSaleKinds,receiptBySaleKind,vars:{}};
}
