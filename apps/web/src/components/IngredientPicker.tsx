import type { Ingredient } from "@grocery-track/shared";
import { useEffect, useId, useRef, useState } from "react";
import { errorMessage } from "../api/client";
import { useIngredientSearch } from "../pantry/usePantry";

interface IngredientPickerProps {
  /** What the search box asks, also read out as its label. */
  prompt: string;
  /** Shown under the box until something is typed. */
  hint: string;
  onPick: (ingredient: Ingredient) => void;
}

/** A search box over the ingredient catalogue, with the matches listed to choose from. */
export function IngredientPicker({ prompt, hint, onPick }: IngredientPickerProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const inputId = useId();
  const [text, setText] = useState("");
  const search = useIngredientSearch(text);
  const results = search.data?.ingredients.slice(0, 6) ?? [];

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  return (
    <div className="picker">
      <label className="visually-hidden" htmlFor={inputId}>
        {prompt}
      </label>
      <input
        id={inputId}
        ref={inputRef}
        type="search"
        placeholder={prompt}
        autoComplete="off"
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        enterKeyHint="search"
        maxLength={80}
        value={text}
        onChange={(event) => setText(event.target.value)}
      />
      {search.isError ? (
        <p className="field-error" role="alert">
          {errorMessage(search.error)}
        </p>
      ) : text.trim() === "" ? (
        <p className="muted small">{hint}</p>
      ) : !search.data ? (
        <p className="muted small">Searching…</p>
      ) : results.length === 0 ? (
        <p className="muted small">No ingredient matches that. Try a plainer name.</p>
      ) : (
        <ul className="shelf picker-results">
          {results.map((result) => (
            <li key={result.id} className="shelf-row">
              <button type="button" className="shelf-name" onClick={() => onPick(result)}>
                <span className="shelf-name-text">
                  {result.name}
                  {result.matchedAlias && (
                    <span className="shelf-alias">also called {result.matchedAlias}</span>
                  )}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
