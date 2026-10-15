import { useId, useState } from 'react';
import { SelectField } from './design-system/select.tsx';
import { Icon, InlineNotice } from './design-system/components.tsx';
import { fieldLabel } from './toolkit-data.tsx';

function Input({ name, schema, required, value, change }: { name: string; schema: Record<string, unknown>; required: boolean; value: unknown; change(value: unknown): void }) {
  const id = useId(), label = typeof schema.title === 'string' ? schema.title : fieldLabel(name);
  if (Array.isArray(schema.enum) && schema.enum.length && schema.enum.every(item => typeof item === 'string' && item)) return <SelectField label={label} value={typeof value === 'string' ? value : ''} options={schema.enum.map(item => ({ value: item, label: item }))} onChange={change} />;
  if (schema.type === 'boolean') return <label className="toolkit-checkbox"><input type="checkbox" role="switch" className="ui-switch" checked={value === true} onChange={event => change(event.target.checked)} />{label}</label>;
  if (['string', 'integer', 'number'].includes(schema.type as string)) return <label className="toolkit-field" htmlFor={id}><span>{label}</span><input id={id} required={required} type={schema.type === 'string' ? 'text' : 'number'} step={schema.type === 'integer' ? 1 : 'any'} min={typeof schema.minimum === 'number' ? schema.minimum : undefined} max={typeof schema.maximum === 'number' ? schema.maximum : undefined} value={typeof value === 'string' || typeof value === 'number' ? value : ''}
    onChange={event => change(schema.type === 'string' ? event.target.value : event.target.value === '' ? undefined : Number(event.target.value))} /></label>;
  return <label className="toolkit-field" htmlFor={id}><span>{label}</span><textarea id={id} required={required} aria-description="JSON value" placeholder={schema.type === 'array' ? '[]' : '{}'} value={typeof value === 'string' ? value : ''} onChange={event => change(event.target.value)} /></label>;
}

export function ToolkitForm({ schema, label, busy, run }: { schema: Record<string, unknown>; label: string; busy: boolean; run(input: unknown): Promise<void> }) {
  const [values, setValues] = useState<Record<string, unknown>>({}), [error, setError] = useState<string>();
  const object = schema.type === 'object' && schema.properties && typeof schema.properties === 'object';
  const properties = object ? Object.entries(schema.properties as Record<string, unknown>).map(([key, definition]) => [key, definition && typeof definition === 'object' && !Array.isArray(definition) ? definition as Record<string, unknown> : {}] as const) : [['value', schema] as const];
  async function submit() {
    try {
      const entries = properties.map(([key, definition]) => {
        let value = values[key];
        if (definition.type === 'boolean') value ??= false;
        if (definition.type === 'null') value = null;
        if (!['string', 'integer', 'number', 'boolean'].includes(definition.type as string) && !(Array.isArray(definition.enum) && definition.enum.every(item => typeof item === 'string')) && typeof value === 'string') value = JSON.parse(value);
        return [key, value] as const;
      }).filter(([, value]) => value !== undefined);
      const input = object ? Object.fromEntries(entries) : entries[0]?.[1];
      // The server validates the complete schema before executing the action.
      // Dynamic schema compilers cannot run under the renderer's content security policy.
      setError(undefined); await run(input);
    } catch { setError('Could not submit this action. Check the input and try again.'); }
  }
  return <form className="toolkit-form" onSubmit={event => { event.preventDefault(); void submit(); }}><fieldset disabled={busy}>
    {properties.map(([key, definition]) => <Input key={key} name={key} schema={definition} required={!object || Array.isArray(schema.required) && schema.required.includes(key)} value={values[key]} change={value => setValues(current => ({ ...current, [key]: value }))} />)}
    {error && <InlineNotice tone="danger">{error}</InlineNotice>}
    <button className="toolkit-run" type="submit"><Icon name={busy ? 'clock' : 'play'} />{busy ? 'Working…' : label}</button>
  </fieldset></form>;
}
