import http from 'node:http';
import {openDatabase} from './database.mjs';
import {randomBytes,scryptSync,timingSafeEqual,createHash} from 'node:crypto';
import {statSync,createReadStream} from 'node:fs';
import {resolve,dirname,extname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {defaults,fresh,apply,refreshMarket,worth,round,GameError} from './engine.mjs';
const root=dirname(fileURLToPath(import.meta.url));
let db;
try { db=await openDatabase({dataDir:process.env.DATA_DIR||resolve(root,'data')}); }
catch(e){console.error('Database startup failed:',e.code||e.name,'Check DATABASE_URL in Render Environment and Neon project status.');process.exit(1)}
const rules=async q=>JSON.parse((await q.one('SELECT value FROM settings WHERE id=1')).value);
const NAME=/^[A-Za-z0-9_]{3,24}$/;
const validPassword=x=>typeof x==='string'&&x.length>=10&&x.length<=128&&Buffer.byteLength(x)<=512;
const hashPass=(p,s=randomBytes(16).toString('hex'))=>s+':'+scryptSync(p,s,64,{N:32768,r:8,p:1,maxmem:64*1024*1024}).toString('hex');
const verify=(p,encoded)=>{const [salt,hash]=encoded.split(':');const out=hashPass(p,salt).split(':')[1];return timingSafeEqual(Buffer.from(hash,'hex'),Buffer.from(out,'hex'))};
const dummyHash=hashPass(randomBytes(24).toString('hex'));
const sha=s=>createHash('sha256').update(s).digest('hex');
const userByName=(q,name,lock=false)=>q.one('SELECT * FROM users WHERE LOWER(username)=LOWER(?)'+(lock?' FOR UPDATE':''),name);
const userById=(q,id,lock=false)=>q.one('SELECT * FROM users WHERE id=?'+(lock?' FOR UPDATE':''),id);
async function createUser(q,name,password,role='player'){
 const s=fresh(await rules(q)),now=Date.now();
 const {id}=await q.one('INSERT INTO users(username,hash,role,state,networth,created,updated) VALUES(?,?,?,?,?,?,?) RETURNING id',name,hashPass(password),role,JSON.stringify(s),worth(s),now,now);
 await event(q,id,s.day,'Account created');return userById(q,id);
}
async function event(q,id,day,message,details=null){await q.run('INSERT INTO events(user_id,time,day,message,details) VALUES(?,?,?,?,?)',id,Date.now(),day,message,details?JSON.stringify(details):null)}
async function store(q,id,s){await q.run('UPDATE users SET state=?,networth=?,updated=? WHERE id=?',JSON.stringify(s),round(worth(s)),Date.now(),id)}
try{
 await db.tx(async q=>{
  if(db.mode==='postgresql')await q.run('SELECT pg_advisory_xact_lock(78101512)');
  const name=process.env.OWNER_USERNAME,password=process.env.OWNER_PASSWORD;
  const owner=await q.one("SELECT id,username FROM users WHERE role='owner'");
  if(name||password){
    if(owner){if(name&&owner.username.toLowerCase()!==name.toLowerCase())throw Error('Owner already exists; bootstrap cannot change its identity.');}
    else {
      if(!NAME.test(name||'')||!validPassword(password))throw Error('OWNER_USERNAME and OWNER_PASSWORD must be valid to create the first owner.');
      if(await userByName(q,name))throw Error('Owner username already belongs to a player. Choose another username.');
      await createUser(q,name,password,'owner');console.log('Owner account created. Remove both owner bootstrap variables after successful sign-in.');
    }
  }else if(!owner)console.warn('No owner exists. Set OWNER_USERNAME and OWNER_PASSWORD to create the owner.');
 });
}catch(e){console.error('Owner setup failed:',e.code||e.message);await db.close();process.exit(1)}
const port=Number(process.env.PORT||3000),host=process.env.HOST||'127.0.0.1';
const origin=String(process.env.PUBLIC_ORIGIN||process.env.RENDER_EXTERNAL_URL||('http://localhost:'+port)).replace(/\/$/,'');
if(!/^https?:\/\/[^/]+$/.test(origin))throw Error('PUBLIC_ORIGIN must be an exact origin, e.g. https://your-game.example');
const secure=origin.startsWith('https:');
const cookieName=secure?'__Host-capital_session':'capital_session';
const cookie=(token,maxAge)=>`${cookieName}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure?'; Secure':''}`;
const parseToken=req=>{const raw=(req.headers.cookie||'').split(';').map(v=>v.trim()).find(v=>v.startsWith(cookieName+'='));const token=raw?.slice(cookieName.length+1);return /^[a-f0-9]{64}$/.test(token||'')?token:null};
async function auth(q,req,lock=false){const token=parseToken(req);return token?q.one('SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=? AND s.expires>? AND u.banned=0'+(lock?' FOR UPDATE OF u':''),sha(token),Date.now()):null}
async function session(q,u){const token=randomBytes(32).toString('hex');await q.run('DELETE FROM sessions WHERE expires<?',Date.now());await q.run('INSERT INTO sessions(token,user_id,expires) VALUES(?,?,?)',sha(token),u.id,Date.now()+14*864e5);return token}
const publicUser=u=>({id:Number(u.id),username:u.username,role:u.role});
const payload=async(q,u,s=JSON.parse(u.state))=>({user:publicUser(u),state:s,rules:await rules(q)});
class HttpError extends Error{constructor(status,msg){super(msg);this.status=status}}
const requireAccount=async(q,req,lock=false)=>{const u=await auth(q,req,lock);if(!u)throw new HttpError(401,'Please sign in');return u};
const requireOwner=async(q,req,lock=false)=>{const u=await requireAccount(q,req,lock);if(u.role!=='owner')throw new HttpError(403,'Owner access required');return u};
function json(res,status,body){res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(JSON.stringify(body))}
function limitKey(req){return req.socket.remoteAddress||'unknown'}
const limits=new Map();
function limit(key,count,windowMs){let x=limits.get(key),now=Date.now();if(!x||x.until<now){x={n:0,until:now+windowMs};limits.set(key,x)}if(++x.n>count)throw new HttpError(429,'Too many requests. Please try again later.');}
setInterval(()=>{const now=Date.now();for(const [k,v] of limits)if(v.until<now)limits.delete(k)},60000).unref();
async function body(req){if(!String(req.headers['content-type']||'').startsWith('application/json'))throw new HttpError(415,'JSON required');let b='',size=0;for await(const chunk of req){size+=chunk.length;if(size>8192)throw new HttpError(413,'Request too large');b+=chunk.toString()}try{const x=JSON.parse(b);if(!x||typeof x!=='object'||Array.isArray(x))throw Error();return x}catch{throw new HttpError(400,'Invalid JSON')}}
function mutate(req,path){if(req.headers.origin!==origin)throw new HttpError(403,'Invalid request origin');if(req.headers['sec-fetch-site']&&req.headers['sec-fetch-site']!=='same-origin')throw new HttpError(403,'Cross-origin request blocked')}
const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.mjs':'text/javascript; charset=utf-8','.jpg':'image/jpeg','.webp':'image/webp'};
function staticFile(path,res){let file;if(path==='/'||path==='/index.html')file=resolve(root,'public/index.html');else if(path==='/game.js')file=resolve(root,'public/game.js');else if(path==='/catalog.mjs')file=resolve(root,'catalog.mjs');else if(/^\/photos\/[a-zA-Z0-9_-]+\.(jpg|webp)$/.test(path))file=resolve(root,'public'+path);else return false;try{const size=statSync(file).size;res.writeHead(200,{'Content-Type':mime[extname(file)],'Content-Length':size,'Cache-Control':path.startsWith('/photos/')?'public, max-age=604800':'no-cache'});createReadStream(file).pipe(res);return true}catch{return false}}
const validateRules=p=>{const r={startingCash:p.startingCash,depositRate:p.depositRate,loanRate:p.loanRate,taxRates:p.taxRates};if(!Number.isFinite(r.startingCash)||r.startingCash<0||r.startingCash>1e12||![r.depositRate,r.loanRate].every(x=>Number.isFinite(x)&&x>=0&&x<=1)||!Array.isArray(r.taxRates)||r.taxRates.length!==3||!r.taxRates.every(x=>Number.isFinite(x)&&x>=0&&x<=1)||r.taxRates[1]<r.taxRates[0]||r.taxRates[2]<r.taxRates[1])throw new HttpError(400,'Invalid settings; rates must be 0–100% and tax tiers must increase.');r.startingCash=round(r.startingCash);return r};
const app=http.createServer(async(req,res)=>{
 res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Referrer-Policy','no-referrer');res.setHeader('X-Frame-Options','DENY');res.setHeader('Permissions-Policy','camera=(), microphone=(), geolocation=()');
 res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self' 'unsafe-inline'; script-src-elem 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; connect-src 'self'");
 if(secure)res.setHeader('Strict-Transport-Security','max-age=31536000');
 try{
 const url=new URL(req.url,'http://local'),path=url.pathname,method=req.method;
 if(method==='GET'&&path==='/health')return json(res,200,{ok:true,database:db.mode,version:11});
 if(method==='GET'&&!path.startsWith('/api/')){if(staticFile(path,res))return;return json(res,404,{error:'Not found'})}
 if(method==='POST')mutate(req,path);
 if(method==='POST'&&['/api/register','/api/login'].includes(path)){
   limit('auth:'+limitKey(req),30,600000);const p=await body(req),name=typeof p.username==='string'?p.username.trim():'',password=p.password;
   if(!NAME.test(name)||!validPassword(password))throw new HttpError(400,'Username: 3–24 letters, numbers or underscores. Password: 10–128 characters.');
   limit('name:'+name.toLowerCase(),10,600000);
   const result=await db.tx(async q=>{
     let u=await userByName(q,name,true);
     if(path==='/api/register'){
       if(u)throw new HttpError(409,'Username is unavailable');
       try{u=await createUser(q,name,password)}catch(e){if(e.code==='23505')throw new HttpError(409,'Username is unavailable');throw e}
     }else{const ok=verify(password,u?.hash||dummyHash);if(!u||!ok||u.banned)throw new HttpError(401,'Invalid credentials or account unavailable');}
     const old=parseToken(req);if(old)await q.run('DELETE FROM sessions WHERE token=?',sha(old));
     const token=await session(q,u);return {token,data:await payload(q,u)};
   });
   res.setHeader('Set-Cookie',cookie(result.token,14*86400));return json(res,200,result.data);
 }
 if(method==='POST'&&path==='/api/logout'){
   const token=parseToken(req);if(token)await db.tx(q=>q.run('DELETE FROM sessions WHERE token=?',sha(token)));
   res.setHeader('Set-Cookie',cookie('',0));return json(res,200,{ok:true});
 }
 if(method==='GET'&&path==='/api/state'){
   const result=await db.tx(async q=>{const u=await requireAccount(q,req,true);limit('read:'+u.id,180,60000);const s=JSON.parse(u.state);if(refreshMarket(s))await store(q,u.id,s);return payload(q,u,s)});
   return json(res,200,result);
 }
 if(method==='POST'&&path==='/api/action'){
   const p=await body(req);
   const result=await db.tx(async q=>{const u=await requireAccount(q,req,true);limit('action:'+u.id,150,60000);const s=JSON.parse(u.state);
    if(p.type==='trade')refreshMarket(s);const r=apply(s,p.type,p.payload||{},await rules(q));await store(q,u.id,r.state);await event(q,u.id,r.state.day,r.message,r.details);return {...await payload(q,u,r.state),message:r.message}});
   return json(res,200,result);
 }
 if(method==='GET'&&path==='/api/history'){
   const result=await db.tx(async q=>{const u=await requireAccount(q,req);const offset=Math.max(0,Math.min(1e7,Number.parseInt(url.searchParams.get('offset')||'0',10)||0));const rows=await q.all('SELECT time,day,message,details FROM events WHERE user_id=? ORDER BY id DESC LIMIT 31 OFFSET ?',u.id,offset);return {events:rows.slice(0,30).map(x=>({...x,time:Number(x.time),details:x.details?JSON.parse(x.details):null})),more:rows.length>30}});
   return json(res,200,result);
 }
 if(method==='GET'&&path==='/api/leaderboard'){
   const result=await db.tx(async q=>{await requireAccount(q,req);return {players:await q.all("SELECT username,networth FROM users WHERE banned=0 AND role='player' ORDER BY networth DESC LIMIT 50")}});
   return json(res,200,result);
 }
 if(method==='GET'&&path==='/api/admin'){
   const result=await db.tx(async q=>{await requireOwner(q,req);const offset=Math.max(0,Math.min(1e7,Number.parseInt(url.searchParams.get('offset')||'0',10)||0));const users=await q.all('SELECT id,username,role,banned,networth,state FROM users ORDER BY id DESC LIMIT 51 OFFSET ?',offset);return {rules:await rules(q),more:users.length>50,users:users.slice(0,50).map(u=>({id:Number(u.id),username:u.username,role:u.role,banned:!!u.banned,networth:u.networth,cash:JSON.parse(u.state).cash,day:JSON.parse(u.state).day}))}});
   return json(res,200,result);
 }
 if(method==='POST'&&path==='/api/admin/settings'){
   const p=await body(req),r=validateRules(p);
   await db.tx(async q=>{const owner=await requireOwner(q,req,true);await q.run('UPDATE settings SET value=? WHERE id=1',JSON.stringify(r));await event(q,owner.id,JSON.parse(owner.state).day,'Owner updated game settings',r)});
   return json(res,200,{rules:r});
 }
 if(method==='POST'&&path==='/api/admin/player'){
   const p=await body(req);if(!Number.isSafeInteger(p.id))throw new HttpError(400,'Invalid player');
   await db.tx(async q=>{const first=await requireOwner(q,req,true);const u=await userById(q,p.id,true);if(!u||u.role!=='player')throw new HttpError(400,'Only player accounts can be managed');const s=JSON.parse(u.state);
     if(p.action==='cash'){if(!Number.isFinite(p.amount)||p.amount<0||p.amount>1e15)throw new HttpError(400,'Invalid cash balance');s.cash=round(p.amount);s.history.at(-1).value=round(worth(s));s.logs.unshift({day:s.day,text:'Owner adjusted cash balance'});s.logs=s.logs.slice(0,25);await store(q,u.id,s);await event(q,u.id,s.day,'Owner adjusted cash balance to $'+s.cash)}
     else if(p.action==='ban'||p.action==='unban'){await q.run('UPDATE users SET banned=? WHERE id=?',p.action==='ban'?1:0,u.id);if(p.action==='ban')await q.run('DELETE FROM sessions WHERE user_id=?',u.id);await event(q,u.id,s.day,'Owner '+p.action+'ned account')}
     else throw new HttpError(400,'Unknown admin action');
     await event(q,first.id,JSON.parse(first.state).day,'Owner '+p.action+' · '+u.username);
   });return json(res,200,{ok:true});
 }
 return json(res,404,{error:'Not found'});
 }catch(e){if(e instanceof GameError)return json(res,400,{error:e.message});if(e instanceof HttpError)return json(res,e.status,{error:e.message});console.error('Request failed:',e.code||e.name);if(!res.headersSent)json(res,503,{error:'Server or database temporarily unavailable. Please refresh before retrying.'});else res.end()}
});
app.requestTimeout=15000;app.headersTimeout=10000;
app.listen(port,host,()=>console.log('Capital Street V11 listening at '+origin+' · Database: '+db.mode));

for(const signal of ['SIGINT','SIGTERM'])process.once(signal,()=>app.close(async()=>{await db.close();process.exit(0)}));
