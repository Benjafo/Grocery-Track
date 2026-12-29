import { AppShell } from "../components/AppShell";
import { PeriodForm } from "../periods/PeriodForm";

/** Starting a shopping period: a name and its days, already filled in for this week. */
export function PeriodNew() {
  return (
    <AppShell>
      <PeriodForm />
    </AppShell>
  );
}
