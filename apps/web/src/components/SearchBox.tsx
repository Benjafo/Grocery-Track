import type { InputHTMLAttributes, Ref } from "react";

interface SearchBoxProps extends Omit<
  InputHTMLAttributes<HTMLInputElement>,
  "type" | "value" | "onChange"
> {
  value: string;
  /** Called with the text as it is typed, and with "" when the box is cleared. */
  onChange: (value: string) => void;
  ref?: Ref<HTMLInputElement>;
}

/**
 * A box for finding something by typing, with a control that empties it in one
 * tap: holding backspace on a phone is slow. Every search box in the app is this
 * one, so the control is in the same place on each.
 */
export function SearchBox({ value, onChange, ref, ...input }: SearchBoxProps) {
  return (
    <div className="search-box">
      <input
        {...input}
        ref={ref}
        type="search"
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
      {value !== "" && (
        <button
          type="button"
          className="search-clear"
          aria-label="Clear"
          // The cursor, and with it the phone's keyboard, stays in the box.
          onMouseDown={(event) => event.preventDefault()}
          onClick={(event) => {
            onChange("");
            event.currentTarget.parentElement?.querySelector("input")?.focus();
          }}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M6 6l12 12M18 6L6 18" />
          </svg>
        </button>
      )}
    </div>
  );
}
