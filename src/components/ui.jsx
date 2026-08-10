import { useEffect, useId, useRef, useState } from "react";
import {
  ArrowRight,
  CaretDown,
  Check,
  CheckCircle,
  Clock,
  Info,
  MagnifyingGlass,
  Warning,
  WarningCircle,
  X,
} from "@phosphor-icons/react";

export function StatusBadge({ children, tone }) {
  const text = Array.isArray(children)
    ? children.filter((child) => child != null).join("")
    : String(children ?? "Unknown");
  const inferred =
    tone ||
    (/on track|active|approved|verified|completed|healthy|scheduled/i.test(text)
      ? "positive"
      : /blocked|blocker|overdue|failed|at risk|rejected|missing/i.test(text)
        ? "danger"
        : /watch|pending|review|contributing|draft|due/i.test(text)
          ? "warning"
          : /ai|governance/i.test(text)
            ? "purple"
            : "info");
  return <span className={`status status--${inferred}`}>{text}</span>;
}

export function ProgressBar({ value = 0, tone = "teal", label = true }) {
  const safe = Math.round(Math.max(0, Math.min(100, Number(value) || 0)));
  return (
    <div
      className="progress-wrap"
      role="progressbar"
      aria-label={`${safe}% complete`}
      aria-valuemin="0"
      aria-valuemax="100"
      aria-valuenow={safe}
    >
      {label && <span className="progress-label">{safe}%</span>}
      <div className="progress-track">
        <span
          className={`progress-fill progress-fill--${tone}`}
          style={{ width: `${safe}%` }}
        />
      </div>
    </div>
  );
}

export function Avatar({ name, size = "md" }) {
  const initials = String(name || "User")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0])
    .join("")
    .toUpperCase();
  return (
    <span className={`avatar avatar--${size}`} aria-hidden="true">
      {initials}
    </span>
  );
}

export function MetricCard({ icon: Icon, value, label, note, tone = "teal" }) {
  return (
    <article className="metric-card">
      <span className={`metric-icon metric-icon--${tone}`}>
        {Icon && <Icon size={26} weight="regular" />}
      </span>
      <span className="metric-content">
        <strong className={`metric-value metric-value--${tone}`}>
          {value}
        </strong>
        <span className="metric-label">{label}</span>
        {note && <small>{note}</small>}
      </span>
    </article>
  );
}

export function PageHeader({ eyebrow, title, description, action, children }) {
  return (
    <header className="page-header">
      <div>
        {eyebrow && <span className="eyebrow">{eyebrow}</span>}
        <h1>{title}</h1>
        {description && <p>{description}</p>}
        {children}
      </div>
      {action && <div className="page-header__action">{action}</div>}
    </header>
  );
}

