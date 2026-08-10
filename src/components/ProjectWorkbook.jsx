import { useEffect, useMemo, useState } from "react";
import { DownloadSimple, PencilSimple, Table } from "@phosphor-icons/react";
import { api, openPrivateAsset } from "../lib/api.js";
import { canWrite } from "../lib/permissions.js";
import {
  Button,
  EmptyState,
  InlineError,
  LoadingState,
  SectionCard,
  StatusBadge,
} from "./ui.jsx";

const hiddenFields = new Set([
  "_id",
  "id",
  "projectId",
  "contractId",
  "contractImportId",
  "createdAt",
  "updatedAt",
  "createdBy",
  "updatedBy",
  "sourceRefs",
  "archived",
  "seedTag",
]);

const recordTypeBySheet = {
  plan: "planItem",
  events: "event",
  outputs: "output",
  finance: "financialSummary",
};

const resourceByRecordType = {
  planItem: "projects",
  event: "events",
  output: "outputs",
};

const editableFields = {
  planItem: new Set(["name", "ownerId", "status", "progress"]),
  event: new Set(["name", "ownerId", "startDate", "venue", "capacity"]),
  output: new Set(["name", "quantity", "reportingPeriod"]),
  financialSummary: new Set(["budget", "actual", "forecast", "status"]),
};

const numericFields = new Set([
  "capacity",
  "quantity",
  "progress",
  "budget",
  "actual",
  "forecast",
]);

const statusOptions = {
  planItem: ["Planned", "In progress", "At risk", "Blocked", "Complete"],
  financialSummary: ["Pending approval", "Approved", "Rejected"],
};

function titleCase(value) {
  return String(value)
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replaceAll("_", " ")
    .replace(/^./, (letter) => letter.toUpperCase());
}

function displayValue(value) {
  if (value == null || value === "") return "—";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (typeof value === "object") {
    if (value.value != null) return `${value.value} ${value.unit || ""}`.trim();
    return JSON.stringify(value);
  }
  if (/^\d{4}-\d{2}-\d{2}T/.test(String(value))) {
    return new Intl.DateTimeFormat("en-GB", {
      day: "numeric",
      month: "short",
      year: "numeric",
    }).format(new Date(value));
  }
  return String(value);
}

function inputValue(value, fieldKey) {
  if (value == null) return "";
  if (/Date$/.test(fieldKey)) return String(value).slice(0, 10);
  return value;
}

function WorkbookCell({ value, editable, onSave, fieldKey, recordType }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(inputValue(value, fieldKey));
  useEffect(() => setDraft(inputValue(value, fieldKey)), [fieldKey, value]);
  if (!editing) {
    return (
      <button
        className={`workbook-cell-value ${editable ? "workbook-cell-value--editable" : ""}`}
        disabled={!editable}
        onClick={() => setEditing(true)}
      >
        <span>{displayValue(value)}</span>
        {editable && <PencilSimple size={13} />}
      </button>
    );
  }
  return (
    <form
      className="workbook-cell-editor"
      onSubmit={async (event) => {
        event.preventDefault();
        await onSave(draft);
        setEditing(false);
      }}
    >
      {fieldKey === "status" && statusOptions[recordType] ? (
        <select
          autoFocus
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => event.key === "Escape" && setEditing(false)}
        >
          {statusOptions[recordType].map((option) => (
            <option key={option}>{option}</option>
          ))}
        </select>
      ) : (
        <input
          autoFocus
          type={
            /Date$/.test(fieldKey)
              ? "date"
              : numericFields.has(fieldKey)
                ? "number"
                : "text"
          }
          min={numericFields.has(fieldKey) ? "0" : undefined}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => event.key === "Escape" && setEditing(false)}
        />
      )}
      <button>Save</button>
    </form>
  );
}

