import { type ComponentProps, type ReactNode, useEffect, useId, useRef } from 'react';
import type { ApiError } from '../lib/trpc.ts';

const cx = (...classes: (string | false | undefined)[]) => classes.filter(Boolean).join(' ');

const BUTTON = {
  primary: 'bg-brand text-white hover:bg-brand-deep',
  secondary: 'border border-line bg-surface text-ink hover:border-brand-mid hover:bg-brand-wash',
  quiet: 'text-brand underline-offset-4 hover:underline',
  danger: 'bg-danger text-white hover:brightness-90',
};
export const buttonClass = (variant: keyof typeof BUTTON = 'secondary', small = false) =>
  cx('inline-flex items-center justify-center rounded-md font-semibold whitespace-nowrap transition-colors disabled:cursor-not-allowed disabled:opacity-50',
    variant === 'quiet' ? 'text-sm' : small ? 'px-3 py-1.5 text-sm' : 'px-4 py-2 text-sm', BUTTON[variant]);

export function Button({ variant, small, busy, children, className, ...props }: ComponentProps<'button'> & {
  variant?: keyof typeof BUTTON; small?: boolean; busy?: boolean;
}) {
  return (
    <button type="button" {...props} disabled={busy || props.disabled} aria-busy={busy} className={cx(buttonClass(variant, small), className)}>
      {busy ? 'Working…' : children}
    </button>
  );
}

const CONTROL = 'block w-full rounded-md border border-line bg-surface px-3 py-2 text-base sm:text-sm aria-invalid:border-danger';

interface FieldProps { label: string; hint?: ReactNode; error?: string | undefined }

function Field({ label, hint, error, children }: FieldProps & { children: (ids: { id: string; 'aria-describedby': string; 'aria-invalid': boolean }) => ReactNode }) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-sm font-semibold">{label}</label>
      {children({ id, 'aria-describedby': `${id}-note`, 'aria-invalid': Boolean(error) })}
      <p id={`${id}-note`} className={cx('mt-1 text-sm', error ? 'text-danger' : 'text-muted')}>{error ?? hint}</p>
    </div>
  );
}

export function TextField({ label, hint, error, ...input }: FieldProps & ComponentProps<'input'>) {
  return <Field label={label} hint={hint} error={error}>{(ids) => <input {...ids} {...input} className={CONTROL} />}</Field>;
}

export function SelectField({ label, hint, error, children, ...select }: FieldProps & ComponentProps<'select'>) {
  return <Field label={label} hint={hint} error={error}>{(ids) => <select {...ids} {...select} className={CONTROL}>{children}</select>}</Field>;
}

export function Card({ title, actions, children }: { title?: string; actions?: ReactNode; children: ReactNode }) {
  return (
    <section className="rounded-lg border border-line bg-surface">
      {title && (
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-3.5">
          <h2 className="font-semibold">{title}</h2>
          {actions}
        </header>
      )}
      <div className="p-5">{children}</div>
    </section>
  );
}

const TONES = {
  neutral: 'bg-canvas text-muted ring-line',
  progress: 'bg-brand-wash text-brand ring-brand-soft',
  done: 'bg-brand text-white ring-brand',
  warn: 'bg-warn-wash text-warn ring-warn/25',
  danger: 'bg-danger-wash text-danger ring-danger/25',
};
export type Tone = keyof typeof TONES;

const STATUS: Record<string, [Tone, string]> = {
  DRAFT: ['neutral', 'Draft'], OPEN: ['progress', 'Open'], CLOSED: ['done', 'Closed'], EXITED: ['done', 'Exited'], CANCELLED: ['neutral', 'Cancelled'],
  PLEDGED: ['neutral', 'Pledged'], SIGNED: ['progress', 'Signed'], FUNDED: ['done', 'Funded'],
  MATCHED: ['progress', 'Booked'], NEEDS_REVIEW: ['warn', 'Needs review'], UNMATCHED: ['warn', 'Unidentified'],
  IGNORED: ['warn', 'Not booked'], DUPLICATE: ['neutral', 'Already recorded'],
  DUE: ['warn', 'Due'], OVERDUE: ['danger', 'Overdue'], FILED: ['done', 'Filed'], FILED_LATE: ['warn', 'Filed late'],
  FINAL: ['progress', 'Ready to pay'], PAID: ['done', 'Paid'],
  NOT_STARTED: ['neutral', 'Not started'], PENDING: ['warn', 'Pending'], APPROVED: ['progress', 'Approved'], REJECTED: ['danger', 'Rejected'],
};