export function TabList({ items, value, onChange, label = "Record sections" }) {
  return (
    <div className="tabs" role="tablist" aria-label={label}>
      {items.map((item) => {
        const option =
          typeof item === "string" ? { value: item, label: item } : item;
        const selected = value === option.value;
        return (
          <button
            key={option.value}
            type="button"
            role="tab"
            aria-selected={selected}
            className={`tab ${selected ? "tab--active" : ""}`}
            onClick={() => onChange(option.value)}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

export function SectionCard({
  title,
  subtitle,
  action,
  children,
  className = "",
  collapsible = false,
  defaultCollapsed = false,
}) {
  const [collapsed, setCollapsed] = useState(
    Boolean(collapsible && defaultCollapsed),
  );
  const bodyId = useId();
  return (
    <section
      className={`section-card ${collapsed ? "section-card--collapsed" : ""} ${className}`}
    >
      {(title || action) && (
        <header className="section-card__header">
          {collapsible ? (
            <button
              type="button"
              className="section-card__toggle"
              aria-expanded={!collapsed}
              aria-controls={bodyId}
              onClick={() => setCollapsed((value) => !value)}
            >
              <span>
                {title && <h2>{title}</h2>}
                {subtitle && <p>{subtitle}</p>}
              </span>
              <CaretDown
                size={18}
                className="section-card__caret"
                aria-hidden="true"
              />
            </button>
          ) : (
            <div>
              {title && <h2>{title}</h2>}
              {subtitle && <p>{subtitle}</p>}
            </div>
          )}
          {action && (
            <div onClick={(event) => event.stopPropagation()}>{action}</div>
          )}
        </header>
      )}
      {!collapsed && (
        <div id={bodyId} className="section-card__body">
          {children}
        </div>
      )}
    </section>
  );
}

export function Button({
  variant = "primary",
  size = "md",
  icon: Icon,
  children,
  className = "",
  ...props
}) {
  return (
    <button
      className={`button button--${variant} button--${size} ${className}`}
      {...props}
    >
      {Icon && <Icon size={18} weight="regular" />}
      {children}
    </button>
  );
}

export function IconButton({ label, children, ...props }) {
  return (
    <button className="icon-button" aria-label={label} title={label} {...props}>
      {children}
    </button>
  );
}

export function SearchField({
  value,
  onChange,
  placeholder = "Search",
  onSubmit,
}) {
  return (
    <form
      className="search-field"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit?.();
      }}
    >
      <MagnifyingGlass size={18} />
      <input
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        aria-label={placeholder}
      />
    </form>
  );
}

export function LoadingState({ rows = 5 }) {
  return (
    <div className="loading-state" aria-live="polite" aria-label="Loading">
      <span className="sr-only">Loading</span>
      {Array.from({ length: rows }, (_, index) => (
        <span key={index} className="skeleton-row" />
      ))}
    </div>
  );
}

export function EmptyState({
  title = "Nothing here yet",
  description = "Create the first record or adjust your filters.",
  action,
}) {
  return (
    <div className="empty-state">
      <Info size={28} />
      <h3>{title}</h3>
      <p>{description}</p>
      {action}
    </div>
  );
}

export function InlineError({ message, onRetry }) {
  return (
    <div className="inline-error" role="alert">
      <WarningCircle size={22} />
      <div>
        <strong>Something needs attention</strong>
        <p>{message}</p>
      </div>
      {onRetry && (
        <Button variant="secondary" size="sm" onClick={onRetry}>
          Retry
        </Button>
      )}
    </div>
  );
}

export function Drawer({
  open,
  title,
  description,
  onClose,
  children,
  footer,
}) {
  const dialogRef = useRef(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(() => {
    if (!open) return undefined;
    const previousFocus = document.activeElement;
    const dialog = dialogRef.current;
    const focusableSelector =
      'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [href], [tabindex]:not([tabindex="-1"])';
    const primaryFieldSelector =
      "input:not([disabled]), select:not([disabled]), textarea:not([disabled])";
    const focusFirst = () => {
      const preferred = dialog?.querySelector(primaryFieldSelector);
      if (preferred) {
        preferred.focus();
        return;
      }
      const fallback = dialog?.querySelector(focusableSelector);
      if (fallback) fallback.focus();
      else dialog?.focus();
    };
    const frame = requestAnimationFrame(focusFirst);
    const handleKeyDown = (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onCloseRef.current();
        return;
      }
      if (event.key !== "Tab" || !dialog) return;
      const focusable = [...dialog.querySelectorAll(focusableSelector)];
      if (!focusable.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("keydown", handleKeyDown);
      previousFocus?.focus?.();
    };
  }, [open]);
  if (!open) return null;
  return (
    <div
      className="overlay"
      role="presentation"
      onMouseDown={(event) => event.target === event.currentTarget && onClose()}
    >
      <aside
        ref={dialogRef}
        className="drawer"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
      >
        <header>
          <div>
            <h2>{title}</h2>
            {description && <p>{description}</p>}
          </div>
          <IconButton label="Close" onClick={onClose}>
            <X size={20} />
          </IconButton>
        </header>
        <div className="drawer__body">{children}</div>
        {footer && <footer>{footer}</footer>}
      </aside>
    </div>
  );
}

export function Toast({ toast, onClose }) {
  if (!toast) return null;
  const Icon = toast.tone === "danger" ? Warning : CheckCircle;
  return (
    <div className={`toast toast--${toast.tone || "positive"}`} role="status">
      <Icon size={22} />
      <span>{toast.message}</span>
      <IconButton label="Dismiss" onClick={onClose}>
        <X size={18} />
      </IconButton>
    </div>
  );
}

export function WorkflowSteps({ steps, current }) {
  return (
    <ol className="workflow-steps">
      {steps.map((step, index) => {
        const state =
          index < current
            ? "complete"
            : index === current
              ? "current"
              : "future";
        return (
          <li key={step} className={`workflow-step workflow-step--${state}`}>
            <span>
              {state === "complete" ? (
                <Check size={14} weight="bold" />
              ) : (
                index + 1
              )}
            </span>
            <small>{step}</small>
          </li>
        );
      })}
    </ol>
  );
}

export function ActivityItem({
  icon: Icon = Clock,
  title,
  meta,
  tone = "blue",
  action,
}) {
  return (
    <div className="activity-item">
      <span className={`activity-icon activity-icon--${tone}`}>
        <Icon size={18} />
      </span>
      <div>
        <strong>{title}</strong>
        {meta && <small>{meta}</small>}
      </div>
      {action || <ArrowRight size={16} className="activity-arrow" />}
    </div>
  );
}
