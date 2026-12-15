import { Select } from '../common/Controls.jsx';

export function ScalingSelect({ value, onChange, label = 'Feature scaling' }) {
  return (
    <Select
      label={label}
      value={value}
      onChange={onChange}
      options={[
        { value: 'center', label: 'Center (covariance)' },
        { value: 'autoscale', label: 'Autoscale / unit variance (correlation)' },
        { value: 'pareto', label: 'Pareto (÷ √sd)' },
        { value: 'none', label: 'None' },
      ]}
      hint="Autoscale gives every feature equal weight; center keeps high-variance features dominant."
    />
  );
}

export function LinkageSelect({ value, onChange }) {
  return (
    <Select
      label="Linkage"
      value={value}
      onChange={onChange}
      options={[
        { value: 'average', label: 'Average (UPGMA)' },
        { value: 'complete', label: 'Complete' },
        { value: 'single', label: 'Single' },
        { value: 'ward', label: 'Ward (ward.D2)' },
      ]}
    />
  );
}

export function MetricSelect({ value, onChange, disabled, hint }) {
  return (
    <Select
      label="Distance"
      value={value}
      onChange={onChange}
      disabled={disabled}
      hint={hint}
      options={[
        { value: 'euclidean', label: 'Euclidean' },
        { value: 'correlation', label: 'Correlation (1 − r)' },
        { value: 'cosine', label: 'Cosine (1 − cos)' },
        { value: 'manhattan', label: 'Manhattan' },
      ]}
    />
  );
}
