// Calls the page tick every 10 s while the app is open, and shows a live progress panel for jobs:
// a progress bar, what the job is doing now, when it last moved, when it will check again,
// an activity log, and how recent jobs ended.
import { useEffect, useRef, useState } from "react";
import { useRevalidator } from "react-router";
import { ProgressBar } from "./ui";
import { withBase } from "../lib/paths";

interface LogLine {
  at: string;
  m: string;
}

interface TickJob {
  id: number;
  type: string;
  label: string | null;
  status: string;
  progress: number;
  total: number;
  message: string | null;
  createdAt: string;
  updatedAt: string;
  runAfter: string;
  log: LogLine[];
}

interface TickData {
  jobs: TickJob[];
  ended: TickJob[];
  now: string;
  lastCronRun: string | null;
}

const TICK_MS = 10_000;

function ago(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 5) return "just now";
  if (s < 60) return `${s}s ago`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  return `${h} h ago`;
}

function inTime(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s}s`;
  return `${Math.ceil(s / 60)} min`;
}

function clock(iso: string): string {
  return new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

const STATUS: Record<string, { label: string; tone: "info" | "success" | "warning" | "critical" | "neutral" }> = {
  QUEUED: { label: "Queued", tone: "neutral" },
  RUNNING: { label: "Working", tone: "info" },
  WAITING: { label: "Waiting", tone: "warning" },
  DONE: { label: "Finished", tone: "success" },
  FAILED: { label: "Failed", tone: "critical" },
};

export function JobTicker() {
  const [data, setData] = useState<TickData | null>(null);
  const [skew, setSkew] = useState(0); // server clock minus browser clock
  const [lastTick, setLastTick] = useState<number | null>(null);
  const [checking, setChecking] = useState(false);
  const [dismissed, setDismissed] = useState<number[]>([]);
  const [, setSecond] = useState(0);
  const revalidator = useRevalidator();
  const busy = useRef(false);

  useEffect(() => {
    let stopped = false;
    const tick = async () => {
      if (busy.current || document.hidden) return;
      busy.current = true;
      setChecking(true);
      try {
        const res = await fetch(withBase("/app/api/tick"), { method: "POST" });
        if (res.ok) {
          const d = await res.json();
          if (stopped) return;
          setData({ jobs: d.jobs || [], ended: d.ended || [], now: d.now, lastCronRun: d.lastCronRun ?? null });
          if (d.now) setSkew(new Date(d.now).getTime() - Date.now());
          setLastTick(Date.now());
          if (d.finished || d.ran > 0) revalidator.revalidate();
        }
      } catch {
        /* offline or session expired; try again next tick */
      } finally {
        busy.current = false;
        if (!stopped) setChecking(false);
      }
    };
    tick();
    const t = setInterval(tick, TICK_MS);
    const s = setInterval(() => setSecond((n) => n + 1), 1000); // keeps the "x s ago" text fresh
    return () => {
      stopped = true;
      clearInterval(t);
      clearInterval(s);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!data) return null;
  const now = Date.now() + skew;
  const ended = data.ended.filter((j) => !dismissed.includes(j.id));
  if (!data.jobs.length && !ended.length) return null;

  const cronAge = data.lastCronRun ? now - new Date(data.lastCronRun).getTime() : null;
  const cronLate = cronAge === null || cronAge > 15 * 60_000;

  return (
    <s-box padding="base">
      <s-stack gap="base">
        {data.jobs.map((j) => (
          <JobCard key={j.id} job={j} now={now} />
        ))}

        {data.jobs.length > 0 && (
          <s-text color="subdued">
            {checking ? "Working on it now… " : lastTick ? `Last checked ${ago(Date.now() - lastTick)}. ` : ""}
            While this page is open it moves jobs forward every 10 seconds.{" "}
            {cronLate
              ? cronAge === null
                ? "The background worker (cron job) has not run yet, so jobs stop when you close this page. Check the cron job in cPanel."
                : `The background worker last ran ${ago(cronAge)}, so jobs may stop when you close this page. Check the cron job in cPanel.`
              : `Background worker last ran ${ago(cronAge!)}; jobs keep going every 5 minutes after you close this page.`}
          </s-text>
        )}

        {ended.map((j) => (
          <s-banner
            key={j.id}
            tone={j.status === "DONE" ? "success" : "critical"}
            heading={`${j.label || j.type}: ${j.status === "DONE" ? "finished" : "failed"} ${ago(now - new Date(j.updatedAt).getTime())}`}
            dismissible
            onDismiss={() => setDismissed((d) => [...d, j.id])}
          >
            <s-stack gap="small-200">
              <s-text>{j.message || ""}</s-text>
              <ActivityLog log={j.log} />
            </s-stack>
          </s-banner>
        ))}
      </s-stack>
    </s-box>
  );
}

function JobCard({ job: j, now }: { job: TickJob; now: number }) {
  const st = STATUS[j.status] || { label: j.status, tone: "neutral" as const };
  const pct = j.total > 0 ? Math.min(100, Math.round((j.progress / j.total) * 100)) : 0;
  const nextIn = new Date(j.runAfter).getTime() - now;
  const started = now - new Date(j.createdAt).getTime();
  const moved = now - new Date(j.updatedAt).getTime();

  return (
    <s-section>
      <s-stack gap="small">
        <s-stack direction="inline" gap="small" alignItems="center">
          <s-text type="strong">{j.label || j.type}</s-text>
          <s-badge tone={st.tone}>{st.label}</s-badge>
          <s-text color="subdued">{pct}%</s-text>
        </s-stack>
        <ProgressBar value={j.total > 0 ? j.progress : 0} total={j.total > 0 ? j.total : 100} />
        <s-text>{j.message || (j.status === "QUEUED" ? "Waiting to start…" : "Starting…")}</s-text>
        <s-text color="subdued">
          Started {ago(started)} · last update {ago(moved)}
          {j.status === "WAITING" || j.status === "QUEUED"
            ? nextIn > 1000
              ? ` · next check in ${inTime(nextIn)}`
              : " · next check now"
            : ""}
        </s-text>
        <ActivityLog log={j.log} open />
      </s-stack>
    </s-section>
  );
}

function ActivityLog({ log, open = false }: { log: LogLine[]; open?: boolean }) {
  if (!log?.length) return null;
  const lines = [...log].reverse();
  return (
    <details open={open}>
      <summary style={{ cursor: "pointer" }}>Activity log ({log.length})</summary>
      <div
        style={{
          maxHeight: 180,
          overflowY: "auto",
          marginTop: 6,
          fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
          fontSize: 12,
          lineHeight: 1.5,
        }}
      >
        {lines.map((l, i) => (
          <div key={`${l.at}-${i}`}>
            <span style={{ color: "#6d7175" }}>{clock(l.at)}</span> {l.m}
          </div>
        ))}
      </div>
    </details>
  );
}
