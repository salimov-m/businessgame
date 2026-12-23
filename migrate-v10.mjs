// Optional owner-only CLI. Import a real, backed-up V10 SQLite DB into an EMPTY Neon database.
// Never upload the database file or put DATABASE_URL in GitHub.
import {DatabaseSync} from 'node:sqlite';
import {existsSync} from 'node:fs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {openDatabase} from './database.mjs';

export async function migrateV10(sourcePath,targetUrl){
 if(!sourcePath||!existsSync(sourcePath))throw Error('Source backup not found. The original SQLite file is required.');
 if(!targetUrl)throw Error('Set DATABASE_URL privately before migration.');
 const src=new DatabaseSync(resolve(sourcePath),{readOnly:true});
 let db;
 try{
  src.exec('BEGIN');
  const users=src.prepare('SELECT id,username,hash,role,banned,state,networth,created,updated FROM users ORDER BY id').all();
  const events=src.prepare('SELECT id,user_id,time,day,message,details FROM events ORDER BY id').all();
  const settings=src.prepare('SELECT value FROM settings WHERE id=1').get();
  if(!users.length)throw Error('Source contains no accounts. Nothing imported.');
  if(!settings)throw Error('Missing V10 settings.');
  const names=new Set();let owners=0;
  for(const u of users){
   if(!Number.isSafeInteger(u.id)||u.id<1||!['owner','player'].includes(u.role)||!/^([a-f0-9]{32}):([a-f0-9]{128})$/.test(u.hash)||!Number.isFinite(u.networth))throw Error('Invalid V10 account in backup.');
   const name=u.username.toLowerCase();if(names.has(name))throw Error('Duplicate account in backup.');names.add(name);owners+=Number(u.role==='owner');
   const state=JSON.parse(u.state);if(!Number.isFinite(state.cash)||!Number.isSafeInteger(state.day))throw Error('Invalid player state in backup.');
  }
  if(owners>1)throw Error('Multiple owner accounts in source.');
  JSON.parse(settings.value);
  src.exec('COMMIT');
  db=await openDatabase({url:targetUrl,hosted:false});
  if(db.mode!=='postgresql')throw Error('Destination must be PostgreSQL.');
  await db.tx(async q=>{
   await q.run('SELECT pg_advisory_xact_lock(78101512)');
   await q.run('LOCK TABLE users, events, settings IN ACCESS EXCLUSIVE MODE');
   const u=await q.one('SELECT COUNT(*) AS count FROM users'), e=await q.one('SELECT COUNT(*) AS count FROM events');
   if(Number(u.count)||Number(e.count))throw Error('Destination has existing data. Import aborted; nothing overwritten.');
   for(const x of users)await q.run('INSERT INTO users(id,username,hash,role,banned,state,networth,created,updated) VALUES(?,?,?,?,?,?,?,?,?)',x.id,x.username,x.hash,x.role,x.banned,x.state,x.networth,x.created,x.updated);
   for(const x of events)await q.run('INSERT INTO events(id,user_id,time,day,message,details) VALUES(?,?,?,?,?,?)',x.id,x.user_id,x.time,x.day,x.message,x.details);
   await q.run('UPDATE settings SET value=? WHERE id=1',settings.value);
   // Reset identities to max imported IDs. Sessions are intentionally not transferred.
   await q.run("SELECT setval(pg_get_serial_sequence('users','id'),COALESCE(MAX(id),1),COUNT(*)>0) FROM users");
   await q.run("SELECT setval(pg_get_serial_sequence('events','id'),COALESCE(MAX(id),1),COUNT(*)>0) FROM events");
  });
  return {accounts:users.length,events:events.length};
 }finally{src.close();if(db)await db.close()}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 if(process.argv.length!==3){console.error('Usage: node migrate-v10.mjs <path-to-real-capital.sqlite-backup>');process.exitCode=1;}
 else try{const r=await migrateV10(process.argv[2],process.env.DATABASE_URL);console.log('Migration committed:',r.accounts,'accounts,',r.events,'history events. Players must sign in again.');}catch(e){console.error('Migration failed:',e.code||e.message);process.exitCode=1}
}
