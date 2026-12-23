import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {PGlite} from '@electric-sql/pglite';
import {PGLiteSocketServer} from '@electric-sql/pglite-socket';
import {migrateV10} from './migrate-v10.mjs';
import {openDatabase} from './database.mjs';
import {fresh,apply,defaults,worth} from './engine.mjs';
import {showroom,catalog,assets} from './catalog.mjs';
test('game mechanics: company project, tax, bank, trading, luxury and limit',()=>{
 let s=fresh({...defaults,startingCash:3e9});
 const act=(t,p)=>s=apply(s,t,p).state;
 act('buyBusiness',{id:'petro'});act('project',{id:'petro',index:0});
 for(let i=0;i<30;i++)act('day');
 assert.equal(s.taxPaid,12600000);assert.equal(s.taxDue,0);
 act('bank',{action:'deposit',amount:1000});act('day');assert.equal(s.bank.deposit,1000.2);
 act('bank',{action:'withdraw',amount:1000.2});act('trade',{id:'btc',side:'buy',quantity:.001});assert.equal(s.positions.btc,.001);act('trade',{id:'btc',side:'sell',quantity:.001});assert.equal(s.positions.btc,0);
 const car=showroom.find(x=>x.group==='Cars'&&x.cost===1000);act('buyLuxury',{id:car.id});assert.ok(s.luxury[car.id]);act('sellLuxury',{id:car.id});assert.ok(!s.luxury[car.id]);
 act('sellBusiness',{id:'petro'});assert.equal(s.invested,0);for(const b of catalog.slice(0,15))act('buyBusiness',{id:b.id});assert.throws(()=>act('buyBusiness',{id:catalog[15].id}),/15-business/);assert.equal(showroom.length,220);assert.equal(assets.length,25);assert.equal(catalog.length,47);
});
for(const usePG of [false,true])test('HTTP accounts, server validation, owner permissions, history and persistence ('+(usePG?'PostgreSQL':'SQLite')+')',async()=>{
 const data=mkdtempSync(join(tmpdir(),'capital-test-')),port=32179,origin='http://localhost:'+port;
 let pgdb,socket,dburl='';if(usePG){pgdb=await PGlite.create(join(data,'pg-data'));socket=new PGLiteSocketServer({db:pgdb,port:0,host:'127.0.0.1',maxConnections:4});await socket.start();dburl='postgresql://postgres@'+socket.getServerConn()+'/postgres?sslmode=disable';}
 let child; const start=async()=>{child=spawn(process.execPath,['server.mjs'],{env:{...process.env,PORT:String(port),HOST:'127.0.0.1',PUBLIC_ORIGIN:origin,DATA_DIR:data,DATABASE_URL:dburl,RENDER:'',RENDER_EXTERNAL_URL:'',NODE_ENV:'test',OWNER_USERNAME:'TestOwner',OWNER_PASSWORD:'TemporaryOwner1234'},stdio:['ignore','pipe','pipe']});let out='';child.stderr.on('data',x=>out+=x);for(let i=0;i<100;i++){try{const r=await fetch(origin+'/health');if(r.ok){assert.equal((await r.json()).database,usePG?'postgresql':'sqlite');return}}catch{}await new Promise(r=>setTimeout(r,50))}throw Error('Server did not start: '+out)};
 const request=async(path,p,cookie='',site=origin)=>{const r=await fetch(origin+'/api/'+path,{method:p===undefined?'GET':'POST',headers:{...(p===undefined?{}:{'Content-Type':'application/json',Origin:site}),...(cookie?{Cookie:cookie}:{})},body:p===undefined?undefined:JSON.stringify(p)});return {status:r.status,data:await r.json(),cookie:r.headers.get('set-cookie')?.split(';')[0]}};
 const stop=async()=>{if(child&&!child.killed){await new Promise(r=>{child.once('exit',r);child.kill()})}};
 try{await start();
 assert.equal((await request('state')).status,401);
 const a=await request('register',{username:'PlayerAlpha',password:'PlayerAlpha1234',role:'owner',cash:1e12});assert.equal(a.status,200);assert.equal(a.data.user.role,'player');assert.equal(a.data.state.cash,1000);
 const b=await request('register',{username:'PlayerBeta',password:'PlayerBeta1234'});assert.equal(b.status,200);
 const owner=await request('login',{username:'TestOwner',password:'TemporaryOwner1234'});assert.equal(owner.data.user.role,'owner');
 assert.equal((await request('admin',undefined,a.cookie)).status,403);
 assert.equal((await request('admin/player',{id:b.data.user.id,action:'cash',amount:1000000},a.cookie)).status,403);
 assert.equal((await request('action',{type:'setCash',payload:{cash:1e12}},a.cookie)).status,400);
 assert.equal((await request('action',{type:'bank',payload:{action:'deposit',amount:-100}},a.cookie)).status,400);
 assert.equal((await request('action',{type:'buyBusiness',payload:{id:'petro',price:1}},a.cookie)).status,400);
 assert.equal((await request('action',{type:'work'},a.cookie,'https://evil.example')).status,403);
 const work=await request('action',{type:'work',state:{cash:1e12}},a.cookie);assert.equal(work.data.state.cash,1025);
 assert.equal((await request('action',{type:'work'},a.cookie)).status,400);
 const buy=await request('action',{type:'buyBusiness',payload:{id:'stand',price:1}},a.cookie);assert.equal(buy.data.state.cash,775);
 assert.equal((await request('state',undefined,b.cookie)).data.state.cash,1000);
 const day=await request('action',{type:'day'},a.cookie);assert.equal(day.data.state.day,2);assert.equal(day.data.state.cash,779);
 const [first,second]=await Promise.all([request('action',{type:'bank',payload:{action:'deposit',amount:10}},a.cookie),request('action',{type:'bank',payload:{action:'deposit',amount:20}},a.cookie)]);assert.equal(first.status,200);assert.equal(second.status,200);const combined=await request('state',undefined,a.cookie);assert.equal(combined.data.state.cash,749);assert.equal(combined.data.state.bank.deposit,30);assert.equal((await request('action',{type:'bank',payload:{action:'withdraw',amount:30}},a.cookie)).data.state.cash,779);
 const hist=await request('history',undefined,a.cookie);assert.ok(hist.data.events.some(x=>x.details?.day===1));
 assert.ok(!(await request('history',undefined,b.cookie)).data.events.some(x=>x.message.includes('Street stand')));
 assert.equal((await request('admin/player',{id:b.data.user.id,action:'cash',amount:25000},owner.cookie)).status,200);
 assert.equal((await request('state',undefined,b.cookie)).data.state.cash,25000);
 assert.equal((await request('admin/settings',{...defaults,startingCash:2000},owner.cookie)).status,200);
 const c=await request('register',{username:'PlayerGamma',password:'PlayerGamma1234'});assert.equal(c.data.state.cash,2000);
 assert.equal((await request('admin/player',{id:b.data.user.id,action:'ban'},owner.cookie)).status,200);assert.equal((await request('state',undefined,b.cookie)).status,401);
 assert.equal((await fetch(origin+'/server.mjs')).status,404);assert.equal((await fetch(origin+'/engine.mjs')).status,404);assert.equal((await fetch(origin+'/data/capital.sqlite')).status,404);
 assert.equal((await request('logout',{},a.cookie)).status,200);assert.equal((await request('state',undefined,a.cookie)).status,401);
 await stop();await start();
 const again=await request('login',{username:'PlayerAlpha',password:'PlayerAlpha1234'});assert.equal(again.data.state.cash,779);assert.equal(again.data.state.day,2);assert.ok(again.data.state.levels.stand);assert.ok((await request('history',undefined,again.cookie)).data.events.length>=4);
 console.log('Verified account isolation, tamper rejection, role checks, saved accounts and history across server restart, ban/session revocation, and private source routes.');
 }finally{await stop();if(socket)await socket.stop();if(pgdb)await pgdb.close();rmSync(data,{recursive:true,force:true})}
});

