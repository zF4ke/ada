import type { ToolSchema } from '../models/request.ts';
const text = { type: 'string', minLength: 1, maxLength: 4000 };
const release = { type: ['object', 'null'], properties: { id: { type: 'string', pattern: '^[a-f0-9-]{36}$' }, hash: { type: 'string', pattern: '^[a-f0-9]{64}$' } }, required: ['id', 'hash'], additionalProperties: false };
const tool = (name: string, description: string, properties: Record<string, unknown>): ToolSchema => ({ type: 'function', function: {
  name, description, parameters: { type: 'object', properties, required: Object.keys(properties), additionalProperties: false },
} });
export const selfChangeTools = [
  tool('self_change_contract', 'Read the development and evaluation contract and source checkout location before changing Ada itself, including desktop UI, chat colors, prompts, or tools. An empty task workspace is normal. Run alone.', {}),
  tool('prepare_self_change', 'Retain a proposed benefit and fixed evaluation criteria, then create separate baseline and candidate Git worktrees from the running version\'s source commit. The development branch can differ. Requires a clean source checkout containing that commit and an observed evaluator file hash. Does not activate the candidate. Run alone.', {
    repository: text, benefit: text, affectedBehavior: { type: 'array', minItems: 1, items: text }, uncertainty: text,
    evaluator: { type: 'object', properties: { path: text, hash: { type: 'string', pattern: '^[a-f0-9]{64}$' } }, required: ['path', 'hash'], additionalProperties: false },
    criteria: { type: 'array', minItems: 1, items: { type: 'object', properties: { id: { type: 'string', pattern: '^[a-z][a-z0-9-]{0,63}$' }, description: text, required: { type: 'boolean' } }, required: ['id', 'description', 'required'], additionalProperties: false } },
  }),
  tool('evaluate_self_change', 'Run the saved evaluator against the original baseline or current candidate. Retains source fingerprints, every criterion result and observed artifacts. No runtime activation. Run alone.', { id: text, side: { enum: ['baseline', 'candidate'] } }),
  tool('inspect_self_change', 'Read a proposed change and all retained evaluations, including failed runs and criterion-by-criterion comparisons. Run alone.', { id: text }),
  tool('rebase_self_change', 'Carry this task\'s evaluated candidate edits onto the currently running source in a new proposal and worktree. Retains the old candidate and evaluator. Resolve returned conflicts, then evaluate both new baseline and candidate and rebuild before staging. Use when another update changed the base; continue the task without asking the owner to retry. Run alone.', { id: text }),
  tool('stage_self_change', 'Verify that the current candidate still matches its passing evaluation and packaged build, then retain an immutable runtime release. packagePath is the packaged resources/server folder relative to the candidate worktree. Does not activate it. Run alone.', { id: text, packagePath: text }),
  tool('stage_engine_change', 'Stage an evaluated complete Windows package including Node, Electron and launchers. packagePath is the portable package root relative to the candidate. Checks exact files and both executable identities using disposable storage. Does not deploy. Run alone.', { id: text, packagePath: text }),
  tool('request_engine_change', 'Request adoption of a staged complete executable package or restoration of the previous package. Use runtime_state.engines identities. The coordinator reaches a saved boundary before a separate handoff process replaces it. Current data is preserved; schema changes are rejected. The desktop saves its draft and follows the selection, with startup fallback. A request is not proof of deployment. Run alone, then inspect runtime_state.', { target: release, expected: release, mode: { enum: ['adopt', 'restore'] }, reason: text }),
  tool('runtime_state', 'Read the active and previous runtime identities plus requested switches and their observed results. A staged release or accepted request is not a deployment. Run alone.', {}),
  tool('request_runtime_change', 'Request provisional adoption of a staged server runtime, or restoration of the previous runtime. The host waits for admitted work to reach a saved boundary and retains current data and owner controls. Use identities from stage_self_change and runtime_state. Null refers to the installed runtime. Compatible packaged desktop code follows the selection after saving the draft and restarting; inspect runtime_state.desktop for its actual result. Run alone, then inspect runtime_state for the actual result.', { target: release, expected: release, mode: { enum: ['adopt', 'restore'] }, reason: text }),
  tool('reassess_self_change', 'Save revised criteria and run a new evaluator over the exact artifacts retained by earlier evaluations. Keeps the old judgments and criteria. Cannot qualify different source code or activate a runtime. Run alone.', {
    id: text, reason: text, evaluations: { type: 'array', minItems: 1, items: text },
    evaluator: { type: 'object', properties: { path: text, hash: { type: 'string', pattern: '^[a-f0-9]{64}$' } }, required: ['path', 'hash'], additionalProperties: false },
    criteria: { type: 'array', minItems: 1, items: { type: 'object', properties: { id: { type: 'string', pattern: '^[a-z][a-z0-9-]{0,63}$' }, description: text, required: { type: 'boolean' } }, required: ['id', 'description', 'required'], additionalProperties: false } },
  }),
];
export const selfChangeToolNames = new Set(selfChangeTools.map(tool => tool.function.name));
