import http from 'node:http';
import {DatabaseSync} from 'node:sqlite';
import {randomBytes,scryptSync,timingSafeEqual,createHash} from 'node:crypto';
import {mkdirSync,readFileSync,statSync,createReadStream} from 'node:fs';
import {resolve,dirname,extname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {defaults,fresh,apply,refreshMarket,worth,round,GameError} from './engine.mjs';
const root=dirname(fileURLToPath(import.meta.url));
const dataDir=resolve(process.env.DATA_DIR||resolve(root,'data'));
mkdirSync(dataDir,{recursive:true,mode:0o700});
const db=new DatabaseSync(resolve(dataDir,'capital.sqlite'));
db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;
CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY,username TEXT NOT NULL COLLATE NOCASE UNIQUE,hash TEXT NOT NULL,role TEXT NOT NULL DEFAULT 'player',banned INTEGER NOT NULL DEFAULT 0,state TEXT NOT NULL,networth REAL NOT NULL,created INTEGER NOT NULL,updated INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY,user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS events(id INTEGER PRIMARY KEY,user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,time INTEGER NOT NULL,day INTEGER NOT NULL,message TEXT NOT NULL,details TEXT);
CREATE INDEX IF NOT EXISTS event_user ON events(user_id,id DESC);
CREATE TABLE IF NOT EXISTS settings(id INTEGER PRIMARY KEY CHECK(id=1),value TEXT NOT NULL);`);
db.prepare('INSERT OR IGNORE INTO settings VALUES(1,?)').run(JSON.stringify(defaults));
const rules=()=>JSON.parse(db.prepare('SELECT value FROM settings WHERE id=1').get().value);
const NAME=/^[A-Za-z0-9_]{3,24}$/;
const validPassword=x=>typeof x==='string'&&x.length>=10&&x.length<=128&&Buffer.byteLength(x)<=512;
const hashPass=(p,s=randomBytes(16).toString('hex'))=>s+':'+scryptSync(p,s,64,{N:32768,r:8,p:1,maxmem:64*1024*1024}).toString('hex');
const verify=(p,encoded)=>{const [salt,hash]=encoded.split(':');const out=hashPass(p,salt).split(':')[1];return timingSafeEqual(Buffer.from(hash,'hex'),Buffer.from(out,'hex'))};
const dummyHash=hashPass(randomBytes(24).toString('hex'));
const sha=s=>createHash('sha256').update(s).digest('hex');
const txn=fn=>{db.exec('BEGIN IMMEDIATE');try{const r=fn();db.exec('COMMIT');return r}catch(e){db.exec('ROLLBACK');throw e}};
const userByName=name=>db.prepare('SELECT * FROM users WHERE username=? COLLATE NOCASE').get(name);
const userById=id=>db.prepare('SELECT * FROM users WHERE id=?').get(id);
function createUser(name,password,role='player'){const s=fresh(rules()),now=Date.now();const id=Number(db.prepare('INSERT INTO users(username,hash,role,state,networth,created,updated) VALUES(?,?,?,?,?,?,?)').run(name,hashPass(password),role,JSON.stringify(s),worth(s),now,now).lastInsertRowid);event(id,s.day,'Account created');return userById(id)}
function event(id,day,message,details=null){db.prepare('INSERT INTO events(user_id,time,day,message,details) VALUES(?,?,?,?,?)').run(id,Date.now(),day,message,details?JSON.stringify(details):null)}
function store(id,s){db.prepare('UPDATE users SET state=?,networth=?,updated=? WHERE id=?').run(JSON.stringify(s),round(worth(s)),Date.now(),id)}
if(process.env.OWNER_USERNAME||process.env.OWNER_PASSWORD){
 const name=process.env.OWNER_USERNAME,password=process.env.OWNER_PASSWORD;
 if(!NAME.test(name||'')||!validPassword(password))throw Error('OWNER_USERNAME must be 3–24 letters/numbers/underscores; OWNER_PASSWORD must be 10–128 characters.');
 const owner=db.prepare("SELECT id,username FROM users WHERE role='owner'").get();
 if(!owner){if(userByName(name))throw Error('Owner username already belongs to a player. Choose another owner username.');txn(()=>createUser(name,password,'owner'));console.log('Owner account created. Remove OWNER_PASSWORD from hosting settings after setup.');}
 else if(owner.username.toLowerCase()!==name.toLowerCase())throw Error('Owner already exists; bootstrap cannot change its identity.');
}
if(!db.prepare("SELECT id FROM users WHERE role='owner'").get())console.warn('No owner exists: set OWNER_USERNAME and OWNER_PASSWORD before making this service public.');
const port=Number(process.env.PORT||3000),host=process.env.HOST||'127.0.0.1';
const origin=String(process.env.PUBLIC_ORIGIN||process.env.RENDER_EXTERNAL_URL||('http://localhost:'+port)).replace(/\/$/,'');
if(!/^https?:\/\/[^/]+$/.test(origin))throw Error('PUBLIC_ORIGIN must be an exact origin, e.g. https://your-game.example');
const secure=origin.startsWith('https:');
const cookieName=secure?'__Host-capital_session':'capital_session';
const cookie=(token,maxAge)=>`${cookieName}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure?'; Secure':''}`;
const parseToken=req=>{const raw=(req.headers.cookie||'').split(';').map(v=>v.trim()).find(v=>v.startsWith(cookieName+'='));const token=raw?.slice(cookieName.length+1);return /^[a-f0-9]{64}$/.test(token||'')?token:null};
function auth(req){const token=parseToken(req);return token?db.prepare('SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=? AND s.expires>? AND u.banned=0').get(sha(token),Date.now()):null}
function session(res,u){const token=randomBytes(32).toString('hex');db.prepare('DELETE FROM sessions WHERE expires<?').run(Date.now());db.prepare('INSERT INTO sessions VALUES(?,?,?)').run(sha(token),u.id,Date.now()+14*864e5);res.setHeader('Set-Cookie',cookie(token,14*86400))}
const publicUser=u=>({id:u.id,username:u.username,role:u.role});
const payload=(u,s=JSON.parse(u.state))=>({user:publicUser(u),state:s,rules:rules()});
class HttpError extends Error{constructor(status,msg){super(msg);this.status=status}}
const requireAccount=req=>{const u=auth(req);if(!u)throw new HttpError(401,'Please sign in');return u};
const requireOwner=req=>{const u=requireAccount(req);if(u.role!=='owner')throw new HttpError(403,'Owner access required');return u};
function json(res,status,body){res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(JSON.stringify(body))}
function limitKey(req){return req.socket.remoteAddress||'unknown'}
const limits=new Map();
function limit(key,count,windowMs){let x=limits.get(key),now=Date.now();if(!x||x.until<now){x={n:0,until:now+windowMs};limits.set(key,x)}if(++x.n>count)throw new HttpError(429,'Too many requests. Please try again later.');}
setInterval(()=>{const now=Date.now();for(const [k,v] of limits)if(v.until<now)limits.delete(k);db.prepare('DELETE FROM sessions WHERE expires<?').run(now)},60000).unref();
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
 if(method==='GET'&&path==='/health')return json(res,200,{ok:true});
 if(method==='GET'&&!path.startsWith('/api/')){if(staticFile(path,res))return;return json(res,404,{error:'Not found'})}
 if(method==='POST')mutate(req,path);
 if(method==='POST'&&['/api/register','/api/login'].includes(path)){
   limit('auth:'+limitKey(req),30,600000);const p=await body(req),name=typeof p.username==='string'?p.username.trim():'',password=p.password;
   if(!NAME.test(name)||!validPassword(password))throw new HttpError(400,'Username: 3–24 letters, numbers or underscores. Password: 10–128 characters.');
   limit('name:'+name.toLowerCase(),10,600000);
   let u=userByName(name);
   if(path==='/api/register'){if(u)throw new HttpError(409,'Username is unavailable');u=txn(()=>createUser(name,password));}
   else{const ok=verify(password,u?.hash||dummyHash);if(!u||!ok||u.banned)throw new HttpError(401,'Invalid credentials or account unavailable');}
   const old=parseToken(req);if(old)db.prepare('DELETE FROM sessions WHERE token=?').run(sha(old));session(res,u);return json(res,200,payload(u));
 }
 if(method==='POST'&&path==='/api/logout'){const token=parseToken(req);if(token)db.prepare('DELETE FROM sessions WHERE token=?').run(sha(token));res.setHeader('Set-Cookie',cookie('',0));return json(res,200,{ok:true})}
 if(method==='GET'&&path==='/api/state'){const u=requireAccount(req);limit('read:'+u.id,180,60000);const s=JSON.parse(u.state);if(refreshMarket(s))store(u.id,s);return json(res,200,payload(u,s))}
 if(method==='POST'&&path==='/api/action'){
   const first=requireAccount(req);limit('action:'+first.id,150,60000);const p=await body(req);
   const result=txn(()=>{const u=requireAccount(req),s=JSON.parse(u.state);
    if(p.type==='trade')refreshMarket(s);const r=apply(s,p.type,p.payload||{},rules());store(u.id,r.state);event(u.id,r.state.day,r.message,r.details);return {...payload(u,r.state),message:r.message}});
   return json(res,200,result);
 }
 if(method==='GET'&&path==='/api/history'){const u=requireAccount(req);const offset=Math.max(0,Math.min(1e7,Number.parseInt(url.searchParams.get('offset')||'0',10)||0));const rows=db.prepare('SELECT time,day,message,details FROM events WHERE user_id=? ORDER BY id DESC LIMIT 31 OFFSET ?').all(u.id,offset);return json(res,200,{events:rows.slice(0,30).map(x=>({...x,details:x.details?JSON.parse(x.details):null})),more:rows.length>30})}
 if(method==='GET'&&path==='/api/leaderboard'){requireAccount(req);return json(res,200,{players:db.prepare("SELECT username,networth FROM users WHERE banned=0 AND role='player' ORDER BY networth DESC LIMIT 50").all()})}
 if(method==='GET'&&path==='/api/admin'){requireOwner(req);const offset=Math.max(0,Math.min(1e7,Number.parseInt(url.searchParams.get('offset')||'0',10)||0));const users=db.prepare('SELECT id,username,role,banned,networth,state FROM users ORDER BY id DESC LIMIT 51 OFFSET ?').all(offset);return json(res,200,{rules:rules(),more:users.length>50,users:users.slice(0,50).map(u=>({id:u.id,username:u.username,role:u.role,banned:!!u.banned,networth:u.networth,cash:JSON.parse(u.state).cash,day:JSON.parse(u.state).day}))})}
 if(method==='POST'&&path==='/api/admin/settings'){const owner=requireOwner(req);const p=await body(req);requireOwner(req);const r=validateRules(p);txn(()=>{db.prepare('UPDATE settings SET value=? WHERE id=1').run(JSON.stringify(r));event(owner.id,JSON.parse(owner.state).day,'Owner updated game settings',r)});return json(res,200,{rules:r})}
 if(method==='POST'&&path==='/api/admin/player'){const first=requireOwner(req);const p=await body(req);requireOwner(req);if(!Number.isSafeInteger(p.id))throw new HttpError(400,'Invalid player');txn(()=>{const u=userById(p.id);if(!u||u.role!=='player')throw new HttpError(400,'Only player accounts can be managed');const s=JSON.parse(u.state);
  if(p.action==='cash'){if(!Number.isFinite(p.amount)||p.amount<0||p.amount>1e15)throw new HttpError(400,'Invalid cash balance');s.cash=round(p.amount);s.history.at(-1).value=round(worth(s));s.logs.unshift({day:s.day,text:'Owner adjusted cash balance'});s.logs=s.logs.slice(0,25);store(u.id,s);event(u.id,s.day,'Owner adjusted cash balance to $'+s.cash)}
  else if(p.action==='ban'||p.action==='unban'){db.prepare('UPDATE users SET banned=? WHERE id=?').run(p.action==='ban'?1:0,u.id);if(p.action==='ban')db.prepare('DELETE FROM sessions WHERE user_id=?').run(u.id);event(u.id,s.day,'Owner '+p.action+'ned account')}
  else throw new HttpError(400,'Unknown admin action');
  event(first.id,JSON.parse(first.state).day,'Owner '+p.action+' · '+u.username);
 });return json(res,200,{ok:true})}
 return json(res,404,{error:'Not found'});
 }catch(e){if(e instanceof GameError)return json(res,400,{error:e.message});if(e instanceof HttpError)return json(res,e.status,{error:e.message});console.error(e);if(!res.headersSent)json(res,500,{error:'Server error'});else res.end()}
});
app.requestTimeout=15000;app.headersTimeout=10000;
app.listen(port,host,()=>console.log('Capital Street Online listening at '+origin));