test('hosted mode fails closed without DATABASE_URL',async()=>{
 await assert.rejects(openDatabase({url:'',hosted:true}),/DATABASE_URL is required/);
 await assert.rejects(openDatabase({url:'not-a-url',hosted:true}),/PostgreSQL connection string/);
});

test('V10 backup migration keeps accounts, balances, history and settings; refuses overwrite',async()=>{
 const data=mkdtempSync(join(tmpdir(),'capital-migration-'));
 let pgdb,socket,local,db;
 try{
  local=await openDatabase({url:'',dataDir:data,hosted:false});
  let s=fresh(defaults);s=apply(s,'work').state;s=apply(s,'buyBusiness',{id:'stand'}).state;
  const hash='1'.repeat(32)+':'+'2'.repeat(128),now=Date.now();
  await local.tx(async q=>{
   await q.run('INSERT INTO users(id,username,hash,role,banned,state,networth,created,updated) VALUES(?,?,?,?,?,?,?,?,?)',7,'LegacyPlayer',hash,'player',0,JSON.stringify(s),worth(s),now,now);
   await q.run('INSERT INTO events(id,user_id,time,day,message,details) VALUES(?,?,?,?,?,?)',22,7,now,1,'Legacy purchase','{"amount":250}');
   await q.run('UPDATE settings SET value=? WHERE id=1',JSON.stringify({...defaults,startingCash:2500}));
  });await local.close();local=null;
  pgdb=await PGlite.create(join(data,'pg-data'));socket=new PGLiteSocketServer({db:pgdb,port:0,host:'127.0.0.1',maxConnections:4});await socket.start();
  const url='postgresql://postgres@'+socket.getServerConn()+'/postgres?sslmode=disable';
  const imported=await migrateV10(join(data,'capital.sqlite'),url);assert.deepEqual(imported,{accounts:1,events:1});
  await assert.rejects(migrateV10(join(data,'capital.sqlite'),url),/existing data/);
  db=await openDatabase({url,hosted:false});
  await db.tx(async q=>{
    const user=await q.one('SELECT * FROM users WHERE id=?',7);assert.equal(user.hash,hash);assert.equal(JSON.parse(user.state).cash,s.cash);assert.equal(JSON.parse(user.state).levels.stand,1);
    assert.equal((await q.one('SELECT * FROM events WHERE id=?',22)).message,'Legacy purchase');
    assert.equal(JSON.parse((await q.one('SELECT value FROM settings WHERE id=1')).value).startingCash,2500);
    const next=await q.one('INSERT INTO users(username,hash,role,state,networth,created,updated) VALUES(?,?,?,?,?,?,?) RETURNING id','NextPlayer',hash,'player',JSON.stringify(s),worth(s),now,now);assert.ok(next.id>7);
    const ev=await q.one('INSERT INTO events(user_id,time,day,message) VALUES(?,?,?,?) RETURNING id',next.id,now,1,'New event');assert.ok(ev.id>22);
  });
 }finally{if(db)await db.close();if(local)await local.close();if(socket)await socket.stop();if(pgdb)await pgdb.close();rmSync(data,{recursive:true,force:true})}
});