export function ProjectWorkbook({ projectId, currentUser, showToast }) {
  const [projection, setProjection] = useState(null);
  const [sheetId, setSheetId] = useState("summary");
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState("");

  const load = async () => {
    try {
      setError(null);
      const response = await api(`/projects/${projectId}/workbook`);
      setProjection(response.data);
      if (!response.data.sheets.some((sheet) => sheet.id === sheetId)) {
        setSheetId(response.data.sheets[0]?.id || "summary");
      }
    } catch (reason) {
      setError(reason.message);
    }
  };

  useEffect(() => {
    load();
  }, [projectId]);

  const sheet = projection?.sheets.find((item) => item.id === sheetId);
  const columns = useMemo(() => {
    const keys = [];
    for (const row of sheet?.rows || []) {
      for (const key of Object.keys(row)) {
        if (!hiddenFields.has(key) && !keys.includes(key)) keys.push(key);
      }
    }
    return keys.slice(0, 12);
  }, [sheet]);

  const saveCell = async (row, fieldKey, rawValue) => {
    const recordType = recordTypeBySheet[sheet.id];
    const value = numericFields.has(fieldKey)
      ? rawValue === "" && ["budget", "actual", "forecast"].includes(fieldKey)
        ? null
        : Number(rawValue)
      : /Date$/.test(fieldKey) && rawValue
        ? new Date(rawValue).toISOString()
        : rawValue;
    setBusy(`${row._id}:${fieldKey}`);
    try {
      await api(`/projects/${projectId}/workbook/cells`, {
        method: "PATCH",
        body: {
          recordType,
          recordId: row._id,
          fieldKey,
          value,
          expectedVersion: Number(row.version || 0),
        },
      });
      showToast("Workbook value saved to its owning CRM record");
      await load();
    } catch (reason) {
      showToast(reason.message, "danger");
      throw reason;
    } finally {
      setBusy("");
    }
  };

  const exportWorkbook = async (adapter) => {
    setBusy(adapter);
    try {
      const response = await api(`/projects/${projectId}/workbook/exports`, {
        method: "POST",
        body: { adapter },
      });
      await openPrivateAsset(response.data.assetId);
      showToast(
        adapter === "medilink-ukspf-v1"
          ? "Medilink/UKSPF workbook generated and validated"
          : "Dynamic workbook generated and validated",
      );
    } catch (reason) {
      showToast(reason.message, "danger");
    } finally {
      setBusy("");
    }
  };

  if (error) return <InlineError message={error} onRetry={load} />;
  if (!projection) return <LoadingState rows={8} />;
  return (
    <div className="project-workbook" role="tabpanel">
      <SectionCard
        title="Live reporting workbook"
        subtitle={`CRM projection · generated ${new Date(projection.generatedAt).toLocaleString("en-GB")}`}
        action={
          <div className="action-row">
            <Button
              variant="secondary"
              icon={DownloadSimple}
              disabled={Boolean(busy)}
              onClick={() => exportWorkbook("medilink-ukspf-v1")}
            >
              Medilink / UKSPF
            </Button>
            <Button
              icon={DownloadSimple}
              disabled={Boolean(busy)}
              onClick={() => exportWorkbook("dynamic-v1")}
            >
              Dynamic XLSX
            </Button>
          </div>
        }
      >
        <div
          className="workbook-sheet-tabs"
          role="tablist"
          aria-label="Workbook sheets"
        >
          {projection.sheets.map((item) => (
            <button
              type="button"
              role="tab"
              aria-selected={sheetId === item.id}
              className={sheetId === item.id ? "is-active" : ""}
              key={item.id}
              onClick={() => setSheetId(item.id)}
            >
              {item.name}
              <span>{item.rows.length}</span>
            </button>
          ))}
        </div>
        {sheet?.rows.length ? (
          <div
            className="workbook-grid-scroll"
            tabIndex="0"
            aria-label={`${sheet.name} data grid`}
          >
            <table className="workbook-grid">
              <thead>
                <tr>
                  {columns.map((column) => (
                    <th key={column}>{titleCase(column)}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {sheet.rows.map((row, rowIndex) => (
                  <tr key={row._id || `${sheet.id}-${rowIndex}`}>
                    {columns.map((column) => {
                      const recordType = recordTypeBySheet[sheet.id];
                      const canEditRecord =
                        recordType === "financialSummary"
                          ? ["impact_officer", "platform_admin"].includes(
                              currentUser?.role,
                            )
                          : canWrite(
                              currentUser,
                              resourceByRecordType[recordType] || "projects",
                            );
                      const editable = Boolean(
                        canEditRecord &&
                        recordType &&
                        row._id &&
                        editableFields[recordType]?.has(column),
                      );
                      return (
                        <td key={column}>
                          {column === "status" && !editable ? (
                            <StatusBadge>{row[column]}</StatusBadge>
                          ) : (
                            <WorkbookCell
                              value={row[column]}
                              editable={
                                editable && busy !== `${row._id}:${column}`
                              }
                              fieldKey={column}
                              recordType={recordType}
                              onSave={(value) => saveCell(row, column, value)}
                            />
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <EmptyState
            title={`No ${sheet.name.toLowerCase()} records`}
            description="The sheet appears automatically when approved contract obligations or delivery records exist."
          />
        )}
        <footer className="workbook-footnote">
          <Table size={17} />
          <span>
            Editable cells save to their owning project, event, output or
            finance record. The workbook is never a second database.
          </span>
        </footer>
      </SectionCard>
    </div>
  );
}
