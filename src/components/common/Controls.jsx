import { useId, useMemo, useState } from 'react';
import { sampleMetadataFields } from '../../data/dataset.js';

export function Field({ label, hint, children }) {
  return (
    <div className="field">
      {label && <span className="field-label">{label}</span>}
      {children}
      {hint && <span className="hint">{hint}</span>}
    </div>
  );
}

export function Select({ label, hint, value, onChange, options, disabled }) {
  const id = useId();
  return (
    <div className="field">
      {label && <label htmlFor={id}>{label}</label>}
      <select id={id} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
        {options.map((o) =>
          typeof o === 'string' ? (
            <option key={o} value={o}>
              {o}
            </option>
          ) : (
            <option key={o.value} value={o.value} disabled={o.disabled}>
              {o.label}
            </option>
          ),
        )}
      </select>
      {hint && <span className="hint">{hint}</span>}
    </div>
  );
}

export function NumberField({ label, hint, value, onChange, min, max, step = 'any', disabled, placeholder }) {
  const id = useId();
  return (
    <div className="field">
      {label && <label htmlFor={id}>{label}</label>}
      <input
        id={id}
        type="number"
        value={value ?? ''}
        min={min}
        max={max}
        step={step}
        disabled={disabled}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value === '' ? null : Number(e.target.value))}
      />
      {hint && <span className="hint">{hint}</span>}
    </div>
  );
}

export function Check({ label, checked, onChange, disabled, hint }) {
  return (
    <label className="check">
      <input type="checkbox" checked={!!checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span>
        {label}
        {hint && (
          <>
            <br />
            <span className="muted small">{hint}</span>
          </>
        )}
      </span>
    </label>
  );
}

/** A group of native radio buttons. */
export function Segmented({ value, onChange, options }) {
  const name = useId();
  return (
    <div className="seg" role="radiogroup">
      {options.map((o) => (
        <label key={o.value}>
          <input type="radio" name={name} value={o.value} checked={value === o.value} onChange={() => onChange(o.value)} />
          {o.label}
        </label>
      ))}
    </div>
  );
}

export function Alert({ kind = 'info', children, title }) {
  return (
    <div className={`alert ${kind}`} role={kind === 'error' ? 'alert' : 'status'}>
      {title && <strong>{title} </strong>}
      {children}
    </div>
  );
}

export function Progress({ value = null }) {
  return (
    <div className={`progress ${value === null ? 'indeterminate' : ''}`} role="progressbar" aria-valuenow={value ?? undefined}>
      <div style={value === null ? undefined : { width: `${Math.round(value * 100)}%` }} />
    </div>
  );
}

export function Busy({ label = 'Working…' }) {
  return (
    <div className="row muted small">
      <span className="spinner" /> {label}
    </div>
  );
}

export function Stat({ label, value, sub }) {
  return (
    <div className="stat">
      <div className="label">{label}</div>
      <div className="value">{value}</div>
      {sub && <div className="sub">{sub}</div>}
    </div>
  );
}

/** Dropdown of sample metadata fields (+ annotation fields) for colouring. */
export function ColorBySelect({ samples, value, onChange, label = 'Colour by', allowNone = true }) {
  const options = useMemo(() => {
    const fields = sampleMetadataFields(samples).filter((f) => f.key !== 'name' && f.unique > 1 && f.unique < samples.length + 1);
    const opts = fields.map((f) => ({
      value: f.key,
      label: `${f.key} (${f.unique}${f.numeric && f.unique > 8 ? ', numeric' : ''})`,
    }));
    return allowNone ? [{ value: '', label: 'None' }, ...opts] : opts;
  }, [samples, allowNone]);
  return <Select label={label} value={value} onChange={onChange} options={options} />;
}

export function Tabs({ tabs, value, onChange }) {
  return (
    <div className="tabs" role="tablist">
      {tabs.map((t) => (
        <button key={t.value} role="tab" aria-selected={value === t.value} className={value === t.value ? 'on' : ''} onClick={() => onChange(t.value)}>
          {t.label}
        </button>
      ))}
    </div>
  );
}

/** Small hook for local tab state. */
export function useTab(initial) {
  return useState(initial);
}

export function StaleNotice({ result, qcVersion, onRerun }) {
  if (!result || result.qcVersion === qcVersion) return null;
  return (
    <Alert kind="warn">
      QC settings changed since this result was computed.{' '}
      <button className="btn small" onClick={onRerun}>
        Re-run
      </button>
    </Alert>
  );
}
