"use client";

interface Props {
  progress: number;
  status: string;
  error: string | null;
  onRetry: () => void;
  done: boolean;
}

export function Boot({ progress, status, error, onRetry, done }: Props) {
  return (
    <div className="boot" data-done={done} aria-live="polite" aria-busy={!done && !error}>
      <div className="boot-inner">
        <div className="boot-mark">
          CINE<span style={{ color: "var(--accent)" }}>JAAL</span>
        </div>
        <div className="boot-tag">The interconnected universe of Hindi cinema</div>
        {error ? (
          <>
            <p className="boot-error">{error}</p>
            <button type="button" className="boot-retry" onClick={onRetry}>Try again</button>
          </>
        ) : (
          <>
            <div className="boot-bar">
              <span style={{ width: `${Math.round(progress * 100)}%` }} />
            </div>
            <div className="boot-status">{status}</div>
          </>
        )}
      </div>
    </div>
  );
}
