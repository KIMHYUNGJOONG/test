import {execFile} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {scanAuctionImageWithTesseract} from './auction-tesseract.mjs';
import {fail} from './ledger.mjs';

export function parseAuctionImage(lines,kinds){
  const words=lines.flatMap(line=>line.words);
  const dateText=lines.map(line=>line.text).join(' ');
  const dateParts=dateText.match(/(20\d{2})\s*[.,:;년/-]\s*(\d{1,2})\s*[.:;월/-]\s*(\d{1,2})/);
  let date='';
  if(dateParts){
    const candidate=dateParts.slice(1).map(part=>part.padStart(2,'0')).join('-');
    const parsed=new Date(candidate);
    if(Number.isFinite(+parsed)&&parsed.toISOString().slice(0,10)===candidate) date=candidate;
  }
  const quantityHeader=words.find(word=>/수량/.test(word.text));
  if(!quantityHeader) fail('사진에서 수량 열을 찾지 못했습니다. 위판표 전체가 보이는 사진을 올려주세요.');
  const nearHeader=word=>Math.abs(word.y-quantityHeader.y)<quantityHeader.height*1.4;
  const kindHeader=words.find(word=>nearHeader(word)&&/종류/.test(word.text)&&word.x<quantityHeader.x);
  const sellerHeader=words.find(word=>nearHeader(word)&&/^성\s*명?$/.test(word.text)&&word.x<kindHeader?.x);
  if(!kindHeader||!sellerHeader) fail('사진에서 성명과 종류 열을 찾지 못했습니다.');
  const sellerLeft=sellerHeader.x-quantityHeader.height*1.8;
  const kindLeft=kindHeader.x-quantityHeader.height*3;
  const quantityRight=quantityHeader.x+quantityHeader.width+quantityHeader.height;
  const unit=/kg|㎏/i.test(quantityHeader.text)?'kg':'가마';
  const compact=value=>value.normalize('NFKC').replace(/\s+/g,'');
  const recognizedKinds=new Map([...kinds].map(kind=>[compact(kind),kind]));
  const quantities=words.map(word=>({...word,text:word.text.replace(/^[-~]+|[-~_]+$/g,'')}))
    .filter(word=>word.y>quantityHeader.y+quantityHeader.height&&
    word.x>=quantityHeader.x&&word.x<quantityRight&&/^\d[\d,]*(?:\.\d+)?$/.test(word.text))
    .sort((a,b)=>a.y-b.y);
  const center=word=>word.y+word.height/2;
  const tolerance=quantityHeader.height*0.65;
  const sellers=words.filter(word=>word.y>quantityHeader.y+quantityHeader.height&&
    word.x>=sellerLeft&&word.x<kindLeft&&/[가-힣]{2}/.test(word.text)&&!/[합소]\s*계|합계/.test(word.text));
  const anchors=[...sellers,...quantities].map(center).sort((a,b)=>a-b);
  const positions=[];
  for(const y of anchors){
    if(!positions.length||y-positions.at(-1)>tolerance) positions.push(y);
  }
  const totalLabel=words.find(word=>word.y>quantityHeader.y+quantityHeader.height&&
    word.x<kindLeft&&/^(?:합계|총계)$/.test(compact(word.text)));
  const printedTotal=totalLabel&&quantities.find(word=>Math.abs(center(word)-center(totalLabel))<tolerance)?.text.replaceAll(',','');
  const entries=[];
  for(const y of positions){
    if(totalLabel&&Math.abs(center(totalLabel)-y)<tolerance) continue;
    const row=words.filter(word=>Math.abs(center(word)-y)<tolerance&&word.x<quantityHeader.x).sort((a,b)=>a.x-b.x);
    const cell=(left,right)=>row.filter(word=>word.x>=left&&word.x<right).map(word=>word.text).join('');
    const seller=cell(sellerLeft,kindLeft).replace(/^[^\p{L}]+|[^\p{L}]+$/gu,'');
    const rawKind=cell(kindLeft,quantityHeader.x);
    const quantity=quantities.filter(word=>Math.abs(center(word)-y)<tolerance)
      .sort((a,b)=>Math.abs(center(a)-y)-Math.abs(center(b)-y))[0];
    const rowNumber=cell(0,sellerLeft);
    if(/[합소]\s*계/.test(row.map(word=>word.text).join(''))||
      (!/[가-힣]{2}/.test(seller)&&!recognizedKinds.has(compact(rawKind))&&!(quantity&&/^\d+$/.test(rowNumber)))) continue;
    const seaweedKind=recognizedKinds.get(compact(rawKind))||'';
    entries.push({seller,seaweedKind,rawKind,quantity:quantity?.text.replaceAll(',','')||'',quantityUnit:unit,y});
  }
  if(!entries.length) fail('등록할 행을 읽지 못했습니다. 표가 선명하게 나온 사진을 올려주세요.');
  if(entries.length>100) fail('한 번에 100행까지 가져올 수 있습니다.');
  return {date,lines:entries,printedTotal};
}

