import {
  formatAmount,
  PERIOD_MAX_EXTRAS,
  PERIOD_MAX_RECIPES,
  type Period,
  type PeriodExtra,
  type PeriodRecipe,
} from "@grocery-track/shared";
import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { ApiError, errorMessage } from "../api/client";
import { AmountTag } from "../components/AmountTag";
import { AppShell } from "../components/AppShell";
import { ExtraPanel } from "../periods/ExtraPanel";
import { PeriodForm } from "../periods/PeriodForm";
import {
  dayRangeText,
  extraName,
  extraQuantity,
  servingsText,
  steppedServings,
} from "../periods/periodView";
import { RecipePickerPanel } from "../periods/RecipePickerPanel";
import { ServingsPanel } from "../periods/ServingsPanel";
import { SHOP_BUTTON } from "../shopping/shoppingView";
import { useDeletePeriod, usePeriod, useStepServings } from "../periods/usePeriods";

/** One shopping period: the recipes planned for it and the extras wanted. */
export function PeriodDetail({ editing = false }: { editing?: boolean }) {
  const { id = "" } = useParams();
  const period = usePeriod(id);

  return (
    <AppShell>
      {period.isPending ? (
        <p className="muted">Loading the period…</p>
      ) : period.isError ? (
        <>
          <p className="status status-unreachable" role="alert">
            {period.error instanceof ApiError && period.error.status === 404
              ? "That shopping period does not exist. It may have been deleted."
              : errorMessage(period.error)}
          </p>
          <Link className="button button-secondary" to="/periods">
            Back to shopping
          </Link>
        </>
      ) : editing ? (
        <PeriodForm key={period.data.id} period={period.data} />
      ) : (
        <PeriodPlan period={period.data} />
      )}
    </AppShell>
  );
}

type OpenPanel =
  | { kind: "recipes" }
  | { kind: "servings"; recipeId: string }
  | { kind: "extra"; extraId: string | null };

function PeriodPlan({ period }: { period: Period }) {
  const navigate = useNavigate();
  const step = useStepServings(period.id);
  const remove = useDeletePeriod();

  const [panel, setPanel] = useState<OpenPanel | null>(null);
  const [confirmation, setConfirmation] = useState<string | null>(null);
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  const servingsFor =
    panel?.kind === "servings"
      ? period.recipes.find((recipe) => recipe.recipeId === panel.recipeId)
      : undefined;
  const openExtra =
    panel?.kind === "extra" && panel.extraId !== null
      ? period.extras.find((extra) => extra.id === panel.extraId)
      : undefined;
  const nothingPlanned = period.recipes.length === 0 && period.extras.length === 0;

  function closePanel(message: string | null) {
    setPanel(null);
    if (message) setConfirmation(message);
  }

  return (
    <>
      <div className="topbar">
        <Link className="back-link" to="/periods">
          Shopping
        </Link>
        <Link className="button button-secondary button-small" to={`/periods/${period.id}/edit`}>
          Edit
        </Link>
      </div>
      <h1>{period.name}</h1>
      <p className="muted">{dayRangeText(period.startsOn, period.endsOn)}</p>

      {nothingPlanned ? (
        <p className="plan-hint">
          Add the recipes you will cook and anything else you need. The app then sets it all against
          your pantry and says what to buy.
        </p>
      ) : (
        <Link className="button button-wide" to={`/periods/${period.id}/needs`}>
          See what to buy
        </Link>
      )}
      <Link
        className="button button-secondary button-wide shelf-action"
        to={`/periods/${period.id}/shop`}
      >
        {SHOP_BUTTON[period.status]}
      </Link>

      <p className="confirmation" role="status">
        {confirmation}
      </p>
      {step.isError && (
        <p className="status status-unreachable" role="alert">
          That change was not saved. {errorMessage(step.error)}
        </p>
      )}

      <section className="aisle">
        <h2 className="aisle-sign">
          Recipes
          <span className="aisle-count">{period.recipes.length}</span>
        </h2>
        {period.recipes.length > 0 && (
          <ul className="shelf">
            {period.recipes.map((recipe) => (
              <RecipeRow
                key={recipe.recipeId}
                recipe={recipe}
                onOpen={() => setPanel({ kind: "servings", recipeId: recipe.recipeId })}
                onStep={(servings) => {
                  setConfirmation(null);
                  step.mutate({ recipeId: recipe.recipeId, servings });
                }}
              />
            ))}
          </ul>
        )}
        <button
          type="button"
          className="button button-secondary button-wide shelf-action"
          onClick={() => setPanel({ kind: "recipes" })}
          disabled={period.recipes.length >= PERIOD_MAX_RECIPES}
        >
          Add recipes
        </button>
      </section>

      <section className="aisle">
        <h2 className="aisle-sign">
          Extras
          <span className="aisle-count">{period.extras.length}</span>
        </h2>
        {period.extras.length > 0 && (
          <ul className="shelf">
            {period.extras.map((extra) => (
              <ExtraRow
                key={extra.id}
                extra={extra}
                onOpen={() => setPanel({ kind: "extra", extraId: extra.id })}
              />
            ))}
          </ul>
        )}
        <button
          type="button"
          className="button button-secondary button-wide shelf-action"
          onClick={() => setPanel({ kind: "extra", extraId: null })}
          disabled={period.extras.length >= PERIOD_MAX_EXTRAS}
        >
          Add an extra
        </button>
      </section>

      <div className="danger-zone">
        {remove.isError && (
          <p className="status status-unreachable" role="alert">
            {errorMessage(remove.error)}
          </p>
        )}
        {confirmingDelete ? (
          <>
            <p>
              Delete “{period.name}”? Its plan is deleted with it. Your recipes and pantry are not
              touched.
            </p>
            <div className="choice-row">
              <button
                type="button"
                className="button button-danger"
                disabled={remove.isPending}
                onClick={() =>
                  remove.mutate(period.id, {
                    onSuccess: () => navigate("/periods", { replace: true }),
                  })
                }
              >
                Delete period
              </button>
              <button
                type="button"
                className="button button-secondary"
                disabled={remove.isPending}
                onClick={() => setConfirmingDelete(false)}
              >
                Keep it
              </button>
            </div>
          </>
        ) : (
          <button
            type="button"
            className="link-button link-button-danger"
            onClick={() => setConfirmingDelete(true)}
          >
            Delete this period
          </button>
        )}
      </div>

      {panel?.kind === "recipes" && (
        <RecipePickerPanel period={period} onClose={() => setPanel(null)} />
      )}
      {servingsFor && (
        <ServingsPanel
          // A fresh panel for each recipe, so nothing typed carries over.
          key={servingsFor.recipeId}
          periodId={period.id}
          recipe={servingsFor}
          onClose={closePanel}
        />
      )}
      {panel?.kind === "extra" && (panel.extraId === null || openExtra) && (
        <ExtraPanel
          key={panel.extraId ?? "new"}
          periodId={period.id}
          extra={openExtra ?? null}
          onClose={closePanel}
        />
      )}
    </>
  );
}

