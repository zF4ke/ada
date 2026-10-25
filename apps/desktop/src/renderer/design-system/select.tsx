import { useId, useLayoutEffect, useRef, useState } from 'react';
import * as Select from '@radix-ui/react-select';
import { Icon, type IconName } from './components.tsx';

/** Radix owns focus, keyboard navigation and collision handling; Ada owns appearance. */
export function SelectField({ label, value, options, icon, disabled, hideLabel = false, onChange }: {
  label: string; value: string; options: { value: string; label: string; icon?: IconName }[]; icon?: IconName; disabled?: boolean;
  onChange(value: string): void;
  hideLabel?: boolean;
}) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null), [container, setContainer] = useState<HTMLElement>();
  useLayoutEffect(() => { setContainer(trigger.current?.closest('dialog') ?? undefined); }, []);
  return <div className="select-field"><label className={hideLabel ? 'sr-only' : undefined} htmlFor={id}>{label}</label>
    <Select.Root value={value} onValueChange={onChange} disabled={disabled}>
      <Select.Trigger ref={trigger} id={id} className="select-trigger">{icon && <Icon name={icon} className="select-leading-icon" />}<Select.Value /><Select.Icon asChild><Icon name="chevron" /></Select.Icon></Select.Trigger>
      <Select.Portal container={container}><Select.Content className="select-menu" position="popper" sideOffset={6} collisionPadding={12}
        onEscapeKeyDown={event => event.stopPropagation()}>
        <Select.ScrollUpButton className="select-scroll select-scroll-up"><Icon name="chevron" /></Select.ScrollUpButton>
        <Select.Viewport className="select-options">
          {options.map(option => <Select.Item key={option.value} value={option.value} className="select-option">
            {(option.icon ?? icon) && <Icon name={(option.icon ?? icon)!} className="select-option-icon" />}<Select.ItemText className="select-option-label">{option.label}</Select.ItemText><span className="select-option-check"><Select.ItemIndicator><Icon name="check" /></Select.ItemIndicator></span>
          </Select.Item>)}
        </Select.Viewport>
        <Select.ScrollDownButton className="select-scroll"><Icon name="chevron" /></Select.ScrollDownButton>
      </Select.Content></Select.Portal>
    </Select.Root>
  </div>;
}