function closeAuctionLabel(readings,labels){
  const candidates=new Set();
  for(const reading of readings){
    const text=reading.replace(/[^가-힣]/g,'');
    for(const label of labels){
      const name=label.replace(/\s/g,'');
      if(text.length===name.length&&text.length>=3&&
        [...name].filter((character,index)=>character!==text[index]).length===1) candidates.add(label);
    }
  }
  return candidates.size===1?[...candidates][0]:'';
}

export function combineAuctionScans(scans,kinds,knownSellers=new Set()){
  const results=[], errors=[];
  for(const scan of scans){
    try{results.push(parseAuctionImage(scan.lines,kinds));}catch(error){errors.push(error);}
  }
  if(!results.length) throw errors[0]||new Error('위판표를 읽지 못했습니다.');
  const base=results.reduce((best,result)=>result.lines.length>best.lines.length?result:best);
  const spacing=Math.min(...base.lines.slice(1).map((line,index)=>line.y-base.lines[index].y));
  const tolerance=Math.min(22,spacing*0.43);
  const dates=[...new Set(results.map(r=>r.date).filter(Boolean))];
  const lines=base.lines.map(line=>{
    const aligned=results.flatMap(result=>result.lines.filter(other=>Math.abs(other.y-line.y)<tolerance));
    const values=key=>[...new Set(aligned.map(row=>row[key]).filter(Boolean))];
    const sellers=values('seller'), exactKinds=values('seaweedKind'), amounts=values('quantity'), readings=values('rawKind');
    const readableSellers=sellers.filter(name=>/^[가-힣]{2,4}$/.test(name));
    const exactSeller=readableSellers.filter(name=>knownSellers.has(name));
    const suggestedSeller=exactSeller.length===0?closeAuctionLabel(readableSellers,knownSellers):'';
    const suggestedKind=exactKinds.length===0?closeAuctionLabel(readings,kinds):'';
    return {seller:suggestedSeller||(exactSeller.length===1?exactSeller[0]:readableSellers[0])||'',
      seaweedKind:exactKinds.length===1?exactKinds[0]:suggestedKind,quantity:amounts.length===1?amounts[0]:'',
      quantityUnit:line.quantityUnit,
      note:[suggestedSeller?'등록 이력의 판매인 후보: '+suggestedSeller+' · 원본 확인':
        !readableSellers.length?'판매인 확인'+(sellers.length?' ('+sellers.join(' / ')+')':''):
        sellers.length>1?'판매인 후보: '+sellers.join(' / '):'',
        exactKinds.length>1?'원초 종류 후보: '+exactKinds.join(' / '):
          suggestedKind?'원초 종류 추천: '+suggestedKind+' · 원본 확인':
          exactKinds.length===0?'원초 종류 선택'+(readings.length?' ('+readings.join(' / ')+')':''):'',
        amounts.length>1?'수량 후보: '+amounts.join(' / '):amounts.length===0?'수량 입력':''].filter(Boolean).join(' · ')};
  });
  const warnings=results.some(result=>result.lines.length!==base.lines.length)?
    ['인식 결과의 행 수가 달랐습니다. 원본의 행 수와 수량 합계를 확인하세요.']:[];
  const tail=base.lines.at(-1), footer=lines.at(-1);
  const priorSum=lines.slice(0,-1).reduce((sum,line)=>sum+Number(line.quantity),0);
  const totals=[...new Set(results.map(result=>result.printedTotal).filter(Boolean))];
  let printedTotal=totals.length===1?totals[0]:undefined;
  if(totals.length>1) warnings.push('표의 합계가 다르게 인식되었습니다. 원본을 확인하세요.');
  if(!totals.length&&lines.length>=4&&!tail.rawKind&&footer.quantity&&Number(footer.quantity)>=priorSum&&
      tail.y-base.lines.at(-2).y>spacing*2.5){
    printedTotal=footer.quantity;
    lines.pop();
    const missing=lines.filter(line=>!line.quantity);
    const remainder=Number(printedTotal)-priorSum;
    if(missing.length===1&&remainder>0&&!missing[0].note.includes('수량 후보')){
      missing[0].quantity=String(Number(remainder.toFixed(3)));
      missing[0].note=missing[0].note.replace('수량 입력','합계에서 역산한 수량 · 원본 확인');
    }
  }
  if(printedTotal&&Math.abs(lines.reduce((sum,line)=>sum+Number(line.quantity),0)-Number(printedTotal))>0.0005)
    warnings.push('인식된 수량 합계가 표에 적힌 합계와 다릅니다. 행과 수량을 확인하세요.');
  return {date:dates.length===1?dates[0]:'',lines,warnings,printedTotal};
}

