import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,writeFileSync,mkdirSync,readdirSync,copyFileSync,readFileSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {once} from 'node:events';
import {application,adoptImportedLedger} from './server.mjs';
import {DatabaseSync} from 'node:sqlite';
import {expenseInPeriod} from './wwwroot/operations-views.js';
import {auctionSegments,auctionPlacement,monthlyWorkAttendance,shiftMinutes,overlapsWorkSlot,workCalendarSlot,workDayRevision,calendarPayroll,calendarPayrollReview,payrollSelectionVersion,consecutiveWorkPeriods,salariedAttendanceStatistics} from './wwwroot/calculations.js';

const day='2026-11-20', next='2026-11-21';
test('임가공의 의뢰인 인도, 위탁판매, 반품과 가공료 부분입금을 분리한다',async t=>{
  const api=await open();t.after(api.close);
  await api.put('contractProductItem',{name:'마른김'});
  const order=await api.put('contractOrder',{date:day,client:'임가공 의뢰인',product:'마른김',rawNets:'8.5'});
  const second=await api.put('contractOrder',{date:day,client:'다른 의뢰인',product:'마른김',rawNets:'10',rawUnit:'가마'});
  assert.equal(order.rawNets,'8.5');
  assert.equal(order.rawUnit,'망');
  assert.equal(second.rawUnit,'가마');
  assert.equal(order.rate,undefined);
  assert.equal(order.code,'IM20261120-001');
  assert.equal(second.code,'IM20261120-002');
  const product=await api.put('contractProduct',{contractOrder:order.id,date:day,status:'생산중',...box(9)});
  const dispatch={contractProduct:product.id,date:next,destination:'위탁처'};
  const consignment=await api.put('contractDispatch',{...dispatch,purpose:'위탁판매',...box(5),units:99});
  assert.equal(consignment.units,product.units);
  const delivery=await api.put('contractDispatch',{...dispatch,destination:undefined,purpose:'의뢰인 인도',...box(2)});
  assert.equal(delivery.destination,undefined);
  assert.equal((await api.req('/api/records/contractDispatch','POST',
    {...dispatch,destination:undefined,purpose:'위탁판매',...box(1)}))[0],400);
  const sample=await api.put('contractDispatch',{...dispatch,kind:'샘플상차',...box(0,5)});
  assert.equal(sample.purpose,'샘플');
  assert.equal(sample.sampleTiming,'생산중 샘플상차');
  assert.equal((await api.state()).calc[sample.id].stock,5);
  assert.equal((await api.req('/api/records/contractDispatch','POST',{
    ...dispatch,purpose:'위탁판매',dispatchTiming:'생산완료 후',...box(10)
  }))[0],400);
  const sale=await api.put('contractSale',{contractDispatch:consignment.id,date:next,quantity:60,rate:4000,commission:'2.5'});
  for(const type of ['contractSale','contractReturn'])
    assert.equal((await api.req('/api/records/'+type,'POST',{contractDispatch:delivery.id,date:next,quantity:1}))[0],400);
  await api.put('contractReturn',{contractDispatch:consignment.id,date:next,quantity:10});
  assert.equal((await api.req('/api/records/contractSale','POST',{contractDispatch:consignment.id,date:day,quantity:1}))[0],400);
  const sampleSale=await api.put('contractSale',{contractDispatch:sample.id,date:next,quantity:1,rate:3000});
  assert.equal((await api.req('/api/records/contractReturn','POST',{contractDispatch:consignment.id,date:next,quantity:31}))[0],400);
  assert.equal((await api.req('/api/records/contractFee','POST',{contractOrder:order.id,date:next,quantity:100}))[0],400);
  const fee=await api.put('contractFee',{contractOrder:order.id,date:next,settlementKind:'위탁판매',quantity:100,rate:600});
  const handoverFee=await api.put('contractFee',{contractOrder:order.id,date:next,settlementKind:'의뢰인 인도',quantity:40,rate:500});
  assert.equal(handoverFee.settlementKind,'의뢰인 인도');
  const rate=await api.put('contractFeeRate',{name:'0500'});
  assert.equal(rate.name,'500');
  assert.equal((await api.req('/api/records/contractFeeRate','POST',{name:'500'}))[0],400);
  await api.ok('/api/records/contractFeeRate/'+rate.id,'DELETE',{revision:rate.revision});
  assert.equal(fee.rate,600);
  await api.put('contractReceipt',{contractFee:fee.id,date:next,method:'계좌이체',amount:20000});
  await api.put('contractInvoice',{contractFee:fee.id,date:next,recipient:'임가공 의뢰인',amount:60000});
  assert.equal((await api.req('/api/records/contractReceipt','POST',{contractFee:fee.id,date:next,method:'현금',amount:40001}))[0],400);
  assert.equal((await api.req('/api/records/contractFee','POST',{contractOrder:order.id,date:next,settlementKind:'위탁판매',quantity:176,rate:600}))[0],400);
  assert.equal((await api.req('/api/records/contractOrder/'+order.id,'DELETE',{revision:order.revision}))[0],400);
  const state=await api.state(), calc=state.calc[order.id];
  assert.deepEqual([calc.quantity,calc.warehouse,calc.consignment,calc.handed,calc.sold,calc.samples],[315,180,34,40,61,5]);
  assert.deepEqual([calc.feeTotal,calc.received,calc.balance,calc.invoiced],[80000,20000,60000,60000]);
  assert.equal(state.calc[handoverFee.id].gross,20000);
  assert.equal(state.calc[sale.id].gross,240000);
  assert.equal(state.calc[sale.id].net,234000);
  assert.equal(state.calc[delivery.id].availableSale,0);
  assert.equal(state.calc[delivery.id].stock,0);
  assert.equal(state.calc[sampleSale.id].saleKind,'샘플 판매');
  assert.equal(state.calc[sample.id].stock,4);
  assert.equal(state.rows.length,0);
  assert.equal(state.stock.length,0);
  const exported=await (await fetch(api.url+'/api/export.csv?scope=contract&contractOrder='+order.id)).text();
  assert.match(exported,/IM20261120-001/);
  assert.doesNotMatch(exported,/다른 의뢰인/);
});
test('임가공 묶음 상차·판매·입금은 재고와 미수금 검증을 거쳐 함께 저장한다',async t=>{
  const api=await open();t.after(api.close);
  await api.put('contractProductItem',{name:'마른김'});
  const orders=await Promise.all(['첫 생산자','둘째 생산자'].map(client=>
    api.put('contractOrder',{date:day,client,product:'마른김'})));
  const products=await Promise.all(orders.map(order=>
    api.put('contractProduct',{contractOrder:order.id,date:day,status:'생산완료',...box(3)})));
  const dispatch=boxes=>({kind:'dispatch',date:next,purpose:'위탁판매',destination:'위탁처',method:'화물',
    lines:products.map((p,i)=>({source:p.id,kind:'일반상차',boxes:boxes[i]}))});
  const route='/api/contract-bundle';
  assert.equal((await api.req(route,'POST',dispatch([1,4])))[0],400);
  assert.equal((await api.state()).records.filter(row=>row.type==='contractDispatch').length,0);
  const loads=await api.ok(route,'POST',dispatch([1,2]));
  assert.ok(loads[0].contractGroup);
  assert.equal(loads[0].contractGroup,loads[1].contractGroup);
  await api.ok(route,'POST',{kind:'sale',date:next,
    lines:loads.map(load=>({source:load.id,quantity:10,rate:4000,commission:'5'}))});
  const fees=await Promise.all(orders.map(order=>
    api.put('contractFee',{contractOrder:order.id,date:next,settlementKind:'공장 직판매',quantity:20,rate:500})));
  await api.ok(route,'POST',{kind:'receipt',date:next,method:'계좌이체',
    lines:fees.map((fee,i)=>({source:fee.id,amount:i?4000:10000}))});
  const {calc}=await api.state();
  assert.deepEqual(loads.map(load=>calc[load.id].availableSale),[10,30]);
  assert.deepEqual(fees.map(fee=>calc[fee.id].status),['입금완료','일부입금']);
});
test('임가공 완료 실물 수량에 생산중 출고를 더하고 위탁판매를 중복 차감하지 않는다',async t=>{
  const api=await open();t.after(api.close);
  await api.put('contractProductItem',{name:'마른김'});
  const order=await api.put('contractOrder',{date:day,client:'생산자',product:'마른김'});
  const product=await api.put('contractProduct',{contractOrder:order.id,date:day,status:'생산중',...box(5)});
  const base={contractProduct:product.id,destination:'위탁처',purpose:'위탁판매'};
  const early=await api.put('contractDispatch',{...base,date:day,...box(2)});
  await api.put('contractSale',{contractDispatch:early.id,date:day,quantity:20});
  const active=(await api.state()).calc;
  assert.deepEqual([active[product.id].quantity,active[product.id].stock,active[early.id].stock],[140,100,20]);
  await api.put('contractReturn',{contractDispatch:early.id,date:day,quantity:5});
  const completed=await api.ok('/api/records/contractProduct/'+product.id,'PUT',{
    ...product,status:'생산완료',completedDate:day,completionQuantityBasis:'실물 수량',...box(3,5)
  });
  let {calc}=await api.state();
  assert.deepEqual([calc[completed.id].quantity,calc[completed.id].stock,calc[early.id].stock],[100,65,15]);
  const later=await api.put('contractDispatch',{...base,date:day,...box(1)});
  assert.equal(later.dispatchTiming,'생산완료 후');
  ({calc}=await api.state());
  assert.deepEqual([calc[completed.id].quantity,calc[completed.id].stock,calc[order.id].consignment],[100,45,35]);
});
test('임가공 공장 직판매는 생산중 판매와 생산완료 후 판매를 구분한다',async t=>{
  const api=await open();t.after(api.close);
  await api.put('contractProductItem',{name:'마른김'});
  const order=await api.put('contractOrder',{date:day,client:'생산자',product:'마른김'});
  const product=await api.put('contractProduct',{contractOrder:order.id,date:day,status:'생산중',...box(2)});
  const direct={contractProduct:product.id,date:day,kind:'공장 직판매'};
  const early=await api.put('contractSale',{...direct,quantity:10});
  assert.equal(early.productionStatusAtSale,'생산중');
  let {calc}=await api.state();
  assert.deepEqual([calc[product.id].quantity,calc[product.id].stock,calc[early.id].ratePending],[50,40,true]);
  await api.ok('/api/records/contractProduct/'+product.id,'PUT',{
    ...product,status:'생산완료',completedDate:day,completionQuantityBasis:'실물 수량'
  });
  const later=await api.put('contractSale',{...direct,date:next,quantity:15,rate:1000});
  assert.equal(later.productionStatusAtSale,'생산완료');
  assert.equal((await api.req('/api/records/contractSale','POST',{...direct,date:next,quantity:26}))[0],400);
  ({calc}=await api.state());
  assert.deepEqual([calc[product.id].quantity,calc[product.id].stock,calc[later.id].net,calc[order.id].feeTotal],[50,25,15000,0]);
  const fee=await api.put('contractFee',{contractOrder:order.id,date:next,settlementKind:'공장 직판매',quantity:15,rate:400});
  const path='/api/records/contractSale/'+later.id;
  const receipt={proceedsRecipient:'공장',proceedsMethod:'계좌이체',proceedsDate:next,proceedsAmount:15000,proceedsFee:fee.id};
  const net=await api.ok(path,'PUT',{...later,...receipt,proceedsSettlement:'가공료 차감 후 송금',feeOffset:6000});
  ({calc}=await api.state());
  assert.deepEqual([calc[later.id].remittanceDue,calc[fee.id].balance,calc[fee.id].received,calc[fee.id].offset],[9000,0,0,6000]);
  assert.equal((await api.req(path,'PUT',{...net,feeOffset:6001}))[0],400);
  const full=await api.ok(path,'PUT',{...net,feeOffset:undefined,proceedsSettlement:'전액 송금 후 가공료 별도 정산'});
  ({calc}=await api.state());
  assert.deepEqual([calc[later.id].remittanceDue,calc[fee.id].balance],[15000,6000]);
  await api.ok(path,'PUT',{...later,revision:full.revision,proceedsRecipient:'의뢰인',proceedsFee:fee.id});
  ({calc}=await api.state());
  assert.deepEqual([calc[later.id].remittanceDue??null,calc[fee.id].balance],[null,6000]);
});
test('임가공 생산품목은 별도 목록에서 수정하고 사용 중인 품목은 보호한다',async t=>{
  const api=await open();t.after(api.close);
  const request={date:day,client:'의뢰인',product:'곱창김'};
  assert.equal((await api.req('/api/records/contractOrder','POST',request))[0],400);
  const item=await api.put('contractProductItem',{name:'곱창김'});
  const order=await api.put('contractOrder',request);
  const itemPath='/api/records/contractProductItem/'+item.id;
  assert.equal((await api.req(itemPath,'DELETE',{revision:item.revision}))[0],400);
  const renamed=await api.ok(itemPath,'PUT',{...item,name:'건조 곱창김'});
  const updated=(await api.state()).records.find(row=>row.id===order.id);
  assert.equal(updated.product,'건조 곱창김');
  await api.ok('/api/records/contractOrder/'+order.id,'DELETE',{revision:updated.revision});
  await api.ok(itemPath,'DELETE',{revision:renamed.revision});
  assert.equal((await api.state()).records.some(row=>row.id===item.id),false);
});
test('임가공 의뢰 단가 적용 범위를 선택하고 지급된 정산 단가는 유지한다',async t=>{
  const api=await open();t.after(api.close);
  await api.put('contractProductItem',{name:'마른김'});
  const order=await api.put('contractOrder',{date:day,client:'의뢰인',product:'마른김',rate:500});
  await api.put('contractProduct',{contractOrder:order.id,date:day,status:'생산완료',...box(3)});
  const fees=await Promise.all([10,20].map(quantity=>api.put('contractFee',{
    contractOrder:order.id,date:day,settlementKind:'공장 직판매',quantity,rate:500
  })));
  await api.put('contractReceipt',{contractFee:fees[0].id,date:day,method:'계좌이체',amount:4000});
  const path='/api/records/contractOrder/'+order.id;
  const base=await api.ok(path,'PUT',{...order,rate:300,rateUpdateScope:'default'});
  assert.deepEqual((await api.state()).records.filter(row=>row.type==='contractFee').map(row=>row.rate),[500,500]);
  await api.ok(path,'PUT',{...base,rate:600,rateUpdateScope:'unsettled'});
  const {calc,records}=await api.state();
  assert.deepEqual(records.filter(row=>row.type==='contractFee').map(row=>row.rate),[500,600]);
  assert.deepEqual([calc[order.id].feeTotal,calc[order.id].received,calc[order.id].balance],[17000,4000,13000]);
  const history=await api.ok('/api/history');
  assert.equal(history.filter(row=>row.before?.type==='contractFee'&&row.after?.rate===600).length,1);
  await api.put('contractFee',{contractOrder:order.id,date:day,settlementKind:'위탁판매',quantity:10,rate:700});
  const updated=await api.state();
  assert.equal(updated.records.find(row=>row.id===order.id).rate,700);
  assert.deepEqual(fees.map(fee=>updated.records.find(row=>row.id===fee.id).rate),[500,600]);
});
test('임가공 위탁대금 입금처, 가공료 차감, 실제 송금과 거래 계산서를 별도로 기록한다',async t=>{
  const api=await open();t.after(api.close);
  await api.put('contractProductItem',{name:'마른김'});
  const order=await api.put('contractOrder',{date:day,client:'의뢰인',product:'마른김'});
  const product=await api.put('contractProduct',{contractOrder:order.id,date:day,status:'생산완료',...box(5)});
  const dispatch=await api.put('contractDispatch',{contractProduct:product.id,date:day,purpose:'위탁판매',destination:'위탁처',...box(5)});
  const sale=await api.put('contractSale',{contractDispatch:dispatch.id,date:day,quantity:20,rate:1000,commission:'10',proceedsRecipient:'공장'});
  const fee=await api.put('contractFee',{contractOrder:order.id,settledSale:sale.id,date:day,settlementKind:'위탁판매',
    quantity:20,rate:200,factoryCommission:1000});
  const path='/api/records/contractSale/'+sale.id;
  const received={proceedsDate:day,proceedsMethod:'계좌이체',proceedsAmount:18000,proceedsBasis:'위탁수수료 차감 후'};
  const offset=await api.ok(path,'PUT',{...sale,...received,proceedsSettlement:'가공료 차감 후 송금',proceedsFee:fee.id,
    feeOffset:5000,remittanceDate:day,remittanceAmount:13000});
  let {calc}=await api.state();
  assert.deepEqual([calc[sale.id].proceedsExpected,calc[sale.id].remittanceBalance,calc[fee.id].balance,calc[fee.id].received],[18000,0,0,0]);
  const invoice={contractSale:sale.id,date:day,party:'의뢰인',amount:20000,kind:'의뢰인 매입'};
  assert.equal((await api.req('/api/records/contractTradeInvoice','POST',invoice))[0],400);
  await api.ok(path,'PUT',{...offset,feeOffset:undefined,proceedsSettlement:'전액 송금 후 가공료 별도 정산',remittanceAmount:18000});
  await api.put('contractTradeInvoice',invoice);
  await api.put('contractTradeInvoice',{...invoice,party:'위탁처',kind:'위탁거래 매출'});
  const direct=await api.put('contractSale',{contractDispatch:dispatch.id,date:day,quantity:10,rate:1000,proceedsRecipient:'의뢰인'});
  await api.put('contractFee',{contractOrder:order.id,settledSale:direct.id,date:day,settlementKind:'위탁판매',quantity:10,rate:300});
  assert.equal((await api.req('/api/records/contractFee','POST',{contractOrder:order.id,settledSale:direct.id,date:day,
    settlementKind:'위탁판매',quantity:1,rate:300}))[0],400);
  ({calc}=await api.state());
  assert.deepEqual([calc[sale.id].tradePurchaseCount,calc[sale.id].tradeSalesCount,calc[fee.id].balance,calc[order.id].feeTotal],[1,1,5000,8000]);
  assert.equal(calc[direct.id].remittanceDue,undefined);
});
test('임가공료 등록과 공장 입금 판매의 상계 방식이 한 트랜잭션으로 저장된다',async t=>{
  const api=await open();t.after(api.close);
  await api.put('contractProductItem',{name:'마른김'});
  const order=await api.put('contractOrder',{date:day,client:'의뢰인',product:'마른김',rate:400});
  const product=await api.put('contractProduct',{contractOrder:order.id,date:day,status:'생산완료',...box(5)});
  const sale=await api.put('contractSale',{contractProduct:product.id,kind:'공장 직판매',date:day,quantity:20,rate:1500,
    proceedsRecipient:'공장',proceedsDate:day,proceedsMethod:'계좌이체',proceedsAmount:30000});
  const draft={contractOrder:order.id,settledSale:sale.id,date:day,settlementKind:'공장 직판매',quantity:20,rate:400,
    settlementRouting:{saleRevision:sale.revision,recipient:'공장',method:'가공료 차감 후 송금'}};
  assert.equal((await api.req('/api/records/contractFee','POST',{...draft,quantity:21}))[0],400);
  let state=await api.state();
  assert.equal(state.records.some(r=>r.type==='contractFee'),false);
  assert.equal(state.records.find(r=>r.id===sale.id).feeOffset,undefined);
  const fee=await api.put('contractFee',draft);
  state=await api.state();
  assert.deepEqual([state.calc[fee.id].offset,state.calc[fee.id].balance,state.calc[sale.id].remittanceDue],[8000,0,22000]);
  const savedSale=state.records.find(r=>r.id===sale.id);
  await api.ok('/api/records/contractFee/'+fee.id,'PUT',{...fee,settlementRouting:{saleRevision:savedSale.revision,
    recipient:'공장',method:'전액 송금 후 가공료 별도 정산'}});
  state=await api.state();
  assert.deepEqual([state.calc[fee.id].balance,state.calc[sale.id].remittanceDue],[8000,30000]);
  const pending=await api.put('contractSale',{contractProduct:product.id,kind:'공장 직판매',date:day,quantity:10,rate:1500});
  const pendingFee=await api.put('contractFee',{...draft,settledSale:pending.id,quantity:10,
    settlementRouting:{...draft.settlementRouting,saleRevision:pending.revision}});
  state=await api.state();
  assert.equal(state.calc[pendingFee.id].balance,4000);
  const pendingSale=state.records.find(r=>r.id===pending.id);
  await api.ok('/api/records/contractSale/'+pending.id,'PUT',{...pendingSale,proceedsDate:day,proceedsMethod:'계좌이체',proceedsAmount:15000});
  state=await api.state();
  assert.deepEqual([state.calc[pendingFee.id].balance,state.calc[pending.id].remittanceDue],[0,11000]);
});
test('일용직 교대는 체크한 칸만 급여에 반영하고 지급한 칸의 해제를 막는다',async t=>{
  const api=await open();t.after(api.close);
  const worker=await api.put('workCalendarWorker',{name:'일용직1',dailyPay:130000});
  const form={date:day,shift:1,position:1,name:worker.name};
  const entry=await api.put('workCalendarEntry',{...form,attendance:'미체크'});
  assert.deepEqual(calendarPayroll((await api.state()).records,day,day),[]);
  const path='/api/records/workCalendarEntry/'+entry.id;
  const checked=await api.ok(path,'PUT',{...entry,attendance:'체크'});
  const copied=await api.ok('/api/work-calendar-copy','POST',{date:next});
  assert.equal(copied[0].attendance,'미체크');
  assert.deepEqual(calendarPayroll((await api.state()).records,day,next).map(row=>row.gross),[65000]);
  await api.ok('/api/work-calendar-payment','POST',{from:day,to:day});
  assert.equal((await api.req(path,'PUT',{...checked,attendance:'미체크'}))[0],400);
  assert.equal(calendarPayroll((await api.state()).records,day,day)[0].paid,65000);
});
test('급여근무자 월간 보고서는 같은 날의 주야간을 한 근무일로 세고 연속 기간을 구분한다',()=>{
  const shift=(date,worker,kind)=>({type:'salariedAttendance',date,worker,shift:kind});
  const rows=[{type:'salariedWorkerName',worker:1,name:'근무자 가'},
    {type:'salariedWorkerStart',worker:1,date:'2026-10-01'},shift(day,1,'주간'),shift(day,1,'야간'),
    shift(next,1,'야간'),shift('2026-11-23',1,'주간'),shift(next,2,'주간'),shift('2026-12-01',1,'주간')];
  const [first,second]=salariedAttendanceStatistics(rows,'2026-11-01','2026-11-30');
  assert.deepEqual([first.name,first.start,first.days,first.dayShifts,first.nightShifts],['근무자 가','2026-10-01',3,2,2]);
  assert.deepEqual(first.periods,[{from:day,to:next,days:2},{from:'2026-11-23',to:'2026-11-23',days:1}]);
  assert.equal(second.days,1);
});
test('급여근무자 이름을 바꾸거나 지워도 시작일과 교대는 유지한다',async t=>{
  const api=await open();t.after(api.close);
  const first=await api.put('salariedWorkerName',{worker:1,name:'근무자 가'});
  const second=await api.put('salariedWorkerName',{worker:2,name:'근무자 나'});
  const start=await api.put('salariedWorkerStart',{worker:1,date:day});
  const shift=await api.put('salariedAttendance',{worker:1,date:day,shift:'주간'});
  assert.equal((await api.req('/api/records/salariedWorkerName','POST',{worker:1,name:'중복'}))[0],400);
  const path='/api/records/salariedWorkerName/'+first.id;
  const changed=await api.ok(path,'PUT',{...first,name:'새 이름'});
  assert.equal(changed.name,'새 이름');
  await api.ok(path,'DELETE',{revision:changed.revision});
  const rows=(await api.state()).records;
  assert.ok(!rows.some(row=>row.id===first.id));
  assert.ok([second,start,shift].every(record=>rows.some(row=>row.id===record.id)));
});
test('급여근무자는 같은 교대에 함께 근무하거나 주간과 야간을 바꿔 기록할 수 있다',async t=>{
  const api=await open();t.after(api.close);
  const both={date:day,shift:'주간'};
  const first=await api.put('salariedAttendance',{...both,worker:1});
  await api.put('salariedAttendance',{...both,worker:2});
  await api.put('salariedAttendance',{date:next,shift:'주간',worker:2});
  await api.put('salariedAttendance',{date:next,shift:'야간',worker:1});
  assert.equal((await api.req('/api/records/salariedAttendance','POST',{...both,worker:1}))[0],400);
  await api.ok('/api/records/salariedAttendance/'+first.id,'DELETE',{revision:first.revision});
  assert.deepEqual((await api.state()).records.filter(row=>row.type==='salariedAttendance')
    .map(row=>[row.date,row.shift,row.worker]),[[day,'주간',2],[next,'주간',2],[next,'야간',1]]);
});
test('급여근무자 두 명의 시작일을 독립적으로 기록한다',async t=>{
  const api=await open();t.after(api.close);
  const first=await api.put('salariedWorkerStart',{worker:1,date:day});
  await api.put('salariedWorkerStart',{worker:2,date:next});
  assert.equal((await api.req('/api/records/salariedWorkerStart','POST',{worker:1,date:next}))[0],400);
  await api.ok('/api/records/salariedWorkerStart/'+first.id,'PUT',{...first,date:'2026-11-01'});
  assert.deepEqual((await api.state()).records.filter(row=>row.type==='salariedWorkerStart')
    .map(row=>[row.worker,row.date]),[[1,'2026-11-01'],[2,next]]);
});
test('소모품비와 경비를 귀속 월과 종류별로 기록하고 수정·삭제한다',async t=>{
  const api=await open();t.after(api.close);
  const box={date:day,billingMonth:'2026-10',category:'박스값',vendor:'포장재 공급처',amount:120000};
  assert.equal((await api.req('/api/records/operatingExpense','POST',box))[0],400);
  const first=await api.put('operatingExpense',{...box,item:'대형 박스'});
  const second=await api.put('operatingExpense',{date:day,category:'월 전기요금',amount:230000});
  assert.equal(first.billingMonth,'2026-10');
  assert.equal(second.item,undefined);
  assert.equal((await api.req('/api/records/operatingExpense','POST',{...box,item:'박스',billingMonth:'2026-13'}))[0],400);
  const path='/api/records/operatingExpense/'+first.id;
  const changed=await api.ok(path,'PUT',{...first,item:'소형 박스',amount:110000,billingDate:next,
    invoiceState:'처리 완료',invoiceProcessedDate:next,paymentDate:day});
  assert.equal((await api.state()).records.find(row=>row.id===first.id).item,'소형 박스');
  assert.equal(changed.billingDate,next);
  assert.equal(changed.billingMonth,undefined);
  assert.equal(changed.invoiceProcessedDate,next);
  assert.equal(changed.paymentDate,day);
  const category=await api.put('operatingExpenseCategory',{name:'세척비'});
  const linked=await api.put('operatingExpense',{date:day,category:category.name,amount:50000});
  const categoryPath='/api/records/operatingExpenseCategory/'+category.id;
  assert.equal((await api.req(categoryPath,'DELETE',{revision:category.revision}))[0],400);
  const renamed=await api.ok(categoryPath,'PUT',{...category,name:'설비 세척비'});
  const renamedExpense=(await api.state()).records.find(row=>row.id===linked.id);
  assert.equal(renamedExpense.category,'설비 세척비');
  await api.ok('/api/records/operatingExpense/'+linked.id,'DELETE',{revision:renamedExpense.revision});
  await api.ok(categoryPath,'DELETE',{revision:renamed.revision});
  const unprocessed=await api.ok(path,'PUT',{...changed,invoiceState:'미처리'});
  assert.equal(unprocessed.invoiceProcessedDate,undefined);
  assert.equal(unprocessed.paymentDate,day);
  await api.ok(path,'DELETE',{revision:unprocessed.revision});
  assert.deepEqual((await api.state()).records.filter(row=>row.type==='operatingExpense').map(row=>row.id),[second.id]);
});
test('급여 근무자 교대 기록은 날짜별 두 교대로 저장되고 일용직 급여 집계에 들어가지 않는다',async t=>{
  const api=await open();t.after(api.close);
  const shift={date:day,shift:'1교대',name:'급여 근무자 가',shiftStart:'08:00',shiftEnd:'20:00',task:'생산 작업'};
  const first=await api.put('salariedShift',shift);
  const second=await api.put('salariedShift',{...shift,shift:'2교대',name:'급여 근무자 나',shiftStart:'20:00',shiftEnd:'08:00'});
  assert.equal(shiftMinutes(second.shiftStart,second.shiftEnd),720);
  assert.equal((await api.req('/api/records/salariedShift','POST',shift))[0],400);
  assert.equal((await api.req('/api/records/salariedShift','POST',{...shift,date:next,shiftEnd:'08:00'}))[0],400);
  const path='/api/records/salariedShift/'+first.id;
  const changed=await api.ok(path,'PUT',{...first,task:'생산 및 정리'});
  const state=await api.state();
  assert.equal(state.records.find(row=>row.id===first.id).task,'생산 및 정리');
  assert.deepEqual(calendarPayroll(state.records,day,next),[]);
  await api.ok(path,'DELETE',{revision:changed.revision});
  assert.equal((await api.state()).records.filter(row=>row.type==='salariedShift').length,1);
});
test('이름 일괄 지우기는 미지급 근무표 칸만 지우고 시간과 근로자 목록을 보존한다',async t=>{
  const api=await open();t.after(api.close);
  const worker=await api.put('workCalendarWorker',{name:'일용직1',dailyPay:130000});
  const first=await api.put('workCalendarEntry',{date:day,shift:1,position:1,name:worker.name});
  const second=await api.put('workCalendarEntry',{date:next,shift:1,position:1,name:worker.name});
  const time=await api.put('workCalendarTime',{date:next,kind:'시작',time:'06:00'});
  await api.ok('/api/work-calendar-payment','POST',{from:day,to:day});
  const path='/api/work-calendar-clear-names';
  assert.equal((await api.req(path,'POST',{from:day,to:next,revisions:[first.revision,second.revision].join(',')}))[0],400);
  assert.equal((await api.req(path,'POST',{from:next,to:next,revisions:''}))[0],400);
  assert.deepEqual(await api.ok(path,'POST',{from:next,to:next,revisions:String(second.revision)}),{count:1});
  const ids=new Set((await api.state()).records.map(row=>row.id));
  assert.ok(ids.has(worker.id)&&ids.has(first.id)&&ids.has(time.id)&&!ids.has(second.id));
});
test('급여 근무 기간은 연속된 날짜만 같은 묶음으로 표시한다',()=>{
  const rows=['2026-11-07','2026-11-03','2026-11-01','2026-11-02','2026-11-06','2026-11-01'].map(date=>({date}));
  assert.deepEqual(consecutiveWorkPeriods(rows).map(p=>[p.from,p.to,p.rows.length]),
    [['2026-11-01','2026-11-03',4],['2026-11-06','2026-11-07',2]]);
});
test('근무표 급여는 근로자별 교대를 합산하고 지급한 기간만 별도로 보관한다',async t=>{
  const api=await open();t.after(api.close);
  const worker=await api.put('workCalendarWorker',{name:'일용직1',dailyPay:130000});
  for(const [date,shift,position] of [[day,1,1],[day,1,2],[day,2,1],[next,3,1]]){
    await api.put('workCalendarEntry',{date,shift,position,name:worker.name});
  }
  assert.deepEqual(await api.ok('/api/work-calendar-payment','POST',{from:day,to:day}),{count:1,amount:130000});
  assert.deepEqual(await api.ok('/api/work-calendar-payment','POST',{from:day,to:day}),{count:0,amount:0});
  await api.ok('/api/records/workCalendarWorker/'+worker.id,'PUT',{...worker,dailyPay:140000});
  const rows=calendarPayroll((await api.state()).records,day,next);
  assert.deepEqual(rows.map(r=>[r.date,r.gross,r.paid,r.balance]),[[day,130000,130000,0],[next,70000,0,70000]]);
  assert.deepEqual(await api.ok('/api/work-calendar-payment','POST',{from:day,to:day,paidDate:next,expectedAmount:'0'}),
    {count:1,amount:0});
  const withDate=calendarPayroll((await api.state()).records,day,next);
  assert.equal(withDate[0].payment.paidDate,next);
  assert.equal(withDate[0].paid,130000);
  assert.equal(withDate[1].payment,undefined);
  assert.equal((await api.req('/api/work-calendar-payment','POST',{from:day,to:day,status:'미지급',expectedAmount:'0'}))[0],400);
  assert.deepEqual(await api.ok('/api/work-calendar-payment','POST',{from:day,to:day,status:'미지급',expectedAmount:'130000'}),
    {count:1,amount:130000});
  assert.deepEqual(calendarPayroll((await api.state()).records,day,next).map(r=>[r.date,r.paid,r.balance]),
    [[day,0,140000],[next,0,70000]]);
});
test('공통 일 급여는 현재 목록에 일괄 적용하고 이후 개별 수정할 수 있다',async t=>{
  const api=await open();t.after(api.close);
  const first=await api.put('workCalendarWorker',{name:'일용직1',dailyPay:100000});
  await api.put('workCalendarWorker',{name:'일용직2'});
  const path='/api/work-calendar-daily-pay';
  assert.equal((await api.req(path,'POST',{dailyPay:120000,workerCount:1}))[0],400);
  assert.deepEqual(await api.ok(path,'POST',{dailyPay:120000,workerCount:2}),{count:2,changed:2});
  assert.deepEqual(await api.ok(path,'POST',{dailyPay:120000,workerCount:2}),{count:2,changed:0});
  const workers=(await api.state()).records.filter(row=>row.type==='workCalendarWorker');
  assert.ok(workers.every(row=>row.dailyPay===120000));
  await api.ok('/api/records/workCalendarWorker/'+first.id,'PUT',{...workers.find(row=>row.id===first.id),dailyPay:130000});
  assert.deepEqual((await api.state()).records.filter(row=>row.type==='workCalendarWorker').map(row=>row.dailyPay),[130000,120000]);
});
test('근무표의 시작과 종료 시간을 날짜별로 각각 저장한다',async t=>{
  const api=await open();t.after(api.close);
  const start=await api.put('workCalendarTime',{date:day,kind:'시작',time:'18:00'});
  const end=await api.put('workCalendarTime',{date:day,kind:'종료',time:'06:00'});
  assert.equal((await api.req('/api/records/workCalendarTime','POST',{date:day,kind:'시작',time:'12:00'}))[0],400);
  assert.deepEqual((await api.state()).records.filter(row=>[start.id,end.id].includes(row.id)).map(row=>row.time),['18:00','06:00']);
});
test('근로자 목록을 수정하거나 삭제해도 이전 근무표 이름은 유지된다',async t=>{
  const api=await open();t.after(api.close);
  const worker=await api.put('workCalendarWorker',{name:'일용직1',dailyPay:120000});
  assert.equal(worker.dailyPay,120000);
  const entry=await api.put('workCalendarEntry',{date:day,shift:1,position:1,name:worker.name,workerId:worker.id});
  const sameName=await api.put('workCalendarWorker',{name:worker.name,dailyPay:150000});
  const other=await api.put('workCalendarEntry',{date:day,shift:1,position:2,name:worker.name,workerId:sameName.id});
  assert.notEqual(entry.workerId,other.workerId);
  const path='/api/records/workCalendarWorker/'+worker.id;
  const renamed=await api.ok(path,'PUT',{...worker,name:'새 근로자',dailyPay:130000});
  assert.equal((await api.state()).records.find(row=>row.id===renamed.id).dailyPay,130000);
  await api.ok(path,'DELETE',{revision:renamed.revision});
  const state=await api.state();
  assert.equal(state.records.find(row=>row.id===entry.id).name,'일용직1');
  assert.equal(state.records.find(row=>row.id===entry.id).dailyPay,120000);
  assert.deepEqual(calendarPayroll(state.records,day,day).map(row=>row.gross),[60000,75000]);
  assert.ok(!state.records.some(row=>row.id===worker.id));
});
test('근무표 전날 배치는 이미 입력한 칸과 같은 교대에 있는 근로자를 건드리지 않는다',async t=>{
  const api=await open();t.after(api.close);
  await api.put('workCalendarEntry',{date:day,shift:1,position:1,name:'근로자 가'});
  await api.put('workCalendarEntry',{date:day,shift:1,position:2,name:'근로자 나'});
  await api.put('workCalendarEntry',{date:day,shift:3,position:2,name:'근로자 다'});
  const existing=await api.put('workCalendarEntry',{date:next,shift:1,position:3,name:'근로자 가'});
  const copied=await api.ok('/api/work-calendar-copy','POST',{date:next});
  assert.deepEqual(copied.map(row=>[row.shift,row.position,row.name]),[[1,2,'근로자 나'],[3,2,'근로자 다']]);
  assert.deepEqual(await api.ok('/api/work-calendar-copy','POST',{date:next}),[]);
  assert.equal((await api.state()).records.find(row=>row.id===existing.id).position,3);
});
test('월간 근무표의 교대 칸에 근로자 이름을 저장하고 수정하거나 비울 수 있다',async t=>{
  const api=await open();t.after(api.close);
  const form={date:day,shift:2,position:1,name:'근로자'};
  const row=await api.put('workCalendarEntry',form);
  assert.equal((await api.req('/api/records/workCalendarEntry','POST',form))[0],400);
  assert.equal((await api.req('/api/records/workCalendarEntry','POST',{...form,position:4}))[0],400);
  const path='/api/records/workCalendarEntry/'+row.id;
  const changed=await api.ok(path,'PUT',{...row,name:'다른 근로자'});
  assert.equal((await api.state()).records.find(r=>r.id===row.id).name,'다른 근로자');
  await api.ok(path,'DELETE',{revision:changed.revision});
  assert.ok(!(await api.state()).records.some(r=>r.id===row.id));
});
test('6시간 근무 체크 두 건을 합산하고 근무가 바뀌면 완료 상태가 만료된다',async t=>{
  const api=await open();t.after(api.close);
  const shift={date:day,name:'근로자',workUnits:'0.5',rate:120000,shiftStart:'06:00',shiftEnd:'12:00'};
  const morning=await api.put('workLog',shift);
  const afternoon=await api.put('workLog',{...shift,shiftStart:'12:00',shiftEnd:'18:00'});
  const state=await api.state();
  assert.equal(state.calc[morning.id].gross+state.calc[afternoon.id].gross,120000);
  const marked=await api.put('workDayClose',{date:day,workRevisions:workDayRevision(state.records,day)});
  assert.equal((await api.req('/api/records/workLog','POST',shift))[0],400);
  await api.ok('/api/records/workLog/'+morning.id,'PUT',{...morning,rate:130000});
  assert.notEqual(workDayRevision((await api.state()).records,day),marked.workRevisions);
});
test('근무일지는 야간 교대와 월별 근무 날짜를 집계한다',async t=>{
  const api=await open();t.after(api.close);
  const daily={date:day,name:'근로자',workUnits:'1',rate:120000,shiftStart:'20:00',shiftEnd:'08:00'};
  assert.equal(shiftMinutes(daily.shiftStart,daily.shiftEnd),720);
  assert.equal(overlapsWorkSlot(daily,workCalendarSlot(day,'18:00')),true);
  assert.equal(overlapsWorkSlot(daily,workCalendarSlot(next,'00:00')),true);
  assert.equal(overlapsWorkSlot(daily,workCalendarSlot(next,'12:00')),false);
  assert.equal(shiftMinutes('08:00','14:00'),360);
  await api.put('workLog',daily);
  const monthly=await api.put('workLog',{...daily,employment:'월급제',shiftStart:'08:00',shiftEnd:'14:00',rate:undefined});
  const state=await api.state();
  assert.equal(state.calc[monthly.id].gross,0);
  const [worker]=monthlyWorkAttendance(state.records.filter(r=>r.type==='workLog'),'2026-11');
  assert.equal(worker.dates.size,1);
  assert.equal(worker.minutes,1080);
  assert.equal(monthly.employment,'급여제');
  assert.equal(worker.employment,'급여제');
  assert.equal((await api.req('/api/records/workLog','POST',{...daily,shiftEnd:''}))[0],400);
});
test('위판 구간은 판매인·원초 종류별로 3일 이상 벌어지면 나누고 이전 구간 시작일·종료일로부터 며칠 만인지 계산한다',()=>{
  const row=(date,seaweedKind='곱창김',seller='백용제')=>({seller,seaweedKind,date,quantity:'10',quantityUnit:'가마'});
  // The example given for this feature: 11-22, 11-23 → 1구간 · 11-28 → 2구간 (6일 만 / 5일 만)
  const [group]=auctionSegments([row('2026-11-28'),row('2026-11-22'),row('2026-11-30'),row('2026-11-23'),row('2026-11-29')]);
  assert.deepEqual(group.segments.map(s=>[s.number,s.start,s.end,s.visits,s.sinceStart,s.sinceEnd,s.entries.length]),[
    [1,'2026-11-22','2026-11-23',2,null,null,2],
    [2,'2026-11-28','2026-11-30',3,6,5,3]
  ]);
  assert.deepEqual([group.count,group.first,group.latest],[5,'2026-11-22','2026-11-30']);
  assert.deepEqual(group.segments[1].entries.map(e=>e.visit),[1,2,3]);
  // A 구간 counts days actually sold: 11-22 and 11-24 (nothing on 11-23) is one 구간 of 2회, not a 3-day span.
  const skipped=auctionSegments([row('2026-11-22'),row('2026-11-24')])[0].segments;
  assert.deepEqual(skipped.map(s=>[s.dates,s.visits]),[[['2026-11-22','2026-11-24'],2]]);
  // Exactly 3 days apart starts a new 구간; 2 days apart does not.
  const boundary=auctionSegments([row('2026-11-23'),row('2026-11-26'),row('2026-11-28')])[0];
  assert.deepEqual(boundary.segments.map(s=>[s.start,s.end]),[['2026-11-23','2026-11-23'],['2026-11-26','2026-11-28']]);
  // A wider 구간 기준 keeps them together.
  assert.equal(auctionSegments([row('2026-11-23'),row('2026-11-26')],4)[0].segments.length,1);
  // 원초 종류 and 판매인 are counted separately; spacing and case in names do not matter.
  const groups=auctionSegments([row('2026-11-22'),row('2026-11-23','일반김'),row('2026-11-24','곱창김',' 백용제 '),row('2026-11-24','곱창김','이성국')]);
  assert.deepEqual(groups.map(g=>[g.seller.trim(),g.seaweedKind,g.count]),[['백용제','곱창김',2],['백용제','일반김',1],['이성국','곱창김',1]]);
  // Several 위판 on the same day stay in one 구간.
  const sameDay=auctionSegments([row('2026-11-22'),row('2026-11-22')])[0].segments[0];
  assert.deepEqual([sameDay.entries.length,sameDay.visits,sameDay.dates],[2,1,['2026-11-22']]);
});
test('새로 입력하는 위판이 몇 구간 몇 회째인지와 이전 구간을 알려 준다',()=>{
  const rows=['2026-11-22','2026-11-23','2026-11-28','2026-12-05'].map(date=>({seller:'백용제',seaweedKind:'곱창김',date}));
  const second=auctionPlacement(rows,{date:'2026-11-29',seller:'백용제',seaweedKind:'곱창김'});
  assert.deepEqual([second.segment.number,second.segment.start,second.segment.visits,second.previous.start,second.previous.end,second.segment.sinceStart,second.segment.sinceEnd],
    [2,'2026-11-28',2,'2026-11-22','2026-11-23',6,5]);
  // Records after the date do not count.
  assert.equal(second.segment.end,'2026-11-29');
  const first=auctionPlacement(rows,{date:'2026-11-20',seller:'백용제',seaweedKind:'곱창김'});
  assert.deepEqual([first.segment.number,first.previous,first.earlierCount],[1,null,0]);
  assert.equal(auctionPlacement(rows,{date:'2026-11-29',seller:'',seaweedKind:'곱창김'}),null);
});
test('위판 기록은 등록된 원초 종류만 받고 종류 이름을 바꿔도 구간이 이어진다',async t=>{
  const api=await open();
  t.after(api.close);
  const entry={date:'2026-12-31',seller:'김 판매인',seaweedKind:'재래',quantity:'3.5',quantityUnit:'망'};
  const kind=await api.put('auctionKind',{name:'재래'});
  await api.put('auctionKind',{name:'히라'});
  await api.put('auctionInterval',entry);
  await api.put('auctionInterval',{...entry,date:'2027-01-02'});
  await api.put('auctionInterval',{...entry,date:'2027-01-01',seaweedKind:'히라'});
  await api.put('auctionInterval',{...entry,date:'2027-01-01',seller:'다른 판매인'});
  const {records}=await api.ok('/api/state');
  const auctions=records.filter(record=>record.type==='auctionInterval');
  const placed=auctionPlacement(auctions,{...entry,date:'2027-01-02',seller:' 김  판매인 '});
  assert.deepEqual([placed.segment.number,placed.segment.start,placed.earlierCount],[1,'2026-12-31',1]);
  assert.equal(auctionPlacement(auctions,{...entry,seaweedKind:'곱창'}).earlierCount,0);
  assert.equal((await api.req('/api/records/auctionInterval','POST',{...entry,quantity:'0'}))[0],400);
  assert.equal((await api.req('/api/records/auctionInterval','POST',{...entry,seaweedKind:'미등록'}))[0],400);
  assert.equal((await api.req('/api/records/auctionKind/'+kind.id,'DELETE',{revision:kind.revision}))[0],400);
  const renamed=await api.ok('/api/records/auctionKind/'+kind.id,'PUT',{...kind,name:'재래김'});
  const updated=(await api.state()).records.filter(record=>record.type==='auctionInterval');
  const renamedGroup=auctionSegments(updated).find(group=>group.seaweedKind===renamed.name&&group.seller==='김 판매인');
  assert.deepEqual(renamedGroup.segments.map(s=>[s.start,s.end]),[['2026-12-31','2027-01-02']]);
  const unused=await api.put('auctionKind',{name:'곱창김'});
  await api.ok('/api/records/auctionKind/'+unused.id,'DELETE',{revision:unused.revision});
});const box=(boxes,loose=0)=>({units:20,boxes,loose});
test('여러 위판 기록을 같은 날로 일괄 저장하고 행 오류가 있으면 모두 취소한다',async t=>{
  const api=await open();
  t.after(api.close);
  await api.put('auctionKind',{name:'재래김'});
  const first={seller:'판매인 가',seaweedKind:'재래김',quantity:'2.5',quantityUnit:'망'};
  const invalid=await api.req('/api/auction-records','POST',{date:day,lines:[first,{...first,quantity:'0'}]});
  assert.equal(invalid[0],400);
  assert.match(invalid[1].error,/2번째 행/);
  assert.equal((await api.state()).records.filter(r=>r.type==='auctionInterval').length,0);
  const saved=await api.ok('/api/auction-records','POST',{date:day,lines:[
    first,{...first,date:next,seller:'판매인 나',quantity:'120',quantityUnit:'kg'}
  ]});
  assert.deepEqual(saved.map(r=>[r.date,r.seller,r.quantityUnit]),[[day,'판매인 가','망'],[day,'판매인 나','kg']]);
  assert.equal((await api.state()).records.filter(r=>r.type==='auctionInterval').length,2);
});
const invoice={date:day,supplier:'공급자',recipient:'공급받는 자',amount:5600,approval:'ABC123'};
async function open(path=':memory:'){
  const server=application(path);
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const url='http://127.0.0.1:'+server.address().port;
  async function req(path,method='GET',body){
    const response=await fetch(url+path,{method,...(body===undefined?{}:{headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})});
    return [response.status,await response.json()];
  }
  async function ok(path,method,body){
    const [status,result]=await req(path,method,body);
    assert.ok(status<300,JSON.stringify(result));
    return result;
  }
  return {url,req,ok,state:()=>ok('/api/state'),put:(type,body)=>ok('/api/records/'+type,'POST',body),
    close:()=>new Promise(resolve=>server.close(resolve))};
}
const createBatch=(api,date=day)=>api.put('batch',{date,issued:'미발행'});
test('원초품목 필수, 계산서 차액 사유, 지급 수수료 변경 확인',async t=>{
  const api=await open();t.after(api.close);
  const path='/api/records/kelp';
  const data={date:day,producer:'생산자',region:'전남',port:'목포',weights:['120'],rate:1000};
  assert.match((await api.req(path,'POST',data))[1].error,/원초품목/);
  const item=(await api.put('purchaseItem',{name:'곱창김'})).name;
  assert.match((await api.req(path,'POST',{...data,item}))[1].error,/지급 필요 여부/);
  const purchase=await api.ok(path,'POST',{...data,item,feeRequired:'지급 필요',feeRate:200,feePaid:'지급',feeDate:day,feeMethod:'현금'});
  const putPath=path+'/'+purchase.id;
  const mismatch={...purchase,invoiceStatus:'발행',invoiceDate:day,invoiceIssuer:'위판장',invoiceAmount:900};
  assert.match((await api.req(putPath,'PUT',mismatch))[1].error,/차이 사유/);
  const issued=await api.ok(putPath,'PUT',{...mismatch,invoiceDifferenceReason:'100원 정산 할인'});
  assert.equal(issued.invoiceDifferenceReason,'100원 정산 할인');
  assert.match((await api.req(putPath,'PUT',{...issued,feeRequired:'지급 불필요'}))[1].error,/이미 지급한/);
  await api.ok(putPath,'PUT',{...issued,feeRequired:'지급 불필요',confirmPaidFeeChange:true});
  assert.equal((await api.state()).rows[0].auctionPaid,0);
});
test('파래대금 부분지급과 전액 지급 및 계좌 정보 저장',async t=>{
  const api=await open();t.after(api.close);
  const batch=await createBatch(api);
  const green=await api.put('green',{batch:batch.id,date:day,supplier:'파래 공급처',nets:'2',rate:10000});
  const first=await api.put('purchasePayment',{purchase:green.id,date:day,method:'계좌이체',amount:5000,
    bank:'수협',accountNumber:'001-234',accountHolder:'공급처'});
  assert.equal(first.accountNumber,'001-234');
  const owing=(await api.state()).calc[green.id].balance;
  assert.equal(owing,15000);
  await api.put('purchasePayment',{purchase:green.id,date:next,method:'현금',amount:owing});
  assert.deepEqual((await api.state()).calc[green.id].balance,0);
  const raw=await api.put('kelp',{batch:batch.id,date:day,producer:'생산자',region:'전남',port:'목포',
    weights:['120'],rate:10000,item:(await api.put('purchaseItem',{name:'곱창김'})).name,feeRequired:'지급 불필요'});
  await api.put('purchasePayment',{purchase:raw.id,date:day,method:'현금',amount:1000});
  for(const [type,included,excluded] of [['green','파래대금 지급','원초대금 지급'],['kelp','원초대금 지급','파래대금 지급']]){
    const response=await fetch(api.url+'/api/export.csv?type=purchasePayment&purchaseType='+type);
    const file=await response.text();
    assert.ok(file.includes(included));
    assert.ok(!file.includes(excluded));
  }
});
test('원초품목을 관리하고 중량 합계와 정수 망수 기본값을 적용한다',async t=>{
  const api=await open();t.after(api.close);
  const item=await api.put('purchaseItem',{name:'곱창김'});
  const raw=await api.put('kelp',{date:day,item:item.name,producer:'생산자',region:'전남',port:'목포',weights:['120.125','60.375'],
    rate:10000,feeRate:500,feePaid:'미지급',feeRequired:'지급 필요'});
  assert.deepEqual([raw.priceMode,raw.feeMode],['정수','정수']);
  const changed=await api.ok('/api/records/purchaseItem/'+item.id,'PUT',{...item,name:'돌김'});
  await api.ok('/api/records/purchaseItem/'+changed.id,'DELETE',{revision:changed.revision});
  const state=await api.state();
  assert.equal(state.records.find(r=>r.id===raw.id).item,'곱창김');
  assert.deepEqual([state.calc[raw.id].weight,state.calc[raw.id].gross,state.calc[raw.id].fee],[180.5,10000,500]);
});
test('소수 망수 계산 방식은 위판금액에만 적용한다',async t=>{
  const api=await open();t.after(api.close);
  const item=await api.put('purchaseItem',{name:'곱창김'});
  const data={date:day,item:item.name,producer:'생산자',region:'전남',port:'목포',weights:['11751'],
    rate:10000,priceMode:'소수',feeMode:'소수',feeRate:1000,feeRequired:'지급 필요'};
  const cases=[
    [undefined,97.925,979250],
    ['소수 첫째 자리까지 (이하 버림)',97.9,979000],
    ['소수 둘째 자리까지 (이하 버림)',97.92,979200],
    ['0.5망 단위 내림',97.5,975000]
  ];
  for(const [pricePrecision,nets,gross] of cases){
    const raw=await api.put('kelp',{...data,pricePrecision});
    const amounts=(await api.state()).calc[raw.id];
    assert.deepEqual([amounts.priceNets,amounts.gross,amounts.fee],[nets,gross,97925]);
  }
});
test('근무일지는 일당과 일부 지급 잔액을 계산한다',async t=>{
  const api=await open();t.after(api.close);
  const log=await api.put('workLog',{date:day,name:'근로자',workUnits:'0.5',rate:120000,paid:30000,paidDate:next});
  const state=await api.state();
  assert.deepEqual([state.calc[log.id].gross,state.calc[log.id].paid,state.calc[log.id].balance],[60000,30000,30000]);
  assert.equal((await api.req('/api/records/workLog','POST',{...log,paid:60001}))[0],400);
  await api.ok('/api/records/workLog/'+log.id,'PUT',{...log,paid:60000});
  assert.equal((await api.state()).calc[log.id].balance,0);
});
test('생산 제품 구분과 속당 중량은 선택 입력이며 저장 후 조회된다',async t=>{
  const api=await open();t.after(api.close);
  const batch=await createBatch(api);
  const base={batch:batch.id,date:day,product:'마른김',status:'생산중',...box(1)};
  const plain=await api.put('production',base);
  const typed=await api.put('production',{...base,productStyle:'히라',productWeight:'325.5'});
  const state=await api.state();
  const saved=state.records.find(r=>r.id===typed.id);
  assert.deepEqual([saved.productStyle,saved.productWeight,state.calc[typed.id].quantity],['히라','325.5',20]);
  assert.equal(plain.productStyle,undefined);
  assert.equal((await api.req('/api/records/production','POST',{...base,productWeight:'0'}))[0],400);
});
test('공장 직판매는 저장 시점의 생산상태를 유지하고 재고 반영을 집계한다',async t=>{
  const api=await open();t.after(api.close);
  const batch=await createBatch(api);
  const production=await api.put('production',{batch:batch.id,date:day,product:'마른김',status:'생산중',...box(5)});
  const data={production:production.id,date:day,kind:'공장 직판매',rate:100};
  const early=await api.put('sale',{...data,quantity:10});
  const active=(await api.state()).calc[production.id];
  assert.deepEqual([active.quantity,active.stock],[110,100]);
  await api.ok('/api/records/production/'+production.id,'PUT',{...production,status:'생산완료'});
  const finished=await api.put('sale',{...data,date:next,quantity:5});
  const edited=await api.ok('/api/records/sale/'+early.id,'PUT',{...early,quantity:12});
  assert.equal(edited.productionStatusAtSale,'생산중');
  assert.equal(finished.productionStatusAtSale,'생산완료');
  const row=(await api.state()).rows.find(r=>r.id===batch.id);
  assert.deepEqual([row.earlyDirectSales,row.completedDirectSales,row.warehouse],[12,5,83]);
  const saved=(await api.state()).records.find(r=>r.id===production.id);
  await api.ok('/api/records/production/'+production.id,'PUT',{...saved,boxes:4,loose:10,completedDate:day,completionQuantityBasis:'실물 수량'});
  let state=await api.state();
  assert.deepEqual([state.calc[production.id].quantity,state.calc[production.id].stock],[102,85]);
  await api.ok('/api/records/sale/'+finished.id,'PUT',{...finished,productionStatusAtSale:'생산중'});
  state=await api.state();
  assert.deepEqual([state.calc[production.id].quantity,state.calc[production.id].stock],[107,90]);
  const preLoad=await api.put('load',{production:production.id,date:day,kind:'일반상차',method:'화물',
    purpose:'위탁판매',destination:'위탁처',dispatchTiming:'생산중',...box(1)});
  await api.put('adjustment',{kind:'반품',load:preLoad.id,date:day,quantity:3,memo:'완료 전 반품'});
  await api.put('adjustment',{kind:'감소 조정',production:production.id,date:next,quantity:2,memo:'완료 후 감소'});
  state=await api.state();
  assert.deepEqual([state.calc[production.id].completionOffset,state.calc[production.id].quantity,state.calc[production.id].stock],[17,124,88]);
  const sample=await api.put('load',{production:production.id,date:day,kind:'샘플상차',method:'직접전달',
    purpose:'샘플',destination:'샘플 전달처',...box(1),sampleTiming:'생산중 샘플상차'});
  state=await api.state();
  assert.deepEqual([state.calc[production.id].quantity,state.calc[production.id].stock],[144,88]);
  await api.ok('/api/records/load/'+sample.id,'PUT',{...sample,sampleTiming:'생산완료 후 샘플상차'});
  state=await api.state();
  assert.deepEqual([state.calc[production.id].quantity,state.calc[production.id].stock],[124,68]);
  assert.equal(state.stock.find(r=>r.id===sample.id).sample,true);
  await api.put('adjustment',{kind:'반품',load:sample.id,date:next,quantity:4,memo:'샘플 반품'});
  state=await api.state();
  assert.deepEqual([state.calc[sample.id].stock,state.calc[production.id].stock],[16,72]);
  const sameDayLoad=await load(api,production,'위탁판매',1);
  assert.equal(sameDayLoad.dispatchTiming,'생산완료 후');
  await api.put('adjustment',{kind:'반품',load:sameDayLoad.id,date:day,quantity:3,memo:'완료 후 같은 날 반품'});
  state=await api.state();
  assert.deepEqual([state.calc[production.id].quantity,state.calc[production.id].stock],[124,55]);
});
test('화물 상차는 중량, 지급 여부와 매입계산서를 기록한다',async t=>{
  const api=await open();t.after(api.close);
  const batch=await createBatch(api);
  const production=await api.put('production',{batch:batch.id,date:day,product:'마른김',status:'생산중',...box(5)});
  const data={production:production.id,date:day,kind:'일반상차',method:'화물',purpose:'일반 이동',
    destination:'창고',...box(1),freightWeight:'1250.5'};
  const free=await api.put('load',{...data,freightRequired:'지급 불필요'});
  assert.equal(free.freightWeight,'1250.5');
  const expense={...data,freightRequired:'지급 필요',freightCost:55000,freightPaid:'지급'};
  const [invalid]=await api.req('/api/records/load','POST',expense);
  assert.equal(invalid,400);
  const paid=await api.put('load',{...expense,freightPaidDate:day,freightPaidMethod:'계좌이체',
    freightInvoiceStatus:'발행',freightInvoiceDate:day,freightInvoiceIssuer:'화물사',freightInvoiceAmount:55000});
  const saved=(await api.state()).records.find(r=>r.id===paid.id);
  assert.deepEqual([saved.freightCost,saved.freightPaid,saved.freightInvoiceIssuer],[55000,'지급','화물사']);
  const pending=await api.put('load',{...expense,freightPaid:'미지급'});
  const sold=await api.put('sale',{production:production.id,date:day,kind:'공장 직판매',quantity:10,rate:5000});
  const offset=await api.put('receipt',{sale:sold.id,freightLoad:pending.id,date:day,method:'화물비 상계',amount:50000});
  const state=await api.state();
  assert.deepEqual([state.calc[sold.id].balance,state.calc[sold.id].status,state.calc[pending.id].freightBalance],
    [0,'정산완료',5000]);
  const summary=state.rows.find(r=>r.id===batch.id);
  assert.equal(summary.received,0);
  assert.equal(summary.freightCost,110000);
  assert.equal(summary.freightPaid,55000);
  assert.equal((await api.req('/api/records/receipt','POST',{...offset,freightLoad:paid.id,amount:1}))[0],400);
});
test('관리번호별 완료 상태가 관련 업무에 따라 바뀐다',async t=>{
  const api=await open();t.after(api.close);
  const raw=await api.put('kelp',{date:day,producer:'생산자',region:'전남',port:'목포',weights:['120'],
    priceMode:'소수',rate:1000,feeMode:'정수',feeRate:0,feePaid:'미지급',feeRequired:'지급 불필요',
    item:(await api.put('purchaseItem',{name:'곱창김'})).name,
    invoiceStatus:'발행',invoiceDate:day,invoiceIssuer:'위판장',invoiceAmount:1000});
  let current=()=>api.state().then(state=>state.calc[raw.batch]);
  assert.equal((await current()).completion,'미완료');
  await api.put('purchasePayment',{purchase:raw.id,date:day,method:'현금',amount:1000});
  const production=await api.put('production',{batch:raw.batch,date:day,product:'마른김',status:'생산완료',...box(1)});
  const sold=await api.put('sale',{production:production.id,date:day,kind:'공장 직판매',quantity:20,rate:100});
  await api.put('receipt',{sale:sold.id,date:day,method:'현금',amount:2000});
  assert.equal((await current()).steps['계산서'],'미완료');
  const issued=await api.put('salesInvoice',{...invoice,sale:sold.id,amount:1200});
  const parent=(await api.state()).records.find(row=>row.id===raw.batch);
  const batchLogs=await api.ok('/api/history?q='+encodeURIComponent(parent.code));
  assert.ok(batchLogs.some(entry=>entry.id===issued.id));
  assert.ok(batchLogs.some(entry=>entry.after?.type==='receipt'));
  const logs=await api.ok('/api/history?q='+encodeURIComponent(sold.code)+'&from=2000-01-01');
  assert.ok(logs.some(entry=>entry.id===issued.id) || logs.some(entry=>entry.id===sold.id));
  assert.deepEqual(await api.ok('/api/history?q=missing-fixture'),[]);
  assert.equal((await current()).steps['계산서'],'미완료');
  const last=await api.put('salesInvoice',{...invoice,sale:sold.id,amount:800});
  assert.equal((await current()).steps['계산서'],'완료');
  await api.ok('/api/records/salesInvoice/'+last.id,'DELETE',{revision:last.revision});
  const completeInvoice=await api.ok('/api/records/salesInvoice/'+issued.id,'PUT',{...issued,amount:2000});
  assert.equal((await current()).steps['상차'],'해당 없음');
  assert.equal(raw.feeRequired,'지급 불필요');
  assert.equal((await current()).steps['위판수수료'],'해당 없음');
  const noFee=await api.ok('/api/records/kelp/'+raw.id,'PUT',{...raw,feeRequired:'지급 불필요',feeRate:200});
  assert.equal((await current()).steps['위판수수료'],'해당 없음');
  assert.equal((await api.state()).calc[raw.id].fee,0);
  assert.equal((await current()).completion,'완료');
  const feeDue=await api.ok('/api/records/kelp/'+raw.id,'PUT',{...noFee,feeRequired:'지급 필요'});
  assert.equal((await api.state()).calc[raw.id].fee,200);
  assert.equal((await current()).steps['위판수수료'],'미완료');
  assert.equal((await current()).steps['계산서'],'미완료');
  await api.ok('/api/records/kelp/'+raw.id,'PUT',{...feeDue,feePaid:'지급',feeDate:day,feeMethod:'이체',
    feeInvoiceStatus:'발행',feeInvoiceDate:day,feeInvoiceIssuer:'중매인',feeInvoiceAmount:200});
  assert.equal((await current()).completion,'완료');
  await api.ok('/api/records/salesInvoice/'+completeInvoice.id,'DELETE',{revision:completeInvoice.revision});
  assert.equal((await current()).completion,'미완료');
});
test('같은 날 원초매입 세 건을 묶고 계산서 상태는 건별로 보관한다',async t=>{
  const api=await open();t.after(api.close);
  const data={date:day,producer:'생산자',region:'전남',port:'목포',weights:['120'],
    priceMode:'소수',rate:10000,feeMode:'정수',feeRate:500,feePaid:'미지급',feeRequired:'지급 필요',
    item:(await api.put('purchaseItem',{name:'곱창김'})).name};
  const invoice={invoiceStatus:'발행',invoiceDate:day,invoiceIssuer:'위판장',invoiceAmount:10000};
  const [one,two,three]=await Promise.all([
    api.put('kelp',{...data,...invoice,broker:'첫 번째 중매인'}),
    api.put('kelp',{...data,invoiceStatus:'미발행',broker:'두 번째 중매인'}),
    api.put('kelp',{...data,broker:'세 번째 중매인',feeInvoiceStatus:'발행',feeInvoiceDate:day,feeInvoiceIssuer:'중매인',feeInvoiceAmount:500})
  ]);
  assert.equal(new Set([one.batch,two.batch,three.batch]).size,1);
  assert.equal(new Set([one.code,two.code,three.code]).size,3);
  const state=await api.state();
  assert.equal(state.records.filter(r=>r.type==='batch').length,1);
  assert.equal(one.invoiceStatus,'발행');
  assert.equal(two.invoiceStatus,'미발행');
  assert.equal(three.feeInvoiceStatus,'발행');
  const green=await api.put('green',{...invoice,batch:one.batch,date:day,supplier:'공급처',nets:'1',rate:10000});
  assert.equal(green.invoiceStatus,'발행');
  assert.match((await api.req('/api/records/kelp','POST',{...data,invoiceStatus:'발행'}))[1].error,/발행일자/);
  const separate=await createBatch(api);
  assert.equal(separate.code,'20261120-002');
  assert.match((await api.req('/api/records/kelp','POST',data))[1].error,/매입관리번호를 선택/);
  const linked=await api.put('kelp',{...data,batch:separate.id});
  assert.equal(linked.batch,separate.id);
  const blocked=await api.req('/api/records/batch/'+separate.id,'DELETE',{revision:separate.revision});
  assert.equal(blocked[0],400);
  assert.match(blocked[1].error,new RegExp(linked.code));
  const edited=await api.ok('/api/records/batch/'+separate.id,'PUT',{...separate,memo:'관리번호 비고 수정'});
  assert.equal(edited.memo,'관리번호 비고 수정');
  assert.equal((await api.state()).records.find(r=>r.id===linked.id).batch,separate.id);
  const invalid=await api.req('/api/records/kelp','POST',{...data,newBatch:true,weights:[]});
  assert.equal(invalid[0],400);
  assert.equal((await api.state()).records.filter(r=>r.type==='batch').length,2);
  const distinct=await api.put('kelp',{...data,newBatch:true});
  assert.equal((await api.state()).records.find(r=>r.id===distinct.batch).code,'20261120-003');
});
const prod=(api,batch,boxes)=>api.put('production',{batch:batch.id,date:day,product:'마른김',status:'생산중',...box(boxes)});
const load=(api,p,purpose,boxes)=>api.put('load',{production:p.id,date:day,kind:purpose==='샘플'?'샘플상차':'일반상차',
  method:'화물',purpose,destination:'목포 상차처',...box(boxes)});
