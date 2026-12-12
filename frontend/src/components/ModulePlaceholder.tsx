interface ModulePlaceholderProps {
  title: string;
  stage: string;
  summary: string;
  highlights: string[];
  actionLabel?: string;
  onAction?: () => void;
}

export default function ModulePlaceholder({
  title,
  stage,
  summary,
  highlights,
  actionLabel,
  onAction,
}: ModulePlaceholderProps): JSX.Element {
  return (
    <div className="module-stack">
      <section className="glass-card placeholder-card">
        <div className="card-header">
          <div>
            <h2>{title}</h2>
            <p className="hint">{summary}</p>
          </div>
          <span className="status-chip info">{stage}</span>
        </div>

        <ul className="placeholder-list">
          {highlights.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>

        {actionLabel && onAction ? (
          <div className="placeholder-footer">
            <button type="button" className="secondary" onClick={onAction}>
              {actionLabel}
            </button>
          </div>
        ) : null}
      </section>
    </div>
  );
}
