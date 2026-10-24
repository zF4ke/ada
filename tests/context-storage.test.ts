import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID, randomBytes } from 'node:crypto';
import { mkdtemp, rm, stat, rename } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ConversationStore } from '../apps/server/src/store.ts';
import { openDatabase } from '../apps/server/src/security/database.ts';
import { readContextJson, storeContextJson, collectContextGarbage, convertContextPage } from '../apps/server/src/context-storage.ts';
import { parseModelRequest } from '../apps/server/src/models/request.ts';
import { conversationDiagnostics } from '../apps/server/src/conversation/diagnostics.ts';
import { createDataKey } from '../apps/server/src/security/data-key.ts';
import { compactDatabaseCopy } from '../apps/server/src/work/journal-compaction.ts';
import { closeWithContextReclamation } from '../apps/server/src/context-reclamation.ts';
import { Persistence } from '../apps/server/src/persistence.ts';
import { setTimeout as delay } from 'node:timers/promises';

async function fixture() {
  const directory = await mkdtemp(join(tmpdir(), 'Ada context storage ')), path = join(directory, 'ada.sqlite');
  const store = new ConversationStore(path), db = openDatabase(path);
  db.pragma('foreign_keys=ON');
  return { directory, path, store, db, async close() { db.close(); store.close(); await rm(directory, { recursive:true, force:true, maxRetries:10 }); } };
}

test('real model admissions share stored context and recover the exact request', async () => {
  const f = await fixture();
  try {
    const taskId = randomUUID();
    f.store.work.apply({ kind:'start', commandId:randomUUID(), taskId, goal:'Read fixture evidence.', model:'fixture' });
    const claim = f.store.work.claim()!;
    const request = { model:'fixture', messages:[{ role:'user', content:randomBytes(80_000).toString('hex') + 'Olá 🙂\n'.repeat(2000) }] };
    const attempts = Array.from({ length:4 }, () => f.store.work.admit(claim, { id:randomUUID(), effectKey:randomUUID(), adapter:'model', request, resources:[] }, randomUUID()).attempt);
    const rows = f.db.prepare("SELECT request FROM operation WHERE task_id=? AND adapter='model'").all(taskId) as { request:string }[];
    assert.ok(rows.every(row => row.request.length < 300), 'Repeated model inputs must not be stored in full in each operation.');
    assert.equal((f.db.prepare('SELECT count(*) n FROM context_document').get() as { n:number }).n, 1);
    for (const attempt of attempts) assert.deepEqual(f.store.work.attempt(attempt.id)!.request, request);
    const counts = f.db.prepare('SELECT count(*) blocks,sum(length(data)) bytes FROM context_chunk').get() as { blocks:number; bytes:number };
    assert.ok(counts.blocks > 1); assert.ok(counts.bytes < Buffer.byteLength(JSON.stringify(request)));
    const resumed = new ConversationStore(f.path);
    try { assert.deepEqual(resumed.work.attempt(attempts[0]!.id)!.request, request); }
    finally { resumed.close(); }
  } finally { await f.close(); }
});

test('changed documents share blocks, and collection respects every remaining owner', async () => {
  const f = await fixture();
  try {
    const common = randomBytes(160_000).toString('hex');
    const first = JSON.stringify({ text:common }), second = JSON.stringify({ text:'Inserted prefix. ' + common });
    const [a,b] = f.db.transaction(() => [storeContextJson(f.db,'offer','a',first),storeContextJson(f.db,'offer','b',second)] as const)();
    const shared = f.db.prepare('SELECT count(*) n FROM (SELECT chunk FROM context_document_chunk GROUP BY chunk HAVING count(*)>1)').get() as { n:number };
    assert.ok(shared.n > 5, 'An insertion must not prevent sharing the unchanged suffix.');
    assert.equal(readContextJson(f.db,a),first); assert.equal(readContextJson(f.db,b),second);
    f.db.prepare("DELETE FROM context_reference WHERE owner='a'").run();
    assert.equal(collectContextGarbage(f.db).documents,1);
    assert.equal(readContextJson(f.db,b),second);
    f.db.prepare("DELETE FROM context_reference WHERE owner='b'").run();
    collectContextGarbage(f.db);
    assert.deepEqual(f.db.prepare('SELECT count(*) n FROM context_chunk').get(),{n:0});
  } finally { await f.close(); }
});

test('failed owning transactions leave no documents or references, and damaged blocks fail closed', async () => {
  const f = await fixture();
  try {
    const original = JSON.stringify({ text:'Retained owner evidence 🙂'.repeat(4000) });
    assert.throws(() => f.db.transaction(() => { storeContextJson(f.db,'offer','rollback',original); throw new Error('Interrupted owning write.'); })(),/Interrupted/);
    assert.deepEqual(f.db.prepare('SELECT count(*) n FROM context_document').get(),{n:0});
    assert.throws(() => storeContextJson(f.db,'offer','outside',original),/transaction/);
    const stored = f.db.transaction(() => storeContextJson(f.db,'offer','kept',original))();
    f.db.prepare('UPDATE context_chunk SET data=? WHERE hash=(SELECT hash FROM context_chunk LIMIT 1)').run(Buffer.from('damaged'));
    assert.throws(() => readContextJson(f.db,stored));
  } finally { await f.close(); }
});

