import {safe,scaled,units,saleAmounts,contractCompletionOffset} from './wwwroot/calculations.js';
import {contractDispatchKind,contractConsigned} from './wwwroot/schema.js';

const fail=message=>{throw Object.assign(new Error(message),{status:400});};
const money=(quantity,rate)=>safe(BigInt(quantity)*BigInt(rate));
function add(values,key,amount){
  values[key]=safe(BigInt(values[key]||0)+BigInt(amount));
}
function addMovement(map,id,date,quantity){
  if(!map.has(id)) map.set(id,new Map());
  const days=map.get(id);
  days.set(date,safe(BigInt(days.get(date)||0)+BigInt(quantity)));
}
function checkMovements(map,byId,label){
  for(const [id,days] of map){
    let balance=0;
    for(const [date,change] of [...days].sort(([a],[b])=>a.localeCompare(b))){
      balance=safe(BigInt(balance)+BigInt(change));
      if(balance<0) fail(byId.get(id).code+'의 '+date+' '+label+'이(가) 부족합니다.');
    }
  }
}

export function calculateContracts(get,byId,calc){
  const warehouse=new Map(), deliveries=new Map(), unbilled=new Map();
  const getCalc=row=>calc[row.id];
  function link(row,parentKey){
    const parent=byId.get(row[parentKey]);
    if(!parent) fail('연결 자료를 선택하세요.');
    if(row.date<parent.date) fail('연결된 '+parent.code+'의 날짜와 같거나 이후 날짜를 입력하세요.');
    getCalc(row).contractOrderId=getCalc(parent).contractOrderId;
    return parent;
  }
  const orderOf=row=>calc[getCalc(row).contractOrderId];
  function entered(row){
    if(row.boxes>0&&row.units===0) fail('박스 수가 있으면 박스당 속 수를 입력하세요.');
    return units(row);
  }
  function packed(row,quantity=entered(row)){
    if(quantity<1) fail('수량을 1속 이상 입력하세요.');
    getCalc(row).quantity=quantity;
    return quantity;
  }
  for(const row of get('contractOrder')){
    if(row.rawWeight!==undefined&&scaled(row.rawWeight)<=0n) fail('맡긴 원초 중량을 확인하세요.');
    if(row.rawNets!==undefined&&scaled(row.rawNets)<=0n) fail('맡긴 수량을 확인하세요.');
    Object.assign(getCalc(row),{contractOrderId:row.id,quantity:0,warehouse:0,consignment:0,
      handed:0,samples:0,sold:0,settledQuantity:0,feeTotal:0,received:0,balance:0,invoiced:0});
  }
  const movements=[...get('contractDispatch'),...get('contractReturn'),...get('contractSale')];
  for(const row of get('contractProduct')){
    link(row,'contractOrder');
    if(row.completedDate&&row.completedDate<row.date) fail('생산완료일은 생산일보다 빠를 수 없습니다.');
    const enteredQuantity=entered(row);
    const inProgress=row.status==='생산중';
    const completionOffset=inProgress||row.completionQuantityBasis==='실물 수량'?
      contractCompletionOffset(row.id,row.completedDate,movements,inProgress):0;
    const quantity=packed(row,safe(enteredQuantity+completionOffset));
    Object.assign(getCalc(row),{stock:quantity,enteredQuantity,completionOffset});
    add(orderOf(row),'quantity',quantity);
    addMovement(warehouse,row.id,row.date,quantity);
    addMovement(unbilled,getCalc(row).contractOrderId,row.date,quantity);
  }
  for(const row of get('contractDispatch')){
    if((contractDispatchKind(row)==='샘플상차')!==(row.purpose==='샘플')) fail('상차구분과 상차 목적을 확인하세요.');
    if(row.purpose!=='의뢰인 인도'&&!row.destination) fail('위탁처를 입력하세요.');
    const product=link(row,'contractProduct'), quantity=packed(row);
    add(getCalc(product),'stock',-quantity);
    addMovement(warehouse,product.id,row.date,-quantity);
    if(contractConsigned(row)) addMovement(deliveries,row.id,row.date,quantity);
    getCalc(row).stock=contractConsigned(row)?quantity:0;
    getCalc(row).availableSale=getCalc(row).stock;
    if(row.purpose==='의뢰인 인도') add(orderOf(row),'handed',quantity);
    if(row.purpose==='샘플') add(orderOf(row),'samples',quantity);
  }
  for(const row of get('contractReturn')){
    const dispatch=link(row,'contractDispatch');
    if(!contractConsigned(dispatch)||!row.quantity) fail('반품 수량과 위탁 또는 샘플 상차번호를 확인하세요.');
    add(getCalc(dispatch),'stock',-row.quantity);
    add(getCalc(dispatch),'availableSale',-row.quantity);
    add(calc[dispatch.contractProduct],'stock',row.quantity);
    addMovement(deliveries,dispatch.id,row.date,-row.quantity);
    addMovement(warehouse,dispatch.contractProduct,row.date,row.quantity);
  }
  for(const row of get('contractStockAdjustment')){
    if(Boolean(row.contractProduct)===Boolean(row.contractDispatch)||!row.quantity)
      fail('조정할 보관 위치 하나와 1속 이상의 수량을 입력하세요.');
    const source=link(row,row.contractProduct?'contractProduct':'contractDispatch');
    if(row.contractDispatch&&!contractConsigned(source)) fail('위탁 또는 샘플 상차 건을 선택하세요.');
    const change=row.kind==='증가 조정'?row.quantity:-row.quantity;
    add(getCalc(source),'stock',change);
    if(row.contractDispatch) add(getCalc(source),'availableSale',change);
    addMovement(row.contractProduct?warehouse:deliveries,source.id,row.date,change);
  }
  for(const row of get('contractSale')){
    const direct=row.kind==='공장 직판매';
    if(direct?Boolean(row.contractDispatch)||!row.productionStatusAtSale:Boolean(row.contractProduct))
      fail('판매구분에 맞는 출처와 판매 시점을 확인하세요.');
    const source=link(row,direct?'contractProduct':'contractDispatch');
    if(!row.quantity) fail('판매 수량과 판매 가능한 상차번호를 확인하세요.');
    const consigned=!direct&&contractConsigned(source);
    if(row.packageUnits!==undefined&&row.packageUnits<1) fail('박스당 속 수는 1 이상으로 입력하세요.');
    if(scaled(row.commission||'0')>(direct?0n:100000n)) fail('위탁판매 수수료율을 확인하세요.');
    Object.assign(getCalc(row),row.rate===undefined?{gross:null,commission:null,net:null}:saleAmounts(row),
      {ratePending:row.rate===undefined,saleKind:direct?'공장 직판매':source.purpose==='샘플'?'샘플 판매':consigned?'위탁판매':'기존 의뢰인 판매 기록'});
    if(direct){
      add(getCalc(source),'stock',-row.quantity);
      addMovement(warehouse,source.id,row.date,-row.quantity);
      add(orderOf(row),'sold',row.quantity);
      continue;
    }
    if(!consigned) continue;
    add(getCalc(source),'stock',-row.quantity);
    add(getCalc(source),'availableSale',-row.quantity);
    addMovement(deliveries,source.id,row.date,-row.quantity);
    add(orderOf(row),'sold',row.quantity);
  }
  for(const row of get('contractFee')){
    const order=link(row,'contractOrder');
    if(!row.quantity) fail('임가공료 정산 수량을 입력하세요.');
    if(row.settledSale){
      const sale=byId.get(row.settledSale), amounts=getCalc(sale);
      const kind=sale.kind==='공장 직판매'?'공장 직판매':'위탁판매';
      if(amounts.contractOrderId!==order.id||row.settlementKind!==kind||row.date<sale.date||
        (kind==='위탁판매'&&!contractConsigned(byId.get(sale.contractDispatch))))
        fail('의뢰와 판매구분이 일치하는 판매번호 및 판매일 이후 정산일을 확인하세요.');
      add(amounts,'settledFeeQuantity',row.quantity);
      if(amounts.settledFeeQuantity>sale.quantity) fail(sale.code+'의 판매 수량을 초과해 정산할 수 없습니다.');
    }
    if(row.factoryCommission&&row.settlementKind!=='위탁판매') fail('공장 위탁수수료는 위탁판매 정산에만 입력할 수 있습니다.');
    const processingFee=money(row.quantity,row.rate);
    const gross=safe(processingFee+(row.factoryCommission||0));
    Object.assign(getCalc(row),{gross,processingFee,received:0,offset:0,balance:gross,invoiced:0});
    add(orderOf(row),'settledQuantity',row.quantity);
    add(orderOf(row),'feeTotal',gross);
    add(orderOf(row),'balance',gross);
    addMovement(unbilled,order.id,row.date,-row.quantity);
  }
  const cashTotals=new Map();
  for(const entry of get('contractCashEntry')){
    const totals=cashTotals.get(entry.contractSale)||{};
    const key=['공장 입금','입금 정정'].includes(entry.movement)?'proceedsAmount':'remittanceAmount';
    totals[key]=safe(BigInt(totals[key]||0)+BigInt(entry.amount)*(entry.movement.endsWith('정정')?-1n:1n));
    cashTotals.set(entry.contractSale,totals);
  }
  for(const sale of get('contractSale')){
    const totals=cashTotals.get(sale.id)||{};
    for(const [field,amount] of Object.entries(totals)){
      if(amount<0||amount!==(sale[field]||0)) fail(sale.code+'의 건별 입금·송금 이력과 누계가 일치하지 않습니다.');
    }
    const row={...sale,...Object.fromEntries(Object.entries(totals).map(([field,amount])=>[field,amount||undefined]))};
    const a=getCalc(row), fee=byId.get(row.proceedsFee);
    const kind=row.kind==='공장 직판매'?'공장 직판매':'위탁판매';
    if(kind==='위탁판매'&&!contractConsigned(byId.get(row.contractDispatch))) continue;
    if(row.proceedsBasis&&kind!=='위탁판매') fail('위탁대금 입금 기준은 위탁판매에만 적용됩니다.');
    a.proceedsExpected=row.proceedsBasis==='위탁수수료 차감 후'?a.net:a.gross;
    if(fee&&(getCalc(fee).contractOrderId!==a.contractOrderId||fee.settlementKind!==kind||
      (fee.settledSale&&fee.settledSale!==row.id)))
      fail('같은 의뢰와 판매구분의 임가공료 정산번호를 선택하세요.');
    if(row.proceedsRecipient!=='공장'){
      if(row.proceedsDate||row.proceedsTime||row.proceedsAmount!==undefined||row.proceedsMethod||row.proceedsSettlement||row.feeOffset!==undefined||
        row.proceedsBasis||row.remittanceDate||row.remittanceAmount!==undefined)
        fail('공장 입금 정보를 저장하려면 입금처를 공장으로 선택하세요.');
      continue;
    }
    const recording=row.proceedsDate||row.proceedsTime||row.proceedsAmount!==undefined||row.proceedsMethod;
    if(recording&&(!row.proceedsAmount||!row.proceedsMethod||!row.proceedsDate||row.proceedsDate<row.date))
      fail('판매일 이후의 입금일, 입금 합계, 입금방법을 모두 입력하세요.');
    if(recording&&(a.ratePending||row.proceedsAmount>a.proceedsExpected))
      fail('판매단가를 확정하고 선택한 입금 기준 금액 이내에서 입금 합계를 입력하세요.');
    if(row.feeOffset!==undefined){
      if(!fee||row.proceedsSettlement!=='가공료 차감 후 송금'||!row.feeOffset||row.feeOffset>(row.proceedsAmount||0))
        fail('연결 정산번호와 판매대금 입금액 이내의 가공료 차감액을 확인하세요.');
      const amounts=getCalc(fee);
      if(row.feeOffset>amounts.balance) fail(fee.code+'의 임가공료 미수금을 초과해 차감할 수 없습니다.');
      add(amounts,'offset',row.feeOffset);
      add(amounts,'balance',-row.feeOffset);
      add(orderOf(row),'balance',-row.feeOffset);
      add(orderOf(row),'offset',row.feeOffset);
    }
    a.remittanceDue=row.proceedsSettlement==='가공료 차감 후 송금'&&!row.feeOffset?null:
      row.proceedsSettlement&&recording?row.proceedsAmount-(row.feeOffset||0):null;
    if(row.remittanceDate||row.remittanceAmount!==undefined){
      if(!row.remittanceDate||!row.remittanceAmount||row.remittanceDate<row.date||
        a.remittanceDue==null||row.remittanceAmount>a.remittanceDue)
        fail('판매일 이후의 송금일과 송금 대상액 이내의 실제 송금 누계를 입력하세요.');
    }
    a.remittanceBalance=a.remittanceDue==null?null:a.remittanceDue-(row.remittanceAmount||0);
    a.tradeInvoiceRequired=kind==='위탁판매'&&row.proceedsAmount>0&&row.proceedsAmount===a.proceedsExpected&&
      row.proceedsSettlement==='전액 송금 후 가공료 별도 정산';
  }
  for(const row of get('contractCashEntry')){
    const sale=link(row,'contractSale');
    if(!row.amount||row.date<sale.date) fail('임가공 판매대금 거래일과 금액을 확인하세요.');
  }
  const tradeApprovals=new Set();
  for(const row of get('contractTradeInvoice')){
    const sale=link(row,'contractSale'), values=getCalc(sale);
    if(!values.tradeInvoiceRequired||!row.amount) fail('공장으로 전액 입금된 위탁판매 중 전액 송금 방식인 건을 선택하세요.');
    if(row.approval){
      const key=row.kind+'|'+row.approval;
      if(tradeApprovals.has(key)) fail('같은 계산서 구분에 이미 등록된 승인번호입니다.');
      tradeApprovals.add(key);
    }
    add(values,row.kind==='의뢰인 매입'?'tradePurchaseCount':'tradeSalesCount',1);
  }
  for(const row of get('contractReceipt')){
    const fee=link(row,'contractFee'), values=getCalc(fee);
    if(!row.amount||row.amount>values.balance) fail(fee.code+'의 임가공료 미수금 범위에서 입금액을 입력하세요.');
    add(values,'received',row.amount);add(values,'balance',-row.amount);
    add(orderOf(row),'received',row.amount);add(orderOf(row),'balance',-row.amount);
  }
  for(const row of get('contractInvoice')){
    const fee=link(row,'contractFee'), values=getCalc(fee);
    if(!row.amount||row.amount>values.gross-values.invoiced) fail(fee.code+'의 미발행 임가공료 범위에서 계산서 금액을 입력하세요.');
    add(values,'invoiced',row.amount);
    add(orderOf(row),'invoiced',row.amount);
  }
  for(const row of get('contractFee')){
    const a=getCalc(row);
    a.status=!a.balance?(a.offset?'정산완료':'입금완료'):a.offset?'일부정산':a.received?'일부입금':'미입금';
  }
  for(const row of get('file')){
    const orderId=calc[row.invoice]?.contractOrderId;
    if(orderId) getCalc(row).contractOrderId=orderId;
  }
  checkMovements(deliveries,byId,'판매·반품 가능 수량');
  checkMovements(warehouse,byId,'공장 재고');
  checkMovements(unbilled,byId,'미정산 생산 수량');
  for(const row of get('contractProduct')) add(orderOf(row),'warehouse',getCalc(row).stock);
  for(const row of get('contractDispatch')) add(orderOf(row),'consignment',getCalc(row).stock);
}
