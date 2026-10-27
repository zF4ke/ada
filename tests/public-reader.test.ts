import {test} from 'node:test';
import assert from 'node:assert/strict';
import {indexedPublicDocuments, publicDocumentUrl} from '../apps/server/src/work/public-reader.ts';
import {WebSourceReader} from '../apps/server/src/work/web-sources.ts';

const target='https://publisher.org/research/article/';
test('hosted reading admits only exact successful public search destinations',()=>{
 const response={provider:'serper',results:[{url:target},{url:'https://publisher.org/private?token=secret'}]};
 assert.deepEqual(indexedPublicDocuments([response],[target]),[target]);
 assert.deepEqual(indexedPublicDocuments([{searches:[{...response,ok:false}]}],[target]),[]);
 assert.deepEqual(indexedPublicDocuments([{searches:[{...response,ok:true}]}],[target]),[target]);
 assert.deepEqual(indexedPublicDocuments([{provider:'other',results:response.results}],[target]),[]);
 assert.deepEqual(indexedPublicDocuments([response],['https://publisher.org/research/other']),[]);
 for(const url of ['http://publisher.org/a','https://127.0.0.1/a','https://[::1]/','https://localhost/a','https://docs.internal/a',
  'https://user:secret@publisher.org/a','https://publisher.org:8443/a','https://publisher.org/a?token=secret','file:///a']) assert.equal(publicDocumentUrl(url),undefined,url);
});

test('a blocked indexed article is read once through hosted Markdown with qualified transport evidence',async()=>{
 const calls:{url:string;init?:RequestInit}[]=[], retained:unknown[]=[];
 const fetcher:typeof fetch=async(input,init)=>{
  const url=String(input);calls.push({url,init});
  if(url===target)return new Response('',{status:403,headers:{'Content-Type':'text/html;charset=unsupported-fixture'}});
  return Response.json({data:{url:target,title:'Study',content:'Methods. '.repeat(100)+'Participant count: 96. '+'Findings. '.repeat(100)}});
 };
 const result=await new WebSourceReader(fetcher,1000,100000,new Set([target]),async()=>['8.8.8.8']).read([{url:target,find:['Participant count'],characters:500}],new AbortController().signal,
  async(document,original)=>{retained.push(document,JSON.parse(original.toString()));return {source:{recordId:'source'}};}) as {sources:any[]};
 const source=result.sources[0];assert.equal(source.ok,true);assert.equal(source.status,403);
 assert.equal(source.retrieval.transportStatus,200);assert.equal(source.retrieval.upstreamStatus,null);assert.equal(source.retrieval.freshness,'unverified');
 assert.match(source.qualification,/Hosted Markdown/);assert.match(source.matches[0].text,/Participant count: 96/);
 assert.equal(calls.length,2);assert.equal(retained.length,2);
 const request=calls[1]!.init!;assert.equal(request.credentials,'omit');assert.equal(request.redirect,'error');
 assert.equal(new Headers(request.headers).get('DNT'),'1');assert.equal(new Headers(request.headers).get('Authorization'),null);
 assert.equal(new Headers(request.headers).get('X-Respond-With'),null,'Use provider main-content extraction; forced Markdown bypasses it.');
 assert.equal(new Headers(request.headers).get('X-Remove-Selector'),'nav,[role="navigation"],[role="banner"],[role="contentinfo"]');
 assert.match(source.hash,/^[a-f0-9]{64}$/);assert.equal((retained[0] as any).contentType,'application/json');
});

test('hosted reading rejects hosts with private DNS answers before forwarding the URL',async()=>{
 for(const addresses of [[],['127.0.0.1'],['10.0.0.2'],['172.16.2.1'],['169.254.1.2'],['100.64.1.2'],['192.168.1.2'],['::1'],['fc00::1'],['::ffff:127.0.0.1'],['8.8.8.8','10.0.0.1']]){
  let calls=0;
  const fetcher:typeof fetch=async()=>{calls++;return new Response('',{status:403});};
  const result=await new WebSourceReader(fetcher,1000,10000,new Set([target]),async()=>addresses).read([{url:target}],new AbortController().signal) as {sources:any[]};
  assert.equal(result.sources[0].ok,false);assert.equal(calls,1);assert.match(result.sources[0].error,/public addresses/);
 }
 const controller=new AbortController();let calls=0;
 const fetcher:typeof fetch=async()=>{calls++;return new Response('',{status:403});};
 const reading=new WebSourceReader(fetcher,1000,10000,new Set([target]),async()=>{controller.abort(new Error('Stop during DNS'));return ['8.8.8.8'];}).read([{url:target}],controller.signal);
 await assert.rejects(reading,/Stop during DNS/);assert.equal(calls,1);
});

test('owner links, non-403 failures, projections and unverified redirect destinations never reach the hosted reader',async()=>{
 for(const [status,indexed,request,redirect] of [
  [403,false,{},false],[401,true,{},false],[404,true,{},false],[429,true,{},false],
  [403,true,{selector:'article'},false],[403,true,{jsonPath:'/data'},false],[403,true,{},true],
 ] as const){
  const calls:string[]=[];
  const fetcher:typeof fetch=async input=>{const url=String(input);calls.push(url);return redirect&&url===target?new Response('',{status:302,headers:{Location:'https://elsewhere.org/article'}}):new Response('',{status});};
  const result=await new WebSourceReader(fetcher,1000,10000,new Set(indexed?[target]:[])).read([{url:target,...request}],new AbortController().signal) as {sources:any[]};
  assert.equal(result.sources[0].ok,false);assert.ok(calls.every(url=>!url.startsWith('https://r.jina.ai/')));
 }
});

test('hosted mismatches, rate limits, deadlines, size bounds and cancellation remain failures without retries',async()=>{
 for(const mode of ['mismatch','rate','large','timeout','cancel'] as const){
  const controller=new AbortController();let calls=0,retained=0;
  const fetcher:typeof fetch=async(input,init)=>{
   calls++;if(String(input)===target)return new Response('',{status:403});
   if(mode==='cancel'){controller.abort(new Error('Owner stopped'));throw controller.signal.reason;}
   if(mode==='timeout')return new Promise((_resolve,reject)=>init!.signal!.addEventListener('abort',()=>reject(init!.signal!.reason),{once:true}));
   if(mode==='rate')return new Response('',{status:429});
   return Response.json({data:{url:mode==='mismatch'?'https://elsewhere.org/':target,content:'x'.repeat(mode==='large'?2000:50)}});
  };
  const reading=new WebSourceReader(fetcher,30,1000,new Set([target]),async()=>['8.8.8.8']).read([{url:target}],controller.signal,async()=>{retained++;});
  if(mode==='cancel')await assert.rejects(reading,/Owner stopped/);
  else {const value=await reading as {sources:any[]};assert.equal(value.sources[0].ok,false);}
  assert.equal(calls,2);assert.equal(retained,0);
 }
});

test('a successful hosted transport cannot pass a security interstitial off as an article',async()=>{
 let retained=0;
 const fetcher:typeof fetch=async input=>String(input)===target?new Response('',{status:403}):Response.json({data:{url:target,title:'Just a moment...',
  content:'## Performing security verification\nThis page is displayed while the website verifies you are not a bot.'}});
 const result=await new WebSourceReader(fetcher,1000,10000,new Set([target]),async()=>['8.8.8.8']).read([{url:target}],new AbortController().signal,async()=>{retained++;}) as {sources:any[]};
 assert.equal(result.sources[0].ok,false);assert.equal(result.sources[0].status,403);assert.match(result.sources[0].error,/HTTP 200 returned a security verification page/);assert.equal(retained,0);
});
