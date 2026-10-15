export type SkillPlugin = { name: string; version: string; license: string; cache: string; directory: string };
export type SkillRoot = { path: string; scope: 'project' | 'global' | 'configured' | 'ada' | 'plugin'; plugin?: SkillPlugin };
export type SkillError = { path: string; error: string };
export type SkillCompatibility = { status: 'instructions' | 'runtime-ready' | 'partial' | 'requires-runtime' | 'requires-connector'; requirements: string[]; note: string; adapter?: string };
type RuntimeAvailability = { available: boolean; capabilities?: { python: boolean; pdf: boolean; docx: boolean; xlsx: boolean; pptx: boolean; docxRendering: boolean; officeRendering: boolean } };

const runtime = (requirements: string[], note: string): SkillCompatibility => ({ status: 'requires-runtime', requirements, note });
export function skillCompatibility(name: string, plugin?: SkillPlugin, available?: RuntimeAvailability): SkillCompatibility {
  const adapters: Partial<Record<string, 'docx' | 'pdf' | 'xlsx' | 'pptx'>> = { 'ada-documents': 'docx', 'ada-pdf': 'pdf', 'ada-spreadsheets': 'xlsx', 'ada-presentations': 'pptx' };
  const format = adapters[name];
  if (format && available?.capabilities?.[format]) return { status: 'runtime-ready', requirements: [], note: 'Use load_workspace_dependencies for the installed open-source Python packages and document renderer.' };
  if (plugin?.name === 'computer-use') return runtime(['Codex node_repl', '@oai/sky', 'Computer Use lifecycle hooks'], 'This installed skill targets the Codex Computer Use runtime. Use an available Ada desktop adapter instead of inventing its runtime tools.');
  if (plugin?.name === 'visualize') return { ...runtime(['Codex inline visualization renderer'], 'The native response format needs its host renderer. Ada has a separate adapter using verified toolkit HTML views.'), adapter: 'ada-visualize' };
  if (plugin?.name === 'template-creator') return { ...runtime(['Codex template registry'], 'Ada templates are installed skills with source references and previews. Use the Ada adapter instead of the Codex registry.'), adapter: 'ada-templates' };
  if (plugin?.name === 'documents' || plugin?.name === 'pdf') return { ...runtime(['Codex artifact execution contract'], 'The original workflow targets Codex. Its Ada adapter uses open-source Python packages and LibreOffice through load_workspace_dependencies.'), adapter: plugin.name === 'documents' ? 'ada-documents' : 'ada-pdf' };
  if (plugin?.name === 'presentations' || plugin?.name === 'spreadsheets') {
    if (name.toLowerCase() === 'excel-live-control') return { status: 'requires-connector', requirements: ['ChatGPT Excel add-in', 'connected-document Excel tools', 'Computer Use runtime'], note: 'Reading the skill does not connect an Excel session or expose the add-in tools.' };
    return { ...runtime(['Codex artifact execution contract'], 'Use the Ada adapter and its open-source Python backend. Codex artifact-tool has an evaluation-only license and is not enabled for Ada production.'), adapter: plugin.name === 'presentations' ? 'ada-presentations' : 'ada-spreadsheets' };
  }
  if (name === 'imagegen') return runtime(['image_gen tool, or an explicitly selected OpenAI API workflow'], 'Ada does not inherit Codex image generation by discovering this instruction file.');
  if (/^(?:figma|notion|linear|sentry)(?:-|$)/i.test(name)) return { status: 'requires-connector', requirements: ['Matching service account and connector tools'], note: 'Discover the matching tools before using this workflow. Reading the instructions does not connect an account.' };
  if (name === 'skill-installer') return { status: 'instructions', requirements: ['Network access', 'GitHub skill installer helper'], note: 'For Ada-only installs, pass --dest with the Ada skills location from host diagnostics. The helper default targets Codex instead.' };
  return { status: 'instructions', requirements: [], note: 'Instructions are readable. Check the chosen workflow dependencies with Ada tools before executing scripts or connecting accounts.' };
}
