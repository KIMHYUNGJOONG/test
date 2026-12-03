import {countPackedStock} from './calculations.js';

export function renderStockPanel({view,report,records,batch,query,to,batchProducerNames,showEmptyStock,
  list,receiptProducer,searchText,bucket,fmt,qty,sum,metric,action,table,esc,status,empty}){
  
  const details=new Map();
  for(const row of view.stock){
    const source=records.get(row.id);
    const producer=source?receiptProducer(source):'';
    if(!details.has(row.batchId)) details.set(row.batchId,{producers:new Set(),purposes:new Set()});
    const info=details.get(row.batchId);
    if(producer&&producer!=='미등록') info.producers.add(producer);
    if(source?.purpose) info.purposes.add(source.purpose);
  }
  const batchDetails=id=>{
    const info=details.get(id);
    const names=info?.producers.size?[...info.producers]:list('kelp').filter(r=>r.batch===id).map(r=>r.producer).filter(Boolean);
    return [[...new Set(names)].join(' / ')||'미등록',[...info?.purposes??[]].join(' / ')||'—'];
  };
  const rows=view.stock.filter(r=>(!batch||batch===r.batchId)&&(!query||searchText(query,
    r.batch,r.code,r.location,r.sample?'위탁처 샘플':bucket[r.kind],records.get(r.id)?.purpose,
    records.has(r.id)?receiptProducer(records.get(r.id)):'',...(batchProducerNames.get(r.batchId)||[]))));
  const visibleIds=new Set(rows.map(r=>r.batchId));
  const balancesByBatch=new Map();
  for(const row of rows){
    if(!balancesByBatch.has(row.batchId)) balancesByBatch.set(row.batchId,{warehouse:0n,consignment:0n,inTransit:0n});
    balancesByBatch.get(row.batchId)[row.kind]+=BigInt(row.balance);
  }
  const selected=view.rows.filter(r=>(!batch||r.id===batch)&&(!query||
    searchText(query,r.code,...(batchProducerNames.get(r.id)||[]))||visibleIds.has(r.id)))
    .map(row=>({...row,warehouse:0n,consignment:0n,inTransit:0n,...balancesByBatch.get(row.id)}))
    .sort((a,b)=>b.code.localeCompare(a.code,'ko',{numeric:true}));
  const placeBatches=new Set(rows.map(r=>r.kind+'|'+r.batchId));
  const stockByKind={warehouse:new Map(),consignment:new Map()};
  for(const row of rows){
    const byBatch=stockByKind[row.kind];
    if(!byBatch) continue;
    if(!byBatch.has(row.batchId)) byBatch.set(row.batchId,[]);
    byBatch.get(row.batchId).push(row);
  }
  const boxTotal=kind=>{
    let boxes=0n, loose=0n;
    for(const row of selected){
      for(const group of stockPackaging(stockByKind[kind].get(row.id)||[])){
        boxes+=group.boxes;
        loose+=group.loose;
      }
    }
    return '박스 합계 '+fmt(boxes)+'박스'+(loose?' + '+qty(loose):'');
  };
  const flow=showEmptyStock?selected:selected.filter(r=>r.warehouse>0||r.consignment>0||r.inTransit>0);
  return '<div class="controls"><label class="stock-toggle"><input type="checkbox" id="show-empty-stock"'+
    (showEmptyStock?' checked':'')+'> 완료·재고 없음 보기</label></div><div class="metrics">'+
    metric('공장창고 재고',qty(sum(selected,'warehouse')),boxTotal('warehouse'))+
    metric('위탁처 재고',qty(sum(selected,'consignment')),boxTotal('consignment'))+
    metric('기타 상차처 재고',qty(sum(rows.filter(r=>r.kind==='inTransit'),'balance')))+
    '</div>'+stockBalancePanel('공장창고','warehouse',selected,placeBatches,batchDetails,stockByKind.warehouse)+
    stockBalancePanel('위탁처','consignment',selected,placeBatches,batchDetails,stockByKind.consignment)+
    '<section class="panel"><h2>매입 관리번호별 재고 흐름</h2>'+
    (report?'<p class="inline-note">생산·상차·판매·샘플·반품은 조회 기간 합계이며, 보유량은 '+(to?'종료일 기준입니다.':'현재 기준입니다.')+'</p>':'')+
    '<p class="inline-note">위탁판매·샘플 상차는 공장창고에서 위탁처로 이동합니다. 샘플 잔량에는 판매·반품·재고 조정이 반영됩니다.</p>'+
    (flow.length?table(['매입관리번호','생산자','상차 목적','생산량','상차','판매','샘플','반품','공장창고','위탁처','기타','전체 보관 재고'],flow.map(r=>[
      action('batch',r.id,r.code),...batchDetails(r.id).map(esc),...['production','loaded','sold','samples','returned','warehouse','consignment','inTransit'].map(k=>qty(r[k])),
      qty(BigInt(r.warehouse)+BigInt(r.consignment)+BigInt(r.inTransit))
    ]),['매입관리번호','생산자','공장창고','위탁처','기타','전체 보관 재고']):empty())+'</section>'+stockLocationsPanel(rows);

function stockPackaging(rows){
  const groups=new Map();
  for(const row of rows){
    if(!BigInt(row.balance)) continue;
    const size=BigInt(records.get(row.id)?.units||0);
    const location=row.kind==='consignment'?row.location:'';
    const key=JSON.stringify([location,String(size)]);
    if(!groups.has(key)) groups.set(key,{location,size,boxes:0n,loose:0n});
    const group=groups.get(key), {boxes,loose}=countPackedStock(row.balance,size);
    group.boxes+=boxes;
    group.loose+=loose;
  }
  return [...groups.values()];
}
function stockBoxQuantity(rows){
  const groups=stockPackaging(rows);
  const mixedLocations=new Set(groups.map(group=>group.location)).size>1;
  const mixedSizes=new Set(groups.map(group=>group.size)).size>1;
  return groups.map(({location,size,boxes,loose})=>(mixedLocations?location+' · ':'')+
    fmt(boxes)+'박스'+(loose?' + 낱속 '+qty(loose):'')+(size&&mixedSizes?' ('+qty(size)+'/박스)':'')).join(' / ')||'0박스';
}
function stockBalancePanel(label,kind,rows,placeBatches,batchDetails,stockByBatch){
  const active=rows.filter(r=>r[kind]>0);
  const emptyBalance=rows.filter(r=>!r[kind]);
  const showPurpose=kind!=='warehouse';
  const listing=entries=>entries.length?table(['매입관리번호','생산자',...(showPurpose?['상차 목적']:[]),'잔여수량','박스 수량','상태'],entries.map(r=>[
    action('batch',r.id,r.code),...(showPurpose?batchDetails(r.id):batchDetails(r.id).slice(0,1)).map(esc),
    qty(r[kind]),esc(stockBoxQuantity(stockByBatch.get(r.id)||[])),status(r[kind]>0?'재고 있음':
      placeBatches.has(kind+'|'+r.id)?'재고 소진':kind==='warehouse'?'생산 기록 없음':'위탁 상차 없음')
  ]),['매입관리번호','생산자','잔여수량','박스 수량','상태']):empty('해당하는 관리번호가 없습니다.');
  return '<section class="panel"><h2>'+label+' 재고 · 매입관리번호별</h2>'+
    '<details open><summary>재고 있음 '+fmt(active.length)+'건 · '+qty(sum(active,kind))+'</summary>'+listing(active)+'</details>'+
    (showEmptyStock?'<details open><summary>재고 없음 '+fmt(emptyBalance.length)+'건</summary>'+listing(emptyBalance)+'</details>':'')+'</section>';
}
function stockLocationsPanel(rows){
  const locationKey=r=>JSON.stringify([r.kind,r.kind==='warehouse'?'':r.location,r.batchId]);
  const activeLocations=new Set(rows.filter(r=>r.balance>0).map(locationKey));
  const locationGroups=entries=>{
    const places=new Map();
    for(const r of entries){
      const name=bucket[r.kind]+(r.kind==='warehouse'?'':' · '+r.location);
      if(!places.has(name)) places.set(name,[]);
      places.get(name).push(r);
    }
    return [...places].sort(([a],[b])=>a.localeCompare(b,'ko')).map(([name,items])=>{
      const byBatch=new Map();
      for(const item of items){
        if(!byBatch.has(item.batchId)) byBatch.set(item.batchId,[]);
        byBatch.get(item.batchId).push(item);
      }
      return '<section class="record-group"><h3>'+esc(name)+' <span>'+fmt(byBatch.size)+'개 관리번호 · '+
        qty(sum(items,'balance'))+'</span></h3>'+
        [...byBatch].sort(([,a],[,b])=>b[0].batch.localeCompare(a[0].batch,'ko',{numeric:true})).map(([id,group])=>{
          const showPurpose=group[0].kind!=='warehouse';
          return '<p class="inline-note stock-location-batch">'+action('batch',id,group[0].batch)+' · 잔여 '+qty(sum(group,'balance'))+'</p>'+
          table(['생산·상차번호','생산자',...(showPurpose?['상차 목적']:[]),'구분','잔여수량','박스 수량'],group.map(r=>[
            action('view',r.id,r.code),esc(records.has(r.id)?receiptProducer(records.get(r.id)):'미등록'),
            ...(showPurpose?[esc(records.get(r.id)?.purpose||'—')]:[]),esc(r.sample?'위탁처 샘플':bucket[r.kind]),qty(r.balance),
            esc(stockBoxQuantity([r]))
          ]),['생산·상차번호','생산자','잔여수량','박스 수량']);
        }).join('')+'</section>';
    }).join('');
  };
  const pending=rows.filter(r=>activeLocations.has(locationKey(r))&&(showEmptyStock||r.balance>0));
  const complete=rows.filter(r=>!activeLocations.has(locationKey(r)));
  return '<section class="panel"><h2>보관 위치별 재고</h2>'+
    '<p class="inline-note">같은 보관 위치와 매입관리번호의 잔여수량을 합해 완료 여부를 구분합니다.</p>'+
    '<details open><summary>미완료 · 잔량 있음 '+fmt(activeLocations.size)+'건</summary>'+
    (pending.length?locationGroups(pending):empty('잔량이 남은 보관 내역이 없습니다.'))+'</details>'+
    (showEmptyStock?'<details open><summary>완료 · 잔량 0속 '+fmt(new Set(complete.map(locationKey)).size)+'건</summary>'+
    (complete.length?locationGroups(complete):empty('잔량이 0속인 보관 내역이 없습니다.'))+'</details>':'')+'</section>';
}
}
