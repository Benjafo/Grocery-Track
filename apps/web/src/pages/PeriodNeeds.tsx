import type { NeedRow, NeedsReport, PeriodStatus } from "@grocery-track/shared";
import type { ReactNode } from "react";
import { Link, useParams } from "react-router";
import { ApiError, errorMessage } from "../api/client";
import { AmountTag } from "../components/AmountTag";
import { AppShell } from "../components/AppShell";
import {
  layoutReport,
  otherItemsToBuy,
  partText,
  planText,
  reportIsEmpty,
  reportSummary,
  rowDetail,
  scaleText,
  sourcesText,
} from "../periods/reportView";
import { usePeriodNeeds } from "../periods/usePeriods";
import { SHOP_BUTTON } from "../shopping/shoppingView";

/**
 * The needs report for a period: what its recipes and extras require, what the
 * pantry has, and what is left to buy.
 */
export function PeriodNeeds() {
  const { id = "" } = useParams();
  const needs = usePeriodNeeds(id);

  return (
    <AppShell>
      {needs.isPending ? (
        <p className="muted">Working out what to buy…</p>
      ) : needs.isError ? (
        <>
          <p className="status status-unreachable" role="alert">
            {needs.error instanceof ApiError && needs.error.status === 404
              ? "That shopping period does not exist. It may have been deleted."
              : errorMessage(needs.error)}
          </p>
          <Link className="button button-secondary" to="/periods">
            Back to shopping
          </Link>
        </>
      ) : (
        <>
          <div className="topbar">
            <Link className="back-link" to={`/periods/${id}`}>
              {needs.data.period.name}
            </Link>
          </div>
          <header className="masthead">
            <h1>What to buy</h1>
          </header>
          {reportIsEmpty(needs.data.report) ? (
            <div className="empty">
              <p className="empty-title">Nothing is planned yet</p>
              <p>
                <Link to={`/periods/${id}`}>Add recipes or extras</Link> to this period, and what
                they need will be listed here.
              </p>
            </div>
          ) : (
            <Report
              periodId={id}
              status={needs.data.period.status}
              report={needs.data.report}
              plan={planText(needs.data.period.recipeCount, needs.data.period.extraCount)}
            />
          )}
        </>
      )}
    </AppShell>
  );
}

