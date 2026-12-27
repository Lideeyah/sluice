import { useEffect, useRef, useState, type ReactNode } from "react";
import type { Tone } from "../words.js";

const ICONS = {
  copy: "M 5.5 5.5 V 2.5 H 13.5 V 10.5 H 10.5 M 2.5 5.5 H 10.5 V 13.5 H 2.5 Z",
  check: "M 3 8.5 L 6.5 12 L 13 4.5",
  arrow: "M 2 8 H 13 M 9 4 L 13 8 L 9 12",
  right: "M 6 3.5 L 10.5 8 L 6 12.5",
  down: "M 3.5 6 L 8 10.5 L 12.5 6",
  close: "M 3.5 3.5 L 12.5 12.5 M 12.5 3.5 L 3.5 12.5",
} as const;

export function Icon({ name, className }: { name: keyof typeof ICONS; className?: string }) {
  return (
    <svg className={className} width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
      <path d={ICONS[name]} />
    </svg>
  );
}

/** Flips to a check mark for 1200ms. No toast. */
export function Copy({ value, label }: { value: string; label: string }) {
  const [done, setDone] = useState(false);
  const timer = useRef<number>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  return (
    <button
      type="button"
      className={`icon-button${done ? " icon-button--done" : ""}`}
      aria-label={done ? "Copied" : `Copy ${label}`}
      onClick={() => {
        void navigator.clipboard.writeText(value).then(() => {
          setDone(true);
          clearTimeout(timer.current);
          timer.current = window.setTimeout(() => setDone(false), 1_200);
        });
      }}
    >
      <Icon name={done ? "check" : "copy"} />
    </button>
  );
}

export function Badge({ tone = "neutral", children }: { tone?: Tone; children: ReactNode }) {
  return <span className={`badge badge--${tone} t-micro`}>{children}</span>;
}

/** Fades the old content out as the new fades in. */
export function CrossFade({ id, children }: { id: string; children: ReactNode }) {
  const shown = useRef({ id, children });
  const [leaving, setLeaving] = useState<{ id: string; children: ReactNode }>();
  useEffect(() => {
    if (shown.current.id === id) {
      shown.current = { id, children };
      return;
    }
    setLeaving(shown.current);
    shown.current = { id, children };
    const timer = setTimeout(() => setLeaving(undefined), 120);
    return () => clearTimeout(timer);
  }, [id, children]);
  return (
    <span className="crossfade">
      {leaving && leaving.id !== id && (
        <span key={leaving.id} data-leaving aria-hidden="true">
          {leaving.children}
        </span>
      )}
      <span key={id}>{children}</span>
    </span>
  );
}

/** Contents exist only while open, so what is hidden is genuinely not on the page. */
export function Disclosure({ label, children, open: initial = false }: { label: string; children: ReactNode; open?: boolean }) {
  const [open, setOpen] = useState(initial);
  return (
    <details className="disclosure" open={open} onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="t-label">
        <Icon name="right" />
        {label}
      </summary>
      {open && <div className="disclosure__body">{children}</div>}
    </details>
  );
}

export function Code({ children, label, tall = false }: { children: string; label: string; tall?: boolean }) {
  return (
    <div className={`code${tall ? " code--tall" : ""}`}>
      {/* Focusable so that a long line can be scrolled from the keyboard. */}
      <pre tabIndex={0} role="region" aria-label={label}>
        <code>{children}</code>
      </pre>
      <Copy value={children} label={label} />
    </div>
  );
}

export function Loading({ label }: { label: string }) {
  return (
    <div className="loading" role="progressbar" aria-label={label} />
  );
}

export function Select({
  id,
  value,
  onChange,
  options,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  options: { value: string; label: string }[];
}) {
  return (
    <div className="select">
      <select id={id} className="input" value={value} onChange={(event) => onChange(event.target.value)}>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      <Icon name="down" />
    </div>
  );
}

export function Hash({ hash, url, label = "transaction reference" }: { hash: string; url: string; label?: string }) {
  return (
    <span className="chip__address">
      <a className="t-data" href={url} target="_blank" rel="noreferrer" title={hash}>
        {hash.slice(0, 8)}…{hash.slice(-6)}
        <span className="sr-only"> (opens a public explorer)</span>
      </a>
      <Copy value={hash} label={label} />
    </span>
  );
}
