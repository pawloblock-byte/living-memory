export function Progress({ value, tone = 'cyan', label }: { value: number; tone?: 'cyan' | 'violet' | 'green' | 'amber'; label?: string }) {
  const pct = Math.round(Math.max(0, Math.min(1, value)) * 100);
  return (
    <div className="progress-wrap" title={label}>
      <div className={`progress progress-${tone}`}>
        <div className="progress-fill" style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}