function Report({
  periodId,
  status,
  report,
  plan,
}: {
  periodId: string;
  status: PeriodStatus;
  report: NeedsReport;
  plan: string;
}) {
  const layout = layoutReport(report);
  const nothingToBuy = layout.toBuy.length === 0 && otherItemsToBuy(report) === 0;

  return (
    <>
      <p className="report-summary">{reportSummary(report)}</p>
      <p className="muted small">{plan}, set against your pantry as it is now.</p>
      <Link className="button button-wide" to={`/periods/${periodId}/shop`}>
        {SHOP_BUTTON[status]}
      </Link>

      {nothingToBuy && (
        <p className="status status-ok" role="status">
          {layout.check.length + report.unmatched.length > 0
            ? "Nothing to buy that the app can be sure of. Look through what is listed to check."
            : "Your pantry covers everything planned. Nothing to buy."}
        </p>
      )}

      {layout.toBuy.map((aisle) => (
        <Section key={aisle.id} title={aisle.name} count={aisle.rows.length} section={aisle.id}>
          <ul className="shelf">
            {aisle.rows.map((row) => (
              <BuyRow key={row.ingredient.id} row={row} />
            ))}
          </ul>
        </Section>
      ))}

      {report.otherItems.length > 0 && (
        <Section title="Other items" count={report.otherItems.length}>
          <ul className="shelf">
            {report.otherItems.map((item) => (
              <li key={item.extraId} className="shelf-row" data-done={item.inCart || undefined}>
                <div className="shelf-name shelf-name-static">
                  <span className="shelf-name-text">{item.label}</span>
                  {item.inCart && <span className="mark-ok">Got it</span>}
                </div>
              </li>
            ))}
          </ul>
        </Section>
      )}

      {layout.check.length > 0 && (
        <Section title="Check manually" count={layout.check.length}>
          <p className="needs-note">
            The app could not compare these amounts, so it gives no number to buy. Each amount is
            shown as it was stated.
          </p>
          <ul className="shelf">
            {layout.check.map((row) => (
              <CheckRow key={row.ingredient.id} row={row} />
            ))}
          </ul>
        </Section>
      )}

      {report.unmatched.length > 0 && (
        <Section title="Not matched to an ingredient" count={report.unmatched.length}>
          <p className="needs-note">
            These recipe lines have no ingredient chosen, so nothing above counts them. Open the
            recipe to fill them in.
          </p>
          <ul className="shelf">
            {report.unmatched.map((line, index) => (
              <li key={index} className="shelf-row">
                <Link className="shelf-name" to={`/recipes/${line.recipeId}/edit`}>
                  <span className="shelf-name-text">
                    {line.rawText}
                    <span className="shelf-alias">
                      {[line.title, scaleText(line)].filter((part) => part !== "").join(", ")}
                    </span>
                  </span>
                  <span className="flag">Fill in</span>
                </Link>
              </li>
            ))}
          </ul>
        </Section>
      )}

      {layout.covered.length > 0 && (
        <Section title="Covered by your pantry" count={layout.covered.length}>
          <ul className="shelf">
            {layout.covered.map((row) => (
              <ReportRow
                key={row.ingredient.id}
                row={row}
                mark={<span className="mark-ok">Have</span>}
              >
                <span className="shelf-alias">{rowDetail(row)}</span>
                <span className="shelf-alias">{sourcesText(row)}</span>
              </ReportRow>
            ))}
          </ul>
        </Section>
      )}

      {layout.assumed.length > 0 && (
        <Section title="Assumed on hand" count={layout.assumed.length}>
          <p className="section-note">
            Staples the app takes you to have. To have one checked like anything else, add it to
            your pantry, with an amount or marked as out.
          </p>
          <ul className="shelf">
            {layout.assumed.map((row) => (
              <ReportRow key={row.ingredient.id} row={row}>
                <span className="shelf-alias">{rowDetail(row)}</span>
                <span className="shelf-alias">{sourcesText(row)}</span>
              </ReportRow>
            ))}
          </ul>
        </Section>
      )}

      {report.optionalSkipped.length > 0 && (
        <Section title="Optional, not counted" count={report.optionalSkipped.length}>
          <ul className="shelf">
            {report.optionalSkipped.map((line, index) => (
              <li key={index} className="shelf-row">
                <div className="shelf-name shelf-name-static">
                  <span className="shelf-name-text">
                    {line.rawText}
                    <span className="shelf-alias">{line.title}</span>
                  </span>
                </div>
              </li>
            ))}
          </ul>
        </Section>
      )}

      <Link
        className="button button-secondary button-wide shelf-action"
        to={`/periods/${periodId}`}
      >
        Change the plan
      </Link>
    </>
  );
}

/** A section of the report under an aisle sign. `section` gives it the store aisle's colour. */
function Section({
  title,
  count,
  section,
  children,
}: {
  title: string;
  count: number;
  section?: string;
  children: ReactNode;
}) {
  return (
    <section className="aisle" data-section={section}>
      <h2 className="aisle-sign">
        {title}
        <span className="aisle-count">{count}</span>
      </h2>
      {children}
    </section>
  );
}

/** A report row: the ingredient, what is said about it, and a label on the right. */
function ReportRow({
  row,
  mark,
  children,
}: {
  row: NeedRow;
  mark?: ReactNode;
  children: ReactNode;
}) {
  return (
    <li className="shelf-row" data-status={row.status}>
      <div className="shelf-name shelf-name-static">
        <span className="shelf-name-text">
          {row.ingredient.name}
          {children}
        </span>
        {mark}
      </div>
    </li>
  );
}

/** Something to buy: the amount on the shelf label is what is still needed. */
function BuyRow({ row }: { row: NeedRow }) {
  const mark = row.toBuy ? (
    <AmountTag {...row.toBuy} countLabel={row.ingredient.countLabel} />
  ) : (
    // Needed in no stated amount, and there is none: any amount will do.
    <span className="tag tag-word">Some</span>
  );
  return (
    <ReportRow row={row} mark={mark}>
      <span className="shelf-alias">{rowDetail(row)}</span>
      <span className="shelf-alias">{sourcesText(row)}</span>
    </ReportRow>
  );
}

/** A row the person has to judge: each amount as it was stated, and the pantry's. */
function CheckRow({ row }: { row: NeedRow }) {
  return (
    <ReportRow row={row} mark={<span className="flag">Check</span>}>
      {row.parts.map((part, index) => (
        <span key={index} className="shelf-alias">
          {partText(part, row)}
        </span>
      ))}
      <span className="shelf-alias shelf-alias-strong">{rowDetail(row)}</span>
    </ReportRow>
  );
}
