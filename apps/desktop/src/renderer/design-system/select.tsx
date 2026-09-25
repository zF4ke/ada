import { useId } from 'react';
import * as Select from '@radix-ui/react-select';
import { Icon } from './components.tsx';

/** Radix owns focus, keyboard navigation and collision handling; Ada owns appearance. */
export function SelectField({ label, value, options, disabled, onChange }: {
  label: string; value: string; options: { value: string; label: string }[]; disabled?: boolean;
  onChange(value: string): void;
}) {
  const id = useId();
  return <div className="select-field"><label htmlFor={id}>{label}</label>
    <Select.Root value={value} onValueChange={onChange} disabled={disabled}>
      <Select.Trigger id={id} className="select-trigger"><Select.Value /><Select.Icon asChild><Icon name="chevron" /></Select.Icon></Select.Trigger>
      <Select.Portal><Select.Content className="select-menu" position="popper" sideOffset={6} collisionPadding={12}
        onEscapeKeyDown={event => event.stopPropagation()}>
        <Select.ScrollUpButton className="select-scroll select-scroll-up"><Icon name="chevron" /></Select.ScrollUpButton>
        <Select.Viewport className="select-options">
          {options.map(option => <Select.Item key={option.value} value={option.value} className="select-option">
            <Select.ItemText>{option.label}</Select.ItemText><Select.ItemIndicator><Icon name="check" /></Select.ItemIndicator>
          </Select.Item>)}
        </Select.Viewport>
        <Select.ScrollDownButton className="select-scroll"><Icon name="chevron" /></Select.ScrollDownButton>
      </Select.Content></Select.Portal>
    </Select.Root>
  </div>;
}