const sale=(api,links,kind,quantity,commission)=>api.put('sale',{...links,kind,date:day,buyer:'구매처',quantity,rate:1000,commission});
test('단가 미정인 생산중 직판매는 생산량에 합산되고 금액 확정 후 미수 잔액을 계산한다',async t=>{
  const api=await open();t.after(api.close);
  const product=await prod(api,await createBatch(api),1);
  const raw=await api.put('sale',{production:product.id,date:day,kind:'공장 직판매',quantity:5});
  let {calc}=await api.state();
  assert.deepEqual([calc[product.id].quantity,calc[product.id].stock],[25,20]);
  assert.equal(calc[raw.id].balance,null);
  assert.equal(calc[raw.id].status,'미수 · 단가 미정');
  const receipt={sale:raw.id,date:day,method:'계좌이체',amount:2000};
  assert.equal((await api.req('/api/records/receipt','POST',receipt))[0],400);
  await api.ok('/api/records/sale/'+raw.id,'PUT',{...raw,rate:1000});
  await api.put('receipt',receipt);
  ({calc}=await api.state());
  assert.equal(calc[raw.id].balance,3000);
  assert.equal(calc[product.id].stock,20);

  await api.put('contractProductItem',{name:'마른김'});
  const order=await api.put('contractOrder',{date:day,client:'의뢰인',product:'마른김'});
  const p=await api.put('contractProduct',{contractOrder:order.id,date:day,status:'생산완료',...box(1)});
  const dispatch=await api.put('contractDispatch',{contractProduct:p.id,date:day,purpose:'위탁판매',destination:'위탁처',...box(1)});
  const contract=await api.put('contractSale',{contractDispatch:dispatch.id,date:day,quantity:5,commission:'5'});
  ({calc}=await api.state());
  assert.equal(calc[contract.id].ratePending,true);
  assert.equal(calc[dispatch.id].stock,15);
  await api.ok('/api/records/contractSale/'+contract.id,'PUT',{...contract,rate:1000});
  ({calc}=await api.state());
  assert.equal(calc[contract.id].net,4750);
  assert.equal(calc[contract.id].ratePending,false);
});
test('매입부터 위탁 정산·직판매·반품까지 전 과정',async t=>{
  const api=await open(); t.after(api.close);
  const b=await createBatch(api), b2=await createBatch(api,next);
  assert.equal(b.code,'20261120-001'); assert.equal(b2.code,'20261121-001');
  const kelp=await api.put('kelp',{batch:b.id,date:day,producer:'김 생산자',region:'전남',port:'목포',weights:['120','60.001'],
    priceMode:'소수',rate:10001,feeMode:'정수',feeRate:700,feePaid:'지급',feeDate:next,feeMethod:'계좌이체',
    item:(await api.put('purchaseItem',{name:'곱창김'})).name,feeRequired:'지급 필요'});
  const green=await api.put('green',{batch:b.id,date:day,supplier:'공급처',nets:'2.500',rate:2000});
  await api.put('purchasePayment',{purchase:kelp.id,date:day,method:'이체',amount:1000});
  await api.put('purchasePayment',{purchase:kelp.id,date:next,method:'이체',amount:2000});
  await api.put('purchasePayment',{purchase:green.id,date:day,method:'현금',amount:1000});
  await api.put('expense',{batch:b.id,date:day,item:'전기료',amount:2500,paid:1200,paidDate:next});
  const p=await prod(api,b,10), p2=await prod(api,b,2);
  const l=await load(api,p,'위탁판매',6);
  assert.equal((await api.state()).rows[0].gross,0);
  await load(api,p2,'샘플',1);
  const factoryLoad=await load(api,p,'공장 직판매',1);
  const s=await sale(api,{load:l.id},'위탁판매',80,'7.000');
  await sale(api,{load:l.id},'위탁판매',10,'5');
  await sale(api,{load:factoryLoad.id},'공장 직판매',10);
  const direct=await sale(api,{production:p.id},'공장 직판매',30);
  await api.put('receipt',{sale:s.id,date:day,method:'이체',amount:10000});
  await api.put('receipt',{sale:s.id,date:next,method:'이체',amount:20000});
  const directReceipt=await api.put('receipt',{sale:direct.id,date:day,method:'현금',amount:30000});
  await api.put('salesInvoice',{sale:s.id,...invoice});
  const feeInvoice=await api.put('feeInvoice',{sale:s.id,...invoice});
  await api.put('salesInvoice',{sale:s.id,...invoice,approval:'ABC124'});
  const a=await api.put('adjustment',{kind:'반품',load:l.id,date:next,quantity:15,memo:'판매 잔량 회수'});
  const state=await api.state(), row=state.rows[0];
  assert.deepEqual([row.production,row.warehouse,row.consignment,row.inTransit,row.samples,row.returned,row.sold],[280,105,35,10,20,15,130]);
  assert.deepEqual([row.kelp,row.green,row.auctionFee,row.productionCost,row.gross,row.commission,row.net,row.profit,row.cash],
    [15002,5000,700,2500,130000,6100,123900,100698,54100]);
  assert.equal(state.calc[kelp.id].balance,12002);
  assert.equal(state.calc[s.id].balance,44400);
  assert.equal(state.calc[s.id].status,'일부입금');
  assert.equal(state.calc[direct.id].status,'입금완료');
  assert.equal(state.calc[s.id].feeInvoices,1);
  assert.equal(state.calc[s.id].salesInvoices,2);
  const period=(await api.ok('/api/state?from='+next+'&to='+next)).rows[0];
  assert.deepEqual([period.profit,period.cash,period.received,period.auctionPaid],[0,16100,20000,700]);
  const earlier=(await api.ok('/api/state?to='+day)).rows[0];
  assert.deepEqual([earlier.warehouse,earlier.consignment],[90,50]);
  const changed=await api.ok('/api/records/batch/'+b.id,'PUT',{...b,code:'20261120-099'});
  assert.equal(changed.id,b.id);
  assert.equal((await api.state()).records.find(r=>r.id===s.id).load,l.id);
  assert.equal((await api.req('/api/records/batch/'+b.id,'PUT',{...b,code:'20261120-055'}))[0],400);
  assert.match((await api.req('/api/records/load/'+l.id,'DELETE',{revision:l.revision}))[1].error,/참조/);
  assert.match((await api.req('/api/records/production/'+p.id,'PUT',{...p,boxes:1}))[1].error,/재고 부족/);
  assert.match((await api.req('/api/records/receipt','POST',{sale:s.id,date:day,method:'이체',amount:44401}))[1].error,/초과/);
  assert.match((await api.req('/api/records/feeInvoice','POST',{sale:direct.id,...invoice}))[1].error,/위탁판매/);
  await api.ok('/api/records/feeInvoice/'+feeInvoice.id,'DELETE',{revision:feeInvoice.revision});
  await api.ok('/api/records/adjustment/'+a.id,'DELETE',{revision:a.revision});
  await api.ok('/api/records/receipt/'+directReceipt.id,'DELETE',{revision:directReceipt.revision});
  const updated=await api.state();
  assert.equal(updated.rows[0].warehouse,90);
  assert.equal(updated.rows[0].profit,row.profit);
  assert.equal(updated.calc[direct.id].status,'미입금');
  const history=await api.ok('/api/history');
  const change=history.find(r=>r.action==='수정'&&r.id===b.id);
  assert.deepEqual([change.before.code,change.after.code],[b.code,changed.code]);
});
test('같은 매입관리번호의 위탁 상차를 다른 단가로 일괄 저장하며 실패 시 전부 취소한다',async t=>{
  const api=await open();t.after(api.close);
  const batch=await createBatch(api);
  const p=await prod(api,batch,4);
  const first=await load(api,p,'위탁판매',1);
  const second=await load(api,p,'샘플',1);
  const firstLine={load:first.id,quantity:10,rate:1500,commission:'5'};
  const secondLine={load:second.id,quantity:20,rate:1800,commission:'10'};
  const payload={batch:batch.id,date:day,buyer:'구매자'};
  const [status]=await api.req('/api/combined-sales','POST',{...payload,lines:[firstLine,{...secondLine,quantity:21}]});
  assert.equal(status,400);
  assert.equal((await api.state()).records.filter(r=>r.type==='sale').length,0);
  const saved=await api.ok('/api/combined-sales','POST',{...payload,lines:[firstLine,secondLine]});
  const state=await api.state();
  assert.deepEqual(saved.map(r=>[r.code,r.load,state.calc[r.id].net]),[['S01',first.id,14250],['S02',second.id,32400]]);
  assert.deepEqual([state.calc[first.id].stock,state.calc[second.id].stock],[10,0]);
  assert.ok(saved[0].saleGroup&&saved[0].saleGroup===saved[1].saleGroup);
  const deposit={date:day,time:'15:30',method:'계좌이체',payer:'구매자'};
  const invalid=await api.req('/api/combined-receipts','POST',{...deposit,lines:[
    {sale:saved[0].id,amount:14250},{sale:saved[1].id,amount:32401}]});
  assert.equal(invalid[0],400);
  assert.equal((await api.state()).records.filter(r=>r.type==='receipt').length,0);
  const receipts=await api.ok('/api/combined-receipts','POST',{...deposit,lines:[
    {sale:saved[0].id,amount:14250},{sale:saved[1].id,amount:5750}]});
  assert.ok(receipts[0].receiptGroup&&receipts[0].receiptGroup===receipts[1].receiptGroup);
  assert.ok(receipts.every(r=>r.time==='15:30'));
  const updated=await api.state();
  assert.deepEqual(saved.map(r=>updated.calc[r.id].balance),[0,26650]);
  const free=await api.put('sale',{load:first.id,date:day,kind:'위탁판매',quantity:1,rate:0});
  assert.equal((await api.state()).calc[free.id].status,'입금대상없음');
});
test('개별 생산자는 매입번호를 넘어 묶음 판매하고 혼합 생산은 분리한다',async t=>{
  const api=await open();t.after(api.close);
  const first=await createBatch(api), second=await createBatch(api);
  const raw={date:day,producer:'김 생산자',region:'전남',port:'목포',weights:['120'],rate:10000,
    feeRequired:'지급 불필요',item:(await api.put('purchaseItem',{name:'곱창김'})).name};
  for(const batch of [first,second]) await api.put('kelp',{...raw,batch:batch.id});
  const production={date:day,product:'마른김',status:'생산중',...box(1)};
  const a=await api.put('production',{...production,batch:first.id,producerName:raw.producer});
  const b=await api.put('production',{...production,batch:second.id,producerName:raw.producer});
  const mixed=await api.put('production',{...production,batch:first.id});
  const [loadA,loadB,loadMixed]=await Promise.all([a,b,mixed].map(p=>load(api,p,'위탁판매',1)));
  const line=load=>({load:load.id,quantity:10,rate:1000});
  const payload={date:day,group:'producer:'+raw.producer};
  assert.equal((await api.req('/api/combined-sales','POST',{...payload,lines:[line(loadA),line(loadMixed)]}))[0],400);
  const sales=await api.ok('/api/combined-sales','POST',{...payload,lines:[line(loadA),line(loadB)]});
  assert.equal(sales.length,2);
  assert.equal((await api.state()).calc[loadMixed.id].stock,20);
});
test('묶음 화물상차는 매입관리번호별 재고와 차량당 화물비 한 건을 기록한다',async t=>{
  const api=await open();t.after(api.close);
  const first=await prod(api,await createBatch(api),2);
  const second=await prod(api,await createBatch(api),3);
  const payload={date:day,time:'09:20',destination:'위탁처',broker:'중개인',freightWeightClass:'5톤',
    freightRequired:'지급 필요',freightCost:280000,lines:[{production:first.id,quantity:32,sampleQuantity:8},{production:second.id,quantity:60}]};
  assert.equal((await api.req('/api/combined-load','POST',{...payload,lines:[{...payload.lines[0],sampleQuantity:9},payload.lines[1]]}))[0],400);
  const [master,sample,member]=await api.ok('/api/combined-load','POST',payload);
  assert.equal(master.freightCost,280000);
  assert.deepEqual([sample.freightOwner,sample.purpose,sample.sampleTiming,sample.freightCost],
    [master.id,'샘플','생산중 샘플상차',undefined]);
  assert.equal(member.freightOwner,master.id);
  assert.equal(member.time,'09:20');
  assert.equal(member.freightCost,undefined);
  let state=await api.state();
  assert.deepEqual([state.calc[first.id].stock,state.calc[second.id].stock],[0,0]);
  assert.deepEqual(state.rows.map(row=>row.freightCost),[112000,168000]);
  await api.ok('/api/records/load/'+master.id,'PUT',{...master,destination:'새 위탁처'});
  state=await api.state();
  assert.equal(state.records.find(r=>r.id===member.id).destination,'새 위탁처');
  assert.equal(state.records.find(r=>r.id===sample.id).purpose,'샘플');
  assert.equal(state.stock.find(r=>r.id===sample.id).balance,8);
  const sale=await api.put('sale',{load:member.id,date:day,kind:'위탁판매',quantity:2,rate:10000});
  const offset=await api.put('receipt',{sale:sale.id,freightLoad:master.id,date:day,method:'화물비 상계',amount:20000});
  state=await api.state();
  assert.equal(state.calc[master.id].freightBalance,260000);
  const currentMaster=state.records.find(r=>r.id===master.id);
  const masterPath='/api/records/load/'+master.id;
  assert.equal((await api.req(masterPath,'DELETE',{revision:currentMaster.revision}))[0],400);
  await api.ok('/api/records/receipt/'+offset.id,'DELETE',{revision:offset.revision});
  await api.ok(masterPath,'DELETE',{revision:currentMaster.revision});
  state=await api.state();
  assert.ok(!state.records.some(r=>r.id===master.id));
  assert.equal(state.records.find(r=>r.id===member.id).freightOwner,undefined);
  assert.equal(state.records.find(r=>r.id===member.id).freightCost,280000);
  assert.equal(state.records.find(r=>r.id===sample.id).freightOwner,member.id);
  assert.equal(state.calc[first.id].stock,32);
  assert.equal(state.calc[member.id].freightBalance,280000);
  assert.equal(state.records.find(r=>r.id===sale.id).load,member.id);
});
test('미래 생산량·재고 이동 중복 및 샘플의 공장 직판매 차단',async t=>{
  const api=await open();t.after(api.close);
  const b=await createBatch(api), p=await prod(api,b,2);
  const l=await load(api,p,'위탁판매',1);
  const sample=await load(api,p,'샘플',1);
  await sale(api,{load:l.id},'위탁판매',15,'0');
  const bad=await api.req('/api/records/sale','POST',{load:l.id,kind:'위탁판매',date:day,quantity:6,rate:1});
  assert.match(bad[1].error,/재고 부족/);
  assert.match((await api.req('/api/records/sale','POST',{load:sample.id,kind:'공장 직판매',date:day,quantity:1,rate:1}))[1].error,/상차목적/);
  assert.match((await api.req('/api/records/sale','POST',{production:p.id,kind:'공장 직판매',productionStatusAtSale:'생산완료',date:day,quantity:1,rate:1}))[1].error,/재고 부족/);
  const zero=await prod(api,b,0);
  assert.match((await api.req('/api/records/load','POST',{production:zero.id,date:day,kind:'일반상차',method:'택배',purpose:'위탁판매',destination:'판매처',...box(1)}))[1].error,/재고 부족/);
});
test('첨부 교체·다운로드, SQLite 재시작, 원자적 백업 복원, CSV 및 Excel',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'seaweed-ledger-')), path=join(dir,'ledger.sqlite');
  let api;
  t.after(async()=>{if(api) await api.close();rmSync(dir,{recursive:true,force:true});});
  api=await open(path);
  const b=await createBatch(api);
  const attachment={name:'계산서.pdf',mime:'application/pdf',data:Buffer.from('%PDF-1.7\n확인').toString('base64')};
  const file=await api.put('file',{invoice:b.id,attachment});
  assert.equal(file.attachment.data,undefined);
  const backupResponse=await fetch(api.url+'/api/backup');
  const backup=await backupResponse.json();
  const replaced=await api.ok('/api/records/file/'+file.id,'PUT',{invoice:b.id,revision:file.revision,attachment:{...attachment,name:'교체.pdf'}});
  assert.equal(replaced.attachment.name,'교체.pdf');
  await api.close();api=await open(path);
  assert.equal((await api.state()).records.find(r=>r.id===file.id).attachment.name,'교체.pdf');
  const broken={...backup,records:backup.records.filter(r=>r.type!=='batch')};
  assert.match((await api.req('/api/restore','POST',broken))[1].error,/참조/);
  await api.ok('/api/restore','POST',backup);
  const downloaded=await fetch(api.url+'/api/file/'+file.id);
  assert.equal(downloaded.headers.get('content-type'),'application/pdf');
  assert.equal(Buffer.from(await downloaded.arrayBuffer()).toString('base64'),attachment.data);
  const restored=(await api.state()).records.find(r=>r.id===file.id);
  assert.equal(restored.attachment.name,attachment.name);
  assert.ok((await api.ok('/api/history')).some(h=>h.action==='복원'));
  const csv=await fetch(api.url+'/api/export.csv');
  assert.match(await csv.text(),/매입관리번호|원초 매입번호/);
  const sheet=await fetch(api.url+'/api/export.xlsx');
  assert.match(sheet.headers.get('content-type'),/spreadsheetml/);
  assert.equal(Buffer.from(await sheet.arrayBuffer()).readUInt32LE(),0x04034b50);
  const page=await fetch(api.url);
  assert.match(await page.text(),/lang="ko"/);
  await api.ok('/api/records/file/'+file.id,'DELETE',{revision:restored.revision});
  assert.equal((await fetch(api.url+'/api/file/'+file.id)).status,404);
});

