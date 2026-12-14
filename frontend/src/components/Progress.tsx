import { useEffect, useState } from "react";
import type { AutoWork } from "../game/hooks";

/** A live progress line: spinner, what is happening, and (for decryptions) elapsed time and retries. */
export function Progress({ label, work }: { label: string; work?: AutoWork | null }) {
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 500);
    return () => clearInterval(t);
  }, []);
  const secs = work ? Math.floor((Date.now() - work.since) / 1000) : null;
  return (
    <div className="progress" role="status" aria-live="polite">
      <span className="spinner" aria-hidden />
      <div>
        <div>{label}</div>
        {secs !== null && (
          <div className="tiny muted">
            {secs}s{work && work.attempt > 1 ? ` · retry ${work.attempt - 1}` : ""}
          </div>
        )}
      </div>
    </div>
  );
}
