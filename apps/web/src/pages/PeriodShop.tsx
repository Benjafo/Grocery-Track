import type {
  CartItem,
  FinishTripResponse,
  NeedRow,
  OtherItem,
  ProductLookup,
  TripResponse,
} from "@grocery-track/shared";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Link, useParams } from "react-router";
import { ApiError, errorMessage, isUnreachable } from "../api/client";
import { useReachable } from "../api/connection";
import { AmountTag } from "../components/AmountTag";
import { AppShell } from "../components/AppShell";
import { Panel } from "../components/Panel";
import { CartPanel, type CartTarget } from "../shopping/CartPanel";
import { ScanView } from "../shopping/ScanView";
import {
  addedText,
  cartItemDetail,
  cartItemName,
  cartItemQuantity,
  extraChange,
  finishBlocker,
  finishButtonText,
  finishText,
  layoutTrip,
  leftToGet,
  scanChange,
  severalShoppers,
  tripRowDetail,
  tripSummary,
  unresolvedTitle,
} from "../shopping/shoppingView";
import {
  useCartActions,
  useConfirmedProducts,
  useFinishTrip,
  useProductLookup,
  useTrip,
  useTripView,
} from "../shopping/useShopping";

/** A time of day as this phone writes it: "10:42". */
const clock = (when: string | number) =>
  new Date(when).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

/**
 * Shopping mode: scan or add what goes in the cart, and watch the list of what is
 * left shrink. The trip is asked for again every few seconds, so two people
 * shopping the same period see each other's adds. Every change is shown at once
 * and sent afterwards, so the screen keeps working through a lost connection:
 * see `outbox.ts`.
 */
