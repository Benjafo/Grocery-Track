import type {
  CartItem,
  FinishTripResponse,
  NeedRow,
  NeedsReport,
  OtherItem,
} from "@grocery-track/shared";
import { useState, type FormEvent, type ReactNode } from "react";
import { Link, useParams } from "react-router";
import { ApiError, errorMessage } from "../api/client";
import { AmountTag } from "../components/AmountTag";
import { AppShell } from "../components/AppShell";
import { Panel } from "../components/Panel";
import { usePeriodNeeds } from "../periods/usePeriods";
import { CartPanel, type CartTarget } from "../shopping/CartPanel";
import { ScanView } from "../shopping/ScanView";
import {
  addedText,
  cartItemDetail,
  cartItemName,
  cartItemQuantity,
  finishButtonText,
  finishText,
  layoutTrip,
  leftToGet,
  severalShoppers,
  tripRowDetail,
  tripSummary,
} from "../shopping/shoppingView";
import {
  useAddToCart,
  useCart,
  useFinishTrip,
  useProductLookup,
  useRemoveFromCart,
} from "../shopping/useShopping";

/**
 * Shopping mode: scan or add what goes in the cart, and watch the list of what is
 * left shrink. Both the list and the cart are asked for again every few seconds,
 * so two people shopping the same period see each other's adds.
 */
export function PeriodShop() {
  const { id = "" } = useParams();
  const needs = usePeriodNeeds(id, { live: true });
  const cart = useCart(id);

  return (
    <AppShell>
      {needs.isPending || cart.isPending ? (
        <p className="muted">Getting the list ready…</p>
      ) : needs.isError || cart.isError ? (
        <>
          <p className="status status-unreachable" role="alert">
            {[needs.error, cart.error].some(
              (error) => error instanceof ApiError && error.status === 404,
            )
              ? "That shopping period does not exist. It may have been deleted."
              : errorMessage(needs.error ?? cart.error)}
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
            <h1>In the shop</h1>
          </header>
          <Trip periodId={id} report={needs.data.report} items={cart.data.items} />
        </>
      )}
    </AppShell>
  );
}

/** A line of news about the last thing done, with a way to take it back. */
interface Notice {
  text: string;
  kind: "ok" | "problem" | "working";
  /** The cart row just added, which Undo removes. */
  undoId?: string;
}

