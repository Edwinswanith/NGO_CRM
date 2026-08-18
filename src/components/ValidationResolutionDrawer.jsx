import { useEffect, useState } from "react";
import { CheckCircle, FileText, UserCircle } from "@phosphor-icons/react";
import { Button, Drawer, StatusBadge } from "./ui.jsx";

export function ValidationResolutionDrawer({
  open,
  issue,
  targetLabel,
  targetValue,
  acknowledgementOnly = false,
  suggestions = [],
  loading = false,
  busy = false,
  onClose,
  onSubmit,
}) {
  const [decision, setDecision] = useState("USE_SOURCE");
  const [sourceUnitId, setSourceUnitId] = useState("");
  const [value, setValue] = useState(targetValue || "");
  const [reason, setReason] = useState("");
  const projectField = String(issue?.path || "").startsWith("project.");
  const documentedDiscrepancy = issue?.code === "SOURCE_VALUE_CONFLICT";

  useEffect(() => {
    if (!open) return;
    setDecision(
      acknowledgementOnly
        ? "ACKNOWLEDGE"
        : documentedDiscrepancy
          ? "ACCEPT_DISCREPANCY"
        : suggestions.length
          ? "USE_SOURCE"
          : "HUMAN_PROVIDED",
    );
    setSourceUnitId(suggestions[0]?.sourceUnitId || "");
    setValue(targetValue || "");
    setReason("");
  }, [
    open,
    issue?.path,
    targetValue,
    suggestions,
    acknowledgementOnly,
    documentedDiscrepancy,
  ]);

  const save = () => {
    onSubmit({
      ...(acknowledgementOnly ? { code: issue.code } : {}),
      decision,
      path: issue.path,
      reason: reason.trim(),
      sourceUnitId: decision === "USE_SOURCE" ? sourceUnitId : undefined,
      value:
        decision === "HUMAN_PROVIDED" && projectField ? value : undefined,
    });
  };

  return (
    <Drawer
      open={open}
      title="Resolve validation item"
      description="Choose how this information should be treated. Every decision is recorded and the proposal is revalidated automatically."
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button
            onClick={save}
            disabled={
              busy ||
              loading ||
              reason.trim().length < 8 ||
              (decision === "USE_SOURCE" && !sourceUnitId)
            }
          >
            {busy ? "Saving…" : "Save resolution"}
          </Button>
        </>
      }
    >
      <div className="validation-resolution">
        <section className="validation-resolution__issue">
          <div>
            <span>Item requiring review</span>
            <strong>{targetLabel || issue?.path}</strong>
          </div>
          <StatusBadge>{issue?.severity || "REVIEW_REQUIRED"}</StatusBadge>
        </section>

        {acknowledgementOnly ? (
          <section className="resolution-choice resolution-choice--selected">
            <input type="radio" checked readOnly aria-label="Acknowledge reviewed warning" />
            <CheckCircle size={20} />
            <span>
              <strong>Acknowledge after human review</strong>
              <small>Record your decision note and remove this non-blocking warning from the active review.</small>
            </span>
          </section>
        ) : (
          <fieldset className="validation-resolution__choices">
            <legend>Resolution</legend>
          {documentedDiscrepancy && (
            <label
              className={`resolution-choice ${decision === "ACCEPT_DISCREPANCY" ? "resolution-choice--selected" : ""}`}
            >
              <input
                type="radio"
                name="validation-decision"
                value="ACCEPT_DISCREPANCY"
                checked={decision === "ACCEPT_DISCREPANCY"}
                onChange={() => setDecision("ACCEPT_DISCREPANCY")}
              />
              <CheckCircle size={20} />
              <span>
                <strong>Accept the documented discrepancy</strong>
                <small>
                  Keep both cited values, record the owner decision once and
                  carry the discrepancy into finance review.
                </small>
              </span>
            </label>
          )}
          <label
            className={`resolution-choice ${decision === "USE_SOURCE" ? "resolution-choice--selected" : ""}`}
          >
            <input
              type="radio"
              name="validation-decision"
              value="USE_SOURCE"
              checked={decision === "USE_SOURCE"}
              disabled={!suggestions.length || loading}
              onChange={() => setDecision("USE_SOURCE")}
            />
            <FileText size={20} />
            <span>
              <strong>Use suggested contract evidence</strong>
              <small>Link this item to exact text already parsed from the uploaded package.</small>
            </span>
          </label>
          <label
            className={`resolution-choice ${decision === "HUMAN_PROVIDED" ? "resolution-choice--selected" : ""}`}
          >
            <input
              type="radio"
              name="validation-decision"
              value="HUMAN_PROVIDED"
              checked={decision === "HUMAN_PROVIDED"}
              onChange={() => setDecision("HUMAN_PROVIDED")}
            />
            <UserCircle size={20} />
            <span>
              <strong>Keep as human-provided information</strong>
              <small>Record that the contract owner supplied or confirmed this value.</small>
            </span>
          </label>
          {!projectField && (
            <label
              className={`resolution-choice ${decision === "EXCLUDE" ? "resolution-choice--selected" : ""}`}
            >
              <input
                type="radio"
                name="validation-decision"
                value="EXCLUDE"
                checked={decision === "EXCLUDE"}
                onChange={() => setDecision("EXCLUDE")}
              />
              <CheckCircle size={20} />
              <span>
                <strong>Exclude this unsupported item</strong>
                <small>Keep it in the audit history but do not create a live record from it.</small>
              </span>
            </label>
          )}
          </fieldset>
        )}

        {!acknowledgementOnly && decision === "USE_SOURCE" && (
          <fieldset className="validation-resolution__sources">
            <legend>Suggested evidence</legend>
            {loading ? (
              <p>Checking parsed source units…</p>
            ) : suggestions.length ? (
              suggestions.map((suggestion) => (
                <label
                  key={suggestion.sourceUnitId}
                  className={`source-suggestion ${sourceUnitId === suggestion.sourceUnitId ? "source-suggestion--selected" : ""}`}
                >
                  <input
                    type="radio"
                    name="source-suggestion"
                    value={suggestion.sourceUnitId}
                    checked={sourceUnitId === suggestion.sourceUnitId}
                    onChange={() => setSourceUnitId(suggestion.sourceUnitId)}
                  />
                  <span>
                    <strong>{suggestion.locatorLabel}</strong>
                    <small>{suggestion.matchType} match</small>
                    <q>{suggestion.excerpt}</q>
                  </span>
                </label>
              ))
            ) : (
              <p>No reliable source suggestion was found. Choose human-provided information or exclude the item.</p>
            )}
          </fieldset>
        )}

        {!acknowledgementOnly && decision === "HUMAN_PROVIDED" && projectField && (
          <label className="field field--full">
            <span>Confirmed value</span>
            <textarea
              value={value}
              onChange={(event) => setValue(event.target.value)}
              rows={3}
            />
          </label>
        )}

        <label className="field field--full">
          <span>Decision reason</span>
          <textarea
            aria-label="Decision reason"
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            rows={3}
            maxLength={1000}
            required
            placeholder="Explain why this is the correct treatment for the audit trail"
          />
          <small>Required. This note is saved with the proposal version.</small>
        </label>
      </div>
    </Drawer>
  );
}
