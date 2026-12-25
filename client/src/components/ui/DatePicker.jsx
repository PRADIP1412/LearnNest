import { Calendar } from 'lucide-react';
import { Input } from './Input.jsx';

export function DatePicker({
  label,
  hint,
  error,
  value,
  onChange,
  min,
  max,
  required,
  disabled,
  className,
  ...props
}) {
  return (
    <Input
      type="date"
      label={label}
      hint={hint}
      error={error}
      value={value}
      onChange={onChange}
      min={min}
      max={max}
      required={required}
      disabled={disabled}
      leftIcon={Calendar}
      className={className}
      {...props}
    />
  );
}