function Trip({
  periodId,
  report,
  items,
}: {
  periodId: string;
  report: NeedsReport;
  items: CartItem[];
}) {
  const lookUp = useProductLookup();
  const add = useAddToCart(periodId);
  const remove = useRemoveFromCart(periodId);
  const finish = useFinishTrip(periodId);

  const [target, setTarget] = useState<CartTarget | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [confirmingFinish, setConfirmingFinish] = useState(false);
  const [finished, setFinished] = useState<FinishTripResponse | null>(null);

  const trip = layoutTrip(report);
  const showWho = severalShoppers(items);
  const problem = (error: unknown): Notice => ({ text: errorMessage(error), kind: "problem" });
  const added = (item: CartItem | undefined): Notice | null =>
    item ? { text: addedText(item), kind: "ok", undoId: item.id } : null;

  /** A barcode was held up to the camera. */
  async function scanned(gtin: string) {
    setFinished(null);
    setNotice({ text: "Looking that barcode up…", kind: "working" });
    try {
      const lookup = await lookUp(gtin);
      if (!lookup.confirmed) {
        // First time for this household: ask what it is, once.
        setNotice(null);
        setTarget({ kind: "barcode", lookup });
        return;
      }
      const id = crypto.randomUUID();
      const cart = await add.mutateAsync({ kind: "scan", id, gtin });
      setNotice(added(cart.items.find((item) => item.id === id)));
    } catch (error) {
      setNotice(problem(error));
    }
  }

  function toggleOther(item: OtherItem) {
    setFinished(null);
    const tick = items.find((row) => row.extraId === item.extraId);
    if (tick) {
      remove.mutate(tick.id, {
        onSuccess: () => setNotice({ text: `Back on the list: ${item.label}.`, kind: "ok" }),
        onError: (error) => setNotice(problem(error)),
      });
    } else {
      const id = crypto.randomUUID();
      add.mutate(
        { kind: "extra", id, extraId: item.extraId },
        {
          onSuccess: () => setNotice({ text: `Ticked off: ${item.label}.`, kind: "ok" }),
          onError: (error) => setNotice(problem(error)),
        },
      );
    }
  }

  function takeOut(item: CartItem, said: string) {
    remove.mutate(item.id, {
      onSuccess: () => setNotice({ text: said, kind: "ok" }),
      onError: (error) => setNotice(problem(error)),
    });
  }

  function finishTrip(event: FormEvent) {
    event.preventDefault();
    finish.mutate(undefined, {
      onSuccess: (result) => {
        setConfirmingFinish(false);
        setNotice(null);
        setFinished(result);
      },
    });
  }

  const openRow = (row: NeedRow) => {
    setFinished(null);
    setTarget({ kind: "manual", ingredient: row.ingredient, suggested: leftToGet(row) });
  };

  return (
    <>
      <p className="report-summary">{tripSummary(report, items.length)}</p>

      <ScanView
        onScan={(gtin) => void scanned(gtin)}
        paused={target !== null || confirmingFinish}
      />
      <button
        type="button"
        className="button button-secondary button-wide shelf-action"
        onClick={() => {
          setFinished(null);
          setTarget({ kind: "manual", ingredient: null, suggested: null });
        }}
      >
        Add without scanning
      </button>

      <p
        className={
          notice?.kind === "problem" ? "confirmation confirmation-problem" : "confirmation"
        }
        role={notice?.kind === "problem" ? "alert" : "status"}
      >
        {notice?.text}
        {notice?.undoId && (
          <button
            type="button"
            className="link-button"
            disabled={remove.isPending}
            onClick={() => {
              const item = items.find((row) => row.id === notice.undoId);
              if (item) takeOut(item, `Taken back out: ${cartItemName(item)}.`);
            }}
          >
            Undo
          </button>
        )}
      </p>

      {finished && (
        <div className="status status-ok" role="status">
          <p>Trip finished. {finishText(finished)}</p>
          <p>
            <Link to="/pantry">See your pantry</Link>
          </p>
        </div>
      )}

      {trip.left.map((aisle) => (
        <Section key={aisle.id} title={aisle.name} count={aisle.rows.length} section={aisle.id}>
          <ul className="shelf">
            {aisle.rows.map((row) => (
              <LeftRow key={row.ingredient.id} row={row} onOpen={() => openRow(row)} />
            ))}
          </ul>
        </Section>
      ))}

      {trip.other.length > 0 && (
        <Section title="Other items" count={trip.other.length}>
          <ul className="shelf">
            {trip.other.map((item) => (
              <li key={item.extraId} className="shelf-row" data-done={item.inCart || undefined}>
                <button
                  type="button"
                  className="shelf-name"
                  aria-pressed={item.inCart}
                  disabled={add.isPending || remove.isPending}
                  onClick={() => toggleOther(item)}
                >
                  <span className="shelf-name-text">{item.label}</span>
                  {item.inCart ? (
                    <span className="mark-ok">Got it</span>
                  ) : (
                    <span className="tick-box" aria-hidden="true" />
                  )}
                </button>
              </li>
            ))}
          </ul>
        </Section>
      )}

      {trip.check.length > 0 && (
        <Section title="Check manually" count={trip.check.length}>
          <p className="needs-note">
            The app cannot give a number for these. Judge them in the shop;{" "}
            <Link to={`/periods/${periodId}/needs`}>what to buy</Link> shows each amount as it was
            stated.
          </p>
          <ul className="shelf">
            {trip.check.map((row) => (
              <LeftRow key={row.ingredient.id} row={row} onOpen={() => openRow(row)} />
            ))}
          </ul>
        </Section>
      )}

      <Section title="In the cart" count={items.length}>
        {items.length === 0 ? (
          <p className="section-note">
            Nothing yet. Scan a barcode, or tap something on the list to say how much you are
            getting.
          </p>
        ) : (
          <ul className="shelf">
            {items.map((item) => (
              <CartRow
                key={item.id}
                item={item}
                showWho={showWho}
                disabled={remove.isPending}
                onRemove={() => takeOut(item, `Taken back out: ${cartItemName(item)}.`)}
              />
            ))}
          </ul>
        )}
        <button
          type="button"
          className="button button-wide shelf-action"
          disabled={items.length === 0}
          onClick={() => setConfirmingFinish(true)}
        >
          Finish the trip
        </button>
      </Section>

      {target && (
        <CartPanel
          periodId={periodId}
          target={target}
          onClose={(item) => {
            setTarget(null);
            if (item) setNotice(added(item));
          }}
        />
      )}

      {confirmingFinish && (
        <Panel
          title="Finish the trip?"
          onClose={() => setConfirmingFinish(false)}
          onSubmit={finishTrip}
        >
          <p className="panel-note">
            Every ingredient in the cart is added to your pantry, and the cart is emptied. Do this
            when you have paid.
          </p>
          {finish.isError && (
            <p className="field-error" role="alert">
              {errorMessage(finish.error)}
            </p>
          )}
          <button className="button button-wide" type="submit" disabled={finish.isPending}>
            {finishButtonText(items)}
          </button>
        </Panel>
      )}
    </>
  );
}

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

/** Something still to get. Tapping it opens the panel to say how much is going in the cart. */
function LeftRow({ row, onOpen }: { row: NeedRow; onOpen: () => void }) {
  const left = leftToGet(row);
  return (
    <li className="shelf-row" data-status={row.status}>
      <button type="button" className="shelf-name" onClick={onOpen}>
        <span className="shelf-name-text">
          {row.ingredient.name}
          <span className="shelf-alias">{tripRowDetail(row)}</span>
        </span>
        {row.status === "check_manually" ? (
          <span className="flag">Check</span>
        ) : left ? (
          <AmountTag {...left} countLabel={row.ingredient.countLabel} />
        ) : (
          // Needed in no stated amount: any amount will do.
          <span className="tag tag-word">Some</span>
        )}
      </button>
    </li>
  );
}

function CartRow({
  item,
  showWho,
  disabled,
  onRemove,
}: {
  item: CartItem;
  showWho: boolean;
  disabled: boolean;
  onRemove: () => void;
}) {
  const quantity = cartItemQuantity(item);
  const detail = cartItemDetail(item, showWho);
  const name = cartItemName(item);
  return (
    <li className="shelf-row">
      <div className="shelf-name shelf-name-static">
        <span className="shelf-name-text">
          {name}
          {detail && <span className="shelf-alias">{detail}</span>}
        </span>
        {quantity && <AmountTag {...quantity} countLabel={item.ingredient?.countLabel ?? null} />}
      </div>
      <div className="stepper">
        <button
          type="button"
          onClick={onRemove}
          disabled={disabled}
          aria-label={`Take ${name} back out of the cart`}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M6 6l12 12M18 6L6 18" />
          </svg>
        </button>
      </div>
    </li>
  );
}
