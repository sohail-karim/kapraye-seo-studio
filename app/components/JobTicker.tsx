// Calls the page tick every 10 s while the app is open, and shows running jobs.
import { useEffect, useRef, useState } from "react";
import { useRevalidator } from "react-router";
import { ProgressBar } from "./ui";
import { withBase } from "../lib/paths";

interface TickJob {
  id: number;
  type: string;
  label: string | null;
  status: string;
  progress: number;
  total: number;
  message: string | null;
}

export function JobTicker() {
  const [jobs, setJobs] = useState<TickJob[]>([]);
  const revalidator = useRevalidator();
  const busy = useRef(false);

  useEffect(() => {
    let stopped = false;
    const tick = async () => {
      if (busy.current || document.hidden) return;
      busy.current = true;
      try {
        const res = await fetch(withBase("/app/api/tick"), { method: "POST" });
        if (res.ok) {
          const data = await res.json();
          if (stopped) return;
          setJobs(data.jobs || []);
          if (data.finished || data.ran > 0) revalidator.revalidate();
        }
      } catch {
        /* offline or session expired; try again next tick */
      } finally {
        busy.current = false;
      }
    };
    tick();
    const t = setInterval(tick, 10_000);
    return () => {
      stopped = true;
      clearInterval(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!jobs.length) return null;
  return (
    <s-box padding="base">
      <s-banner tone="info" heading={jobs.length === 1 ? "1 job running" : `${jobs.length} jobs running`}>
        <s-stack gap="small">
          {jobs.map((j) => (
            <s-stack key={j.id} gap="small-200">
              <s-text type="strong">{j.label || j.type}</s-text>
              {j.total > 0 && <ProgressBar value={j.progress} total={j.total} />}
              <s-text color="subdued">
                {j.status === "WAITING" ? "Waiting · " : ""}
                {j.message || "Starting…"}
              </s-text>
            </s-stack>
          ))}
          <s-text color="subdued">Jobs keep running every 5 minutes after you close this page.</s-text>
        </s-stack>
      </s-banner>
    </s-box>
  );
}
