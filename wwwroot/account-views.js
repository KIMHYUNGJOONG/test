export const staffPermissionLabels={production:'생산등록',sale:'판매등록',contractProduct:'임가공 생산등록',contractSale:'임가공 판매등록',combinedSales:'묶음 판매등록'};
export function authField(label,name,type,autocomplete){
  return '<label class="field">'+label+'<input name="'+name+'" type="'+type+'" autocomplete="'+autocomplete+'" required></label>';
}
export function renderAccountUsers(accountUsers,currentUser,{esc,empty}){
  const rights=Object.entries(staffPermissionLabels);
  // Accounts made here are active at once; the user must replace the temporary password at first login.
  const creation='<section class="panel"><h2>계정 만들기</h2>'+
    '<p class="inline-note">계정 신청 없이 바로 사용할 계정을 만듭니다. 처음 로그인할 때 임시 비밀번호를 바꾸도록 안내됩니다.</p>'+
    '<form class="account-options" data-account-form="create"><div class="actions">'+
    authField('아이디','username','text','off')+authField('임시 비밀번호','password','password','new-password')+
    '<label>역할 <select name="role"><option value="staff">일반 사용자</option><option value="admin">관리자</option></select></label>'+
    rights.map(([key,label])=>'<label><input type="checkbox" name="permissions" value="'+key+'"> '+label+'</label>').join('')+
    '<button type="submit" class="primary">계정 만들기</button></div><p class="alert" role="alert"></p></form></section>';
  const deletable=accountUsers.filter(user=>user.id!==currentUser.id);
  const deletion='<section class="panel"><h2>계정 삭제</h2>'+
    (deletable.length?'<form class="account-options" data-account-form="delete"><div class="actions">'+
      '<label class="field">삭제할 계정<select name="target" required><option value="">계정 선택</option>'+
      deletable.map(user=>'<option value="'+user.id+'">'+esc(user.username)+
        (user.role==='admin'?' · 관리자':' · 일반 사용자')+'</option>').join('')+
      '</select></label><button type="submit" class="danger">선택한 계정 삭제</button>'+
      '</div><p class="alert" role="alert"></p></form>':empty('삭제할 수 있는 다른 계정이 없습니다.'))+'</section>';
  return creation+'<section class="panel"><h2>계정 및 접근 권한</h2>'+
    '<div class="actions"><label class="field">아이디 검색<input id="account-name-filter" type="search" placeholder="아이디"></label>'+
    '<label class="field">계정 상태<select id="account-state-filter"><option value="">전체</option>'+
    '<option value="active">활성</option><option value="inactive">승인 대기·비활성</option></select></label></div>'+
    '<p class="inline-note">신청 계정을 활성화하고 업무 권한을 지정하세요. 비밀번호 초기화 시 기존 로그인은 종료됩니다.</p>'+
    [...accountUsers].sort((a,b)=>Number(a.active)-Number(b.active)||a.username.localeCompare(b.username,'ko')).map(user=>
      '<details name="account-users" class="account-detail" data-account-user="'+esc(user.username)+'" data-account-state="'+(user.active?'active':'inactive')+'"><summary><strong>'+esc(user.username)+'</strong> <span class="pill'+(user.active?'':' neutral')+'">'+
      (user.active?'활성':'승인 대기·비활성')+'</span></summary>'+
      (user.id===currentUser.id?'<p class="inline-note">현재 로그인한 관리자 계정</p>':
        '<form data-account-form="access" data-account-id="'+user.id+'" class="account-options"><div class="actions">'+
        '<label><input type="checkbox" name="active"'+(user.active?' checked':'')+'> 계정 활성화</label>'+
        '<label>역할 <select name="role"><option value="staff">일반 사용자</option><option value="admin"'+
        (user.role==='admin'?' selected':'')+'>관리자</option></select></label>'+
        rights.map(([key,label])=>'<label><input type="checkbox" name="permissions" value="'+key+'"'+
          (user.permissions.includes(key)?' checked':'')+'> '+label+'</label>').join('')+
        '<button type="submit" class="primary">권한 저장</button></div><p class="alert" role="alert"></p></form>'+
        '<form data-account-form="reset" data-account-id="'+user.id+'" class="account-options"><div class="actions">'+
        authField('임시 비밀번호','password','password','new-password')+
        '<button type="submit" class="secondary">비밀번호 초기화</button></div><p class="alert" role="alert"></p></form>')+
      '</details>').join('')+'</section>'+deletion;
}
