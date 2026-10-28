import type {ChatMessage} from '../models/request.ts';
const object=(value:unknown):Record<string,unknown>|undefined=>value&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,unknown>:undefined;
const prefix=(text:string,length:number)=>{let end=Math.min(text.length,length);if(/[\uD800-\uDBFF]/.test(text[end-1]??'')&&/[\uDC00-\uDFFF]/.test(text[end]??''))end--;return text.slice(0,end);};

/** Called only for the admitted research_web adapter, never an arbitrary result carrying this marker. */
export function previewResearchReport(value:Record<string,unknown>,message:ChatMessage,maximumBytes:number){
 const report=object(value.result);
 if(value.outcome!=='succeeded'||typeof value.operationId!=='string'||report?.kind!=='derived_public_web_research'||report.status!=='completed'||typeof report.answer!=='string'||!Array.isArray(report.qualifications)||!Array.isArray(report.sources))return undefined;
 const fits=(candidate:unknown)=>Buffer.byteLength(JSON.stringify({...message,content:JSON.stringify(candidate)}))<=maximumBytes;
 const originalQualifications=report.qualifications;
 const qualifications:string[]=[];let qualificationCharacters=Math.min(4096,Math.max(0,Math.floor((maximumBytes-2048)/8)));
 for(const item of originalQualifications){if(typeof item!=='string')continue;const visible=prefix(item,qualificationCharacters);if(visible)qualifications.push(visible);qualificationCharacters-=visible.length;if(!qualificationCharacters)break;}
 const qualificationsTruncated=qualifications.length!==originalQualifications.length||qualifications.some((item,index)=>item!==originalQualifications[index]);
 const summary:Record<string,unknown>={kind:report.kind,status:report.status,evidenceType:'assistant-derived-report',publisherOriginal:false,answer:'',qualifications,
  qualificationsTruncated,qualificationsOmitted:Math.max(0,report.qualifications.length-qualifications.length),truncated:report.truncated===true,
  observationsOmitted:true,observationCount:Array.isArray(report.observations)?report.observations.length:0,
  sources:[],sourceCount:report.sources.length,sourcesOmitted:report.sources.length,
  answerTruncated:true,answerRange:{start:0,end:0,total:report.answer.length,offsetUnit:'utf16'}};
 for(const field of ['model','effort','serviceTier','receivedAt'])if(typeof report[field]==='string'&&String(report[field]).length<=256)summary[field]=report[field];
 const receipt={operationId:value.operationId,outcome:value.outcome,result:summary,resultOmitted:true,resultPreview:true,originalBytes:Buffer.byteLength(JSON.stringify(value)),
  retrieval:{tool:'read_task_history',operationId:value.operationId,offset:0},
  previewQualification:'This is a derived report, not original publisher text. Native activity metadata is retained in task history. If answerTruncated or qualificationsTruncated is true, read the retained operation JSON and continue using its returned nextOffset. The displayed answer range is not a history offset.'};
 if(!fits(receipt))return undefined;
 const setAnswer=(length:number)=>{const visible=prefix(report.answer as string,length);summary.answer=visible;summary.answerTruncated=visible.length!==(report.answer as string).length;summary.answerRange={start:0,end:visible.length,total:(report.answer as string).length,offsetUnit:'utf16'};};
 let low=0,high=report.answer.length;
 while(low<high){const middle=Math.ceil((low+high)/2);setAnswer(middle);if(fits(receipt))low=middle;else high=middle-1;}
 setAnswer(low);
 const sources=report.sources.map(object).filter((source):source is Record<string,unknown>=>Boolean(source)&&typeof source?.url==='string');
 const cited=sources.filter(source=>(report.answer as string).includes(String(source.url)));
 const others=sources.filter(source=>!cited.includes(source)),retained:Record<string,unknown>[]=[],seen=new Set<string>();summary.sources=retained;
 for(const source of [...cited,...others]){
  const url=source.url as string;if(url.length>2048||seen.has(url))continue;seen.add(url);
  const entry:Record<string,unknown>={url};if(typeof source.title==='string'){entry.title=prefix(source.title,256);if(entry.title!==source.title)entry.titleTruncated=true;}
  retained.push(entry);summary.sourcesOmitted=report.sources.length-retained.length;
  if(!fits(receipt)){retained.pop();summary.sourcesOmitted=report.sources.length-retained.length;}
 }
 return receipt;
}
