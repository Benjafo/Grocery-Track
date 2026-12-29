import { PERIOD_NAME_MAX_CHARS, type Period } from "@grocery-track/shared";
import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router";
import { ApiError, errorMessage } from "../api/client";
import { Field } from "../components/Field";
import {
  newPeriodForm,
  toPeriodRequest,
  withStartsOn,
  type PeriodForm as Form,
} from "./periodView";
import { useSavePeriod } from "./usePeriods";

/** The name and days of a period: for a new one, or to change one that exists. */
export function PeriodForm({ period }: { period?: Period }) {
  const navigate = useNavigate();
  const save = useSavePeriod(period?.id);

  const [form, setForm] = useState<Form>(() =>
    period
      ? { name: period.name, startsOn: period.startsOn, endsOn: period.endsOn }
      : newPeriodForm(),
  );
  const [fields, setFields] = useState<Record<string, string>>({});
  const [problem, setProblem] = useState<string | null>(null);

  function submit(event: FormEvent) {
    event.preventDefault();
    const request = toPeriodRequest(form);
    setProblem(null);
    if (!request.ok) return setFields(request.fields);
    setFields({});
    save.mutate(request.body, {
      onSuccess: (saved) => navigate(`/periods/${saved.id}`, { replace: true }),
      onError: (error) => {
        const answered = error instanceof ApiError ? error.fields : {};
        setFields(answered);
        if (Object.keys(answered).length === 0) setProblem(errorMessage(error));
      },
    });
  }

  return (
    <>
      <div className="topbar">
        <Link className="back-link" to={period ? `/periods/${period.id}` : "/periods"}>
          Cancel
        </Link>
      </div>
      <h1>{period ? "Edit period" : "Plan a shop"}</h1>

      <form onSubmit={submit} noValidate>
        <Field
          label="Name"
          value={form.name}
          onChange={(event) => setForm({ ...form, name: event.target.value })}
          error={fields.name}
          autoComplete="off"
          maxLength={PERIOD_NAME_MAX_CHARS}
        />
        <div className="field-pair">
          <Field
            label="First day"
            type="date"
            value={form.startsOn}
            onChange={(event) => setForm(withStartsOn(form, event.target.value))}
            error={fields.startsOn}
          />
          <Field
            label="Last day"
            type="date"
            value={form.endsOn}
            min={form.startsOn}
            onChange={(event) => setForm({ ...form, endsOn: event.target.value })}
            error={fields.endsOn}
          />
        </div>
        {!period && (
          <p className="field-hint">
            The days you are shopping for. Next you choose the recipes to cook in them.
          </p>
        )}

        {problem && (
          <p className="status status-unreachable" role="alert">
            {problem}
          </p>
        )}
        <button className="button button-wide" type="submit" disabled={save.isPending}>
          {save.isPending ? "Saving…" : period ? "Save" : "Start planning"}
        </button>
      </form>
    </>
  );
}
