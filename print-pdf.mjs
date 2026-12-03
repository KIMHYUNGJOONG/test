import {execFile} from 'node:child_process';
import {existsSync} from 'node:fs';
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {promisify} from 'node:util';

const run=promisify(execFile);
const tags=new Set(['article','header','section','div','dl','dt','dd','h1','h2','h3','p','strong','small','span','table',
  'thead','tbody','tfoot','tr','th','td','br','ol','ul','li','sup','sub','img']);
const visibleAttributes=new Set(['class','scope','rowspan','colspan','alt','aria-label']);
const escape=value=>String(value).replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
let pending=0, queue=Promise.resolve();

function browserCommand(){
  if(process.env.LEDGER_PDF_BROWSER) return process.env.LEDGER_PDF_BROWSER;
  if(process.platform!=='win32') return 'chromium';
  const directories=[process.env['ProgramFiles(x86)'],process.env.ProgramFiles,process.env.LOCALAPPDATA].filter(Boolean);
  return directories.flatMap(directory=>[['Microsoft','Edge','Application','msedge.exe'],
    ['Google','Chrome','Application','chrome.exe']].map(parts=>join(directory,...parts))).find(path=>existsSync(path));
}

export async function renderPrintPdf(input,style,images,onStart){
  if(pending>=4) throw Object.assign(new Error('PDF 요청이 많습니다. 잠시 뒤 다시 시도하세요.'),{status:429});
  pending++;
  const job=queue.then(()=>{onStart?.();return render(input,style,images);});
  queue=job.catch(()=>{});
  try{return await job;}finally{pending--;}
}
export function issuedDocumentPrint(row){
  const title=(row.receipt?'입금 영수증':'거래명세서')+(row.cancelledDate?' · 발행 취소':'');
  const grid=fields=>'<dl>'+fields.filter(([,value])=>value!==undefined&&value!=='').map(([label,value])=>
    '<div><dt>'+label+'</dt><dd>'+escape(value)+'</dd></div>').join('')+'</dl>';
  const money=value=>Number(value).toLocaleString('ko-KR')+'원';
  return {title:title+' '+(row.documentNumber||row.date),html:'<article class="load-print-sheet"><header><p>'+escape(row.issuer)+'</p><h1>'+title+'</h1></header>'+
    '<p class="document-reference">'+escape((row.documentNumber||'기존 발행')+' · '+row.date)+'</p>'+
    '<section><h2>공급자 · 받는 분</h2>'+grid([['공급자',row.issuer],['대표자',row.representative],['사업자등록번호',row.businessNumber],
      ['주소',row.address],['전화',row.phone],['업태',row.businessType],['종목',row.businessItem],['받는 분',row.recipient]])+'</section>'+
    '<section><h2>'+(row.receipt?'입금 내역':'거래 내역')+'</h2>'+grid([['판매번호',row.sourceCode],['품목',row.item],
      ['수량',row.quantity],['단가',row.rate===undefined?undefined:money(row.rate)],['비고',row.memo],['취소일',row.cancelledDate],['취소 사유',row.cancelReason]])+'</section>'+
    '<p class="document-total"><span>'+(row.receipt?'입금 합계':'거래 합계')+'</span><strong>'+money(row.amount)+'</strong></p></article>'};
}
async function render({html,title},style,images){
  if(typeof html!=='string'||!html.trim()||typeof title!=='string'||!title.trim()||title.length>200)
    throw Object.assign(new Error('출력할 문서를 확인하세요.'),{status:400});
  const command=browserCommand();
  if(!command) throw Object.assign(new Error('PDF 생성에 필요한 Edge 또는 Chrome을 찾을 수 없습니다.'),{status:503});
  const sanitized=html.replace(/<[^>]*>/g,markup=>{
    const match=/^<(\/?)([a-zA-Z][a-zA-Z0-9]*)([\s\S]*)>$/.exec(markup);
    if(!match||!tags.has(match[2].toLowerCase())) return '';
    const [,closing,name,raw]=match;
    if(closing) return '</'+name+'>';
    let attributes='';
    for(const item of raw.matchAll(/([a-zA-Z][\w-]*)\s*=\s*"([^"]*)"/g)){
      const [,key,value]=item;
      if(visibleAttributes.has(key)) attributes+=' '+key+'="'+value.replaceAll('<','&lt;')+'"';
      if(name==='img'&&key==='src'&&images.has(value)) attributes+=' src="'+images.get(value)+'"';
    }
    return '<'+name+attributes+'>';
  });
  let directory;
  try{
    directory=await mkdtemp(join(tmpdir(),'seaweed-print-'));
    const source=join(directory,'report.html'), destination=join(directory,'report.pdf');
    await writeFile(source,'<!doctype html><html lang="ko"><head><meta charset="utf-8">'+
      '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; img-src data:; base-uri \'none\'; form-action \'none\'">'+
      '<title>'+escape(title)+'</title><style>'+style+'</style></head><body><div id="load-print">'+sanitized+'</div></body></html>');
    await run(command,['--headless=new','--disable-gpu','--disable-background-networking','--no-first-run',
      '--no-pdf-header-footer','--user-data-dir='+join(directory,'browser'),'--print-to-pdf='+destination,source],
      {timeout:25000,windowsHide:true,maxBuffer:1024*1024});
    const pdf=await readFile(destination);
    if(pdf.subarray(0,5).toString()!=='%PDF-') throw new Error('PDF header missing');
    return pdf;
  }catch{
    throw Object.assign(new Error('PDF 파일을 생성하지 못했습니다. 이 PC의 인쇄 브라우저를 확인하세요.'),{status:503});
  }finally{
    if(directory) await rm(directory,{recursive:true,force:true,maxRetries:6,retryDelay:100}).catch(()=>{});
  }
}
