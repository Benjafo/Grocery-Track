import {
  adjustStep,
  formatQuantity,
  type Ingredient,
  type PantryItem,
} from "@grocery-track/shared";
import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { errorMessage } from "../api/client";
import { AmountTag } from "../components/AmountTag";
import { AppShell } from "../components/AppShell";
import { SearchBox } from "../components/SearchBox";
import { AmountPanel } from "../pantry/AmountPanel";
import { groupBySection } from "../pantry/pantryView";
import { useIngredientSearch, usePantry, useStepAmount } from "../pantry/usePantry";

/** News of the last change is shown this long, then goes. */
const CONFIRMATION_SHOWN_MS = 10_000;

interface OpenPanel {
  ingredient: Ingredient;
  startIn: "add" | "set";
}

export function Pantry() {
  const pantry = usePantry();
  const step = useStepAmount();
  const searchRef = useRef<HTMLInputElement>(null);

  const [query, setQuery] = useState("");
  const [panel, setPanel] = useState<OpenPanel | null>(null);
  // An object, so that the same words said twice start the ten seconds again.
  const [confirmation, setConfirmation] = useState<{ text: string } | null>(null);

  const items = pantry.data?.items ?? [];
  const byIngredient = new Map(items.map((item) => [item.ingredient.id, item]));
  const searching = query.trim() !== "";

  function closePanel(message: string | null) {
    // The panel is taken away at once, not on the next render: while it is open
    // the browser will not move focus to anything behind it.
    flushSync(() => {
      setPanel(null);
      if (message) {
        setConfirmation({ text: message });
        setQuery("");
      }
    });
    // After a change, the search box is ready for the next ingredient without
    // another tap. Focus goes there in the same step as it leaves the amount box:
    // a phone keeps its keyboard up when focus moves from one box to another, and
    // does not bring it back for a box focused a moment later with no tap.
    if (message) searchRef.current?.focus();
  }

  useEffect(() => {
    if (!confirmation) return;
    const timer = setTimeout(() => setConfirmation(null), CONFIRMATION_SHOWN_MS);
    return () => clearTimeout(timer);
  }, [confirmation]);

  return (
    <AppShell>
      <header className="masthead">
        <h1>Pantry</h1>
        {pantry.data && (
          <p className="masthead-count">
            {items.length} {items.length === 1 ? "item" : "items"}
          </p>
        )}
      </header>

      <div className="finder">
        <label className="visually-hidden" htmlFor="pantry-search">
          Add or find an ingredient
        </label>
        <SearchBox
          id="pantry-search"
          ref={searchRef}
          placeholder="Add or find an ingredient"
          autoComplete="off"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="search"
          value={query}
          onChange={(text) => {
            setQuery(text);
            setConfirmation(null);
          }}
        />
      </div>

      <p className="confirmation" role="status">
        {confirmation?.text}
      </p>

      {step.isError && (
        <p className="status status-unreachable" role="alert">
          That change was not saved. {errorMessage(step.error)}
        </p>
      )}

      {searching ? (
        <SearchResults
          query={query}
          inPantry={byIngredient}
          onPick={(ingredient) => setPanel({ ingredient, startIn: "add" })}
        />
      ) : pantry.isPending ? (
        <p className="muted">Loading your pantry…</p>
      ) : pantry.isError ? (
        <p className="status status-unreachable" role="alert">
          {errorMessage(pantry.error)}
        </p>
      ) : items.length === 0 ? (
        <div className="empty">
          <p className="empty-title">Nothing here yet</p>
          <p>
            Search for something you have, like eggs or olive oil, and say roughly how much. It does
            not need to be exact.
          </p>
        </div>
      ) : (
        groupBySection(items).map((section) => (
          <section key={section.id} className="aisle" data-section={section.id}>
            <h2 className="aisle-sign">
              {section.name}
              <span className="aisle-count">{section.items.length}</span>
            </h2>
            <ul className="shelf">
              {section.items.map((item) => (
                <PantryRow
                  key={item.ingredient.id}
                  item={item}
                  onOpen={() => setPanel({ ingredient: item.ingredient, startIn: "set" })}
                  onStep={(direction) =>
                    step.mutate({ item, by: direction * adjustStep(item.unit) })
                  }
                />
              ))}
            </ul>
          </section>
        ))
      )}

      {panel && (
        <AmountPanel
          // A fresh panel for each ingredient, so nothing typed carries over.
          key={panel.ingredient.id}
          ingredient={panel.ingredient}
          existing={byIngredient.get(panel.ingredient.id) ?? null}
          startIn={panel.startIn}
          onClose={closePanel}
        />
      )}
    </AppShell>
  );
}

/** The amount, shown the way a shelf-edge label shows a price. */
function ShelfTag({ item }: { item: PantryItem }) {
  if (item.amount === 0) {
    return <span className="tag tag-out">Out</span>;
  }
  return (
    <AmountTag amount={item.amount} unit={item.unit} countLabel={item.ingredient.countLabel} />
  );
}

function PantryRow({
  item,
  onOpen,
  onStep,
}: {
  item: PantryItem;
  onOpen: () => void;
  onStep: (direction: 1 | -1) => void;
}) {
  const { name, countLabel } = item.ingredient;
  const amount = formatQuantity(item, countLabel);
  const stepText = formatQuantity({ amount: adjustStep(item.unit), unit: item.unit }, countLabel);

  return (
    <li className={item.amount === 0 ? "shelf-row shelf-row-out" : "shelf-row"}>
      <button
        type="button"
        className="shelf-name"
        onClick={onOpen}
        aria-label={`${name}, ${item.amount === 0 ? "out" : amount}. Change`}
      >
        <span className="shelf-name-text">{name}</span>
        <ShelfTag item={item} />
      </button>
      <div className="stepper">
        <button
          type="button"
          onClick={() => onStep(-1)}
          disabled={item.amount === 0}
          aria-label={`${stepText} less ${name}`}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M5 12h14" />
          </svg>
        </button>
        <button type="button" onClick={() => onStep(1)} aria-label={`${stepText} more ${name}`}>
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M12 5v14M5 12h14" />
          </svg>
        </button>
      </div>
    </li>
  );
}

function SearchResults({
  query,
  inPantry,
  onPick,
}: {
  query: string;
  inPantry: Map<string, PantryItem>;
  onPick: (ingredient: Ingredient) => void;
}) {
  const search = useIngredientSearch(query);

  if (search.isError) {
    return (
      <p className="status status-unreachable" role="alert">
        {errorMessage(search.error)}
      </p>
    );
  }
  if (!search.data) return <p className="muted">Searching…</p>;

  const results = search.data.ingredients;
  if (results.length === 0) {
    return (
      <div className="empty">
        <p className="empty-title">No ingredient matches “{query.trim()}”</p>
        <p>Check the spelling, or try a plainer name: “cheddar” instead of a brand.</p>
      </div>
    );
  }

  return (
    <ul className="shelf results">
      {results.map((result) => {
        const have = inPantry.get(result.id);
        return (
          <li key={result.id} className="shelf-row">
            <button type="button" className="shelf-name" onClick={() => onPick(result)}>
              <span className="shelf-name-text">
                {result.name}
                {result.matchedAlias && (
                  <span className="shelf-alias">also called {result.matchedAlias}</span>
                )}
              </span>
              {have ? <ShelfTag item={have} /> : <span className="add-mark">Add</span>}
            </button>
          </li>
        );
      })}
    </ul>
  );
}
