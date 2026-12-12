import { useState } from "react";

const jobPortals = [
  "Volnamista.cz (Seznam)",
  "Prace.cz",
  "Jobstack.it",
  "StartupJobs.cz",
  "JenPrace.cz",
  "ITjobs.cz",
  "Dobraprace.cz",
  "PraceZaRohem.cz",
  "Easy-prace.cz",
  "Profesia.cz",
] as const;

export default function OtherJobPortals(): JSX.Element {
  const [portal, setPortal] = useState<string>(jobPortals[0]);

  return (
    <div className="module-stack">
      <section className="glass-card" aria-label="Other Job Portals">
        <div className="card-header">
          <div>
            <h2>Secondary Czech Job Portals</h2>
            <p className="hint">
              Additional job boards kept on standby alongside the primary
              Jobs.cz collector.
            </p>
          </div>
          <span className="status-chip muted">Standby</span>
        </div>

        <div className="portal-selector">
          <label className="field">
            <span id="job-portal-label">Select portal</span>
            <select
              aria-labelledby="job-portal-label"
              value={portal}
              onChange={(event) => setPortal(event.target.value)}
            >
              {jobPortals.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          </label>

          <p className="message info" role="status">
            <strong>{portal}</strong> — Collector adapter is not implemented
            yet.
          </p>
        </div>

        <div className="portal-grid">
          {jobPortals.map((name) => (
            <button
              key={name}
              type="button"
              className={
                portal === name ? "portal-tile active" : "portal-tile"
              }
              onClick={() => setPortal(name)}
            >
              <span>{name}</span>
              <span className="portal-tile-badge">Planned</span>
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}