test('동시 등록, 독립적인 매입계산서 상태와 변경이력',async t=>{
  const api=await open();t.after(api.close);
  const registrations=await Promise.all(Array.from({length:8},()=>api.req('/api/records/batch','POST',{date:day})));
  assert.equal(registrations.filter(([status])=>status===201).length,8);
  assert.equal(new Set(registrations.map(([,r])=>r.code)).size,8);
  const [,b]=registrations.find(([status])=>status===201);
  const last=registrations.map(([,r])=>r).find(r=>r.code==='20261120-008');
  await api.ok('/api/records/batch/'+last.id,'DELETE',{revision:last.revision});
  assert.equal((await createBatch(api)).code,'20261120-009');
  assert.equal((await createBatch(api,next)).code,'20261121-001');
  assert.match((await api.req('/api/records/batch/'+b.id,'PUT',{...b,issued:'발행'}))[1].error,/발행일/);
  const issued=await api.ok('/api/records/batch/'+b.id,'PUT',{...b,issued:'발행',invoiceDate:day,issuer:'위판장',invoiceAmount:555});
  const purchase=await api.put('green',{batch:b.id,date:day,supplier:'공급처',nets:'0.125',rate:12});
  assert.equal((await api.state()).calc[purchase.id].gross,2);
  const pay={date:day,method:'현금',amount:2,purchase:purchase.id};
  const attempts=await Promise.all([api.req('/api/records/purchasePayment','POST',pay),api.req('/api/records/purchasePayment','POST',pay)]);
  assert.deepEqual(attempts.map(x=>x[0]).sort(),[201,400]);
  const state=await api.state();
  assert.equal(state.records.find(r=>r.id===issued.id).issued,'발행');
  assert.equal(state.calc[purchase.id].balance,0);
  assert.equal(state.rows.find(r=>r.id===b.id).green,2);
  for(const asset of ['/app.js','/schema.js','/calculations.js','/style.css']){
    assert.equal((await fetch(api.url+asset)).status,200);
  }
});
test('회사 정보는 한 건만 등록하고 수정 및 백업 복원할 수 있다',async t=>{
  const api=await open();t.after(api.close);
  const profile={name:'테스트수산',businessNumber:'1234567890',address:'사업장 주소',
    representative:'대표자',businessType:'제조업',businessItem:'마른김',phone:'010-0000-0000'};
  const path='/api/records/companyProfile';
  assert.equal((await api.req(path,'POST',{...profile,businessNumber:'1234'}))[0],400);
  const created=await api.put('companyProfile',profile);
  assert.equal(created.businessNumber,'123-45-67890');
  assert.equal((await api.req(path,'POST',profile))[0],400);
  const updated=await api.ok(path+'/'+created.id,'PUT',{...created,name:'수정수산'});
  const backup=await (await fetch(api.url+'/api/backup')).json();
  await api.ok('/api/restore','POST',backup);
  const saved=(await api.state()).records.filter(row=>row.type==='companyProfile');
  assert.equal(saved.length,1);
  assert.deepEqual(saved[0],{...updated,revision:saved[0].revision});
});