export function Badge({ tone, children }: { tone: Tone; children: ReactNode }) {
  return <span className={cx('inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold whitespace-nowrap ring-1 ring-inset', TONES[tone])}>{children}</span>;
}
export function StatusBadge({ status }: { status: string }) {
  const [tone, label] = STATUS[status] ?? ['neutral', status];
  return <Badge tone={tone}>{label}</Badge>;
}

export function ErrorNote({ error }: { error: ApiError }) {
  if (!error) return null;
  return <p role="alert" className="rounded-md bg-danger-wash px-3 py-2 text-sm text-danger">{error.message}</p>;
}

/** Loading and error states for a query, so pages only render the happy path. */
export function Pending({ error }: { error: ApiError }) {
  return error ? <ErrorNote error={error} /> : <p className="py-10 text-center text-sm text-muted" role="status">Loading…</p>;
}

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <title>{`${title} · Tranche`}</title>
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-balance">{title}</h1>
        {subtitle && <div className="mt-1 text-muted">{subtitle}</div>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

/** Render only while open: mounting opens it, and its state resets every time. */
export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  return (
    <dialog ref={ref} aria-labelledby={titleId} onCancel={(e) => { e.preventDefault(); onClose(); }}
      className="m-auto w-[min(32rem,calc(100vw-2rem))] rounded-lg bg-surface p-0 text-ink shadow-xl">
      <header className="flex items-start justify-between gap-4 border-b border-line px-5 py-4">
        <h2 id={titleId} className="font-semibold">{title}</h2>
        <button type="button" onClick={onClose} aria-label="Close" className="-m-2 p-2 leading-none text-muted hover:text-ink">✕</button>
      </header>
      <div className="p-5">{children}</div>
    </dialog>
  );
}

export function Facts({ items }: { items: readonly (readonly [string, ReactNode])[] }) {
  return (
    <dl className="grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-3 lg:grid-cols-4">
      {items.map(([label, value]) => (
        <div key={label}>
          <dt className="text-sm text-muted">{label}</dt>
          <dd className="font-semibold tabular-nums">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Table on wide screens; each row becomes a labelled block on phones. */
export function Table({ columns, children }: { columns: readonly { label: string; right?: boolean }[]; children: ReactNode }) {
  return (
    <table className="w-full text-sm max-lg:block">
      <thead className="max-lg:hidden">
        <tr className="border-b border-line text-muted">
          {columns.map((c) => <th key={c.label} scope="col" className={cx('pr-4 pb-2 font-medium last:pr-0', c.right ? 'text-right' : 'text-left')}>{c.label}</th>)}
        </tr>
      </thead>
      <tbody className="divide-y divide-line max-lg:block">{children}</tbody>
    </table>
  );
}
export const Row = ({ children }: { children: ReactNode }) => (
  <tr className="align-top max-lg:grid max-lg:grid-cols-2 max-lg:gap-x-4 max-lg:gap-y-3 max-lg:py-4">{children}</tr>
);
export function Cell({ label, right, wide, children }: { label?: string; right?: boolean; wide?: boolean; children: ReactNode }) {
  return (
    <td className={cx('max-lg:block lg:py-3 lg:pr-4 lg:last:pr-0', right && 'tabular-nums lg:text-right', wide && 'max-lg:col-span-2')}>
      {label && <span className="block text-xs text-muted lg:hidden">{label}</span>}
      {children}
    </td>
  );
}