test('memory offers and interpretation requests round-trip through real readers and deletion', async () => {
  const f = await fixture();
  try {
    const text = 'Private retained fixture source. '.repeat(1200);
    const source = f.store.knowledge.capture({ id:randomUUID(), causeId:randomUUID(), source:{kind:'source',origin:'owner',text} });
    const taskId = randomUUID();
    f.store.work.apply({kind:'start',commandId:randomUUID(),taskId,goal:'Inspect the private retained fixture source.',model:'fixture'});
    const claim = f.store.work.claim()!, offer = f.store.context.offer(taskId,claim.revision,{text:'fixture',directIds:[source.recordId]});
    assert.deepEqual(f.store.context.offered(offer.id),offer);
    assert.ok((f.db.prepare('SELECT value FROM knowledge_offer WHERE offer_id=?').get(offer.id) as {value:string}).value.startsWith('{"$adaContext":'));
    const commandId = randomUUID();
    f.store.accept({version:1,commandId,conversationId:'main',content:'Inspect my source.'});
    const request = parseModelRequest({id:randomUUID(),model:'fixture',messages:[{role:'user',content:JSON.stringify({source:source.recordId,text})}]});
    f.store.interpretation.prepare(commandId,request);
    assert.deepEqual(f.store.interpretation.next()!.request,request);
    assert.deepEqual(f.store.interpretation.contextRequest()!.request,request);
    f.store.interpretation.fail(commandId,request.id,'Fixture failure.');
    assert.equal(conversationDiagnostics(f.db,commandId).items[0]!.model,'fixture');
    f.store.work.advance(claim,'waiting',null,'Fixture context has been read.');
    const plan = f.store.deletionPlan([source.recordId]);
    assert.ok(plan.taskIds.includes(taskId));
    f.store.eraseKnowledge(randomUUID(),[source.recordId],plan.fingerprint);
    assert.deepEqual(f.db.prepare('SELECT count(*) n FROM context_reference').get(),{n:0});
    assert.deepEqual(f.db.prepare('SELECT count(*) n FROM context_chunk').get(),{n:0});
  } finally { await f.close(); }
});

test('legacy conversion resumes by rowid without changing original JSON, dates or task authority', async () => {
  const f = await fixture();
  try {
    const taskId=randomUUID();
    f.store.work.apply({kind:'start',commandId:randomUUID(),taskId,goal:'Retain this exact task.',model:'fixture'});
    const before=f.store.work.task(taskId), ids=[randomUUID(),randomUUID()], values=ids.map((id,index)=>JSON.stringify({id,taskId,originalTime:'2020-01-02T03:04:05Z',text:'Olà 🙂\n'.repeat(9000),index}));
    ids.forEach((id,index)=>f.db.prepare('INSERT INTO knowledge_offer VALUES(?,?,?,?,?)').run(id,taskId,1,values[index],'2020-01-02T03:04:05Z'));
    assert.equal(convertContextPage(f.db).progressed,true);
    const reopened=openDatabase(f.path);
    try { while(convertContextPage(reopened).progressed) {} } finally {reopened.close();}
    for(const [index,id] of ids.entries()) {
      const row=f.db.prepare('SELECT value,created_at FROM knowledge_offer WHERE offer_id=?').get(id) as {value:string;created_at:string};
      assert.equal(readContextJson(f.db,row.value),values[index]); assert.equal(row.created_at,'2020-01-02T03:04:05Z');
    }
    assert.deepEqual(f.store.work.task(taskId),before);
    const count=f.db.prepare('SELECT count(*) n FROM context_document').get();
    assert.equal(convertContextPage(f.db).progressed,false);
    assert.deepEqual(f.db.prepare('SELECT count(*) n FROM context_document').get(),count);
  } finally { await f.close(); }
});

test('encrypted compact copies retain shared context and exact recovery', async () => {
  const directory=await mkdtemp(join(tmpdir(),'Ada encrypted context ')),path=join(directory,'ada.sqlite');
  let store:ConversationStore|undefined;
  try {
    const key=await createDataKey(directory); key.fill(0);
    store=new ConversationStore(path);
    const db=openDatabase(path),text=JSON.stringify({text:'private-context-sentinel 🙂'.repeat(4000)});
    try {
      const packed=db.transaction(()=>storeContextJson(db,'offer','encrypted',text))();
      const destination=join(directory,'compact.sqlite');
      compactDatabaseCopy(db,destination);
      const copy=openDatabase(destination,{readonly:true});
      try { assert.equal(readContextJson(copy,packed),text); } finally {copy.close();}
    } finally {db.close();}
  } finally {store?.close();await rm(directory,{recursive:true,force:true,maxRetries:10});}
});