test('계정 승인과 업무 권한은 API에서 검증하고 비밀번호 초기화는 세션을 종료한다',async t=>{
  const server=application(':memory:',{accounts:true,password:'설치용-테스트-암호'}).listen(0,'127.0.0.1');
  t.after(()=>server.close());
  await once(server,'listening');
  const url='http://127.0.0.1:'+server.address().port;
  const request=async(path,data,cookie,method=data?'POST':'GET')=>{
    const response=await fetch(url+'/api/'+path,{method,headers:{
      ...(data?{'Content-Type':'application/json'}:{}),...(cookie?{Cookie:cookie}:{})},
      body:data?JSON.stringify(data):undefined});
    return {status:response.status,body:await response.json(),cookie:response.headers.get('set-cookie')?.split(';')[0]};
  };
  assert.equal((await request('state')).status,401);
  assert.equal((await request('auth/setup',{username:'manager',password:'admin-secret'})).status,403);
  const admin=await request('auth/setup',{username:'manager',password:'admin-secret',setupKey:'설치용-테스트-암호'});
  assert.equal(admin.body.user.role,'admin');
  const staff={username:'worker',password:'staff-secret'};
  assert.equal((await request('auth/register',staff)).status,200);
  assert.equal((await request('auth/login',staff)).status,403);
  const {users}= (await request('auth/users',null,admin.cookie)).body;
  const worker=users.find(user=>user.username==='worker');
  assert.equal((await request('auth/users/'+worker.id+'/access',{active:true,role:'staff',permissions:['production']},admin.cookie)).status,200);
  const login=await request('auth/login',staff);
  assert.equal((await request('auth/users',null,login.cookie)).status,403);
  assert.equal((await request('backup',null,login.cookie)).status,403);
  assert.equal((await request('records/sale',{},login.cookie)).status,403);
  const batch=(await request('records/batch',{date:day},admin.cookie)).body;
  const prod=await request('records/production',{batch:batch.id,date:day,product:'마른김',status:'생산중',...box(2)},login.cookie);
  assert.equal(prod.status,201);
  const own=await request('my-records',null,login.cookie);
  assert.equal(own.status,200);
  assert.deepEqual(own.body.map(row=>row.code),[prod.body.code]);
  assert.equal((await request('records/production/'+prod.body.id,{},login.cookie,'DELETE')).status,403);
  assert.equal((await request('auth/users/'+worker.id+'/reset',{password:'temporary-secret'},admin.cookie)).status,200);
  assert.equal((await request('state',null,login.cookie)).status,401);
  const temp=await request('auth/login',{username:staff.username,password:'temporary-secret'});
  assert.equal(temp.body.user.mustChange,true);
  assert.equal((await request('state',null,temp.cookie)).status,403);
  const changed=await request('auth/password',{currentPassword:'temporary-secret',password:'changed-secret'},temp.cookie);
  assert.equal(changed.body.user.mustChange,false);
  assert.equal((await request('state',null,changed.cookie)).status,200);
  const deletePath='auth/users/'+worker.id+'/delete';
  assert.equal((await request(deletePath,{},changed.cookie)).status,403);
  assert.equal((await request('auth/users/'+admin.body.user.id+'/delete',{},admin.cookie)).status,400);
  assert.equal((await request(deletePath,{},admin.cookie)).status,200);
  assert.equal((await request('state',null,changed.cookie)).status,401);
  assert.equal((await request('auth/login',{username:staff.username,password:'changed-secret'})).status,401);
  assert.ok(!(await request('auth/users',null,admin.cookie)).body.users.some(user=>user.id===worker.id));
  assert.ok((await request('state',null,admin.cookie)).body.records.some(row=>row.id===prod.body.id));
  const audit=(await request('history',null,admin.cookie)).body;
  assert.ok(audit.some(row=>row.id===prod.body.id&&row.actor.startsWith('worker (#')));
  assert.ok(audit.some(row=>row.action==='계정 삭제'&&row.before?.name==='worker'));
  const backup=await fetch(url+'/api/backup.sqlite',{headers:{Cookie:admin.cookie}});
  assert.equal(backup.status,200);
  const snapshot=Buffer.from(await backup.arrayBuffer());
  assert.equal(snapshot.subarray(0,15).toString(),'SQLite format 3');
  const restoredDirectory=mkdtempSync(join(tmpdir(),'ledger-recovery-'));
  const restoredPath=join(restoredDirectory,'ledger.sqlite');
  writeFileSync(restoredPath,snapshot);
  const recovered=application(restoredPath,{accounts:true}).listen(0,'127.0.0.1');
  await once(recovered,'listening');
  try{
    const base='http://127.0.0.1:'+recovered.address().port+'/api/';
    const check=await fetch(base+'state',{headers:{Cookie:admin.cookie}});
    assert.equal(check.status,401);
    const login=await fetch(base+'auth/login',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({username:'manager',password:'admin-secret'})});
    assert.equal(login.status,200);
    const state=await (await fetch(base+'state',{headers:{Cookie:login.headers.get('set-cookie').split(';')[0]}})).json();
    assert.ok(state.records.some(row=>row.id===prod.body.id));
  }finally{
    await new Promise(resolve=>recovered.close(resolve));
    rmSync(restoredDirectory,{recursive:true,force:true});
  }
});

