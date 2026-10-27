import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createServer,type ServerResponse} from 'node:http';
import {WebSourceReader} from '../apps/server/src/work/web-sources.ts';

test('HTML extraction prefers main over an earlier article and retains independent article sections without main', async () => {
  const read = async (html: string, selector?: string) => {
    const reader = new WebSourceReader(async () => new Response(html, { headers: { 'Content-Type': 'text/html' } }));
    return (await reader.read([{ url: 'https://fixture.test/document', selector }], new AbortController().signal) as { sources: any[] }).sources[0];
  };
  const main = await read('<html><body><article>Earlier unrelated article</article><main><p>Primary evidence</p><article>Nested findings</article></main></body></html>');
  assert.match(main.text, /Primary evidence/); assert.match(main.text, /Nested findings/); assert.doesNotMatch(main.text, /Earlier unrelated/);
  const independent = '<html><body><article id="contents">Contents only</article><article>Study design and sample</article><article id="review">Review process and eligibility</article><section>Important qualification outside articles</section></body></html>';
  const full = await read(independent);
  assert.match(full.text, /Study design and sample/); assert.match(full.text, /Review process and eligibility/); assert.match(full.text, /Important qualification outside articles/);
  assert.equal(full.range.next, null);
  const exact = await read(independent, '#review');
  assert.equal(exact.text, 'Review process and eligibility'); assert.doesNotMatch(exact.text, /Contents|Study design|Important qualification/);
  const single = await read('<html><body><article>A venue card</article><section>Primary content outside the card</section></body></html>');
  assert.match(single.text, /Primary content outside the card/);
});

test('source extraction preserves table boundaries, resolved links and declared character encoding', async () => {
 const reader = new WebSourceReader(async () => new Response(Buffer.from('<html><body><main><table><tr><th>Person</th><th>Year</th></tr><tr><td>Fran\xe7ois</td><td>2025</td></tr></table><a href="/award">Official award</a></main></body></html>', 'latin1'), { headers: { 'Content-Type': 'text/html; charset=iso-8859-1' } }));
 const result = await reader.read([{url:'https://fixture.test/physics'}],new AbortController().signal) as {sources:any[]};
 assert.match(result.sources[0].text,/Person \| Year \|\s*\nFrançois \| 2025/);
 assert.match(result.sources[0].text,/Official award \[https:\/\/fixture.test\/award\]/);
 const large = new WebSourceReader(async () => new Response('x'.repeat(4_000_001), {headers:{'Content-Type':'text/plain'}}));
 const limited = await large.read([{url:'https://fixture.test/large'}], new AbortController().signal) as {sources:any[]};
 assert.equal(limited.sources[0].ok,false); assert.match(limited.sources[0].error,/retained-text limit/);
});

test('public PDF reads retain verified bytes for document extraction without claiming to read their contents', async () => {
  const original = Buffer.from('%PDF-1.7\nfixture bytes'), reader = new WebSourceReader(async () => new Response(original, { headers: { 'Content-Type': 'application/octet-stream' } }));
  const result = await reader.read([{ url: 'https://fixture.test/paper.pdf' }], new AbortController().signal, async (document, raw) => {
    assert.deepEqual(raw, original); assert.equal(document.contentType, 'application/pdf'); assert.equal(document.text, '');
    return { original: { recordId: 'asset', revisionId: 'revision' } };
  }) as { sources: any[] };
  assert.equal(result.sources[0].ok, true); assert.equal(result.sources[0].readable, false); assert.equal(result.sources[0].text, undefined);
  assert.match(result.sources[0].instruction, /extract_document/); assert.equal(result.sources[0].retained.original.recordId, 'asset');
});

test('focused source passages find evidence beyond the initial excerpt with bounded exact ranges', async () => {
  const text = 'İ ' + 'Introduction '.repeat(2000) + 'Participants: 96 engineers. Effect: 21% faster. Limitations: one organization.';
  const reader = new WebSourceReader(async () => new Response(text, { headers: { 'Content-Type': 'text/plain' } }));
  const result = await reader.read([{ url: 'https://fixture.test/paper', find: ['participants', 'Limitations', 'absent phrase'], characters: 900 }], new AbortController().signal) as { sources: any[] };
  const source = result.sources[0]; assert.equal(source.text, undefined); assert.equal(source.matches[2].found, false);
  assert.match(source.matches[0].text, /96 engineers/); assert.match(source.matches[1].text, /one organization/);
  assert.equal(source.matches[0].matchedAt, text.indexOf('Participants'));
  for (const match of source.matches.filter((item: any) => item.found)) assert.equal(match.text, text.slice(match.range.start, match.range.end));
  assert.ok(source.matches.reduce((size: number, item: any) => size + (item.text?.length ?? 0), 0) <= 900);
  const json = new WebSourceReader(async () => Response.json({ present: 0 }));
  const projected = await json.read([{ url: 'https://fixture.test/data', fields: ['present', 'missing'], find: ['missing'] }], new AbortController().signal) as { sources: any[] };
  assert.deepEqual(projected.sources[0].missingFields, ['missing'], 'Focused excerpts keep absent-field qualifications.');
});

