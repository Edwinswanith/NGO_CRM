import {
  CheckCircle,
  CircleNotch,
  Clock,
  Question,
  WarningCircle,
} from "@phosphor-icons/react";
import { ProgressBar, StatusBadge } from "./ui.jsx";

const stageIcon = {
  COMPLETED: CheckCircle,
  RUNNING: CircleNotch,
  FAILED: WarningCircle,
  PENDING: Clock,
  SKIPPED: Clock,
};

export function ContractProcessingStatus({ processing }) {
  const manifest = processing?.manifest || {};
  const questions = processing?.questions || [];
  const needsInput =
    processing?.status === "NEEDS_INPUT" || questions.length > 0;
  const unreadable = Number(manifest.unreadableUnitCount || 0);
  return (
    <section className="contract-processing" aria-live="polite">
      <header className="contract-processing__header">
        <div>
          <span className="eyebrow">Contract processing</span>
          <h2>
            {needsInput
              ? "Your input is needed"
              : "Reading your contract package"}
          </h2>
          <p>
            {needsInput
              ? "The automated checks stopped where the documents were missing, conflicting or unreadable."
              : "Each source unit is routed to a specialist extractor and checked before review."}
          </p>
        </div>
        <StatusBadge>{processing?.status || "RUNNING"}</StatusBadge>
      </header>
      <ProgressBar value={processing?.progress || 0} />
      <div className="contract-processing__coverage">
        <strong>
          {manifest.processedUnitCount || 0} of {manifest.unitCount || 0} source
          units accounted for
        </strong>
        <span>
          {unreadable
            ? `${unreadable} source unit${unreadable === 1 ? "" : "s"} needs attention`
            : "No unreadable source units detected"}
        </span>
      </div>
      <ol className="contract-processing__stages">
        {(processing?.stages || []).map((stage) => {
          const Icon = stageIcon[stage.status] || Clock;
          return (
            <li
              key={stage.id}
              className={`contract-processing__stage contract-processing__stage--${String(
                stage.status || "PENDING",
              ).toLowerCase()}`}
            >
              <Icon
                size={19}
                className={stage.status === "RUNNING" ? "spin" : ""}
              />
              <span>
                <strong>{stage.label}</strong>
                {stage.detail && <small>{stage.detail}</small>}
              </span>
              <StatusBadge>{stage.status}</StatusBadge>
            </li>
          );
        })}
      </ol>
      {questions.length > 0 && (
        <div className="contract-processing__questions">
          {questions.map((question) => (
            <article key={question._id}>
              <Question size={20} />
              <span>
                <strong>{question.prompt}</strong>
                <small>{question.reason}</small>
              </span>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
