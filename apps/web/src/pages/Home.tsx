import { healthResponseSchema } from "@grocery-track/shared";
import { useEffect, useState } from "react";
import { Link } from "react-router";

type ApiState = "checking" | "ok" | "degraded" | "unreachable";

const API_LABEL: Record<ApiState, string> = {
  checking: "Checking…",
  ok: "API and database are up",
  degraded: "API is up, database is not answering",
  unreachable: "API is not reachable",
};

export function Home() {
  const [api, setApi] = useState<ApiState>("checking");

  useEffect(() => {
    let alive = true;
    fetch("/api/health")
      .then((res) => res.json())
      .then((body) => {
        const parsed = healthResponseSchema.safeParse(body);
        if (alive) setApi(parsed.success ? parsed.data.status : "unreachable");
      })
      .catch(() => {
        if (alive) setApi("unreachable");
      });
    return () => {
      alive = false;
    };
  }, []);

  return (
    <main className="page">
      <h1>Grocery Track</h1>
      <p className="muted">Milestone M0: project skeleton and scanner proof.</p>

      <p className={`status status-${api}`} role="status">
        {API_LABEL[api]}
      </p>

      <Link className="button" to="/scan-test">
        Open the scanner test
      </Link>
    </main>
  );
}