test('batched source reads preserve originals and provenance, parse JSON fields and isolate failures',async()=>{
 let active=0,maximum=0,visited=0,released=false;const pages:ServerResponse[]=[];const server=createServer((req,res)=>{
  visited++;if(req.url==='/redirect'){res.writeHead(302,{Location:'/page'}).end();return;}
  if(req.url==='/missing'){res.writeHead(404).end();return;}
  if(req.url==='/json'){res.setHeader('Content-Type','application/json');res.end(JSON.stringify({complete:true,items:[{name:'sample',count:0,secret:'omit'}]}));return;}
  active++;maximum=Math.max(maximum,active);pages.push(res);
  if(!released&&pages.length<2)return;
  released=true;
  for(const page of pages.splice(0)){page.setHeader('Content-Type','text/html');page.end('<html><title>Sample</title><body><nav>Noise</nav><main><h1>Exact evidence</h1><p>Version 3.2.1 &amp; date.</p><script>fetch("/effect")</script><p hidden>Hidden noise</p></main></body></html>');active--;}
 });await new Promise<void>(done=>server.listen(0,'127.0.0.1',done));const base=`http://127.0.0.1:${(server.address() as {port:number}).port}`;
 const originals:Buffer[]=[];try{
 const value=await new WebSourceReader().read([{url:base+'/redirect'},{url:base+'/page'},{url:base+'/json',jsonPath:'/items',fields:['name','count','unknown']},{url:base+'/missing'}],new AbortController().signal,async(_doc,raw)=>{originals.push(raw);return {stored:true}}) as {sources:any[]};
 assert.equal(value.sources.length,4);assert.match(value.sources[0].text,/Exact evidence/);assert.ok(!/Noise|Hidden|fetch/.test(value.sources[0].text));assert.equal(value.sources[0].url,base+'/page');assert.equal(value.sources[0].status,200);assert.match(value.sources[0].hash,/^[a-f0-9]{64}$/);assert.deepEqual(value.sources[2].data,[{name:'sample',count:0,unknown:null}]);assert.deepEqual(value.sources[2].missingFields,['unknown']);assert.equal(value.sources[3].ok,false);assert.equal(value.sources[3].status,404);assert.equal(originals.length,3);assert.ok(originals.some(raw=>raw.includes('<script>')));assert.ok(maximum>=2,'Independent pages read concurrently.');assert.equal(visited,5,'Page scripts never execute.');
 const changed=await new WebSourceReader().read([{url:base+'/page',expectedHash:'0'.repeat(64)}],new AbortController().signal) as {sources:any[]};assert.equal(changed.sources[0].ok,false);assert.match(changed.sources[0].error,/changed/);
 }finally{server.closeAllConnections();await new Promise<void>(done=>server.close(()=>done()));}
});

test('source read deadlines, byte limits and cancellation release their requests',async()=>{
 const large=new WebSourceReader(async()=>new Response('x'.repeat(100),{headers:{'Content-Type':'text/plain'}}),100,20);
 const result=await large.read([{url:'https://fixture.test/large'}],new AbortController().signal) as {sources:any[]};assert.equal(result.sources[0].ok,false);assert.match(result.sources[0].error,/byte limit/);
 const forbidden=await large.read([{url:'file:///private'},{url:'https://user:password@fixture.test/'}],new AbortController().signal) as {sources:any[]};assert.ok(forbidden.sources.every(item=>item.ok===false));
 const controller=new AbortController();controller.abort();await assert.rejects(large.read([{url:'https://fixture.test/'}],controller.signal));
 const slow=new WebSourceReader(async(_url,init)=>new Promise((_resolve,reject)=>init?.signal?.addEventListener('abort',()=>reject(init.signal!.reason),{once:true})),20);
 const timed=await slow.read([{url:'https://fixture.test/slow'}],new AbortController().signal) as {sources:any[]};assert.equal(timed.sources[0].ok,false);
});
