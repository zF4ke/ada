import { isIP } from 'node:net';
import { lookup } from 'node:dns/promises';

export type PublicResolver = (host: string) => Promise<string[]>;
const resolvePublic: PublicResolver = async host => (await lookup(host, {all:true,verbatim:true})).map(result=>result.address);
function publicAddress(address:string) {
  if(isIP(address)===4){
    const [a=0,b=0,c=0]=address.split('.').map(Number);
    return a!==0&&a!==10&&a!==127&&a<224&&!(a===100&&b>=64&&b<=127)&&!(a===169&&b===254)&&
      !(a===172&&b>=16&&b<=31)&&!(a===192&&(b===168||b===0&&c===0||b===0&&c===2))&&
      !(a===198&&(b===18||b===19||b===51&&c===100))&&!(a===203&&b===0&&c===113);
  }
  return isIP(address)===6&&/^[23]/i.test(address)&&!/^2001:(0{0,4}|0?db8):|^2002:/i.test(address);
}
async function checkPublicHost(host:string,signal:AbortSignal,resolver:PublicResolver){
  signal.throwIfAborted();let onAbort:()=>void=()=>{};
  try{
    const addresses=await Promise.race([resolver(host),new Promise<never>((_resolve,reject)=>{
      onAbort=()=>reject(signal.reason);signal.addEventListener('abort',onAbort,{once:true});if(signal.aborted)onAbort();
    })]);
    signal.throwIfAborted();
    if(!addresses.length||addresses.some(address=>!publicAddress(address)))throw new Error('The document host does not resolve exclusively to public addresses.');
  }finally{signal.removeEventListener('abort',onAbort);}
}

export type HostedRetrieval = {
  provider: 'jina-reader'; transportUrl: string; transportStatus: number; directStatus: 403;
  upstreamStatus: null; freshness: 'unverified'; format: 'hosted-markdown';
  qualification: string;
};

export function publicDocumentUrl(value: string): string | undefined {
  try {
    const url = new URL(value), host = url.hostname.toLowerCase().replace(/\.$/,'');
    if (url.protocol !== 'https:' || url.username || url.password || url.port || url.search ||
      isIP(host.replace(/^\[|\]$/g, '')) || !host.includes('.') ||
      /(^|\.)(localhost|local|internal|home|lan|test|example|invalid|onion|arpa)$/.test(host)) return;
    url.hash = ''; return url.href;
  } catch { return; }
}

/** Validate supplied public destinations before disclosing them to a remote reader. DNS is not pinned. */
export async function assertPublicDocumentUrl(value: string, signal: AbortSignal, resolver: PublicResolver = resolvePublic): Promise<string> {
  const normalized = publicDocumentUrl(value);
  if (!normalized) throw new Error('Public reading requires public HTTPS document URLs without credentials or query parameters.');
  await checkPublicHost(new URL(normalized).hostname, signal, resolver);
  return normalized;
}

/** Only URLs returned by an admitted search in this task may leave Ada for hosted reading. */
export function indexedPublicDocuments(results: unknown[], requested: string[]): string[] {
  const wanted = new Set(requested.map(publicDocumentUrl).filter((url): url is string => Boolean(url))), found = new Set<string>();
  const inspect = (value: unknown) => {
    if (!value || typeof value !== 'object') return;
    const response = value as { provider?: unknown; results?: unknown[] };
    if (response.provider !== 'serper' || !Array.isArray(response.results)) return;
    for (const result of response.results) {
      if (!result || typeof result !== 'object' || !('url' in result) || typeof result.url !== 'string') continue;
      const url = publicDocumentUrl(result.url); if (url && wanted.has(url)) found.add(url);
    }
  };
  for (const value of results) {
    inspect(value);
    if (value && typeof value === 'object' && 'searches' in value && Array.isArray(value.searches)) {
      for (const search of value.searches) if (search && typeof search === 'object' && search.ok === true) inspect(search);
    }
  }
  return [...found];
}

export async function readHostedDocument(target: string, signal: AbortSignal, fetcher: typeof fetch, maximumBytes: number, resolver:PublicResolver=resolvePublic) {
  const normalized = publicDocumentUrl(target); if (!normalized) throw new Error('This URL is ineligible for hosted public reading.');
  await assertPublicDocumentUrl(normalized,signal,resolver);
  const transportUrl = `https://r.jina.ai/${normalized}`;
  const response = await fetcher(transportUrl, { method: 'GET', redirect: 'error', credentials: 'omit', signal,
    headers: { Accept: 'application/json', 'X-Remove-Selector': 'nav,[role="navigation"],[role="banner"],[role="contentinfo"]',
      'X-Retain-Images': 'none', 'X-No-Cache': 'true', DNT: '1' } });
  if (!response.ok) { await response.body?.cancel(); throw new Error(`Hosted reader HTTP ${response.status}.`); }
  let bytes = 0; const chunks: Buffer[] = [];
  if (response.body) for await (const chunk of response.body) {
    signal.throwIfAborted(); bytes += chunk.length;
    if (bytes > maximumBytes) throw new Error('The hosted source exceeds the byte limit.');
    chunks.push(Buffer.from(chunk));
  }
  const original = Buffer.concat(chunks), body = JSON.parse(original.toString('utf8')) as { data?: { url?: unknown; title?: unknown; content?: unknown } };
  const data = body.data;
  if (!data || typeof data.url !== 'string' || publicDocumentUrl(data.url) !== normalized ||
    typeof data.content !== 'string' || !data.content.trim()) throw new Error('The hosted reader did not return the requested document.');
  if (data.content.length<8000&&typeof data.title==='string'&&/^just a moment[.!\u2026]*$/i.test(data.title.trim())&&
    /performing security verification|verifies you are not a bot|enable javascript and cookies/i.test(data.content)) {
    throw new Error(`Hosted reader HTTP ${response.status} returned a security verification page instead of the document.`);
  }
  const retrieval: HostedRetrieval = { provider: 'jina-reader', transportUrl, transportStatus: response.status, directStatus: 403,
    upstreamStatus: null, freshness: 'unverified', format: 'hosted-markdown',
    qualification: 'Hosted Markdown copy from Jina Reader after direct HTTP 403. The transport status and retained JSON bytes belong to the reader, not the publisher. Publisher status, completeness and freshness are unverified. Do not use this copy to verify live counts or exhaustive absence.' };
  return { original, text: data.content, title: typeof data.title === 'string' ? data.title : '', retrieval };
}