test('새 위판 설정과 동일 JSON 재등록 방지를 장부에서 검증한다',async t=>{
  const api=await open();t.after(api.close);
  const setting=await api.put('auctionSettings',{gapDays:4});
  assert.equal(setting.gapDays,4);
  await api.put('auctionKind',{name:'일반김'});
  const input={date:day,source:'json',lines:[{seller:'위판인',seaweedKind:'일반김',quantity:'70',quantityUnit:'가마'}]};
  assert.equal((await api.ok('/api/auction-records','POST',input)).length,1);
  assert.equal((await api.req('/api/auction-records','POST',input))[0],400);
  assert.equal((await api.state()).records.filter(row=>row.type==='auctionImport').length,1);
  const manual=await api.ok('/api/auction-records','POST',{...input,source:undefined});
  assert.equal(manual.length,1);
});

test('판매·입금 발행 문서는 발행 당시 회사와 금액을 유지한다',async t=>{
  const api=await open();t.after(api.close);
  const company=await api.put('companyProfile',{name:'기존 상호',businessNumber:'1234567890'});
  const production=await prod(api,await createBatch(api),2);
  const sale=await api.put('sale',{production:production.id,date:day,kind:'공장 직판매',quantity:5,rate:1000});
  const payment=await api.put('receipt',{sale:sale.id,date:day,method:'현금',amount:2000});
  const statement=await api.put('tradeDocument',{sale:sale.id,date:day,recipient:'거래처'});
  const receipt=await api.put('tradeDocument',{receipt:payment.id,date:day,recipient:'거래처'});
  assert.equal((await api.req('/api/records/tradeDocument','POST',{sale:sale.id,date:day,recipient:'거래처'}))[0],400);
  await api.ok('/api/records/companyProfile/'+company.id,'PUT',{...company,name:'변경 상호'});
  const state=await api.state();
  assert.equal(state.records.find(row=>row.id===statement.id).issuer,'기존 상호');
  assert.equal(statement.amount,5000);
  assert.equal(receipt.amount,2000);
  assert.match(statement.documentNumber,/^ST-/);
  const cancelled=await api.ok('/api/records/tradeDocument/'+statement.id,'PUT',{revision:statement.revision,cancelReason:'오입력 정정'});
  assert.ok(cancelled.cancelledDate);
  assert.equal(cancelled.amount,statement.amount);
  const replacement=await api.put('tradeDocument',{sale:sale.id,date:day,recipient:'거래처',replaces:statement.id});
  assert.equal(replacement.issuer,'변경 상호');
  assert.equal(replacement.replaces,statement.id);
});

