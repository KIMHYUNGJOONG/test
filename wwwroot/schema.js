const f = (key, label, type = 'text', options, optional = false) => ({key,label,type,options,optional});
const ref = (k,l,t,o=false) => f(k,l,'ref',t,o);
const opt = (k,l) => f(k,l,'text',null,true);
const date = (k='date',l='일자',o=false) => f(k,l,'date',null,o);
const num = (k,l,t='int',o=false) => f(k,l,t,null,o);
const choice = (k,l,...values) => f(k,l,'select',values);
const sizes = [num('units','박스당 속 수'),num('boxes','박스 수'),num('loose','낱속 수량')];
const batch = ref('batch','원초 매입관리번호','batch');
const supplier = f('supplier','공급자');
const recipient = f('recipient','공급받는 자');
const code = f('code','관리번호','code');
const memo = opt('memo','비고');
export const workEmployment=value=>value==='월급제'?'급여제':value||'일용직';
export const operatingExpenseCategories=['월 전기요금','수도·전기료','박스값','띠지값','속지 패드값','발장값','기타 인건비','자재비','수리비','기타 경비'];
export const expenseCategoriesWithKind=['박스값','띠지값','속지 패드값'];
export const operatingInvoiceStatuses=['미처리','처리 완료','해당 없음'];
export const contractRecordTypes=['contractOrder','contractProduct','contractDispatch','contractSale',
  'contractReturn','contractStockAdjustment','contractCashEntry','contractFee','contractReceipt','contractInvoice','contractTradeInvoice'];
export const contractHandoverHiddenFields=['destination','broker','vehicle'];
export const contractDispatchKind=row=>row.kind||(row.purpose==='샘플'?'샘플상차':'일반상차');
export const contractConsigned=row=>row?.purpose==='위탁판매'||row?.purpose==='샘플';
const purchasePaymentMethods=['현금','계좌이체','기타'];
const payment = [date(),f('method','방법'),num('amount','금액','money'),memo];
const invoice = [date('date','발행일자'),supplier,recipient,num('amount','발행금액','money'),opt('approval','승인번호'),memo];
const purchaseInvoice=(prefix,label)=>[
  f(prefix+'Status',label+' 발행 여부','select',['미발행','발행'],true),
  date(prefix+'Date',label+' 발행일자',true),
  opt(prefix+'Issuer',label+' 발행처'),
  num(prefix+'Amount',label+' 발행금액','money',true),
  ...(prefix==='invoice'&&label==='원초 매입계산서'?[opt('invoiceDifferenceReason','발행금액 차이 사유')]:[])
];
export const dailyBatches=(records,date)=>records.filter(r=>r.type==='batch'&&r.date===date);
export const feeRequirements=['지급 필요','지급 불필요'];
export const feeRequirement=r=>feeRequirements.includes(r.feeRequired)?r.feeRequired:
  (r.feeRate>0||r.feePaid==='지급'||r.feeInvoiceStatus==='발행')?'지급 필요':'지급 불필요';
