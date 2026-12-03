import {workEmployment} from './schema.js';

export function scaled(s){
  const [integer,fraction='']=s.split('.');
  return BigInt(integer)*1000n+BigInt(fraction.padEnd(3,'0'));
}
export function safe(n){
  const value=Number(n);
  if(!Number.isSafeInteger(value)) throw Object.assign(new Error('계산 결과가 안전한 정수 범위를 초과했습니다.'),{status:400});
  return value;
}
const rounded=(a,b)=>safe((a+b/2n)/b);
export const workWage=r=>rounded(scaled(r.workUnits)*BigInt(r.rate),1000n);
export function shiftMinutes(start,end){
  if(!start||!end) return null;
  const minutes=value=>Number(value.slice(0,2))*60+Number(value.slice(3));
  return (minutes(end)-minutes(start)+1440)%1440;
}
export const workShiftSlots=[
  {label:'오전',start:'06:00',end:'12:00',minute:360},
  {label:'오후',start:'12:00',end:'18:00',minute:720},
  {label:'저녁',start:'18:00',end:'00:00',minute:1080},
  {label:'새벽',start:'00:00',end:'06:00',minute:1440}
];
export function workCalendarSlot(date,time){
  const minutes=Number(time.slice(0,2))*60+Number(time.slice(3));
  return Date.parse(date)/60000+minutes;
}
export function overlapsWorkSlot(row,slotStart){
  const duration=shiftMinutes(row.shiftStart,row.shiftEnd);
  if(!duration) return false;
  const start=workCalendarSlot(row.date,row.shiftStart);
  return start<slotStart+360&&start+duration>slotStart;
}
export function workSettlementDate(row){
  return row.shiftStart&&row.shiftStart<'06:00'?
    new Date(Date.parse(row.date)-86400000).toISOString().slice(0,10):row.date;
}
export function workDayRevision(records,date){
  return records.filter(row=>row.type==='workLog'&&workEmployment(row.employment)==='일용직'&&workSettlementDate(row)===date)
    .map(row=>row.revision).sort((a,b)=>a-b).join(',');
}
export const workNameKey=name=>name.normalize('NFKC').trim().replace(/\s+/g,' ');
export const calendarWorkerKey=row=>row.workerId||workNameKey(row.name);
export function calendarPayrollReview(records,from,to){
  const groups=new Map();
  for(const record of records){
    if(!['workCalendarEntry','workCalendarPayment'].includes(record.type)||record.date<from||record.date>to) continue;
    if(record.type==='workCalendarEntry'&&record.attendance==='미체크') continue;
    const key=record.date+'|'+workNameKey(record.name);
    if(!groups.has(key)) groups.set(key,{date:record.date,name:record.name,legacy:false,workers:new Set(),rates:new Map()});
    const group=groups.get(key);
    if(record.workerId) group.workers.add(record.workerId);else group.legacy=true;
    if(record.dailyPay!==undefined){
      const id=calendarWorkerKey(record);
      if(!group.rates.has(id)) group.rates.set(id,new Set());
      group.rates.get(id).add(record.dailyPay);
    }
  }
  return [...groups.values()].filter(group=>group.legacy&&group.workers.size||
    [...group.rates.values()].some(rates=>rates.size>1));
}
export function payrollSelectionVersion(records,from,to){
  const types=['workCalendarEntry','workCalendarPayment'];
  const relevant=records.filter(row=>types.includes(row.type)&&row.date>=from&&row.date<=to&&
    (row.type!=='workCalendarEntry'||row.attendance!=='미체크'));
  const names=new Set(relevant.filter(row=>!row.workerId).map(row=>workNameKey(row.name)));
  for(const row of records) if(row.type==='workCalendarWorker'&&names.has(workNameKey(row.name))) relevant.push(row);
  return relevant.map(row=>row.id+':'+row.revision).sort().join(',');
}
export function calendarPayroll(records,from,to){
  // Name-only (legacy) rows borrow a worker's pay only when exactly one worker has that name.
  const rates=new Map(), ambiguous=new Set();
  for(const worker of records.filter(r=>r.type==='workCalendarWorker')){
    const key=workNameKey(worker.name);
    if(rates.has(key)) ambiguous.add(key);
    rates.set(key,worker.dailyPay);
  }
  for(const key of ambiguous) rates.delete(key);
  const days=new Map();
  for(const record of records){
    if(!['workCalendarEntry','workCalendarPayment'].includes(record.type)||record.date<from||record.date>to) continue;
    if(record.type==='workCalendarEntry'&&record.attendance==='미체크') continue;
    const key=record.date+'|'+calendarWorkerKey(record);
    if(!days.has(key)) days.set(key,{date:record.date,name:record.name,workerId:record.workerId,shifts:new Set()});
    const row=days.get(key);
    if(record.type==='workCalendarEntry'){row.shifts.add(record.shift);row.dailyPay??=record.dailyPay;}
    else row.payment=record;
  }
  return [...days.values()].map(row=>{
    const rate=row.payment?.dailyPay??row.dailyPay??(row.workerId?undefined:rates.get(workNameKey(row.name))), paid=row.payment?.amount??0;
    const gross=!row.shifts.size?0:rate===undefined?null:Math.round(rate*row.shifts.size/2);
    return {...row,rate,paid,gross,balance:gross===null?null:Math.max(0,gross-paid)};
  });
}
export function consecutiveWorkPeriods(rows){
  const byDate=new Map();
  for(const row of rows){
    if(!byDate.has(row.date)) byDate.set(row.date,[]);
    byDate.get(row.date).push(row);
  }
  const periods=[];
  for(const date of [...byDate.keys()].sort()){
    let current=periods.at(-1);
    if(!current||daysBetween(current.to,date)!==1){
      current={from:date,to:date,rows:[]};
      periods.push(current);
    }
    current.to=date;
    current.rows.push(...byDate.get(date));
  }
  return periods;
}
export function salariedAttendanceStatistics(records,from,to){
  const names=new Map(records.filter(row=>row.type==='salariedWorkerName').map(row=>[row.worker,row.name]));
  const starts=new Map(records.filter(row=>row.type==='salariedWorkerStart').map(row=>[row.worker,row.date]));
  const entries=records.filter(row=>row.type==='salariedAttendance'&&row.date>=from&&row.date<=to);
  const groups=new Map();
  for(const row of entries){
    const key=row.workerIdentity||'slot:'+row.worker;
    if(!groups.has(key)) groups.set(key,[]);
    groups.get(key).push(row);
  }
  for(const worker of [1,2]){
    if(!entries.some(row=>row.worker===worker)) groups.set('slot:'+worker,[{worker}]);
  }
  return [...groups.values()].map(group=>{
    const first=group[0], worker=first.worker;
    const rows=group.filter(row=>row.date);
    const dates=[...new Set(rows.map(row=>row.date))].sort();
    const periods=consecutiveWorkPeriods(dates.map(date=>({date}))).map(period=>({
      from:period.from,to:period.to,days:period.rows.length
    }));
    return {worker,name:first.workerName||names.get(worker),start:first.workerStart||starts.get(worker),first:dates[0],last:dates.at(-1),days:dates.length,
      dayShifts:rows.filter(row=>row.shift==='주간').length,nightShifts:rows.filter(row=>row.shift==='야간').length,periods};
  });
}
export function workCalendarCopyCandidates(records,date){
  const previousDate=new Date(Date.parse(date)-86400000).toISOString().slice(0,10);
  const target=records.filter(row=>row.date===date);
  const added=[];
  for(const row of records){
    if(row.date!==previousDate||[...target,...added].some(entry=>entry.shift===row.shift&&
      (entry.position===row.position||calendarWorkerKey(entry)===calendarWorkerKey(row)))) continue;
    added.push({date,shift:row.shift,position:row.position,name:row.name,...(row.workerId?{workerId:row.workerId}:{}),attendance:'미체크'});
  }
  return added;
}
export function monthlyWorkAttendance(records,month){
  const workers=new Map();
  for(const row of records){
    if(row.date.slice(0,7)!==month) continue;
    const key=workNameKey(row.name);
    if(!workers.has(key)) workers.set(key,{name:row.name,dates:new Set(),minutes:0,latest:'',records:[]});
    const worker=workers.get(key);
    worker.dates.add(row.date);
    worker.records.push(row);
    worker.minutes+=shiftMinutes(row.shiftStart,row.shiftEnd)||0;
    if(row.date>=worker.latest){
      worker.latest=row.date;
      worker.employment=workEmployment(row.employment);
    }
  }
  return [...workers.values()].sort((a,b)=>a.name.localeCompare(b.name,'ko'));
}
export const units=r=>safe(BigInt(r.units)*BigInt(r.boxes)+BigInt(r.loose));
export function contractCompletionOffset(productionId,completedDate,records,inProgress=false){
  if(!productionId||(!completedDate&&!inProgress)) return 0;
  const dispatches=new Set();
  let offset=0n;
  for(const row of records){
    if(row.type!=='contractDispatch'||row.contractProduct!==productionId) continue;
    const early=row.sampleTiming?row.sampleTiming==='생산중 샘플상차':
      row.dispatchTiming?row.dispatchTiming==='생산중':inProgress||row.date<=completedDate;
    if(!early) continue;
    dispatches.add(row.id);
    offset+=BigInt(units(row));
  }
  for(const row of records){
    if(row.type==='contractSale'&&row.contractProduct===productionId&&row.productionStatusAtSale==='생산중')
      offset+=BigInt(row.quantity);
    if(row.type==='contractReturn'&&(inProgress||row.date<=completedDate)&&dispatches.has(row.contractDispatch))
      offset-=BigInt(row.quantity);
  }
  return safe(offset);
}
export function completionStockOffset(productionId,completedDate,records){
  if(!productionId) return 0;
  const loads=new Map();
  let offset=0n;
  for(const row of records){
    if(row.type!=='load'||row.production!==productionId) continue;
    const beforeCompletion=row.kind==='샘플상차'&&row.sampleTiming?
      row.sampleTiming==='생산중 샘플상차':row.dispatchTiming?row.dispatchTiming==='생산중':completedDate&&row.date<=completedDate;
    if(beforeCompletion){
      loads.set(row.id,row.date);
      offset+=BigInt(units(row));
    }
  }
  for(const row of records){
    if(row.type==='sale'&&row.kind==='공장 직판매'&&row.productionStatusAtSale==='생산중'&&
      completedDate&&loads.has(row.load)&&loads.get(row.load)<=completedDate) offset-=BigInt(row.quantity);
    if(row.type!=='adjustment'||!completedDate||row.date>completedDate) continue;
    if(row.kind==='반품'&&loads.has(row.load)) offset-=BigInt(row.quantity);
    if(row.production===productionId) offset+=row.kind==='증가 조정'?-BigInt(row.quantity):BigInt(row.quantity);
  }
  return safe(offset);
}
const priceSteps=new Map([['소수 첫째 자리까지 (이하 버림)',12000n],['소수 둘째 자리까지 (이하 버림)',1200n],['0.5망 단위 내림',60000n]]);
export function kelpAmounts(r){
  const kg=r.weights.reduce((sum,w)=>sum+scaled(w),0n);
  const whole=kg/120000n;
  const priceStep=r.priceMode==='정수'?120000n:priceSteps.get(r.pricePrecision)??1n;
  const priceNets=kg/priceStep*priceStep;
  const feeNets=r.feeMode==='정수'?whole*120000n:kg;
  return {
    weight:Number(kg)/1000,nets:Number(kg)/120000,whole:Number(whole),priceNets:Number(priceNets)/120000,
    fee:rounded(feeNets*BigInt(r.feeRate),120000n),
    gross:rounded(priceNets*BigInt(r.rate),120000n)
  };
}
export const greenAmount=r=>rounded(scaled(r.nets)*BigInt(r.rate),1000n);
export function countPackedStock(quantity,packageSize){
  const balance=BigInt(quantity), size=BigInt(packageSize||0);
  return {boxes:size?balance/size:0n,loose:size?balance%size:balance};
}
export const auctionGapDays=3;
const daysBetween=(from,to)=>(Date.parse(to)-Date.parse(from))/86400000;
const auctionKey=value=>String(value??'').normalize('NFKC').trim().replace(/\s+/g,' ').toLocaleLowerCase('ko');
// 위판 구간: the 위판일 of one 원초 판매인 + 원초 종류, in date order. When the next 위판일 is gapDays or more
// after the previous one, a new 구간 starts. Each new 구간 also records how many days after the previous 구간's
// start (sinceStart) and end (sinceEnd) it began. A 구간 lists the days actually sold (dates, visits), so
// 11-22 and 11-24 with nothing on 11-23 is "11-22, 11-24 (2회)", not a 3-day span.
//   e.g. gap 3: 11-22, 11-23 → 1구간 · 11-28 → 2구간 (1구간 시작일로부터 6일 만, 종료일로부터 5일 만)
export function auctionSegments(records,gapDays=auctionGapDays){
  const groups=new Map();
  for(const record of records){
    if(!record?.date||!auctionKey(record.seller)||!auctionKey(record.seaweedKind)) continue;
    const key=auctionKey(record.seller)+'|'+auctionKey(record.seaweedKind);
    if(!groups.has(key)) groups.set(key,[]);
    groups.get(key).push(record);
  }
  return [...groups.values()].map(group=>{
    const rows=[...group].sort((a,b)=>a.date.localeCompare(b.date));
    const segments=[];
    for(const row of rows){
      let segment=segments.at(-1);
      if(!segment||daysBetween(segment.end,row.date)>=gapDays){
        const previous=segment;
        segment={number:segments.length+1,start:row.date,end:row.date,dates:[],entries:[],
          sinceStart:previous?daysBetween(previous.start,row.date):null,
          sinceEnd:previous?daysBetween(previous.end,row.date):null};
        segments.push(segment);
      }
      segment.end=row.date;
      if(segment.dates.at(-1)!==row.date) segment.dates.push(row.date);
      // A 구간 is counted in 위판 days actually sold (회), not calendar days: 11-22, 11-24 is 2회.
      segment.entries.push({...row,visit:segment.dates.length});
    }
    for(const segment of segments) segment.visits=segment.dates.length;
    return {seller:rows[0].seller,seaweedKind:rows[0].seaweedKind,count:rows.length,first:rows[0].date,latest:rows.at(-1).date,segments};
  });
}
// Where a 위판 on `date` (already saved or about to be) falls: its 구간 and the 구간 before it, counting only
// records up to that date.
export function auctionPlacement(records,{date,seller,seaweedKind},gapDays=auctionGapDays){
  const sellerKey=auctionKey(seller), kindKey=auctionKey(seaweedKind);
  if(!date||!sellerKey||!kindKey) return null;
  const earlier=records.filter(row=>row.date<date&&auctionKey(row.seller)===sellerKey&&auctionKey(row.seaweedKind)===kindKey);
  const [group]=auctionSegments([...earlier,{seller,seaweedKind,date}],gapDays);
  return {segment:group.segments.at(-1),previous:group.segments.at(-2)||null,earlierCount:earlier.length};
}export function commissionPayee(load,sale){
  return sale?.commissionPayee?.trim()||load?.broker?.trim()||load?.destination?.trim()||'';
}
export function commissionPayeeKey(load,sale){return sale?.commissionPayeeId?'payee:'+sale.commissionPayeeId:commissionPayee(load,sale);}
export function commissionGroupSales(records,calc,scope,id,payee){
  const loads=new Map(records.filter(row=>row.type==='load').map(row=>[row.id,row]));
  return records.filter(row=>row.type==='sale'&&calc[row.id]?.commissionBalance>0&&
    (scope==='load'?row.load:calc[row.id].batchId)===id&&commissionPayeeKey(loads.get(row.load),row)===payee)
    .sort((a,b)=>a.date.localeCompare(b.date)||a.code.localeCompare(b.code,'ko',{numeric:true}));
}
export function saleAmounts(r){
  const gross=safe(BigInt(r.quantity)*BigInt(r.rate));
  const commission=r.commissionSettlement==='수수료 필요 없음'?0:r.commissionAmount??rounded(BigInt(gross)*scaled(r.commission||'0'),100000n);
  return {gross,commission,net:gross-commission};
}