test('임가공 재고 조정은 생산량과 별개로 창고 잔량에만 반영한다',async t=>{
  const api=await open();t.after(api.close);
  await api.put('contractProductItem',{name:'일반김'});
  const order=await api.put('contractOrder',{client:'의뢰인',product:'일반김',date:day});
  const production=await api.put('contractProduct',{contractOrder:order.id,date:day,status:'생산중',...box(2)});
  const before=(await api.state()).calc[production.id];
  const adjustment={contractProduct:production.id,date:day,kind:'감소 조정',quantity:3,memo:'파손'};
  await api.put('contractStockAdjustment',adjustment);
  const after=(await api.state()).calc[production.id];
  assert.equal(after.stock,before.stock-3);
  assert.equal(after.quantity,before.quantity);
  assert.equal((await api.req('/api/records/contractStockAdjustment','POST',{...adjustment,quantity:9999}))[0],400);
});

test('임가공 건별 입금과 송금을 누적하고 개별 거래로 보존한다',async t=>{
  const api=await open();t.after(api.close);
  await api.put('contractProductItem',{name:'마른김'});
  const order=await api.put('contractOrder',{date:day,client:'의뢰인',product:'마른김'});
  const product=await api.put('contractProduct',{contractOrder:order.id,date:day,status:'생산완료',...box(2)});
  const sale=await api.put('contractSale',{contractProduct:product.id,date:day,kind:'공장 직판매',quantity:10,rate:1000,proceedsRecipient:'공장'});
  const path='/api/records/contractSale/'+sale.id;
  const deposit=(row,amount,date)=>api.ok(path,'PUT',{revision:row.revision,cashMovement:{kind:'deposit',amount,date,method:'계좌이체'}});
  const first=await deposit(sale,4000,day);
  const second=await deposit(first,6000,next);
  assert.equal(second.proceedsAmount,10000);
  const routing=await api.ok(path,'PUT',{...second,proceedsSettlement:'전액 송금 후 가공료 별도 정산'});
  await api.ok(path,'PUT',{revision:routing.revision,cashMovement:{kind:'remittance',amount:3000,date:next}});
  const state=await api.state();
  assert.equal(state.calc[sale.id].remittanceBalance,7000);
  const cash=state.records.filter(row=>row.type==='contractCashEntry');
  assert.deepEqual(cash.map(row=>row.amount),[4000,6000,3000]);
  const current=state.records.find(row=>row.id===sale.id);
  const corrected=await api.ok(path,'PUT',{revision:current.revision,cashMovement:{
    kind:'deposit',amount:3500,date:day,method:'현금',corrects:cash[0].id,reason:'입금액 대조'
  }});
  assert.equal(corrected.proceedsAmount,9500);
  const updated=await api.state();
  assert.equal(updated.calc[sale.id].remittanceBalance,6500);
  assert.ok(updated.records.some(row=>row.corrects===cash[0].id&&row.reason==='입금액 대조'));
});

test('기존 화물상차를 같은 운행으로 묶고 상차량과 화물비는 보존한다',async t=>{
  const api=await open();t.after(api.close);
  const p=await prod(api,await createBatch(api),3);
  const base={production:p.id,date:day,kind:'일반상차',purpose:'위탁판매',method:'화물',destination:'거래처',
    vehicle:'12가3456',freightWeightClass:'1톤',freightRequired:'지급 불필요',...box(1)};
  const first=await api.put('load',base);
  const second=await api.put('load',base);
  assert.notEqual(first.tripId,second.tripId);
  const result=await api.ok('/api/load-trip','POST',{ids:[first.id,second.id]});
  assert.equal(result.count,2);
  const state=await api.state();
  const loads=[first,second].map(row=>state.records.find(record=>record.id===row.id));
  assert.equal(loads[0].tripId,loads[1].tripId);
  assert.deepEqual(loads.map(row=>row.freightRequired),['지급 불필요','지급 불필요']);
  assert.equal(state.calc[p.id].stock,p.units);
  assert.equal((await api.req('/api/records/load/'+first.id,'PUT',{...loads[0],destination:'다른 곳'}))[0],400);
  const split=await api.ok('/api/load-trip/split','POST',{id:first.id,revision:loads[0].revision});
  assert.notEqual(split.tripId,loads[1].tripId);
});

test('같은 이름의 기존 근무가 있는 날은 근로자 번호 연결 후 같은 일급으로 집계한다',async t=>{
  const api=await open();t.after(api.close);
  const worker=await api.put('workCalendarWorker',{name:'근로자',dailyPay:120000});
  await api.put('workCalendarEntry',{date:day,shift:1,position:1,name:worker.name});
  const entry={date:day,shift:2,position:1,name:worker.name,workerId:worker.id};
  assert.equal((await api.req('/api/records/workCalendarEntry','POST',entry))[0],400);
  const preview=await api.ok('/api/work-calendar-link-person','POST',{date:day,workerId:worker.id,preview:true});
  assert.equal(preview.afterGross,60000);
  assert.ok(!(await api.state()).records.find(row=>row.type==='workCalendarEntry').workerId);
  await api.ok('/api/work-calendar-link-person','POST',{date:day,workerId:worker.id});
  await api.put('workCalendarEntry',entry);
  const rows=calendarPayroll((await api.state()).records,day,day);
  assert.equal(rows.length,1);
  assert.equal(rows[0].gross,120000);
});

test('같은 날의 일급 충돌을 정정하고 기존 지급액과 변경이력을 유지한다',async t=>{
  const api=await open();t.after(api.close);
  const worker=await api.put('workCalendarWorker',{name:'근로자',dailyPay:120000});
  for(const shift of [1,2]) await api.put('workCalendarEntry',{date:day,shift,position:1,name:worker.name,workerId:worker.id});
  await api.ok('/api/work-calendar-payment','POST',{from:day,to:day});
  const backup=await api.ok('/api/backup');
  const entries=backup.records.filter(row=>row.type==='workCalendarEntry');
  entries[1].dailyPay=140000;
  await api.ok('/api/restore','POST',backup);
  const current=(await api.state()).records.filter(row=>['workCalendarEntry','workCalendarPayment'].includes(row.type));
  const request={id:current[0].id,revision:current[0].revision,revisions:current.map(row=>row.revision).sort((a,b)=>a-b),dailyPay:130000};
  assert.equal((await api.req('/api/work-calendar-correct-rate','POST',{...request,revisions:[]}))[0],400);
  assert.equal((await api.req('/api/work-calendar-correct-rate','POST',{...request,dailyPay:110000}))[0],400);
  const result=await api.ok('/api/work-calendar-correct-rate','POST',request);
  assert.equal(result.count,3);
  assert.equal(result.paid,120000);
  assert.equal(result.gross,130000);
  const restored=await api.ok('/api/backup');
  assert.ok(restored.history.some(row=>row.action==='수정'&&row.before?.dailyPay===140000&&row.after?.dailyPay===130000));
});

test('급여 확인에서 미체크 교대는 제외하고 총액이 같아도 지급 대상 변경을 차단한다',async t=>{
  const api=await open();t.after(api.close);
  const first=await api.put('workCalendarWorker',{name:'첫 근로자',dailyPay:120000});
  const second=await api.put('workCalendarWorker',{name:'둘째 근로자',dailyPay:120000});
  const one=await api.put('workCalendarEntry',{date:day,shift:1,position:1,name:first.name,workerId:first.id});
  const base=(await api.state()).records;
  assert.equal(calendarPayrollReview([...base,{...one,shift:2,dailyPay:130000,attendance:'미체크'}],day,day).length,0);
  const expectedSelection=payrollSelectionVersion(base,day,day);
  await api.ok('/api/records/workCalendarEntry/'+one.id,'PUT',{...one,name:second.name,workerId:second.id});
  const params={from:day,to:day,expectedAmount:'60000'};
  assert.equal((await api.req('/api/work-calendar-payment','POST',{...params,expectedSelection}))[0],400);
  const current=(await api.state()).records;
  assert.equal((await api.ok('/api/work-calendar-payment','POST',{...params,
    expectedSelection:payrollSelectionVersion(current,day,day)})).amount,60000);
});

test('기존 상차를 묶으면 두 관리번호의 화물비를 배분하고 지급·계산서 상태를 함께 집계한다',async t=>{
  const api=await open();t.after(api.close);
  const a=await createBatch(api), b=await createBatch(api);
  const first=await prod(api,a,3), second=await prod(api,b,3);
  const base={date:day,kind:'일반상차',purpose:'위탁판매',method:'화물',destination:'거래처',vehicle:'12가3456',freightWeightClass:'1톤'};
  const owner=await api.put('load',{...base,production:first.id,freightRequired:'지급 필요',freightCost:99000,freightPaid:'미지급',...box(1)});
  const member=await api.put('load',{...base,production:second.id,freightRequired:'지급 불필요',...box(2)});
  await api.ok('/api/load-trip','POST',{ids:[owner.id,member.id]});
  let state=await api.state();
  assert.equal(state.calc[member.id].freightSourceId,owner.id);
  assert.deepEqual([a,b].map(item=>state.rows.find(r=>r.id===item.id).freightCost),[33000,66000]);
  assert.deepEqual([a,b].map(item=>state.calc[item.id].steps['화물비 지급·상계']),['미완료','미완료']);
  const sale=await api.put('sale',{load:member.id,date:day,kind:'위탁판매',quantity:1,rate:9000});
  await api.put('receipt',{sale:sale.id,freightLoad:owner.id,date:day,method:'화물비 상계',amount:9000});
  state=await api.state();
  const currentOwner=state.records.find(r=>r.id===owner.id), currentMember=state.records.find(r=>r.id===member.id);
  assert.equal((await api.req('/api/load-trip/split','POST',{id:member.id,revision:currentMember.revision}))[0],400);
  await api.ok('/api/records/load/'+owner.id,'PUT',{...currentOwner,freightPaid:'지급',freightPaidDate:next,freightPaidMethod:'계좌이체',
    freightInvoiceStatus:'발행',freightInvoiceDate:next,freightInvoiceIssuer:'화물사',freightInvoiceAmount:99000});
  state=await api.state();
  assert.deepEqual([a,b].map(item=>state.rows.find(r=>r.id===item.id).freightPaid),[30000,60000]);
  assert.deepEqual([a,b].map(item=>state.calc[item.id].steps['화물비 지급·상계']),['완료','완료']);
});

test('전액 입금과 같은 날 지급 처리한 운임을 통장 입금과 상계로 원자적으로 정정한다',async t=>{
  const api=await open();t.after(api.close);
  const b=await createBatch(api), p=await prod(api,b,5);
  const load=await api.put('load',{production:p.id,date:day,kind:'일반상차',purpose:'위탁판매',method:'화물',destination:'위탁처',
    freightRequired:'지급 필요',freightCost:270000,freightPaid:'지급',freightPaidDate:day,freightPaidMethod:'기타',...box(1)});
  const sale=await api.put('sale',{load:load.id,date:day,kind:'위탁판매',quantity:10,rate:3500000});
  const receipt=await api.put('receipt',{sale:sale.id,date:day,method:'계좌이체',amount:35000000});
  const correction={...receipt,amount:34730000,freightDeduction:{id:load.id,revision:load.revision,amount:270000,reclassify:true}};
  const path='/api/records/receipt/'+receipt.id;
  assert.equal((await api.req(path,'PUT',{...correction,amount:34720000}))[0],400);
  const result=await api.ok(path,'PUT',correction);
  const {calc,records}=await api.state();
  assert.equal(result.amount,34730000);
  assert.deepEqual([calc[sale.id].cashReceived,calc[sale.id].saleOffset,calc[sale.id].balance],[34730000,270000,0]);
  assert.deepEqual([calc[load.id].freightCashPaid,calc[load.id].freightBalance],[0,0]);
  assert.equal(calc[load.id].freightPaymentStatus,'상계 완료');
  assert.equal(calc[b.id].steps['화물비 지급·상계'],'완료');
  assert.equal(calc[b.id].steps['화물비 계산서'],'미완료');
  const offset=records.find(row=>row.freightLoad===load.id&&row.receiptGroup===result.receiptGroup);
  assert.ok(offset);
  const corrected={cashId:receipt.id,offsetId:offset.id,cashRevision:result.revision,offsetRevision:offset.revision,date:day,cashAmount:34800000,offsetAmount:200000};
  assert.equal((await api.req('/api/records/receipt/'+offset.id,'DELETE',{revision:offset.revision}))[0],400);
  await api.ok('/api/freight-deduction','PUT',corrected);
  const after=await api.state();
  assert.deepEqual([after.calc[sale.id].cashReceived,after.calc[sale.id].saleOffset,after.calc[load.id].freightBalance],[34800000,200000,70000]);
  await api.put('companyProfile',{name:'정정 검증 회사'});
  const document=await api.put('tradeDocument',{receipt:receipt.id,date:day,recipient:'고객'});
  const newCash=after.records.find(row=>row.id===receipt.id),newOffset=after.records.find(row=>row.id===offset.id);
  assert.equal((await api.req('/api/freight-deduction','PUT',{...corrected,cashRevision:newCash.revision,offsetRevision:newOffset.revision,cashAmount:34810000,offsetAmount:190000}))[0],400);
  assert.equal(document.amount,34800000);
  await api.ok('/api/freight-deduction','PUT',{offsetId:offset.id,offsetRevision:newOffset.revision,date:day,offsetAmount:190000});
  assert.equal((await api.state()).calc[sale.id].saleOffset,190000);
});
test('위탁판매 수수료를 별도 지급하면 입금은 총액 기준으로 받고 현금만 별도 차감한다',async t=>{
  const api=await open();t.after(api.close);
  const batch=await createBatch(api), p=await prod(api,batch,2);
  const load=await api.put('load',{production:p.id,date:day,kind:'일반상차',purpose:'위탁판매',method:'택배',destination:'위탁처',...box(1)});
  const sale=await api.put('sale',{load:load.id,date:day,kind:'위탁판매',quantity:10,rate:10000});
  await api.put('receipt',{sale:sale.id,date:day,method:'계좌이체',amount:100000});
  const path='/api/records/sale/'+sale.id;
  assert.equal((await api.req(path,'PUT',{...sale,commissionAmount:100001,commissionSettlement:'별도 지급'}))[0],400);
  const exempt=await api.ok(path,'PUT',{...sale,commissionAmount:10000,commissionSettlement:'수수료 필요 없음'});
  const snapshot=await api.state();
  assert.deepEqual([snapshot.calc[sale.id].commission,snapshot.calc[sale.id].balance,snapshot.calc[batch.id].steps['위탁판매 수수료 지급']],[0,0,'해당 없음']);
  const separate=await api.ok(path,'PUT',{...exempt,commissionAmount:10000,commissionSettlement:'별도 지급'});
  const fee={sale:sale.id,date:next,method:'계좌이체',amount:4000};
  await api.put('saleCommissionPayment',fee);
  assert.equal((await api.req(path,'PUT',{...separate,commissionSettlement:'수수료 필요 없음'}))[0],400);
  assert.equal((await api.req('/api/records/saleCommissionPayment','POST',{...fee,amount:6001}))[0],400);
  let state=await api.state();
  assert.deepEqual([state.calc[sale.id].balance,state.calc[sale.id].commissionBalance],[0,6000]);
  assert.equal(state.rows[0].profit,90000);
  assert.equal(state.rows[0].cash,96000);
  await api.put('saleCommissionPayment',{...fee,amount:6000});
  state=await api.state();
  assert.equal(state.calc[batch.id].steps['위탁판매 수수료 지급'],'완료');
  assert.equal(state.rows[0].cash,90000);
});

