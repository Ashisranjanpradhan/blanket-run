import type { ReactNode, FormEvent } from 'react';
export function Directions({ site }: { site: { lat: number; lng: number } }) {
  return (
    <a
      href={`https://www.google.com/maps/dir/?api=1&destination=${site.lat},${site.lng}`}
      className="btn"
      target="_blank"
      rel="noreferrer"
    >
      Directions ↗
    </a>
  );
}
export function Field({
  name,
  label,
  value,
  options,
  type = 'text',
  optional = false,
  min,
  max,
}: {
  name: string;
  label: string;
  value?: string | number;
  options?: readonly (string | [string, string])[];
  type?: string;
  optional?: boolean;
  min?: number;
  max?: number;
}) {
  return (
    <label className="field">
      {label}
      {options ? (
        <select name={name} required={!optional} defaultValue={value}>
          {options.map((o) => {
            const [k, v] = typeof o === 'string' ? [o, o.replaceAll('_', ' ')] : o;
            return (
              <option key={k} value={k}>
                {v}
              </option>
            );
          })}
        </select>
      ) : (
        <input
          name={name}
          defaultValue={value}
          required={!optional}
          type={type}
          min={min}
          max={max}
          step={type === 'number' && min !== undefined && min < 0 ? 'any' : undefined}
        />
      )}
    </label>
  );
}
export function Form({
  children,
  submit,
  save,
}: {
  children: ReactNode;
  submit: string;
  save: (values: Record<string, string>) => Promise<boolean>;
}) {
  async function send(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const values = Object.fromEntries(new FormData(form)) as Record<string, string>;
    if (await save(values)) {
      form.reset();
      form.closest('details')?.removeAttribute('open');
    }
  }
  return (
    <form className="fields" onSubmit={(e) => void send(e)}>
      {children}
      <button type="submit" className="btn btn-primary">
        {submit}
      </button>
    </form>
  );
}
export function Title({ title, sub }: { title: string; sub: string }) {
  return (
    <div className="page-header">
      <div>
        <h1 id="main-heading" tabIndex={-1}>
          {title}
        </h1>
        <p className="subtitle">{sub}</p>
      </div>
    </div>
  );
}
export function Metrics({ items }: { items: [string, number | string][] }) {
  return (
    <div className="metrics">
      {items.map(([label, n]) => (
        <div key={label}>
          <strong>{n}</strong>
          {label}
        </div>
      ))}
    </div>
  );
}
