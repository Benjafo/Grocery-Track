import { useQueryClient } from "@tanstack/react-query";
import { useCallback, type ReactNode } from "react";
import { NavLink } from "react-router";
import { useReachable } from "../api/connection";
import { connectionText } from "../shopping/shoppingView";
import { useOutboxSync } from "../shopping/useShopping";
import { usePullToRefresh } from "./usePullToRefresh";

/**
 * The frame around every signed-in screen: the content, and the tabs along the
 * bottom. It also says so when the server cannot be reached, and keeps changes
 * made in the shop on their way to it from whichever screen is open.
 *
 * The frame fills the screen and the content scrolls inside it; the page itself
 * never scrolls, so nothing the person does to the content moves the tabs
 * (decision 73). Pulling the content down from its top asks the server again for
 * whatever the screen shows.
 */
export function AppShell({ children }: { children: ReactNode }) {
  const reachable = useReachable();
  const { waiting } = useOutboxSync();
  const connection = connectionText(reachable, waiting);
  const queryClient = useQueryClient();
  const refresh = useCallback(() => queryClient.invalidateQueries(), [queryClient]);
  const { scrollerRef, text: pull } = usePullToRefresh(refresh);
  return (
    <div className="shell">
      <div className="shell-scroll" ref={scrollerRef}>
        {/* Both notes are always present, so a screen reader hears them change. */}
        <p className="pull-note" role="status">
          {pull}
        </p>
        <main className="shell-main">{children}</main>
      </div>
      <p className="connection" role="status" data-shown={connection !== null || undefined}>
        {connection}
      </p>
      <nav className="tabs" aria-label="Main">
        <NavLink to="/pantry" className="tab">
          {/* A jar */}
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M8 3h8M7 7h10M7 7c-1.2.8-2 2-2 3.5V19a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-8.500c0-1.500-.8-2.700-2-3.500M7 3v4M17 3v4M5 13h14" />
          </svg>
          Pantry
        </NavLink>
        <NavLink to="/recipes" className="tab">
          {/* A page with a folded corner */}
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M6 3h8l4 4v14H6zM14 3v4h4M9 12h6M9 16h6" />
          </svg>
          Recipes
        </NavLink>
        <NavLink to="/periods" className="tab">
          {/* A shopping basket */}
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M3 9h18l-2 11H5zM8 9l4-6 4 6M9 13v3M12 13v3M15 13v3" />
          </svg>
          Shopping
        </NavLink>
        <NavLink to="/household" className="tab">
          {/* A house */}
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M4 11l8-7 8 7M6 9.500V20h12V9.500M10 20v-6h4v6" />
          </svg>
          Household
        </NavLink>
      </nav>
    </div>
  );
}