test('수수료를 상차별 또는 관리번호별로 묶고 다른 수령처와 변경된 잔액을 보호한다',async t=>{
  const api=await open();t.after(api.close);
  const batch=await createBatch(api), p=await prod(api,batch,4);
  const load=async broker=>api.put('load',{production:p.id,date:day,kind:'일반상차',purpose:'위탁판매',method:'택배',destination:'위탁처',broker,...box(1)});
  const [first,second,third]=[await load('중개인 A'),await load('중개인 A'),await load('중개인 B')];
  const sell=async source=>api.put('sale',{load:source.id,date:day,kind:'위탁판매',quantity:5,rate:1000,commissionAmount:1000,commissionSettlement:'별도 지급'});
  const [a,b,c]=[await sell(first),await sell(second),await sell(third)];
  const path='/api/commission-payment-group', details={date:next,method:'계좌이체',payee:'중개인 A'};
  const one=await api.ok(path,'POST',{...details,scope:'load',id:first.id,amount:250,expected:[[a.id,1000]]});
  assert.equal(one[0].commissionPaymentScope,'상차별');
  const group={...details,scope:'batch',id:batch.id,amount:1000,expected:[[a.id,750],[b.id,1000]]};
  assert.equal((await api.req(path,'POST',{...group,expected:[[a.id,1000],[b.id,1000]]}))[0],400);
  const paid=await api.ok(path,'POST',group);
  assert.deepEqual(paid.map(row=>[row.sale,row.amount,row.commissionPaymentScope]),[[a.id,750,'매입생산 관리번호별'],[b.id,250,'매입생산 관리번호별']]);
  assert.equal(paid[0].commissionPaymentGroup,paid[1].commissionPaymentGroup);
  const {calc}=await api.state();
  assert.deepEqual([calc[a.id].commissionBalance,calc[b.id].commissionBalance,calc[c.id].commissionBalance],[0,750,1000]);
  const correction={id:paid[0].commissionPaymentGroup,expected:paid.map(row=>[row.id,row.revision]).sort()};
  const corrected=await api.ok(path,'POST',{...group,correction,allocations:[[a.id,250],[b.id,750]]});
  assert.equal(corrected[0].commissionPaymentGroup,correction.id);
  const subset=await api.ok(path,'POST',{...group,amount:250,selected:[b.id],expected:[[b.id,250]],allocations:[[b.id,250]]});
  assert.equal(subset[0].sale,b.id);
  assert.equal((await api.state()).calc[a.id].commissionBalance,500);
  const stale=await api.req(path,'POST',{...group,amount:0,correction,cancelReason:'중복 송금 기록'});
  assert.equal(stale[0],400);
  await api.ok(path,'POST',{...group,amount:0,correction:{id:correction.id,expected:corrected.map(row=>[row.id,row.revision]).sort()},cancelReason:'중복 송금 기록'});
  const checked=await api.state();
  assert.deepEqual([checked.calc[a.id].commissionBalance,checked.calc[b.id].commissionBalance],[750,750]);
  assert.ok((await api.ok('/api/history')).some(row=>row.action==='삭제'&&row.before?.memo?.includes('중복 송금 기록')));
});

test('수령처 이름을 바꿔도 묶음은 유지되고 정정에서 미배분 판매에 지급할 수 있다',async t=>{
  const api=await open();t.after(api.close);
  const payee=await api.put('commissionPayeeItem',{name:'기존 수령처'});
  const batch=await createBatch(api), p=await prod(api,batch,2);
  const load=await api.put('load',{production:p.id,date:day,kind:'일반상차',purpose:'위탁판매',method:'택배',destination:'위탁처',...box(1)});
  const sell=()=>api.put('sale',{load:load.id,date:day,kind:'위탁판매',quantity:5,rate:1000,commissionAmount:1000,commissionSettlement:'별도 지급',commissionPayeeId:payee.id});
  const a=await sell(), b=await sell(), path='/api/commission-payment-group';
  const input={scope:'load',id:load.id,payee:'payee:'+payee.id,date:day,method:'계좌이체',amount:1000,expected:[[a.id,1000],[b.id,1000]]};
  const [first]=await api.ok(path,'POST',input);
  assert.equal(first.sale,a.id);
  assert.deepEqual(first.commissionEligibleSales,[a.id,b.id]);
  await api.ok('/api/records/commissionPayeeItem/'+payee.id,'PUT',{revision:payee.revision,name:'바뀐 수령처'});
  const [corrected]=await api.ok(path,'POST',{...input,allocations:[[a.id,0],[b.id,1000]],correction:{id:first.commissionPaymentGroup,expected:[[first.id,first.revision]]}});
  assert.equal(corrected.sale,b.id);
  assert.equal(corrected.commissionPayee,'기존 수령처');
  assert.equal((await api.state()).calc[a.id].commissionBalance,1000);
});

test('묶음 입금은 통장 입금과 화물비 공제를 함께 반영한다',async t=>{
  const api=await open();t.after(api.close);
  const batch=await createBatch(api), p=await prod(api,batch,4);
  const trip=await api.put('load',{production:p.id,date:day,kind:'일반상차',purpose:'위탁판매',method:'화물',
    destination:'위탁처',units:20,boxes:2,loose:0,freightWeightClass:'1톤',freightRequired:'지급 필요',freightCost:1000});
  const first=await api.put('sale',{load:trip.id,date:day,kind:'위탁판매',quantity:3,rate:1000});
  const second=await api.put('sale',{load:trip.id,date:day,kind:'위탁판매',quantity:2,rate:1000});
  const input={date:day,method:'계좌이체',lines:[{sale:first.id,amount:2000},{sale:second.id,amount:2000}],
    freightDeduction:{sale:first.id,freightLoad:trip.id,amount:1000}};
  assert.equal((await api.req('/api/combined-receipts','POST',{...input,freightDeduction:{...input.freightDeduction,amount:1001}}))[0],400);
  assert.equal((await api.state()).records.filter(row=>row.type==='receipt').length,0);
  const rows=await api.ok('/api/combined-receipts','POST',input);
  assert.equal(new Set(rows.map(row=>row.receiptGroup)).size,1);
  assert.deepEqual(rows.map(row=>[row.method,row.amount]),[['계좌이체',2000],['계좌이체',2000],['화물비 상계',1000]]);
  const {calc}=await api.state();
  assert.deepEqual([calc[first.id].balance,calc[second.id].balance,calc[trip.id].freightBalance],[0,0,0]);
  const edit={group:rows[0].receiptGroup,date:day,lines:rows.map((row,index)=>({id:row.id,revision:row.revision,amount:[2500,1500,500][index]}))};
  const stale={...edit,lines:edit.lines.map((row,index)=>index===0?{...row,revision:-1}:row)};
  assert.equal((await api.req('/api/receipt-group','PUT',stale))[0],400);
  await api.ok('/api/receipt-group','PUT',edit);
  const corrected=(await api.state()).calc;
  assert.deepEqual([corrected[first.id].balance,corrected[second.id].balance,corrected[trip.id].freightBalance],[0,500,500]);
});
test('JSON 백업 사전 검사에서는 업무 자료를 교체하지 않는다',async t=>{
  const api=await open();t.after(api.close);
  await createBatch(api);
  const before=await api.state();
  assert.deepEqual(await api.ok('/api/restore-preview','POST',{format:1,records:[],history:[]}),{count:0,historyCount:0,currentCount:before.records.length,exportedAt:null});
  const batch=before.records.find(row=>row.type==='batch');
  for(const duplicate of [batch,{...batch,id:batch.id+'-other'}]){
    const [status]=await api.req('/api/restore-preview','POST',{format:1,records:[batch,duplicate],history:[]});
    assert.equal(status,400);
  }
  assert.deepEqual((await api.state()).records,before.records);
});

test('경비 조회는 발생일과 이전 귀속일·월을 구분한다',()=>{
  const range={from:'2026-11-20',to:'2026-11-25'};
  assert.equal(expenseInPeriod({date:day,billingDate:'2026-10-20'},range,'occurred'),true);
  assert.equal(expenseInPeriod({date:day,billingDate:'2026-10-20'},range,'billing'),false);
  assert.equal(expenseInPeriod({date:'2026-10-10',billingMonth:'2026-11'},range,'billing'),true);
  assert.equal(expenseInPeriod({date:day},range,'billing'),true);
});
test('기간 보고서를 장부와 함께 조회하면 개별 조회와 결과가 같다',async t=>{
  const api=await open();t.after(api.close);
  await createBatch(api);
  const joined=await api.ok('/api/state?reportFrom='+day+'&reportTo='+day);
  const separate=await api.ok('/api/state?summaryOnly=1&from='+day+'&to='+day);
  const {today,...expected}=separate;
  assert.deepEqual(joined.periodReport,expected);
  assert.ok(joined.records.some(row=>row.type==='batch'));
});

