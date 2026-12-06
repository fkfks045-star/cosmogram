/* Встроенный сервер Космограма (режим хоста). Транспорт — нативный плагин HostServer, логика — здесь. */
const Host=(()=>{
 const PORT=8765, CREATOR='cosmogramcreator';
 const P=()=>window.Capacitor&&window.Capacitor.Plugins&&window.Capacitor.Plugins.HostServer;
 const GIFTS=[{id:'rose',e:'🌹',n:'Роза',p:10},{id:'cake',e:'🎂',n:'Торт',p:25},{id:'bear',e:'🧸',n:'Мишка',p:50},{id:'rocket',e:'🚀',n:'Ракета',p:100},{id:'ring',e:'💍',n:'Кольцо',p:250},{id:'planet',e:'🪐',n:'Планета',p:500},{id:'crown',e:'👑',n:'Корона',p:1000},{id:'diamond',e:'💎',n:'Алмаз',p:2500}];
 let DB={users:{},chats:{},tokens:{}},conns={},online=new Map(),codes={},verified={},KEY='',running=false,dirty=false,info=null;
 const uuid=()=>crypto.randomUUID();
 const rnd=n=>{const a=new Uint32Array(1);crypto.getRandomValues(a);return a[0]%n};
 const hex=n=>[...crypto.getRandomValues(new Uint8Array(n))].map(b=>b.toString(16).padStart(2,'0')).join('');
 /* --- хранилище (IndexedDB) --- */
 const idb=()=>new Promise((res,rej)=>{const r=indexedDB.open('cg_host',1);r.onupgradeneeded=()=>r.result.createObjectStore('kv');r.onsuccess=()=>res(r.result);r.onerror=()=>rej(r.error)});
 async function load(){try{const db=await idb();return await new Promise(res=>{const q=db.transaction('kv').objectStore('kv').get('db');q.onsuccess=()=>res(q.result);q.onerror=()=>res(null)})}catch(e){return null}}
 async function persist(){try{const db=await idb();db.transaction('kv','readwrite').objectStore('kv').put(JSON.parse(JSON.stringify(DB)),'db')}catch(e){}}
 const save=()=>{dirty=true};
 setInterval(()=>{if(dirty){dirty=false;persist()}},2000);
 document.addEventListener('visibilitychange',()=>{if(document.hidden&&dirty){dirty=false;persist()}});
 /* --- общие функции --- */
 const norm=p=>{const d=String(p||'').replace(/\D/g,'');return d.length>=7&&d.length<=15?'+'+d:null};
 const isCr=u=>u&&u.username===CREATOR;
 const pub=u=>({phone:u.phone,name:u.name,username:u.username||'',avatar:u.avatar||'',gifts:(u.gifts||[]).slice(-60)});
 const self=u=>({...pub(u),coins:isCr(u)?0:(u.coins||0)});
 const sendRaw=(cid,obj)=>{const p=P();if(p)p.send({cid,data:JSON.stringify(obj)})};
 const sendTo=(phone,obj)=>{const s=online.get(phone);if(s)s.forEach(cid=>sendRaw(cid,obj))};
 const myChats=p=>Object.values(DB.chats).filter(c=>c.members.includes(p));
 const peersOf=p=>{const s=new Set([p]);myChats(p).forEach(c=>c.members.forEach(m=>s.add(m)));return s};
 const chatMeta=c=>({id:c.id,type:c.type,title:c.title||'',avatar:c.avatar||'',members:c.members,owner:c.owner||null,created:c.created});
 function pushChat(c,withMsgs){const users={};c.members.forEach(m=>DB.users[m]&&(users[m]=pub(DB.users[m])));c.members.forEach(p=>sendTo(p,{push:'chat',chat:withMsgs?{...chatMeta(c),msgs:c.msgs.slice(-300)}:chatMeta(c),users}))}
 function pushUser(u){peersOf(u.phone).forEach(p=>sendTo(p,{push:'user',user:p===u.phone?self(u):pub(u)}))}
 function snapshot(u){const users={},chats={};myChats(u.phone).forEach(c=>{chats[c.id]={...chatMeta(c),msgs:c.msgs.slice(-300)};c.members.forEach(m=>DB.users[m]&&(users[m]=pub(DB.users[m])))});return{me:self(u),users,chats}}
 function allowTokens(){const p=P();if(p)p.setTokens({tokens:Object.keys(DB.tokens)})}
 function newToken(phone){const t=hex(32);DB.tokens[t]=phone;save();const p=P();if(p)p.allowToken({token:t});return t}
 function checkUsername(x,phone,key){x=String(x||'').replace(/^@/,'').trim();if(!x)return'';
  if(!/^[A-Za-z0-9_]{3,32}$/.test(x))throw'Username: 3–32 символа, латиница, цифры и _';
  const owner=Object.values(DB.users).find(u=>(u.username||'').toLowerCase()===x.toLowerCase());
  if(owner&&owner.phone!==phone)throw'Это имя пользователя занято';
  if(x.toLowerCase()===CREATOR){if(!(owner&&owner.phone===phone)){if(!KEY)throw'Имя зарезервировано';if(String(key||'')!==KEY)throw'Неверный ключ создателя'}return CREATOR}
  return x}
 const cleanName=n=>String(n||'').trim().slice(0,64);
 const cleanAvatar=a=>{a=String(a||'');if(a&&(!/^data:image\/(jpeg|png|webp);base64,/.test(a)||a.length>200000))throw'Некорректный аватар';return a};
 const mediaOk=u=>typeof u==='string'&&/^\/media\/[a-f0-9]{32}$/.test(u);
 function attach(c,u){if(c.phone===u.phone)return;detach(c);c.phone=u.phone;if(!online.has(u.phone))online.set(u.phone,new Set());online.get(u.phone).add(c.cid)}
 function detach(c){if(c.phone){const s=online.get(c.phone);if(s){s.delete(c.cid);if(!s.size)online.delete(c.phone)}c.phone=null}}
 function needCr(u){if(!isCr(u))throw'Только для создателя'}
 /* --- операции --- */
 const H={
  async sendCode(c,d){const phone=norm(d.phone);if(!phone)throw'Некорректный номер';const now=Date.now();
   if(codes[phone]&&now-codes[phone].last<10e3)throw'Подождите 10 секунд перед повторной отправкой';
   const code=String(10000+rnd(90000));codes[phone]={code,exp:now+5*60e3,tries:0,last:now};return{dev:code}},
  async verify(c,d){const phone=norm(d.phone),k=codes[phone];if(!k||Date.now()>k.exp)throw'Код истёк, запросите новый';
   if(++k.tries>5){delete codes[phone];throw'Слишком много попыток'}if(String(d.code)!==k.code)throw'Неверный код';delete codes[phone];
   const u=DB.users[phone];if(u)return{token:newToken(phone),...snapshot(u)};verified[phone]=Date.now()+15*60e3;return{needProfile:true}},
  async register(c,d){const phone=norm(d.phone);if(!phone||!(verified[phone]>Date.now()))throw'Сначала подтвердите номер';if(DB.users[phone])throw'Аккаунт уже существует';
   const name=cleanName(d.name);if(!name)throw'Введите имя';const username=checkUsername(d.username,phone,d.key);
   const u=DB.users[phone]={phone,name,username,avatar:cleanAvatar(d.avatar),coins:0,gifts:[],created:Date.now()};delete verified[phone];save();return{token:newToken(phone),...snapshot(u)}},
  async auth(c,d){const phone=DB.tokens[String(d.token||'')],u=phone&&DB.users[phone];if(!u)throw'Сессия недействительна';attach(c,u);c.tok=d.token;return snapshot(u)},
  async logout(c,d,u){if(c.tok)delete DB.tokens[c.tok];save();allowTokens();return{}},
  async updateProfile(c,d,u){const name=cleanName(d.name);if(!name)throw'Введите имя';
   if(isCr(u)&&String(d.username||'').replace(/^@/,'')!==CREATOR)throw'Создатель не может сменить username';
   u.username=checkUsername(d.username,u.phone,d.key);u.name=name;if(d.avatar!==undefined)u.avatar=cleanAvatar(d.avatar);save();pushUser(u);return{me:self(u)}},
  async search(c,d,u){const q=String(d.q||'').trim().replace(/^@/,'').toLowerCase(),dg=q.replace(/\D/g,'');if(q.length<3)return{users:[]};
   return{users:Object.values(DB.users).filter(x=>(x.username||'').toLowerCase()===q||(dg.length>=7&&x.phone==='+'+dg)).map(pub)}},
  async openPrivate(c,d,u){const ph=norm(d.phone),t=ph&&DB.users[ph];if(!t)throw'Пользователь не найден';const id='p:'+[u.phone,ph].sort().join('|');let ch=DB.chats[id];
   if(!ch){ch=DB.chats[id]={id,type:'private',members:[...new Set([u.phone,ph])],msgs:[],created:Date.now()};save()}
   const users={};ch.members.forEach(m=>users[m]=pub(DB.users[m]));return{chat:{...chatMeta(ch),msgs:ch.msgs.slice(-300)},users}},
  async createGroup(c,d,u){const kind=d.kind==='channel'?'channel':'group';const title=cleanName(d.title);if(!title)throw'Введите название';
   const members=[...new Set([u.phone,...(Array.isArray(d.members)?d.members:[]).map(norm).filter(p=>p&&DB.users[p])])].slice(0,5000);
   const id=(kind==='channel'?'c:':'g:')+uuid();const ch=DB.chats[id]={id,type:kind,title,avatar:cleanAvatar(d.avatar),members,owner:u.phone,msgs:[],created:Date.now()};save();pushChat(ch,true);return{id}},
  async chatEdit(c,d,u){const ch=DB.chats[d.chat];if(!ch||ch.owner!==u.phone)throw'Нет прав';
   if(d.title!==undefined){const t=cleanName(d.title);if(!t)throw'Пустое название';ch.title=t}if(d.avatar!==undefined)ch.avatar=cleanAvatar(d.avatar);save();pushChat(ch,false);return{}},
  async addMember(c,d,u){const ch=DB.chats[d.chat];if(!ch||ch.owner!==u.phone||ch.type==='private')throw'Нет прав';const ph=norm(d.phone);if(!ph||!DB.users[ph])throw'Пользователь не найден';
   if(!ch.members.includes(ph)){ch.members.push(ph);save();pushChat(ch,true)}return{}},
  async leave(c,d,u){const ch=DB.chats[d.chat];if(!ch||ch.type==='private'||!ch.members.includes(u.phone))throw'Чат не найден';ch.members=ch.members.filter(m=>m!==u.phone);
   sendTo(u.phone,{push:'removed',chat:ch.id});if(!ch.members.length)delete DB.chats[ch.id];else{if(ch.owner===u.phone)ch.owner=ch.members[0];pushChat(ch,false)}save();return{}},
  async clear(c,d,u){const ch=DB.chats[d.chat];if(!ch||ch.type!=='private'||!ch.members.includes(u.phone))throw'Чат не найден';ch.msgs=[];save();ch.members.forEach(p=>sendTo(p,{push:'cleared',chat:ch.id}));return{}},
  async send(c,d,u){const ch=DB.chats[d.chat];if(!ch||!ch.members.includes(u.phone))throw'Чат не найден';if(ch.type==='channel'&&ch.owner!==u.phone)throw'В канале пишет только владелец';
   const m={id:uuid(),from:u.phone,t:Date.now(),text:String(d.text||'').slice(0,4000)};
   if(d.sticker)m.sticker=String(d.sticker).slice(0,8);
   if(d.img){if(!mediaOk(d.img))throw'Некорректное фото';m.img=d.img}
   if(d.file){if(!d.file.url||!mediaOk(d.file.url))throw'Некорректный файл';m.file={name:String(d.file.name||'file').slice(0,120),size:+d.file.size||0,url:d.file.url}}
   if(d.gift){if(ch.type!=='private'||ch.members.length!==2)throw'Подарки можно дарить в личных чатах';const g=GIFTS.find(x=>x.id===d.gift);if(!g)throw'Нет такого подарка';
    const to=DB.users[ch.members.find(x=>x!==u.phone)];if(!isCr(u)){if((u.coins||0)<g.p)throw'Недостаточно монет';u.coins-=g.p}
    (to.gifts=to.gifts||[]).push({id:g.id,e:g.e,n:g.n,from:u.phone,t:m.t});m.gift={...g};sendTo(u.phone,{push:'me',user:self(u)});pushUser(to)}
   if(!m.text&&!m.sticker&&!m.img&&!m.file&&!m.gift)throw'Пустое сообщение';
   ch.msgs.push(m);if(ch.msgs.length>3000)ch.msgs.splice(0,ch.msgs.length-3000);save();ch.members.forEach(p=>sendTo(p,{push:'msg',chat:ch.id,msg:m}));return{}},
  async'cr.users'(c,d,u){needCr(u);return{users:Object.values(DB.users).map(x=>({...pub(x),coins:x.coins||0}))}},
  async'cr.give'(c,d,u){needCr(u);const t=DB.users[norm(d.phone)];const n=Math.trunc(+d.amount);if(!t||!n||Math.abs(n)>1e9)throw'Некорректные данные';t.coins=Math.max(0,(t.coins||0)+n);save();sendTo(t.phone,{push:'me',user:self(t)});return{coins:t.coins}},
  async'cr.giveAll'(c,d,u){needCr(u);const n=Math.trunc(+d.amount);if(!n||Math.abs(n)>1e9)throw'Некорректная сумма';Object.values(DB.users).forEach(t=>{if(isCr(t))return;t.coins=Math.max(0,(t.coins||0)+n);sendTo(t.phone,{push:'me',user:self(t)})});save();return{}},
 };
 const OPEN=new Set(['sendCode','verify','register','auth']);
 async function onMessage(cid,raw){const c=conns[cid]||(conns[cid]={cid,phone:null,hits:0});let d;try{d=JSON.parse(raw)}catch{return}
  const reply=(ok,v)=>sendRaw(cid,ok?{id:d.id,ok:true,data:v}:{id:d.id,ok:false,error:String(v)});
  if(++c.hits>200)return reply(false,'Слишком часто');
  try{const h=H[d.op];if(!h)throw'Неизвестная операция';let u=null;if(!OPEN.has(d.op)){u=c.phone&&DB.users[c.phone];if(!u)throw'Нужен вход'}
   const r=await h(c,d,u);if(r&&r.token){c.tok=r.token;attach(c,DB.users[r.me.phone])}reply(true,r)}
  catch(e){if(typeof e!=='string')console.error(e);reply(false,typeof e==='string'?e:'Ошибка сервера')}}
 /* --- запуск --- */
 async function start(key){const p=P();if(!p)throw new Error('Режим хоста доступен только в установленном приложении');
  if(key)KEY=key;if(!running){const saved=await load();if(saved)DB=Object.assign({users:{},chats:{},tokens:{}},saved);
   p.addListener('message',e=>onMessage(e.cid,e.data));p.addListener('close',e=>{const c=conns[e.cid];if(c)detach(c);delete conns[e.cid]});setInterval(()=>{for(const k in conns)conns[k].hits=0},10000);running=true}
  info=await p.start({port:PORT});allowTokens();return info}
 return{start,available:()=>!!P(),port:PORT,info:()=>info,setKey:k=>{KEY=k}};
})();
