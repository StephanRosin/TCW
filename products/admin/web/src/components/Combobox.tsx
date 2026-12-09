/**
 * Text field with its own suggestion list (ARIA combobox): arrows move through the list (wrapping), Enter takes
 * the active option, Escape closes. The caller owns the text, the options and whether the list may open; the ids
 * are `<id>-person`, `<id>-list` and `<id>-opt-<n>`.
 */
import { useEffect, useState, type JSX, type Key, type KeyboardEvent, type ReactNode, type RefObject } from "react";

export function Combobox<T>({
  id, value, onType, options, optionKey, renderOption, optionClass, onChoose, shown, setOpen, empty, listLabel,
  inputRef, describedBy, invalid, required, placeholder,
}: Readonly<{
  id: string;
  value: string;
  onType: (text: string) => void;
  options: T[];
  optionKey: (option: T) => Key;
  renderOption: (option: T, index: number) => ReactNode;
  optionClass?: (option: T) => string | undefined;
  onChoose: (option: T) => void;
  /** The list is visible: the caller's open state plus whatever else it needs (enough text typed, nothing chosen). */
  shown: boolean;
  setOpen: (open: boolean) => void;
  /** Shown as a disabled option when there are no options. */
  empty?: ReactNode;
  listLabel: string;
  inputRef?: RefObject<HTMLInputElement | null>;
  describedBy?: string;
  invalid?: boolean;
  required?: boolean;
  placeholder?: string;
}>): JSX.Element {
  const [active, setActive] = useState(-1);
  const optionId = (i: number): string => `${id}-opt-${i}`;
  useEffect(() => { if (active >= 0) document.getElementById(`${id}-opt-${active}`)?.scrollIntoView({ block: "nearest" }); }, [id, active]);

  const choose = (option: T): void => { onChoose(option); setOpen(false); setActive(-1); };
  const onKey = (e: KeyboardEvent<HTMLInputElement>): void => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      setOpen(true);
      const step = e.key === "ArrowDown" ? 1 : -1;
      // Wraps both ways; from "nothing active" ArrowUp lands on the last option.
      if (options.length > 0) setActive((a) => (Math.max(a, step > 0 ? -1 : 0) + step + options.length) % options.length);
    } else if (e.key === "Enter" && shown && active >= 0 && options[active]) {
      e.preventDefault();
      choose(options[active]);
    } else if (e.key === "Escape") {
      setOpen(false);
      setActive(-1);
    }
  };

  return (
    <div className="combo__field">
      <input ref={inputRef} id={`${id}-person`} type="text" role="combobox" aria-invalid={invalid || undefined} autoComplete="off" required={required} placeholder={placeholder}
        aria-autocomplete="list" aria-expanded={shown} aria-controls={`${id}-list`} aria-describedby={describedBy}
        aria-activedescendant={shown && active >= 0 ? optionId(active) : undefined}
        value={value} onKeyDown={onKey} onBlur={() => setOpen(false)}
        onChange={(e) => { onType(e.target.value); setOpen(true); setActive(-1); }} />
      <ul id={`${id}-list`} role="listbox" aria-label={listLabel} className="combo__list" hidden={!shown}
        onMouseDown={(e) => e.preventDefault()}>
        {options.map((o, i) => (
          // Choosing happens on mousedown, before the input's blur closes the list.
          <li key={optionKey(o)} id={optionId(i)} role="option" aria-selected={i === active}
            className={optionClass?.(o)} onMouseDown={(e) => { e.preventDefault(); choose(o); }}>
            {renderOption(o, i)}
          </li>
        ))}
        {options.length === 0 && empty !== undefined && <li role="option" aria-disabled="true" aria-selected="false" className="hint">{empty}</li>}
      </ul>
    </div>
  );
}