test('삭제된 상세 관리번호는 새 자료에 다시 부여하지 않는다',async t=>{
  const api=await open();t.after(api.close);
  const batch=await createBatch(api);
  const green=data=>api.put('green',{batch:batch.id,date:day,supplier:'파래 공급처',nets:'1',rate:1000,...data});
  const first=await green(), second=await green();
  assert.deepEqual([first.code,second.code],['G01','G02']);
  await api.ok('/api/records/green/'+second.id,'DELETE',{revision:second.revision});
  assert.equal((await green()).code,'G03');
  await api.ok('/api/records/green/'+first.id,'DELETE',{revision:first.revision});
  assert.equal((await green()).code,'G04');
});
test('응답 전송 중 오류가 나도 서버는 다음 요청을 처리한다',async t=>{
  const server=application(':memory:');
  server.prependListener('request',(req,res)=>{
    if(req.url!=='/api/crash-after-headers') return;
    res.writeHead(200,{'Content-Type':'text/plain'});
    res.write('partial');
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const url='http://127.0.0.1:'+server.address().port;
  await fetch(url+'/api/crash-after-headers').then(response=>response.text()).catch(()=>{});
  const response=await fetch(url+'/api/state');
  assert.equal(response.status,200);
});

test('첨부 원본은 한 번만 저장하고 변경이력과 장부 본문에는 참조만 남긴다',async t=>{
  const {DatabaseSync}=await import('node:sqlite');
  const dir=mkdtempSync(join(tmpdir(),'seaweed-attach-')), path=join(dir,'ledger.sqlite');
  let api;
  t.after(async()=>{if(api) await api.close();rmSync(dir,{recursive:true,force:true});});
  api=await open(path);
  const b=await createBatch(api);
  const bytes=data=>Buffer.from('%PDF-1.7\n'+data).toString('base64');
  const file=await api.put('file',{invoice:b.id,attachment:{name:'첫본.pdf',mime:'application/pdf',data:bytes('첫본')}});
  const memo=await api.ok('/api/records/file/'+file.id,'PUT',{invoice:b.id,revision:file.revision,memo:'메모만 수정'});
  const inspect=()=>{
    const db=new DatabaseSync(path);
    try{return {
      blobs:db.prepare('SELECT count(*) AS n FROM attachments').get().n,
      bodies:db.prepare("SELECT count(*) AS n FROM records WHERE body LIKE '%\"data\"%'").get().n,
      audits:db.prepare("SELECT count(*) AS n FROM audit WHERE before_body LIKE '%\"data\"%' OR after_body LIKE '%\"data\"%'").get().n
    };}finally{db.close();}
  };
  assert.deepEqual(inspect(),{blobs:1,bodies:0,audits:0});
  const replaced=await api.ok('/api/records/file/'+file.id,'PUT',{invoice:b.id,revision:memo.revision,
    attachment:{name:'교체.pdf',mime:'application/pdf',data:bytes('교체')}});
  assert.deepEqual(inspect(),{blobs:1,bodies:0,audits:0});
  const downloaded=await fetch(api.url+'/api/file/'+file.id);
  assert.equal(Buffer.from(await downloaded.arrayBuffer()).toString('base64'),bytes('교체'));
  const backup=await (await fetch(api.url+'/api/backup')).json();
  assert.equal(backup.records.find(r=>r.id===file.id).attachment.data,bytes('교체'));
  await api.ok('/api/records/file/'+file.id,'DELETE',{revision:replaced.revision});
  assert.deepEqual(inspect(),{blobs:0,bodies:0,audits:0});
  await api.ok('/api/restore','POST',backup);
  const restored=await fetch(api.url+'/api/file/'+file.id);
  assert.equal(Buffer.from(await restored.arrayBuffer()).toString('base64'),bytes('교체'));
  assert.deepEqual(inspect(),{blobs:1,bodies:0,audits:0});
  const forged=await api.req('/api/records/file','POST',{invoice:b.id,
    attachment:{name:'남의 파일.pdf',mime:'application/pdf',hash:'0'.repeat(64),size:10}});
  assert.match(forged[1].error,/첨부파일을 찾을 수 없습니다/);
});
test('기존 장부의 본문·변경이력에 들어 있던 첨부 원본을 참조로 옮긴다',async t=>{
  const {DatabaseSync}=await import('node:sqlite');
  const dir=mkdtempSync(join(tmpdir(),'seaweed-migrate-')), path=join(dir,'ledger.sqlite');
  let api;
  t.after(async()=>{if(api) await api.close();rmSync(dir,{recursive:true,force:true});});
  api=await open(path);
  const b=await createBatch(api);
  const data=Buffer.from('%PDF-1.7\n예전').toString('base64');
  const file=await api.put('file',{invoice:b.id,attachment:{name:'예전.pdf',mime:'application/pdf',data}});
  await api.close();api=null;
  const legacy=new DatabaseSync(path);
  const body=JSON.parse(legacy.prepare('SELECT body FROM records WHERE id=?').get(file.id).body);
  const old=JSON.stringify({...body,attachment:{name:'예전.pdf',mime:'application/pdf',data}});
  legacy.prepare('UPDATE records SET body=? WHERE id=?').run(old,file.id);
  legacy.prepare("UPDATE audit SET after_body=? WHERE record_id=? AND action='추가'").run(old,file.id);
  legacy.exec("DELETE FROM attachments; DELETE FROM migrations WHERE name='attachment-blobs'");
  legacy.close();
  api=await open(path);
  const downloaded=await fetch(api.url+'/api/file/'+file.id);
  assert.equal(Buffer.from(await downloaded.arrayBuffer()).toString('base64'),data);
  const check=new DatabaseSync(path);
  try{
    assert.equal(check.prepare("SELECT count(*) AS n FROM records WHERE body LIKE '%\"data\"%'").get().n,0);
    assert.equal(check.prepare("SELECT count(*) AS n FROM audit WHERE after_body LIKE '%\"data\"%'").get().n,0);
    assert.equal(check.prepare('SELECT count(*) AS n FROM attachments').get().n,1);
  }finally{check.close();}
});
test('변경이력 조회와 관리번호 이력 조회는 인덱스를 사용한다',async t=>{
  const {DatabaseSync}=await import('node:sqlite');
  const dir=mkdtempSync(join(tmpdir(),'seaweed-index-')), path=join(dir,'ledger.sqlite');
  const api=await open(path);
  t.after(async()=>{await api.close();rmSync(dir,{recursive:true,force:true});});
  const db=new DatabaseSync(path);
  try{
    const plan=sql=>db.prepare('EXPLAIN QUERY PLAN '+sql).all().map(row=>row.detail).join(' | ');
    assert.match(plan("SELECT sequence FROM audit WHERE actor='a' AND action='추가' AND sequence>0"),/audit_actor_action/);
    assert.match(plan("SELECT * FROM audit WHERE record_id='x'"),/audit_record/);
    assert.match(plan("SELECT json_extract(after_body,'$.code') FROM audit WHERE json_extract(after_body,'$.type')='sale' AND json_extract(after_body,'$.code') LIKE 'S%' ESCAPE '\\'"),/audit_after_code/);
  }finally{db.close();}
});

test('자동 백업은 검사한 SQLite 사본을 만들고 보관 개수를 넘는 오래된 백업을 지운다',async t=>{
  const {DatabaseSync}=await import('node:sqlite');
  const dir=mkdtempSync(join(tmpdir(),'seaweed-autobackup-')), path=join(dir,'ledger.sqlite'), backups=join(dir,'backups');
  const server=application(path,{backup:{dir:backups,intervalHours:24,keep:2}});
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(async()=>{await new Promise(resolve=>server.close(resolve));rmSync(dir,{recursive:true,force:true});});
  const url='http://127.0.0.1:'+server.address().port;
  const call=async(path,method='GET',body)=>{
    const response=await fetch(url+path,{method,...(body===undefined?{}:{headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})});
    return [response.status,await response.json()];
  };
  const batch=await call('/api/records/batch','POST',{date:day,issued:'미발행'});
  assert.equal(batch[0],201);
  mkdirSync(backups,{recursive:true});
  for(const name of ['ledger-auto-20200101-000000.sqlite','ledger-auto-20200102-000000.sqlite','메모.txt'])
    writeFileSync(join(backups,name),'old');
  const [created,backup]=await call('/api/backup-now','POST',{});
  assert.equal(created,201);
  assert.match(backup.name,/^ledger-auto-\d{8}-\d{6}\.sqlite$/);
  assert.deepEqual(readdirSync(backups).sort(),['ledger-auto-20200102-000000.sqlite',backup.name,'메모.txt'].sort());
  const copy=new DatabaseSync(join(backups,backup.name),{readOnly:true});
  try{assert.equal(copy.prepare("SELECT json_extract(body,'$.code') AS code FROM records WHERE id=?").get(batch[1].id).code,batch[1].code);}
  finally{copy.close();}
  const [,status]=await call('/api/backup-status');
  assert.equal(status.enabled,true);
  assert.equal(status.keep,2);
  assert.equal(status.backups[0].name,backup.name);
  assert.equal(status.error,null);
});
test('자동 백업을 설정하지 않으면 지금 백업 요청을 거부한다',async t=>{
  const api=await open();t.after(api.close);
  assert.equal((await api.ok('/api/backup-status')).enabled,false);
  assert.match((await api.req('/api/backup-now','POST',{}))[1].error,/설정되어 있지 않습니다/);
});

async function accountServer(t,options={},path=':memory:'){
  const server=application(path,{accounts:true,password:'설치용-테스트-암호',...options}).listen(0,'127.0.0.1');
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  await once(server,'listening');
  const url='http://127.0.0.1:'+server.address().port;
  const request=async(path,data,cookie,method=data?'POST':'GET',headers={})=>{
    const response=await fetch(url+'/api/'+path,{method,headers:{
      ...(data?{'Content-Type':'application/json'}:{}),...(cookie?{Cookie:cookie}:{}),...headers},
      body:data?JSON.stringify(data):undefined});
    return {status:response.status,body:await response.json(),headers:response.headers,cookie:response.headers.get('set-cookie')?.split(';')[0]};
  };
  const admin=await request('auth/setup',{username:'manager',password:'admin-secret',setupKey:'설치용-테스트-암호'});
  return {url,request,admin};
}
test('로그인 실패가 반복되면 아이디를 잠그고 로그인 기록을 남긴다',async t=>{
  const {request,admin}=await accountServer(t);
  for(let i=0;i<5;i++) assert.equal((await request('auth/login',{username:'manager',password:'wrong-password'})).status,401);
  const locked=await request('auth/login',{username:'manager',password:'admin-secret'});
  assert.equal(locked.status,429);
  assert.match(locked.body.error,/잠겼습니다/);
  assert.equal((await request('auth/login',{username:'nobody',password:'wrong-password'})).status,401);
  const history=(await request('history',null,admin.cookie)).body;
  assert.ok(history.some(row=>row.action==='로그인 잠금'&&row.id==='manager'));
  assert.equal(history.filter(row=>row.action==='로그인 실패'&&row.id==='manager').length,4);
  assert.ok(history.some(row=>row.action==='로그인 실패'&&row.id==='nobody'));
});
test('일정 시간 사용하지 않은 로그인은 만료된다',async t=>{
  const {request,admin}=await accountServer(t,{idleMinutes:0.002});
  assert.equal((await request('state',null,admin.cookie)).status,200);
  await new Promise(resolve=>setTimeout(resolve,250));
  assert.equal((await request('state',null,admin.cookie)).status,401);
});
test('계정 신청을 닫거나 대기 신청 수를 제한한다',async t=>{
  const closed=await accountServer(t,{allowRegistration:false});
  assert.equal((await closed.request('auth/session')).body.registration,false);
  assert.equal((await closed.request('auth/register',{username:'worker',password:'staff-secret'})).status,403);
  const open=await accountServer(t,{maxPending:2});
  for(const name of ['first','second'])
    assert.equal((await open.request('auth/register',{username:name,password:'staff-secret'})).status,200);
  assert.equal((await open.request('auth/register',{username:'third',password:'staff-secret'})).status,429);
});
test('직원 등록은 관리번호를 직접 지정할 수 없고 삭제된 계정 번호는 다시 쓰지 않는다',async t=>{
  const {request,admin}=await accountServer(t);
  const register=async username=>{
    await request('auth/register',{username,password:'staff-secret'});
    const user=(await request('auth/users',null,admin.cookie)).body.users.find(row=>row.username===username);
    await request('auth/users/'+user.id+'/access',{active:true,role:'staff',permissions:['production']},admin.cookie);
    return user;
  };
  const first=await register('worker');
  const login=await request('auth/login',{username:'worker',password:'staff-secret'});
  const batch=(await request('records/batch',{date:day},admin.cookie)).body;
  const prod=await request('records/production',{batch:batch.id,date:day,product:'마른김',status:'생산중',code:'PR77',...box(1)},login.cookie);
  assert.equal(prod.status,201);
  assert.equal(prod.body.code,'PR01');
  assert.equal((await request('auth/users/'+first.id+'/delete',{},admin.cookie)).status,200);
  const second=await register('helper');
  assert.ok(second.id>first.id);
});
test('출처 검사는 null Origin을 막고 신뢰한 프록시의 호스트와 HTTPS를 인식한다',async t=>{
  const direct=await accountServer(t);
  assert.equal((await direct.request('auth/logout',{},null,'POST',{Origin:'null'})).status,403);
  assert.equal((await direct.request('auth/logout',{},null,'POST',{Origin:'https://ledger.example','X-Forwarded-Host':'ledger.example'})).status,403);
  const proxied=await accountServer(t,{trustProxy:true});
  const headers={Origin:'https://ledger.example','X-Forwarded-Host':'ledger.example','X-Forwarded-Proto':'https','X-Forwarded-For':'203.0.113.9'};
  const login=await proxied.request('auth/login',{username:'manager',password:'admin-secret'},null,'POST',headers);
  assert.equal(login.status,200);
  assert.match(login.headers.get('set-cookie'),/; Secure/);
  assert.match(login.headers.get('strict-transport-security'),/max-age/);
  assert.equal(login.headers.get('referrer-policy'),'no-referrer');
});
test('JSON 복원으로 가져온 변경이력은 표시되고 이미지가 아닌 서명은 거부한다',async t=>{
  const api=await open();t.after(api.close);
  await createBatch(api);
  const backup=await (await fetch(api.url+'/api/backup')).json();
  const forged={...backup,history:[{at:'2020-01-01T00:00:00.000Z',action:'삭제',id:'x',actor:'someone (#1)',before:null,after:null},...backup.history]};
  await api.ok('/api/restore','POST',forged);
  const history=await api.ok('/api/history');
  assert.equal(history.find(row=>row.actor==='someone (#1)').imported,true);
  assert.ok(history.some(row=>row.action==='복원'&&!row.imported));
  const pdf={name:'서명.pdf',mime:'application/pdf',data:Buffer.from('%PDF-1.7\n서명').toString('base64')};
  const withPdf={...backup,records:[...backup.records,{id:'11111111-1111-4111-8111-111111111111',type:'companyProfile',name:'회사',attachment:pdf}]};
  assert.match((await api.req('/api/restore','POST',withPdf))[1].error,/서명은 PNG/);
});
test('예전 계정 표와 프로그램 동봉 서명을 새 방식으로 옮긴다',async t=>{
  const {DatabaseSync}=await import('node:sqlite');
  const dir=mkdtempSync(join(tmpdir(),'seaweed-security-')), path=join(dir,'ledger.sqlite');
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const first=application(path);
  first.listen(0,'127.0.0.1');await once(first,'listening');
  const url='http://127.0.0.1:'+first.address().port;
  const profile=await (await fetch(url+'/api/records/companyProfile',{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({name:'대형수산',loadingContact:'김 형 중'})})).json();
  assert.equal((await fetch(url+'/load-manager-signature.png')).status,404);
  await new Promise(resolve=>first.close(resolve));
  const legacy=new DatabaseSync(path);
  legacy.exec(`CREATE TABLE accounts (id INTEGER PRIMARY KEY, username TEXT NOT NULL UNIQUE, password TEXT NOT NULL,
    role TEXT NOT NULL, active INTEGER NOT NULL, permissions TEXT NOT NULL, must_change INTEGER NOT NULL) STRICT;
    INSERT INTO accounts VALUES (1,'manager','x:y','admin',1,'[]',0);
    INSERT INTO audit(happened,action,record_id,actor) VALUES ('2020-01-01T00:00:00.000Z','로그인','gone','gone (#7)');
    DELETE FROM migrations WHERE name='company-signature-from-bundle';`);
  legacy.close();
  const second=application(path,{accounts:true});
  second.listen(0,'127.0.0.1');await once(second,'listening');
  await new Promise(resolve=>second.close(resolve));
  const check=new DatabaseSync(path);
  try{
    assert.match(check.prepare("SELECT sql FROM sqlite_master WHERE name='accounts'").get().sql,/AUTOINCREMENT/);
    check.prepare("INSERT INTO accounts(username,password,role,active,permissions,must_change) VALUES ('new','x:y','staff',0,'[]',0)").run();
    assert.equal(check.prepare("SELECT id FROM accounts WHERE username='new'").get().id,8);
    const body=JSON.parse(check.prepare('SELECT body FROM records WHERE id=?').get(profile.id).body);
    assert.equal(body.attachment.mime,'image/png');
    assert.equal(check.prepare('SELECT count(*) AS n FROM attachments').get().n,1);
  }finally{check.close();}
});

test('발행 문서번호는 종류·날짜별 연번이며 취소 후에도 다시 쓰지 않는다',async t=>{
  const api=await open();t.after(api.close);
  await api.put('companyProfile',{name:'회사'});
  const production=await prod(api,await createBatch(api),4);
  const first=await api.put('sale',{production:production.id,date:day,kind:'공장 직판매',quantity:2,rate:1000});
  const second=await api.put('sale',{production:production.id,date:day,kind:'공장 직판매',quantity:2,rate:1000});
  const prefix='ST-'+day.replaceAll('-','')+'-';
  const a=await api.put('tradeDocument',{sale:first.id,date:day,recipient:'거래처'});
  const b=await api.put('tradeDocument',{sale:second.id,date:day,recipient:'거래처'});
  assert.deepEqual([a.documentNumber,b.documentNumber],[prefix+'001',prefix+'002']);
  await api.ok('/api/records/tradeDocument/'+b.id,'PUT',{revision:b.revision,cancelReason:'정정'});
  const c=await api.put('tradeDocument',{sale:second.id,date:day,recipient:'거래처',replaces:b.id});
  assert.equal(c.documentNumber,prefix+'003');
  const receipt=await api.put('receipt',{sale:first.id,date:day,method:'현금',amount:500});
  assert.equal((await api.put('tradeDocument',{receipt:receipt.id,date:day,recipient:'거래처'})).documentNumber,'RC-'+day.replaceAll('-','')+'-001');
});
test('잘못된 입력은 400, 예상하지 못한 오류는 일반 안내로 응답한다',async t=>{
  const api=await open();t.after(api.close);
  assert.equal((await api.req('/api/history?before=abc'))[0],400);
  const nullImage=await api.req('/api/auction-image','POST',null);
  assert.equal(nullImage[0],400);
  assert.match(nullImage[1].error,/JPG 또는 PNG/);
  const group=await api.req('/api/commission-payment-group','POST',{scope:'load',id:'x',payee:'p',date:day,amount:1,selected:'abc'});
  assert.equal(group[0],400);
  assert.match(group[1].error,/지급할 판매/);
});
test('근로자 목록이 바뀌면 공통 일급 적용을 막고 같은 이름 근로자는 일급을 추정하지 않는다',async t=>{
  const api=await open();t.after(api.close);
  const first=await api.put('workCalendarWorker',{name:'김일용',dailyPay:100000});
  const version=first.id+':'+first.revision;
  await api.ok('/api/records/workCalendarWorker/'+first.id,'PUT',{...first,name:'김일용A'});
  assert.match((await api.req('/api/work-calendar-daily-pay','POST',{dailyPay:120000,workerCount:1,workerVersion:version}))[1].error,/변경되었습니다/);
  const records=[
    {type:'workCalendarWorker',id:'w1',name:'박동명',dailyPay:100000},
    {type:'workCalendarWorker',id:'w2',name:'박동명',dailyPay:150000},
    {type:'workCalendarEntry',id:'e1',date:day,shift:1,position:1,name:'박동명',attendance:'체크'}
  ];
  const [row]=calendarPayroll(records,day,day);
  assert.equal(row.rate,undefined);
  assert.equal(row.gross,null);
});
test('CSV는 숫자 음수를 그대로 두고 수식만 막으며 XLSX는 압축된 올바른 파일을 만든다',async()=>{
  const {csv,xlsx}=await import('./export.mjs');
  const {inflateRawSync}=await import('node:zlib');
  const text=csv([['-500','=SUM(A1)','-3,000','@cmd','정상']]);
  assert.equal(text.charCodeAt(0),0xfeff);
  assert.equal(text.slice(1),'"-500","\'=SUM(A1)","-3,000","\'@cmd","정상"');
  const file=xlsx([['이름',Number.NaN,1.5,Infinity]]);
  assert.equal(file.readUInt16LE(8),8);
  const entries={};
  for(let offset=0;file.readUInt32LE(offset)===0x04034b50;){
    const packed=file.readUInt32LE(offset+18), nameLength=file.readUInt16LE(offset+26);
    const name=file.subarray(offset+30,offset+30+nameLength).toString();
    entries[name]=inflateRawSync(file.subarray(offset+30+nameLength,offset+30+nameLength+packed)).toString();
    offset+=30+nameLength+packed;
  }
  const sheet=entries['xl/worksheets/sheet1.xml'];
  assert.match(sheet,/<t xml:space="preserve">NaN<\/t>/);
  assert.match(sheet,/<c><v>1\.5<\/v><\/c>/);
  assert.doesNotMatch(sheet,/<v>(?:NaN|Infinity)<\/v>/);
});
test('화면 파일은 ETag로 다시 확인하고 gzip으로 압축해 보낸다',async t=>{
  const api=await open();t.after(api.close);
  const first=await fetch(api.url+'/app.js',{headers:{'Accept-Encoding':'gzip'}});
  assert.equal(first.status,200);
  assert.equal(first.headers.get('cache-control'),'no-cache');
  assert.equal(first.headers.get('content-encoding'),'gzip');
  assert.match(await first.text(),/async function api/);
  const etag=first.headers.get('etag');
  assert.ok(etag);
  const again=await fetch(api.url+'/app.js',{headers:{'If-None-Match':etag}});
  assert.equal(again.status,304);
});

test('화면 스크립트가 불러오는 모든 모듈을 서버가 제공한다',async t=>{
  const {readdirSync,readFileSync}=await import('node:fs');
  const api=await open();t.after(api.close);
  const files=readdirSync(new URL('./wwwroot/',import.meta.url)).filter(name=>name.endsWith('.js'));
  const imported=new Set(['app.js']);
  for(const file of files){
    const source=readFileSync(new URL('./wwwroot/'+file,import.meta.url),'utf8');
    for(const [,name] of source.matchAll(/from\s+'\.\/([\w-]+\.js)'/g)) imported.add(name);
  }
  for(const name of imported) assert.equal((await fetch(api.url+'/'+name)).status,200,name+' 제공 안 됨');
});

test('신청을 닫아도 관리자가 바로 쓸 계정을 만들고 첫 로그인에 비밀번호를 바꾸게 한다',async t=>{
  const {request,admin}=await accountServer(t,{allowRegistration:false});
  const created=await request('auth/users',{username:'Worker2',password:'temporary-secret',role:'staff',permissions:['sale','production']},admin.cookie);
  assert.equal(created.status,200);
  assert.deepEqual([created.body.user.username,created.body.user.active,created.body.user.mustChange],['worker2',true,true]);
  assert.deepEqual(created.body.user.permissions,['sale','production']);
  assert.equal((await request('auth/users',{username:'worker2',password:'temporary-secret',role:'staff',permissions:[]},admin.cookie)).status,400);
  assert.equal((await request('auth/users',{username:'bad',password:'temporary-secret',role:'owner',permissions:[]},admin.cookie)).status,400);
  const login=await request('auth/login',{username:'worker2',password:'temporary-secret'});
  assert.equal(login.body.user.mustChange,true);
  assert.equal((await request('state',null,login.cookie)).status,403);
  assert.equal((await request('auth/users',{username:'worker3',password:'temporary-secret',role:'staff',permissions:[]},login.cookie)).status,403);
  const changed=await request('auth/password',{currentPassword:'temporary-secret',password:'changed-secret'},login.cookie);
  assert.equal(changed.body.user.mustChange,false);
  assert.equal((await request('state',null,changed.cookie)).status,200);
  const history=(await request('history',null,admin.cookie)).body;
  assert.ok(history.some(row=>row.action==='계정 생성'&&row.id==='worker2'&&row.actor.startsWith('manager (#')));
});

test('큰 API 응답은 gzip으로 압축하고 작은 응답과 미지원 요청은 그대로 보낸다',async t=>{
  const {request:rawRequest}=await import('node:http');
  const api=await open();t.after(api.close);
  const batch=await createBatch(api);
  for(let i=0;i<60;i++) await api.put('green',{batch:batch.id,date:day,supplier:'파래 공급처 '+i,nets:'1',rate:1000,memo:'압축 확인용 메모 '+'가'.repeat(200)});
  const get=(path,encoding)=>new Promise((resolve,reject)=>{
    rawRequest(api.url+path,{headers:encoding?{'Accept-Encoding':encoding}:{}},response=>{
      const chunks=[];response.on('data',c=>chunks.push(c));response.on('end',()=>resolve({headers:response.headers,body:Buffer.concat(chunks)}));
    }).on('error',reject).end();
  });
  const plain=await get('/api/state'), packed=await get('/api/state','gzip, deflate');
  assert.equal(plain.headers['content-encoding'],undefined);
  assert.equal(packed.headers['content-encoding'],'gzip');
  const {gunzipSync}=await import('node:zlib');
  assert.deepEqual(JSON.parse(gunzipSync(packed.body)).records.length,JSON.parse(plain.body).records.length);
  assert.ok(packed.body.length*4<plain.body.length,'압축 후 '+packed.body.length+' / 원본 '+plain.body.length);
  const small=await get('/api/history?before=1','gzip');
  assert.equal(small.headers['content-encoding'],undefined);
});

test('가져온 장부는 남아 있던 다른 장부의 -wal/-shm을 치우고 교체해 예전 내용이 섞이지 않는다',t=>{
  const dir=mkdtempSync(join(tmpdir(),'ledger-import-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const live=join(dir,'ledger.sqlite'), schemaSql=readFileSync(new URL('./schema.sql',import.meta.url),'utf8');
  const insert=(db,prefix,count)=>{for(let i=0;i<count;i++) db.prepare("INSERT INTO records(id,type,revision,body) VALUES(?,'client',1,?)").run(prefix+i,JSON.stringify({id:prefix+i,type:'client',name:'x'.repeat(200)}));};
  // The old install leaves a journal holding uncheckpointed pages beside the live file.
  const old=new DatabaseSync(join(dir,'old.sqlite'));old.exec(schemaSql);old.exec('PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0');
  insert(old,'old',300);
  copyFileSync(join(dir,'old.sqlite-wal'),live+'-wal');copyFileSync(join(dir,'old.sqlite-shm'),live+'-shm');
  old.close();
  const fresh=new DatabaseSync(join(dir,'ledger-import.sqlite'));fresh.exec(schemaSql);insert(fresh,'new',20);fresh.close();
  writeFileSync(live,'placeholder for the file being replaced');

  const result=adoptImportedLedger(live,()=>{});
  assert.deepEqual(result.moved.sort(),['ledger.sqlite','ledger.sqlite-shm','ledger.sqlite-wal']);
  assert.ok(!existsSync(join(dir,'ledger-import.sqlite'))&&!existsSync(live+'-wal'));
  const db=new DatabaseSync(live);
  assert.deepEqual(db.prepare("SELECT substr(id,1,3) AS source,COUNT(*) AS n FROM records GROUP BY 1").all().map(r=>({...r})),[{source:'new',n:20}]);
  db.close();
  assert.equal(adoptImportedLedger(live,()=>{}),null);
});

test('손상되었거나 장부가 아닌 가져오기 파일은 쓰지 않고 지금 장부를 그대로 둔다',t=>{
  const dir=mkdtempSync(join(tmpdir(),'ledger-import-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const live=join(dir,'ledger.sqlite');
  writeFileSync(live,'current ledger');
  const other=new DatabaseSync(join(dir,'ledger-import.sqlite'));other.exec('CREATE TABLE notes(text)');other.close();
  assert.throws(()=>adoptImportedLedger(live,()=>{}),/장부가 아닙니다/);
  writeFileSync(join(dir,'ledger-import.sqlite'),'not a database at all');
  assert.throws(()=>adoptImportedLedger(live,()=>{}));
  assert.equal(readFileSync(live,'utf8'),'current ledger');
  assert.deepEqual(readdirSync(dir).sort(),['ledger-import.sqlite','ledger.sqlite']);
});
