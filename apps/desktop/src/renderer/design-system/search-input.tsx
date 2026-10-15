import { useRef, type InputHTMLAttributes } from 'react';
import { IconButton } from './components.tsx';

type SearchInputProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'value' | 'onChange'> & {
  value: string;
  onValueChange(value: string): void;
};

export function SearchInput({ value, onValueChange, ...props }: SearchInputProps) {
  const input = useRef<HTMLInputElement>(null);
  return <div className="search-input"><input {...props} ref={input} type="search" value={value} onChange={event => onValueChange(event.target.value)} />
    {value && <IconButton icon="close" label="Clear search" disabled={props.disabled || props.readOnly} onClick={() => { onValueChange(''); input.current?.focus(); }} />}
  </div>;
}
