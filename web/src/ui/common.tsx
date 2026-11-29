import type { ComponentChildren, CSSProperties } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { Icon, i } from "../icons";

type Click = (e: MouseEvent) => void;

export function Button({ icon, children, onClick, kind = "filled", disabled, class: cls, title }: {
  icon?: string;
  children: ComponentChildren;
  onClick?: Click;
  kind?: "filled" | "tonal" | "outlined" | "text";
  disabled?: boolean;
  class?: string;
  title?: string;
}) {
  const k = kind === "filled" ? "" : kind;
  return (
    <button type="button" class={`btn state ${k} ${icon ? "with-icon" : ""} ${cls ?? ""}`} onClick={onClick} disabled={disabled} title={title}>
      {icon && <Icon path={icon} size={18} />}
      {children}
    </button>
  );
}

export function IconButton({ icon, label, onClick, size = "normal", class: cls, disabled, style, iconSize = 24 }: {
  icon: string;
  label: string;
  onClick?: Click;
  size?: "normal" | "small" | "tiny" | "outlined";
  class?: string;
  disabled?: boolean;
  style?: CSSProperties;
  iconSize?: number;
}) {
  return (
    <button type="button" class={`icon-btn state ${size === "normal" ? "" : size} ${cls ?? ""}`} onClick={onClick} aria-label={label} title={label} disabled={disabled} style={style}>
      <Icon path={icon} size={iconSize} />
    </button>
  );
}

export function Chip({ icon, children, onClick, elevated, loading }: { icon?: string; children: ComponentChildren; onClick?: Click; elevated?: boolean; loading?: boolean }) {
  return (
    <button type="button" class={`chip state ${elevated ? "elevated" : ""} ${icon || loading ? "with-icon" : ""}`} onClick={onClick}>
      {loading ? <span class="spinner small" /> : icon && <Icon path={icon} size={18} />}
      {children}
    </button>
  );
}

export function FilterChip({ selected, icon, children, onClick }: { selected: boolean; icon?: string; children: ComponentChildren; onClick?: Click }) {
  return (
    <button type="button" class={`chip filter state ${selected ? "selected" : ""} ${icon || selected ? "with-icon" : ""}`} onClick={onClick} aria-pressed={selected}>
      {icon ? <Icon path={icon} size={18} /> : selected && <Icon path={i("check")} size={18} />}
      {children}
    </button>
  );
}

export function ListItem({ headline, supporting, lead, trail, onClick, class: cls, style }: {
  headline: ComponentChildren;
  supporting?: ComponentChildren;
  lead?: ComponentChildren;
  trail?: ComponentChildren;
  onClick?: Click;
  class?: string;
  style?: CSSProperties;
}) {
  const content = (
    <>
      {lead != null && <span class="lead">{lead}</span>}
      <span class="text">
        <span class="headline">{headline}</span>
        {supporting != null && supporting !== "" && <span class="supporting">{supporting}</span>}
      </span>
      {trail != null && <span class="trail">{trail}</span>}
    </>
  );
  // A row with its own buttons can't be a button itself.
  return onClick ? (
    <div role="button" tabIndex={0} class={`list-item state ${cls ?? ""}`} onClick={onClick} style={style} onKeyDown={(e) => e.key === "Enter" && onClick(e as any)}>
      {content}
    </div>
  ) : (
    <div class={`list-item ${cls ?? ""}`} style={style}>
      {content}
    </div>
  );
}

export const Switch = ({ on }: { on: boolean }) => <span class={`switch ${on ? "on" : ""}`} role="presentation" />;

export const Checkbox = ({ on }: { on: boolean }) => <span class={`checkbox ${on ? "on" : ""}`}>{on && <Icon path={i("check")} size={16} />}</span>;

export function Segmented<T extends string | boolean>({ options, selected, onSelect }: {
  options: { value: T; label?: string; icon?: string }[];
  selected: T;
  onSelect: (v: T) => void;
}) {
  return (
    <div class="segmented" role="radiogroup">
      {options.map((o) => (
        <button
          type="button"
          role="radio"
          aria-checked={o.value === selected}
          aria-label={o.label}
          title={o.label}
          class={`state ${o.value === selected ? "selected" : ""}`}
          onClick={() => onSelect(o.value)}
        >
          {o.icon ? <Icon path={o.icon} size={20} /> : <>{o.value === selected && <Icon path={i("check")} size={18} />}{o.label}</>}
        </button>
      ))}
    </div>
  );
}

export const Progress = ({ value, style }: { value?: number; style?: CSSProperties }) =>
  value == null ? (
    <div class="progress" style={style} role="progressbar" />
  ) : (
    <div class="progress determinate" style={style} role="progressbar" aria-valuenow={value * 100}>
      <div style={{ width: `${value * 100}%` }} />
    </div>
  );

export const Spinner = ({ size }: { size?: "small" | "medium" }) => <span class={`spinner ${size ?? ""}`} role="progressbar" />;

/** Escape and the browser's back button close the topmost of these. */
const closers: (() => void)[] = [];
/** Whether there's a history entry of ours for the back button to take off. */
let sentinel = false;
let ignorePop = false;

/** One history entry while anything can be closed, so the back button closes it rather than leaving. */
function ensureSentinel() {
  if (closers.length && !sentinel) {
    history.pushState({ mmBack: true }, "");
    sentinel = true;
  }
}

