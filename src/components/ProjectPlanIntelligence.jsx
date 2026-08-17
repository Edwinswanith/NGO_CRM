import { FileText, ShieldCheck, WarningCircle } from "@phosphor-icons/react";
import { EmptyState, StatusBadge } from "./ui.jsx";

function sourceExcerpt(record) {
  return record.sourceRefs?.[0]?.excerpt || "Source excerpt unavailable";
}

function TargetTable({ rows }) {
  const periodLabels = [
    ...new Set(rows.flatMap((row) => row.periods?.map((period) => period.label) || [])),
  ];
  return (
    <div className="plan-intelligence-table-scroll">
      <table className="plan-intelligence-table">
        <thead>
          <tr>
            <th>Metric</th>
            {periodLabels.map((label) => (
              <th key={label}>{label}</th>
            ))}
            <th>Total</th>
            <th>Basis</th>
            <th>Status</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row._id || row.id}>
              <td>
                <strong>{row.metric}</strong>
                <small>{row.unit}</small>
                {row.reviewNote && (
                  <small className="target-review-note">{row.reviewNote}</small>
                )}
              </td>
              {periodLabels.map((label) => (
                <td key={label}>
                  {row.periods?.find((period) => period.label === label)
                    ?.targetValue ?? "—"}
                </td>
              ))}
              <td>
                <strong>{row.total}</strong>
              </td>
              <td>
                <button
                  type="button"
                  className="source-chip"
                  title={sourceExcerpt(row)}
                >
                  <FileText size={14} /> Contractual
                </button>
              </td>
              <td>
                <StatusBadge>
                  {(row.status || "NOT_CONFIRMED").replaceAll("_", " ")}
                </StatusBadge>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function ProjectTargets({ rows = [] }) {
  if (!rows.length)
    return (
      <EmptyState
        title="No quarterly target profile extracted"
        description="Targets remain absent until a source table supplies explicit period values."
      />
    );
  const financeRows = rows.filter((row) => row.metricType === "FINANCE");
  const deliveryRows = rows.filter((row) => row.metricType !== "FINANCE");
  return (
    <section className="plan-intelligence-card" aria-labelledby="target-profile-title">
      <header>
        <div>
          <h2 id="target-profile-title">Contract targets</h2>
          <p>Quarterly values kept separate from schedule activities.</p>
        </div>
        <StatusBadge>{rows.length} source-backed metrics</StatusBadge>
      </header>
      {financeRows.length > 0 && <TargetTable rows={financeRows} />}
      {deliveryRows.length > 0 && <TargetTable rows={deliveryRows} />}
    </section>
  );
}

export function ProjectControls({ rows = [] }) {
  if (!rows.length)
    return (
      <EmptyState
        title="No contract controls extracted"
        description="The system will not insert generic controls when the source does not support them."
      />
    );
  return (
    <section className="plan-intelligence-card" aria-labelledby="control-profile-title">
      <header>
        <div>
          <h2 id="control-profile-title">PM controls</h2>
          <p>Contractual controls and deterministic thresholds, with citations.</p>
        </div>
        <StatusBadge>{rows.length} controls</StatusBadge>
      </header>
      <div className="control-register">
        {rows.map((row) => (
          <article key={row._id || row.id}>
            <span className="control-register__icon">
              <ShieldCheck size={19} />
            </span>
            <div>
              <div className="control-register__title">
                <strong>{row.title}</strong>
                <span className="action-row">
                  <StatusBadge>{row.assertionType}</StatusBadge>
                  <StatusBadge>
                    {(row.status || "NOT_CONFIRMED").replaceAll("_", " ")}
                  </StatusBadge>
                </span>
              </div>
              <p>{sourceExcerpt(row)}</p>
              <small>
                {row.category.replaceAll("_", " ")}
                {row.threshold != null ? ` · ${row.threshold}% threshold` : ""}
                {row.durationMonths ? ` · ${row.durationMonths} months` : ""}
                {row.retentionYears ? ` · ${row.retentionYears} years` : ""}
              </small>
            </div>
          </article>
        ))}
      </div>
    </section>
  );
}

export function SourcePackageNotice({ sourcePackage }) {
  if (!sourcePackage) return null;
  const partial = sourcePackage.status !== "COMPLETE";
  return (
    <div className={`source-package-notice ${partial ? "is-partial" : ""}`}>
      {partial ? <WarningCircle size={21} /> : <ShieldCheck size={21} />}
      <div>
        <strong>
          {partial ? "Operational source package is partial" : "Source package accounted for"}
        </strong>
        <p>
          {sourcePackage.uploadedAssetCount || 0} uploaded file(s) and {" "}
          {sourcePackage.embeddedAssetCount || 0} embedded Office source(s) were checked.
          {partial
            ? ` ${sourcePackage.unreadableEmbeddedObjectCount || 0} embedded object(s) require a separate upload before the operational Gantt can be called complete.`
            : " All detected embedded Office sources were parsed."}
        </p>
      </div>
    </div>
  );
}
