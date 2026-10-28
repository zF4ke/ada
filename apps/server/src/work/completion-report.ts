import type {WorkAttempt} from '../../../../packages/protocol/src/work.ts';

/** Resolve only owned, completed research observations; leave the admitted proposal unchanged. */
export function completionExecutionArguments(taskId:string,args:Record<string,unknown>,history:WorkAttempt[]):Record<string,unknown>{
 if(typeof args.summary==='string')return args;
 const reference=args.summary;
 if(!reference||typeof reference!=='object'||Array.isArray(reference)||Object.keys(reference).length!==1||!('researchOperationId' in reference)||
  typeof reference.researchOperationId!=='string'||!/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(reference.researchOperationId))throw new Error('Use a text summary or an explicit researchOperationId reference.');
 if(args.outcome!=='completed'||!Array.isArray(args.evidence)||!args.evidence.includes(reference.researchOperationId))throw new Error('A research report reference requires completed outcome and its operation ID in evidence.');
 const attempt=history.find(item=>item.taskId===taskId&&item.operationId===reference.researchOperationId&&item.adapter==='research_web'&&item.outcome==='succeeded'&&item.released);
 const report=attempt?.result;
 if(!report||typeof report!=='object'||Array.isArray(report)||!('kind' in report)||report.kind!=='derived_public_web_research'||!('status' in report)||report.status!=='completed'||
  !('truncated' in report)||report.truncated!==false||!('answer' in report)||typeof report.answer!=='string'||!report.answer.trim())throw new Error('Choose a complete, untruncated and released research report from this task.');
 return{...args,summary:report.answer};
}
