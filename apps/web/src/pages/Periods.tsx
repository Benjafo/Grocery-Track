import { Link } from "react-router";
import { errorMessage } from "../api/client";
import { AppShell } from "../components/AppShell";
import { dayRangeText, plannedText } from "../periods/periodView";
import { usePeriods } from "../periods/usePeriods";
import { STATUS_WORDS } from "../shopping/shoppingView";

/** The household's shopping periods: one per round of shopping. */
export function Periods() {
  const periods = usePeriods();
  const list = periods.data?.periods ?? [];

  return (
    <AppShell>
      <header className="masthead">
        <h1>Shopping</h1>
        {periods.data && (
          <p className="masthead-count">
            {list.length} {list.length === 1 ? "period" : "periods"}
          </p>
        )}
      </header>

      <Link className="button button-wide" to="/periods/new">
        Plan a shop
      </Link>

      {periods.isPending ? (
        <p className="muted">Loading your shopping periods…</p>
      ) : periods.isError ? (
        <p className="status status-unreachable" role="alert">
          {errorMessage(periods.error)}
        </p>
      ) : list.length === 0 ? (
        <div className="empty">
          <p className="empty-title">Nothing planned yet</p>
          <p>
            A shopping period is one round of shopping, such as “Week of 4 Jan”. Choose the recipes
            you will cook before the next shop, add anything else you need, and the app works out
            what to buy from what is in your pantry.
          </p>
        </div>
      ) : (
        <ul className="shelf shelf-spaced">
          {list.map((period) => (
            <li key={period.id} className="shelf-row">
              <Link className="shelf-name" to={`/periods/${period.id}`}>
                <span className="shelf-name-text">
                  {period.name}
                  <span className="shelf-alias">
                    {dayRangeText(period.startsOn, period.endsOn)} ·{" "}
                    {plannedText(period.recipeCount, period.extraCount)}
                  </span>
                </span>
                {period.status !== "planning" && (
                  <span className={period.status === "done" ? "mark-ok" : "flag flag-now"}>
                    {STATUS_WORDS[period.status]}
                  </span>
                )}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </AppShell>
  );
}
