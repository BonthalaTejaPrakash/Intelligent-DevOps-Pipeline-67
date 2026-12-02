import {DatabaseSync} from 'node:sqlite';
import {mkdirSync,readFileSync,readdirSync} from 'node:fs';
import {dirname,resolve} from 'node:path';
export function openDatabase(filename){
 if(filename!==':memory:')mkdirSync(dirname(resolve(filename)),{recursive:true});
 const db=new DatabaseSync(filename);
 db.exec('pragma foreign_keys=on; pragma journal_mode=WAL; pragma busy_timeout=5000; create table if not exists schema_history(name text primary key)');
 const dir=new URL('../drizzle/',import.meta.url);
 for(const name of readdirSync(dir).filter(n=>n.endsWith('.sql')).sort()){
  db.exec('begin immediate');
  try{if(!db.prepare('select name from schema_history where name=?').get(name)){db.exec(readFileSync(new URL(name,dir),'utf8'));db.prepare('insert into schema_history values(?)').run(name);}db.exec('commit');}catch(err){db.exec('rollback');throw err;}
 }
 function statement(sql,args=[]){return {bind:(...values)=>statement(sql,values),all:()=>({results:db.prepare(sql).all(...args)})};}
 return {prepare:statement,batch(statements){db.exec('begin immediate');try{const result=statements.map(s=>s.all());db.exec('commit');return result;}catch(err){db.exec('rollback');throw err;}},close:()=>db.close()};
}