// OCR starts several heavy processes per photo, so only a few run at once.
const ocrLimit=2;
let ocrRunning=0;
export async function recognizeAuctionImage(image,kinds,knownSellers){
  if(typeof image!=='string'||image.length>7_000_000||!(/^[A-Za-z0-9+/]+={0,2}$/).test(image))
    fail('5MB 이하의 JPG 또는 PNG 사진을 선택하세요.');
  if(ocrRunning>=ocrLimit)
    throw Object.assign(new Error('다른 사진을 인식하는 중입니다. 잠시 뒤 다시 시도하세요.'),{status:429});
  ocrRunning++;
  try{return await recognizeValidImage(image,kinds,knownSellers);}
  finally{ocrRunning--;}
}
async function recognizeValidImage(image,kinds,knownSellers){
  const bytes=Buffer.from(image,'base64');
  if(bytes.length>5*1024*1024||(!bytes.subarray(0,3).equals(Buffer.from([255,216,255]))&&
      !bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))))
    fail('5MB 이하의 JPG 또는 PNG 사진을 선택하세요.');
  if(process.platform!=='win32') return combineAuctionScans(await scanAuctionImageWithTesseract(bytes),kinds,knownSellers);
  const script=readFileSync(new URL('./auction-ocr.ps1',import.meta.url),'utf8');
  const powershell=join(process.env.SystemRoot||'C:/Windows','System32','WindowsPowerShell','v1.0','powershell.exe');
  const scans=await new Promise((resolve,reject)=>{
    const child=execFile(powershell,['-NoProfile','-NonInteractive','-EncodedCommand',
      Buffer.from(script,'utf16le').toString('base64')],{windowsHide:true,timeout:20000,maxBuffer:2_000_000},
    (error,stdout)=>{
      if(error) return reject(Object.assign(new Error('이미지를 읽지 못했습니다. 사진 파일과 Windows 한국어 OCR 설정을 확인하세요.'),{status:400}));
      try{resolve(JSON.parse(stdout));}catch{reject(Object.assign(new Error('이미지 인식 결과를 읽지 못했습니다.'),{status:400}));}
    });
    child.stdin.on('error',()=>{});
    child.stdin.end(image);
  });
  return combineAuctionScans(scans,kinds,knownSellers);
}