/**
 * Lets the back button (and Escape) close what [onClose] closes while [open], the way the
 * Android back gesture does.
 */
export function useBack(open: boolean, onClose: () => void) {
  const latest = useRef(onClose);
  latest.current = onClose;
  useEffect(() => {
    if (!open) return;
    const close = () => latest.current();
    closers.push(close);
    ensureSentinel();
    return () => {
      const at = closers.lastIndexOf(close);
      if (at >= 0) closers.splice(at, 1);
      // Closed some other way than by going back, and nothing's left: take our entry off again.
      setTimeout(() => {
        if (!closers.length && sentinel) {
          sentinel = false;
          ignorePop = true;
          history.back();
        }
      }, 100);
    };
  }, [open]);
}

window.addEventListener("popstate", () => {
  if (ignorePop) {
    ignorePop = false;
    return;
  }
  sentinel = false;
  closers[closers.length - 1]?.();
  // Something may still be open, for the next press.
  setTimeout(ensureSentinel, 100);
});

window.addEventListener("keydown", (e) => {
  if (e.key !== "Escape" || !closers.length) return;
  const target = e.target as HTMLElement | null;
  if (target?.tagName === "INPUT" && (target as HTMLInputElement).value && !target.closest(".dialog, .modal-sheet, .fullscreen")) return;
  if (sentinel) history.back();
  else closers[closers.length - 1]?.();
});

/** A sheet over everything, from the bottom; pulled down or tapped outside, it goes. */
export function ModalSheet({ onDismiss, children, style }: { onDismiss: () => void; children: ComponentChildren; style?: CSSProperties }) {
  useBack(true, onDismiss);
  const sheet = useRef<HTMLDivElement>(null);
  const drag = useRef<{ y: number; start: number } | null>(null);
  const [offset, setOffset] = useState(0);
  const onDown = (e: PointerEvent) => {
    drag.current = { y: e.clientY, start: performance.now() };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };
  const onMove = (e: PointerEvent) => {
    if (drag.current) setOffset(Math.max(0, e.clientY - drag.current.y));
  };
  const onUp = (e: PointerEvent) => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    const moved = e.clientY - d.y;
    const speed = moved / Math.max(performance.now() - d.start, 1);
    if (moved > (sheet.current?.offsetHeight ?? 400) * 0.3 || speed > 0.8) onDismiss();
    else setOffset(0);
  };
  return (
    <>
      <div class="scrim" onClick={onDismiss} />
      <div
        class="modal-sheet"
        ref={sheet}
        role="dialog"
        style={{ ...style, transform: offset ? `translateY(${offset}px)` : undefined, transition: drag.current ? "none" : "transform 200ms var(--ease)" }}
      >
        <div class="handle-area" onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}>
          <div class="handle" />
        </div>
        {/* On a desktop the sheet is a side panel, with nothing to pull down: closed with this. */}
        <IconButton icon={i("close")} label="Close" onClick={onDismiss} class="sheet-close" />
        <div class="content">{children}</div>
      </div>
    </>
  );
}

export function Dialog({ title, children, actions, onDismiss, narrow }: {
  title?: ComponentChildren;
  children: ComponentChildren;
  actions: ComponentChildren;
  onDismiss: () => void;
  narrow?: boolean;
}) {
  useBack(true, onDismiss);
  return (
    <>
      <div class="scrim dialog-scrim" onClick={onDismiss} />
      <div class={`dialog ${narrow ? "narrow" : ""}`} role="dialog">
        {title && <h2 class="headline-small">{title}</h2>}
        {children}
        <div class="actions">{actions}</div>
      </div>
    </>
  );
}

/** A dialog asking for a name, as for a new list. */
export function NameDialog({ title, initial, onConfirm, onDismiss }: { title: string; initial: string; onConfirm: (name: string) => void; onDismiss: () => void }) {
  const [name, setName] = useState(initial);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => input.current?.focus(), []);
  return (
    <Dialog
      title={title}
      onDismiss={onDismiss}
      narrow
      actions={
        <>
          <Button kind="text" onClick={onDismiss}>Cancel</Button>
          <Button kind="text" disabled={!name.trim()} onClick={() => onConfirm(name)}>Save</Button>
        </>
      }
    >
      <label class="field">
        <input
          ref={input}
          value={name}
          placeholder="Name"
          aria-label="Name"
          onInput={(e) => setName(e.currentTarget.value)}
          onKeyDown={(e) => e.key === "Enter" && name.trim() && onConfirm(name)}
        />
      </label>
    </Dialog>
  );
}

let showToast: (text: string) => void = () => {};

/** A short message at the bottom of the screen, like Android's toasts. */
export const toast = (text: string) => showToast(text);

export function Toasts() {
  const [text, setText] = useState<string | null>(null);
  const timer = useRef<number | undefined>(undefined);
  showToast = (t) => {
    setText(t);
    clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setText(null), 2500);
  };
  return text ? <div class="toast" role="status">{text}</div> : null;
}

/** The current time in millis, moving on every [step] while it's shown. */
export function useNow(step = 10_000): number {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), step);
    const onVisible = () => document.visibilityState === "visible" && setNow(Date.now());
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [step]);
  return now;
}

export function openUrl(url: string) {
  window.open(url, "_blank", "noopener");
}