test('orderly reclamation shrinks the file while preserving sparse rowids and exact context', async () => {
  const directory=await mkdtemp(join(tmpdir(),'Ada context reclamation ')),path=join(directory,'ada.sqlite');
  try {
    const store=new ConversationStore(path); store.close();
    const db=openDatabase(path); db.pragma('foreign_keys=ON');
    const value=JSON.stringify({text:'Preserve original evidence. '.repeat(1000)});
    const packed=db.transaction(()=>storeContextJson(db,'offer','reclaim',value))();
    db.exec('UPDATE context_chunk SET rowid=rowid+1000; CREATE TABLE padding(value BLOB);');
    db.prepare('INSERT INTO padding VALUES(?)').run(Buffer.alloc(4*1024*1024,7));
    db.exec('DELETE FROM padding');
    const mapping=db.prepare('SELECT rowid,hash FROM context_chunk ORDER BY rowid').all();
    const before=(await stat(path)).size;
    closeWithContextReclamation(db,path,1);
    assert.ok((await stat(path)).size<before/2);
    const reopened=openDatabase(path);
    try {assert.equal(readContextJson(reopened,packed),value);assert.deepEqual(reopened.prepare('SELECT rowid,hash FROM context_chunk ORDER BY rowid').all(),mapping);}
    finally {reopened.close();}
    await assert.rejects(stat(path+'.context-previous'),{code:'ENOENT'});
  } finally {await rm(directory,{recursive:true,force:true,maxRetries:10});}
});

test('startup restores the complete previous database if replacement was interrupted', async () => {
  const directory=await mkdtemp(join(tmpdir(),'Ada context replacement recovery ')),path=join(directory,'ada.sqlite');
  try {
    let store=new ConversationStore(path);
    const taskId=randomUUID();store.work.apply({kind:'start',commandId:randomUUID(),taskId,goal:'Preserve paused task intent.',model:'fixture'});
    const before=store.work.task(taskId);store.close();
    await rename(path,path+'.context-previous');
    store=new ConversationStore(path);
    try {assert.deepEqual(store.work.task(taskId),before);}finally{store.close();}
    await assert.rejects(stat(path+'.context-previous'),{code:'ENOENT'});
  }finally{await rm(directory,{recursive:true,force:true,maxRetries:10});}
});

test('the persistence worker converts existing rows automatically while serving requests', async () => {
  const directory=await mkdtemp(join(tmpdir(),'Ada automatic context conversion ')),path=join(directory,'ada.sqlite');
  let persistence:Persistence|undefined;
  try {
    const store=new ConversationStore(path),taskId=randomUUID();
    store.work.apply({kind:'start',commandId:randomUUID(),taskId,goal:'Keep the service responsive.',model:'fixture'});
    const db=openDatabase(path),ids=Array.from({length:8},()=>randomUUID());
    try {for(const id of ids) db.prepare('INSERT INTO knowledge_offer VALUES(?,?,?,?,?)').run(id,taskId,1,JSON.stringify({text:'A retained source. '.repeat(3000)}),'2020-01-01T00:00:00Z');}
    finally{db.close();store.close();}
    persistence=new Persistence(path);await persistence.ready;
    const observer=openDatabase(path,{readonly:true});
    try {
      let converted=0;
      for(let attempt=0;attempt<60;attempt++) {
        await persistence.snapshot();
        converted=(observer.prepare('SELECT count(*) n FROM context_reference').get() as {n:number}).n;
        if(converted===8)break;
        await delay(50);
      }
      assert.equal(converted,8,'Background conversion must run without a manual maintenance request.');
      assert.equal((await persistence.work('task',taskId))!.goal,'Keep the service responsive.');
    }finally{observer.close();}
  }finally{await persistence?.close();await rm(directory,{recursive:true,force:true,maxRetries:10});}
});

test('the actual persistence close path reclaims substantial unused file space', async () => {
  const directory=await mkdtemp(join(tmpdir(),'Ada persistence context reclamation ')),path=join(directory,'ada.sqlite');
  let persistence:Persistence|undefined;
  try {
    const store=new ConversationStore(path);store.close();
    const db=openDatabase(path);
    try {
      db.exec('CREATE TABLE padding(value BLOB); INSERT INTO padding VALUES(zeroblob(136314880)); DELETE FROM padding;');
      db.pragma('wal_checkpoint(TRUNCATE)');
    }finally{db.close();}
    const before=(await stat(path)).size;
    persistence=new Persistence(path);await persistence.ready;await persistence.snapshot();await persistence.close();persistence=undefined;
    assert.ok((await stat(path)).size<before/2,'Normal server shutdown must reach verified file reclamation.');
    const recovered=new ConversationStore(path);recovered.close();
  }finally{await persistence?.close();await rm(directory,{recursive:true,force:true,maxRetries:10});}
});
