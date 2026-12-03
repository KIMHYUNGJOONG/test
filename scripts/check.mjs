// Syntax check for every server and browser script: `npm run check`.
import {readdirSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {join} from 'node:path';

const root=new URL('..',import.meta.url).pathname.replace(/^\/([A-Za-z]:)/,'$1');
const files=[
  ...readdirSync(root).filter(name=>name.endsWith('.mjs')),
  ...readdirSync(join(root,'wwwroot')).filter(name=>name.endsWith('.js')).map(name=>join('wwwroot',name)),
  join('scripts','check.mjs')
];
let failed=0;
for(const file of files){
  const result=spawnSync(process.execPath,['--check',join(root,file)],{encoding:'utf8'});
  if(result.status!==0){failed++;console.error('✖ '+file+'\n'+result.stderr);}
}
console.log(failed?failed+'개 파일에 문법 오류가 있습니다.':files.length+'개 파일 문법 확인 완료');
process.exit(failed?1:0);
