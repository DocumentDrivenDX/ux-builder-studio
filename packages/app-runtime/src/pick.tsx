/* One choice from a list: a dropdown for a short list, and a field to type into
   for a long one (more than LONG_LIST options), where typing narrows the list.
   umf.ux says what is chosen (a select control); the length of the list decides how. */
import { Combobox, Select } from "@ux-builder/ui";
import type { Option } from "./runtime";

/** Past this many options, people type to find one instead of scrolling. */
export const LONG_LIST = 12;

export interface PickOneProps {
  label: string;
  options: Option[];
  value: string | undefined | null;
  onChange(value: string): void;
  placeholder?: string;
  hint?: string;
  error?: string | null;
  id?: string;
  name?: string;
  onBlur?: () => void;
}

export function PickOne({ label, options, value, onChange, placeholder, hint, error, id, name, onBlur }: PickOneProps) {
  if (options.length > LONG_LIST) {
    return (
      <Combobox label={label} hint={hint} error={error ?? undefined} id={id} options={options} value={value ?? ""}
        placeholder={`Type to find ${label.replace(/ \(optional\)$/, "").toLowerCase()}`} onChange={(v: string | null) => onChange(v ?? "")} />
    );
  }
  return (
    <Select label={label} hint={hint} error={error ?? undefined} id={id} name={name} onBlur={onBlur} options={options} value={value ?? ""} placeholder={placeholder}
      onChange={(e: { target: { value: string } }) => onChange(e.target.value)} />
  );
}