export function PeriodShop() {
  const { id = "" } = useParams();
  const trip = useTrip(id);
  // Fetched as shopping mode opens, so known barcodes scan with no connection.
  useConfirmedProducts();
  const gone = trip.error instanceof ApiError && trip.error.status === 404;

  return (
    <AppShell>
      {gone ? (
        <>
          <p className="status status-unreachable" role="alert">
            That shopping period does not exist. It may have been deleted.
          </p>
          <Link className="button button-secondary" to="/periods">
            Back to shopping
          </Link>
        </>
      ) : trip.data ? (
        <>
          <div className="topbar">
            <Link className="back-link" to={`/periods/${id}`}>
              {trip.data.period.name}
            </Link>
          </div>
          <header className="masthead">
            <h1>In the shop</h1>
          </header>
          <Trip periodId={id} trip={trip.data} asOf={trip.dataUpdatedAt} />
        </>
      ) : trip.isPending ? (
        <p className="muted">Getting the list ready…</p>
      ) : (
        <>
          <p className="status status-unreachable" role="alert">
            {isUnreachable(trip.error)
              ? "No connection, and this trip has not been opened on this phone before. " +
                "Open it once with a connection and it will keep working without one."
              : errorMessage(trip.error)}
          </p>
          <Link className="button button-secondary" to="/periods">
            Back to shopping
          </Link>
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
  trip,
  asOf,
}: {
  periodId: string;
  trip: TripResponse;
  /** When the server last answered for this trip. */
  asOf: number;
}) {
  const view = useTripView(periodId, trip);
  const { report, items } = view;
  const actions = useCartActions(periodId);
  const lookUp = useProductLookup();
  const finish = useFinishTrip(periodId);
  const reachable = useReachable();

  const [target, setTarget] = useState<CartTarget | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [confirmingFinish, setConfirmingFinish] = useState(false);
  const [finished, setFinished] = useState<FinishTripResponse | null>(null);
  /** What the server said about barcodes kept from a time with no connection. */
  const [looked, setLooked] = useState<Record<string, ProductLookup>>({});

  const layout = layoutTrip(report);
  const showWho = severalShoppers(items);
  const problem = (error: unknown): Notice => ({ text: errorMessage(error), kind: "problem" });
  const added = (item: CartItem): Notice => ({
    text: addedText(item),
    kind: "ok",
    undoId: item.id,
  });
  const KEPT: Notice = {
    text: "No connection. That barcode is kept below to sort out when it is back.",
    kind: "ok",
  };

  /** A barcode was held up to the camera. */
  async function scanned(gtin: string) {
    setFinished(null);
    setNotice({ text: "Looking that barcode up…", kind: "working" });
    try {
      const lookup = await lookUp(gtin);
      const change = scanChange(lookup, actions.by());
      if (!change) {
        // First time for this household: ask what it is, once.
        setNotice(null);
        setTarget({ kind: "barcode", lookup });
        return;
      }
      setNotice(added(actions.add(change)));
    } catch (error) {
      if (!isUnreachable(error)) return setNotice(problem(error));
      // Not one the phone knows, and nobody to ask: kept, not lost.
      actions.scanLater(gtin);
      setNotice(KEPT);
    }
  }

  // Barcodes kept from a time with no connection are looked up when it is back.
  // One the household has confirmed since goes straight into the cart, under the
  // id it was kept with; anything else waits for the person to say what it is.
  const resolving = useRef(false);
  useEffect(() => {
    const waiting = view.unresolved.filter((scan) => !looked[scan.id]);
    if (!reachable || resolving.current || waiting.length === 0) return;
    resolving.current = true;
    void (async () => {
      try {
        for (const scan of waiting) {
          let lookup: ProductLookup;
          try {
            lookup = await lookUp(scan.gtin);
          } catch (error) {
            if (isUnreachable(error)) return;
            // The server would not say. The person still can.
            lookup = {
              gtin: scan.gtin,
              outcome: "unavailable",
              product: null,
              ingredient: null,
              package: null,
              confirmed: false,
            };
          }
          const change = scanChange(lookup, actions.by(scan.id));
          if (change) {
            actions.add(change);
            actions.dropScan(scan.id);
          } else {
            setLooked((held) => ({ ...held, [scan.id]: lookup }));
          }
        }
      } finally {
        resolving.current = false;
      }
    })();
  }, [reachable, view.unresolved, looked, lookUp, actions]);

  function toggleOther(item: OtherItem) {
    setFinished(null);
    const tick = items.find((row) => row.extraId === item.extraId);
    if (tick) {
      actions.remove(tick);
      setNotice({ text: `Back on the list: ${item.label}.`, kind: "ok" });
    } else {
      actions.add(extraChange(item, actions.by()));
      setNotice({ text: `Ticked off: ${item.label}.`, kind: "ok" });
    }
  }

  function takeOut(item: CartItem) {
    actions.remove(item);
    setNotice({ text: `Taken back out: ${cartItemName(item)}.`, kind: "ok" });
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

  const blocker = finishBlocker(reachable, view.waiting);
  const undoable = notice?.undoId ? items.find((row) => row.id === notice.undoId) : undefined;

  return (
    <>
      <p className="report-summary">{tripSummary(report, items.length)}</p>
      {!reachable && (
        <p className="muted small">
          The list is as it was at {clock(asOf)}, with what you have added since.
        </p>
      )}

      {view.problems.map((refused) => (
        <p key={refused.id} className="status status-unreachable" role="alert">
          {refused.text}{" "}
          <button
            type="button"
            className="link-button"
            onClick={() => actions.dismissProblem(refused.id)}
          >
            Dismiss
          </button>
        </p>
      ))}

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
        {undoable && (
          <button type="button" className="link-button" onClick={() => takeOut(undoable)}>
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

      {view.unresolved.length > 0 && (
        <Section title="Scanned with no connection" count={view.unresolved.length}>
          <p className="needs-note">
            {reachable
              ? "The app could not look these up when you scanned them. Say what each one is and it goes in the cart."
              : "Kept on this phone. When the connection is back you can say what each one is."}
          </p>
          <ul className="shelf">
            {view.unresolved.map((scan) => {
              const lookup = looked[scan.id] ?? null;
              const title = unresolvedTitle(scan.gtin, lookup);
              return (
                <li key={scan.id} className="shelf-row">
                  <button
                    type="button"
                    className="shelf-name"
                    disabled={!lookup}
                    onClick={() => {
                      if (lookup) setTarget({ kind: "barcode", lookup, rowId: scan.id });
                    }}
                  >
                    <span className="shelf-name-text">
                      {title}
                      <span className="shelf-alias">
                        Scanned at {clock(scan.scannedAt)}.{" "}
                        {lookup
                          ? "Tap to say what it is."
                          : reachable
                            ? "Looking it up…"
                            : "Waiting for a connection."}
                      </span>
                    </span>
                    {lookup && <span className="flag">Fill in</span>}
                  </button>
                  <div className="stepper">
                    <button
                      type="button"
                      onClick={() => actions.dropScan(scan.id)}
                      aria-label={`Forget ${title}: it is not going in the cart`}
                    >
                      <svg viewBox="0 0 24 24" aria-hidden="true">
                        <path d="M6 6l12 12M18 6L6 18" />
                      </svg>
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        </Section>
      )}

      {layout.left.map((aisle) => (
        <Section key={aisle.id} title={aisle.name} count={aisle.rows.length} section={aisle.id}>
          <ul className="shelf">
            {aisle.rows.map((row) => (
              <LeftRow key={row.ingredient.id} row={row} onOpen={() => openRow(row)} />
            ))}
          </ul>
        </Section>
      ))}

      {layout.other.length > 0 && (
        <Section title="Other items" count={layout.other.length}>
          <ul className="shelf">
            {layout.other.map((item) => (
              <li key={item.extraId} className="shelf-row" data-done={item.inCart || undefined}>
                <button
                  type="button"
                  className="shelf-name"
                  aria-pressed={item.inCart}
                  // Ticked on a trip already finished: there is no row left to take out.
                  disabled={item.inCart && !items.some((row) => row.extraId === item.extraId)}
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

      {layout.check.length > 0 && (
        <Section title="Check manually" count={layout.check.length}>
          <p className="needs-note">
            The app cannot give a number for these. Judge them in the shop;{" "}
            <Link to={`/periods/${periodId}/needs`}>what to buy</Link> shows each amount as it was
            stated.
          </p>
          <ul className="shelf">
            {layout.check.map((row) => (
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
                unsent={view.unsent.has(item.id)}
                onRemove={() => takeOut(item)}
              />
            ))}
          </ul>
        )}
        <button
          type="button"
          className="button button-wide shelf-action"
          disabled={items.length === 0 || blocker !== null}
          onClick={() => setConfirmingFinish(true)}
        >
          Finish the trip
        </button>
        {blocker && items.length > 0 && <p className="section-note">{blocker}</p>}
      </Section>

      {target && (
        <CartPanel
          periodId={periodId}
          target={target}
          onClose={(item, lost) => {
            setTarget(null);
            const keptId = target.kind === "barcode" ? target.rowId : undefined;
            if (item) {
              if (keptId) actions.dropScan(keptId);
              setNotice(added(item));
            } else if (lost === "unreachable" && target.kind === "barcode") {
              // The connection went while it was being confirmed. Keep the scan.
              if (!keptId) actions.scanLater(target.lookup.gtin);
              setNotice(KEPT);
            }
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
          {view.unresolved.length > 0 && (
            <p className="panel-note">
              {view.unresolved.length === 1
                ? "One scanned barcode has not been sorted out, and will not be added."
                : `${view.unresolved.length} scanned barcodes have not been sorted out, and will not be added.`}
            </p>
          )}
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
  unsent,
  onRemove,
}: {
  item: CartItem;
  showWho: boolean;
  /** Shown here, but the server has not confirmed it yet. */
  unsent: boolean;
  onRemove: () => void;
}) {
  const quantity = cartItemQuantity(item);
  const detail = [cartItemDetail(item, showWho), unsent ? "Not sent yet" : ""]
    .filter((part) => part !== "")
    .join(" · ");
  const name = cartItemName(item);
  return (
    <li className="shelf-row" data-unsent={unsent || undefined}>
      <div className="shelf-name shelf-name-static">
        <span className="shelf-name-text">
          {name}
          {detail && <span className="shelf-alias">{detail}</span>}
        </span>
        {quantity && <AmountTag {...quantity} countLabel={item.ingredient?.countLabel ?? null} />}
      </div>
      <div className="stepper">
        <button type="button" onClick={onRemove} aria-label={`Take ${name} back out of the cart`}>
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M6 6l12 12M18 6L6 18" />
          </svg>
        </button>
      </div>
    </li>
  );
}