function RecipeRow({
  recipe,
  onOpen,
  onStep,
}: {
  recipe: PeriodRecipe;
  onOpen: () => void;
  onStep: (servings: number) => void;
}) {
  const said = servingsText(recipe);
  const fewer = steppedServings(recipe, -1);
  const more = steppedServings(recipe, 1);

  return (
    <li className="shelf-row">
      <button
        type="button"
        className="shelf-name"
        onClick={onOpen}
        aria-label={`${recipe.title}. ${said}. Change`}
      >
        <span className="shelf-name-text">
          {recipe.title}
          <span className="shelf-alias">{said}</span>
        </span>
        {recipe.cookedAt !== null ? (
          <span className="mark-ok">Cooked</span>
        ) : (
          recipe.unmatchedCount > 0 && (
            <span className="flag">{recipe.unmatchedCount} to fill in</span>
          )
        )}
      </button>
      {recipe.recipeServings !== null && recipe.cookedAt === null && (
        <div className="stepper">
          <button
            type="button"
            onClick={() => fewer !== null && onStep(fewer)}
            disabled={fewer === null}
            aria-label={
              fewer === null ? "Fewer servings" : `${recipe.title} for ${formatAmount(fewer)}`
            }
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M5 12h14" />
            </svg>
          </button>
          <button
            type="button"
            onClick={() => more !== null && onStep(more)}
            disabled={more === null}
            aria-label={
              more === null ? "More servings" : `${recipe.title} for ${formatAmount(more)}`
            }
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M12 5v14M5 12h14" />
            </svg>
          </button>
        </div>
      )}
    </li>
  );
}

function ExtraRow({ extra, onOpen }: { extra: PeriodExtra; onOpen: () => void }) {
  const quantity = extraQuantity(extra);
  return (
    <li className="shelf-row">
      <button type="button" className="shelf-name" onClick={onOpen}>
        <span className="shelf-name-text">{extraName(extra)}</span>
        {quantity && <AmountTag {...quantity} countLabel={extra.ingredient?.countLabel ?? null} />}
      </button>
    </li>
  );
}
