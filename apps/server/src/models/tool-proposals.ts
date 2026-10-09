import Ajv from 'ajv';
import { ModelError, ToolProposalError, object } from './json.ts';
import type { ToolSchema } from './request.ts';
import { toolSchemaIssues } from './tool-schema-issues.ts';
import { reportedToolNameIssues } from './rejected-tool-continuation.ts';

export type StreamedToolCall = { id: string; name: string; arguments: string };
export type ValidatedToolProposal = { id: string; name: string; arguments: Record<string, unknown> };

export function compileToolValidators(tools: ToolSchema[]) {
  return new Map(tools.map(tool => [tool.function.name, new Ajv({ allErrors: true, strict: false }).compile(tool.function.parameters)]));
}

export function validateToolProposals(calls: StreamedToolCall[], finish: string, refusal: string, validators: ReturnType<typeof compileToolValidators>): ValidatedToolProposal[] {
  const tools: ValidatedToolProposal[] = [];
  if (!refusal && finish === 'tool_calls') {
    if (!calls.length) throw new ModelError('invalid_tool', 'The provider ended without its proposed tools.');
    const identities = new Set<string>();
    for (const call of calls) {
      const tool = /^[a-zA-Z0-9_-]{1,64}$/.test(call.name) ? call.name : '(invalid name)';
      if (!call.id || identities.has(call.id)) throw new ToolProposalError({ kind: 'identity', tool, issues: [] });
      identities.add(call.id);
      let args: Record<string, unknown>;
      try { args = object(JSON.parse(call.arguments)); } catch { throw new ToolProposalError({ kind: 'json', tool, issues: [] }); }
      const validate = validators.get(call.name);
      if (!validate) throw new ToolProposalError({ kind: 'unknown_tool', tool, issues: reportedToolNameIssues(call.name) });
      if (!validate(args)) throw new ToolProposalError({ kind: 'schema', tool,
        issues: toolSchemaIssues(validate.errors, validate.schema, args) });
      tools.push({ id: call.id, name: call.name, arguments: args });
    }
  } else if (!refusal && finish === 'stop' && calls.length) throw new ModelError('invalid_tool', 'Tools arrived without a tool-call termination.');
  return tools;
}