export const schema = {
 purchaseItem:{label:'원초품목',fields:[f('name','품목명')]},
 batch:{label:'매입 관리번호',prefix:'batch',fields:[code,date('date','매입일'),f('issued','매입계산서 발행','select',['미발행','발행'],true),date('invoiceDate','발행일자',true),opt('issuer','발행처'),num('invoiceAmount','발행금액','money',true),memo]},
 kelp:{label:'원초 매입',prefix:'W',fields:[batch,code,date('date','매입일'),opt('item','원초품목'),f('producer','생산자'),f('region','위판지역'),f('port','위판항'),opt('broker','중매인'),f('weights','중량 입력행 (kg)','weights'),choice('priceMode','위판금액 적용 단위설정','정수','소수'),f('pricePrecision','소수 망수 계산 방식','select',['원래 망수 사용','소수 첫째 자리까지 (이하 버림)','소수 둘째 자리까지 (이하 버림)','0.5망 단위 내림'],true),num('rate','위판단가','money'),f('feeRequired','위판수수료 지급 필요 여부','select',feeRequirements,true),choice('feeMode','수수료 적용 단위 설정','정수','소수'),num('feeRate','망당 고정 위판수수료','money'),choice('feePaid','위판수수료 지급','미지급','지급'),date('feeDate','수수료 지급일',true),f('feeMethod','수수료 지급방법','text',purchasePaymentMethods,true),...purchaseInvoice('invoice','원초 매입계산서'),...purchaseInvoice('feeInvoice','중매인 수수료 계산서'),memo]},
 green:{label:'파래 매입',prefix:'G',fields:[batch,code,date('date','매입일'),f('supplier','공급처'),num('nets','매입 망수','decimal'),num('rate','망당 매입단가','money'),...purchaseInvoice('invoice','파래 매입계산서'),memo]},
 purchasePayment:{label:'원초·파래대금 지급',fields:[ref('purchase','매입 건',['kelp','green']),date('date','지급일'),
   f('method','지급방법','text',purchasePaymentMethods),num('amount','지급금액','money'),
   opt('accountHolder','예금주'),opt('bank','지급 은행'),opt('accountNumber','지급 계좌번호'),memo]},
 production:{label:'생산',prefix:'PR',fields:[batch,code,date('date','생산일'),f('product','생산품목'),
   f('productStyle','제품 구분 (선택)','select',['재래','히라'],true),num('productWeight','제품 중량 (g/속, 선택)','decimal',true),
   opt('producerName','생산자 구분'),choice('status','생산 상태','생산중','생산완료'),date('completedDate','생산완료일',true),
   f('completionQuantityBasis','완료 수량 입력 기준','select',['실물 수량','생산중 판매분 포함'],true),...sizes,memo]},
 load:{label:'상차',prefix:'L',fields:[opt('tripId','운행 식별번호'),ref('production','생산번호','production'),code,date('date','상차일'),f('time','상차 시각','time',null,true),choice('kind','상차 구분','일반상차','샘플상차'),f('dispatchTiming','일반상차 시점','select',['생산중','생산완료 후'],true),f('sampleTiming','샘플상차 시점','select',['생산중 샘플상차','생산완료 후 샘플상차'],true),choice('method','전달 방법','택배','화물','버스','직접전달'),opt('carrier','택배회사'),opt('trackingNumber','송장번호'),choice('purpose','상차 목적','위탁판매','공장 직판매','일반 이동','샘플'),f('destination','상차처'),opt('broker','위탁판매 중개인'),opt('buyer','실제 구매자'),opt('driver','기사명'),opt('vehicle','차량번호'),f('freightWeightClass','화물차 중량','select',['1톤','5톤','기타'],true),num('freightWeight','기존 화물차 중량 (kg)','decimal',true),f('freightRequired','화물비 지급 필요 여부','select',['지급 필요','지급 불필요'],true),num('freightCost','화물비용','money',true),f('freightPaid','화물비 지급 상태','select',['미지급','지급'],true),date('freightPaidDate','화물비 지급일',true),f('freightPaidMethod','화물비 지급방법','select',purchasePaymentMethods,true),...purchaseInvoice('freightInvoice','화물비 매입계산서'),ref('freightOwner','공동화물 대표 상차','load',true),...sizes,memo]},
 sale:{label:'판매',prefix:'S',fields:[code,choice('kind','판매 구분','위탁판매','공장 직판매'),ref('production','생산번호 (공장 직판매)','production',true),ref('load','상차번호 (상차 후 판매)','load',true),date('date','판매일'),opt('buyer','실제 구매자'),f('productionStatusAtSale','공장 직판매 시점','select',['생산중','생산완료'],true),num('packageUnits','박스당 속 수','int',true),num('quantity','판매 수량 (속)'),num('rate','속당 판매단가','money',true),num('commission','위탁판매 수수료율 (%)','decimal',true),num('commissionAmount','위탁판매 수수료 직접 입력 (원)','money',true),f('commissionSettlement','수수료 지급 방식','select',['판매대금에서 차감','별도 지급','수수료 필요 없음'],true),opt('commissionPayee','수수료 수령처'),ref('commissionPayeeId','수수료 수령처 목록','commissionPayeeItem',true),opt('saleGroup','묶음 판매 번호'),memo]},
 salesInvoice:{label:'매출계산서',fields:[ref('sale','판매번호','sale'),...invoice]},
 commissionPayeeItem:{label:'수수료 수령처',fields:[f('name','수령처명')]},
 saleCommissionPayment:{label:'위탁판매 수수료 지급',fields:[ref('sale','판매번호','sale'),date('date','지급일'),choice('method','지급방법','계좌이체','현금','기타'),num('amount','지급금액','money'),opt('commissionPaymentGroup','묶음 지급번호'),opt('commissionPayee','지급 당시 수령처'),opt('commissionPayeeKey','수령처 식별값'),opt('commissionSourceId','정산 기준 자료'),f('commissionEligibleSales','선택 판매','ids',null,true),
   f('commissionPaymentScope','묶음 기준','select',['상차별','매입생산 관리번호별'],true),memo]},
 feeInvoice:{label:'위탁판매 수수료 매입계산서',fields:[ref('sale','판매번호','sale'),...invoice]},
 receipt:{label:'판매대금 입금',fields:[ref('sale','판매번호','sale'),opt('payer','입금자 이름'),
   f('payerDiffers','구매자와 다름','select',['다름'],true),...payment,f('time','입금 시각 (선택)','time',null,true),
   ref('freightLoad','상계할 화물비 상차번호','load',true),opt('receiptGroup','묶음 입금 번호')]},
 adjustment:{label:'반품·재고 조정',fields:[choice('kind','구분','반품','증가 조정','감소 조정'),ref('production','생산번호 (공장창고 조정)','production',true),ref('load','상차번호 (반품·상차처 조정)','load',true),date(),num('quantity','수량 (속)'),f('memo','사유')]},
 expense:{label:'생산비',fields:[batch,date(),f('item','비용 항목'),num('amount','발생금액','money'),num('paid','지급금액','money',true),date('paidDate','지급일',true),memo]},
 tradeDocument:{label:'발행 문서',fields:[
   opt('documentNumber','문서번호'),opt('cancelReason','취소 사유'),date('cancelledDate','취소일',true),
   ref('replaces','대체하는 문서','tradeDocument',true),ref('sale','판매번호','sale',true),ref('receipt','입금 내역','receipt',true),
   date('date','발행일'),f('recipient','받는 분'),opt('memo','비고'),opt('issuer','공급자 상호'),
   opt('businessNumber','사업자등록번호'),opt('address','사업장 주소'),opt('representative','대표자 이름'),
   opt('businessType','업태'),opt('businessItem','종목'),opt('phone','연락처'),opt('sourceCode','원본 번호'),
   opt('item','품목'),num('quantity','수량 (속)','int',true),num('rate','속당 판매단가','money',true),num('amount','금액','money',true)]},
 companyProfile:{label:'회사 정보',fields:[f('name','상호'),opt('businessNumber','사업자등록번호'),
   opt('address','사업장 주소'),opt('representative','대표자 이름'),opt('businessType','업태'),
   opt('businessItem','종목'),opt('phone','연락처'),opt('loadingContact','상차지 담당자'),f('attachment','상차지 담당자 서명','file',null,true)]},
 operatingExpenseCategory:{label:'경비 품목',fields:[f('name','품목명'),f('requiresKind','종류 입력','select',['필수','선택'],true)]},
 operatingExpense:{label:'소모품비·경비',fields:[date('date','발생일'),date('billingDate','집계 귀속일',true),
   f('billingMonth','기존 귀속 월','month',null,true),f('category','품목'),
   opt('item','종류·품목명'),opt('vendor','거래처'),num('amount','금액','money'),date('paymentDate','입금일',true),
   f('invoiceState','계산서 처리 상태','select',operatingInvoiceStatuses,true),
   date('invoiceProcessedDate','계산서 처리일',true),memo]},
 contractProductItem:{label:'임가공 생산품목',fields:[f('name','품목명')]},
 contractFeeRate:{label:'속당 임가공료',fields:[f('name','속당 임가공료 (원)')]},
 contractOrder:{label:'임가공생산',prefix:'IM',fields:[code,date('date','의뢰일'),f('client','의뢰인·생산자'),
   f('product','생산품목'),num('rawWeight','맡긴 원초 중량 (kg)','decimal',true),
   num('rawNets','맡긴 수(망 또는 가마)','decimal',true),f('rawUnit','맡긴 수 단위','select',['망','가마'],true),
   num('rate','속당 임가공 수수료','money',true),opt('phone','연락처'),memo]},
 contractProduct:{label:'임가공 생산',prefix:'IP',fields:[ref('contractOrder','임가공 의뢰번호','contractOrder'),code,
   date('date','생산일'),choice('status','생산 상태','생산중','생산완료'),date('completedDate','생산완료일',true),
   f('completionQuantityBasis','완료 수량 입력 기준','select',['실물 수량','생산중 출고분 포함'],true),...sizes,memo]},
 contractDispatch:{label:'임가공 상차',prefix:'IL',fields:[ref('contractProduct','생산번호','contractProduct'),code,
   date('date','상차일'),f('time','상차 시각','time',null,true),f('kind','상차 구분','select',['일반상차','샘플상차'],true),
   f('dispatchTiming','일반상차 시점','select',['생산중','생산완료 후'],true),
   f('sampleTiming','샘플상차 시점','select',['생산중 샘플상차','생산완료 후 샘플상차'],true),
   choice('purpose','상차 목적','의뢰인 인도','위탁판매','샘플'),
   opt('destination','위탁처'),opt('broker','위탁판매 중개인'),
   f('method','전달 방법','select',['택배','화물','버스','직접전달'],true),opt('vehicle','차량번호'),
   opt('carrier','택배회사'),opt('trackingNumber','송장번호'),...sizes,opt('contractGroup','묶음 번호'),memo]},
 contractSale:{label:'임가공 판매',prefix:'IS',fields:[code,
   f('kind','판매 구분','select',['위탁판매','공장 직판매'],true),
   ref('contractProduct','생산번호 (공장 직판매)','contractProduct',true),ref('contractDispatch','상차번호 (상차 후 판매)','contractDispatch',true),
   f('productionStatusAtSale','공장 직판매 시점','select',['생산중','생산완료'],true),
   date('date','판매일'),opt('buyer','실제 구매자'),num('packageUnits','박스당 속 수','int',true),num('quantity','판매 수량 (속)'),
   num('rate','속당 판매단가','money',true),num('commission','위탁판매 수수료율 (%)','decimal',true),
   f('proceedsRecipient','판매대금 입금처','select',['공장','의뢰인'],true),
   f('proceedsBasis','위탁대금 입금 기준','select',['판매총액','위탁수수료 차감 후'],true),
   date('proceedsDate','판매대금 입금일',true),f('proceedsTime','판매대금 입금 시각','time',null,true),
   num('proceedsAmount','판매대금 입금 합계','money',true),
   f('proceedsMethod','판매대금 입금방법','select',purchasePaymentMethods,true),
   f('proceedsSettlement','의뢰인 송금 방식','select',['가공료 차감 후 송금','전액 송금 후 가공료 별도 정산'],true),
   ref('proceedsFee','연결 임가공료 정산번호','contractFee',true),num('feeOffset','판매대금에서 상계할 수수료','money',true),
   date('remittanceDate','최근 실제 송금일',true),num('remittanceAmount','실제 송금 누계','money',true),
   opt('contractGroup','묶음 번호'),memo]},
 contractStockAdjustment:{label:'임가공 재고 조정',fields:[
   ref('contractProduct','공장창고 생산번호','contractProduct',true),ref('contractDispatch','위탁처 상차번호','contractDispatch',true),
   date('date','조정일'),choice('kind','조정 구분','증가 조정','감소 조정'),num('quantity','조정 수량 (속)'),f('memo','조정 사유')]},
 contractCashEntry:{label:'임가공 판매대금 거래 내역',fields:[opt('corrects','정정 원거래 번호'),opt('reason','정정 사유'),ref('contractSale','임가공 판매번호','contractSale'),
   date('date','거래일'),choice('movement','구분','공장 입금','의뢰인 송금','입금 정정','송금 정정'),
   num('amount','거래 금액','money'),opt('method','방법')]},
 contractReturn:{label:'임가공 위탁 반품',prefix:'IT',fields:[ref('contractDispatch','위탁 상차번호','contractDispatch'),code,
   date('date','반품일'),num('quantity','반품 수량 (속)'),memo]},
 contractFee:{label:'임가공료 정산',prefix:'IF',fields:[ref('contractOrder','임가공 의뢰번호','contractOrder'),code,
   f('settlementKind','정산 구분','select',['위탁판매','공장 직판매','의뢰인 인도'],true),
   ref('settledSale','가공료를 정산할 판매번호','contractSale',true),
   date('date','정산일'),num('quantity','정산 수량 (속)'),num('rate','속당 임가공료','money'),
   num('factoryCommission','공장이 별도로 받는 위탁수수료','money',true),memo]},
 contractReceipt:{label:'임가공료 입금',prefix:'IR',fields:[ref('contractFee','임가공료 정산번호','contractFee'),code,
   date('date','입금일'),f('time','입금 시각','time',null,true),choice('method','입금방법',...purchasePaymentMethods),
   num('amount','입금금액','money'),opt('payer','입금자'),opt('contractGroup','묶음 번호'),memo]},
 contractInvoice:{label:'임가공료 계산서',fields:[ref('contractFee','임가공료 정산번호','contractFee'),
   date('date','발행일'),recipient,num('amount','발행금액','money'),opt('approval','승인번호'),memo]},
 contractTradeInvoice:{label:'위탁거래 세금계산서',fields:[ref('contractSale','임가공 위탁판매번호','contractSale'),
   choice('kind','계산서 구분','의뢰인 매입','위탁거래 매출'),date('date','발행일'),
   f('party','거래처'),num('amount','발행금액','money'),opt('approval','승인번호'),memo]},
 auctionImport:{label:'위판 JSON 가져오기 이력',fields:[date('date','대상 위판일'),f('fileName','원본 파일명'),
   f('importKey','가져오기 식별값'),num('count','등록 행 수'),f('importedAt','등록 시각'),opt('importedBy','등록자')]},
 auctionSettings:{label:'위판 계산 설정',fields:[num('gapDays','공백 기준 (일)')]},
 auctionKind:{label:'원초 종류',fields:[f('name','종류명')]},
 auctionInterval:{label:'위판 기록',fields:[date('date','위판일'),f('seller','원초 판매인'),
   f('seaweedKind','원초 종류'),num('quantity','위판 수량','decimal'),choice('quantityUnit','수량 단위','가마','kg','망'),memo,opt('importKey','JSON 가져오기 식별값')]},
 workCalendarWorker:{label:'근로자 목록',fields:[f('name','근로자 이름'),num('dailyPay','일 급여','money',true)]},
 salariedWorkerStart:{label:'급여근로자 시작일',fields:[num('worker','근로자'),date('date','근무 시작일')]},
 salariedWorkerName:{label:'급여근로자 이름',fields:[num('worker','근로자'),f('name','근로자 이름')]},
 salariedAttendance:{label:'급여근로자 교대',fields:[date('date','근무일'),choice('shift','교대','주간','야간'),num('worker','근로자'),opt('workerIdentity','근로자 식별번호'),opt('workerName','근로자 당시 이름'),date('workerStart','근로 시작일',true)]},
 salariedShift:{label:'급여 근무 기록',fields:[date('date','근무일'),choice('shift','교대','1교대','2교대'),f('name','근로자'),
   f('shiftStart','시작 시각','time'),f('shiftEnd','종료 시각','time'),opt('task','작업 내용'),memo]},
 workCalendarPayment:{label:'근무표 급여 지급',fields:[opt('workerId','근로자 번호'),date('date','근무일'),f('name','근로자 이름'),num('amount','지급액','money'),
   num('dailyPay','적용 일 급여','money',true),date('paidDate','일급 지급일',true)]},
 workCalendarTime:{label:'근무표 시간',fields:[date('date','근무일'),choice('kind','시간 구분','시작','종료'),f('time','시간','time')]},
 workCalendarEntry:{label:'월간 근무표',fields:[opt('workerId','근로자 번호'),num('dailyPay','근무일 적용 일급','money',true),date('date','근무일'),num('shift','교대'),num('position','근로자 칸'),f('name','근로자 이름'),
   f('attendance','근무 체크','select',['체크','미체크'],true)]},
 workDayClose:{label:'일당 계산 완료',fields:[date('date','근무일'),f('workRevisions','근무 기록 버전')]},
 workLog:{label:'근무일지',fields:[date('date','근무일'),f('name','근로자 이름'),
   {...choice('employment','고용 형태','일용직','급여제'),optional:true},
   f('shiftStart','교대 시작', 'time',null,true),f('shiftEnd','교대 종료','time',null,true),opt('task','작업 내용'),
   num('workUnits','일당 계산 일수','decimal'),num('rate','일당','money',true),num('paid','지급금액','money',true),
   date('paidDate','지급일',true),memo]},
 file:{label:'계산서 첨부',fields:[ref('invoice','계산서',['batch','salesInvoice','feeInvoice','contractInvoice','contractTradeInvoice']),f('attachment','PDF 또는 이미지','file'),memo]}
};
export const sections = [
 ['home','대시보드',[]],['purchase','원초 매입',['batch','kelp','green','purchasePayment']],['manufacture','생산관리',['production']],['dispatch','상차관리',['load']],['sales','판매관리',['sale','salesInvoice','feeInvoice']],['cash','입금관리',['receipt']],['stock','재고관리',['adjustment']],['profit','손익관리',['expense']],['data','자료관리',['file']],['operatingExpenses','소모품비·경비',['operatingExpense']],['logs','전체 로그관리',[]],['company','회사등록',[]],['backup','백업 및 복원',[]],['accounts','사용자 관리',[]],['contractProduction','임가공생산',['contractOrder']],['auctionDaily','위판일계산',[]],['workLog','근무일지',['workLog','salariedShift']]
];
export const referencesTo=(records,id)=>records.filter(r=>schema[r.type].fields.some(f=>f.type==='ref'&&r[f.key]===id));
