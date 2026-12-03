import {execFile} from 'node:child_process';

function run(command,args,input,timeout){
  return new Promise((resolve,reject)=>{
    const child=execFile(command,args,{encoding:'buffer',timeout,maxBuffer:12*1024*1024},
      (error,output)=>error?reject(error):resolve(output));
    child.stdin.on('error',()=>{});
    child.stdin.end(input);
  });
}

export function auctionTsvLines(output){
  const lines=new Map();
  for(const record of output.trimEnd().split(/\r?\n/).slice(1)){
    const [level,page,block,paragraph,line,,x,y,width,height,confidence,text]=record.split('\t');
    if(level!=='5'||!text?.trim()||Number(confidence)<0) continue;
    const key=[page,block,paragraph,line].join('/');
    if(!lines.has(key)) lines.set(key,{words:[]});
    const words=lines.get(key).words;
    const word={text:text.trim(),x:Number(x),y:Number(y),width:Number(width),height:Number(height)};
    const previous=words.at(-1);
    if(previous&&/^(성|종|수|합|총)$/.test(previous.text)&&
      /^(성명|종류|수량|합계|총계)$/.test(previous.text+word.text)&&
      word.x-previous.x-previous.width<=Math.max(previous.height,word.height)){
      previous.text+=word.text;
      previous.width=word.x+word.width-previous.x;
      previous.height=Math.max(previous.height,word.height);
    }else words.push(word);
  }
  return [...lines.values()].map(line=>({...line,text:line.words.map(word=>word.text).join(' ')}));
}

export async function scanAuctionImageWithTesseract(bytes){
  const options=['-limit','memory','128MiB','-limit','map','256MiB','-limit','disk','0',
    '-limit','thread','2','-limit','width','8192','-limit','height','8192',
    '-','-auto-orient','-background','white','-alpha','remove','-alpha','off',
    '-resize','2200x2600','-colorspace','Gray','-depth','8','pgm:-'];
  let image;
  try{
    image=await run('convert',options,bytes,10000);
  }catch(error){
    if(error.code==='ENOENT') throw Object.assign(new Error('사진 인식에 필요한 ImageMagick이 설치되어 있지 않습니다.'),{status:503});
    throw Object.assign(new Error('사진을 처리하지 못했습니다. 표가 선명한 JPG 또는 PNG 사진을 확인하세요.'),{status:400});
  }
  const scans=[];
  let lastError;
  // Coordinates match across both reads because they use the same oriented and resized image.
  for(const [mode,threshold] of [['11','2'],['6','0']]){
    try{
      const result=await run('tesseract',['stdin','stdout','-l','kor+eng','--psm',mode,'--dpi','300',
        '-c','thresholding_method='+threshold,'tsv'],image,14000);
      scans.push({lines:auctionTsvLines(result.toString('utf8'))});
    }catch(error){lastError=error;}
  }
  if(!scans.some(scan=>scan.lines.length)){
    if(lastError?.code==='ENOENT'||/traineddata|loading language/i.test(String(lastError?.stderr||'')))
      throw Object.assign(new Error('Tesseract와 한국어·영어 인식 데이터 설치를 확인하세요.'),{status:503});
    throw Object.assign(new Error('사진에서 글자를 읽지 못했습니다. 표 전체가 선명하게 나온 사진을 올려주세요.'),{status:400});
  }
  return scans;
}
