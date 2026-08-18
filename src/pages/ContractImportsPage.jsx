import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import {
  ArrowLeft,
  CaretRight,
  CheckCircle,
  FileArrowUp,
  FileText,
  LinkSimple,
  MagnifyingGlass,
  ShieldCheck,
  Trash,
  WarningCircle,
} from "@phosphor-icons/react";
import {
  api,
  openPrivateAsset,
  uploadIssuedAsset,
  uploadLocalAsset,
  uploadUatContractAsset,
} from "../lib/api.js";
import { formatDate } from "../lib/format.js";
import {
  Button,
  EmptyState,
  IconButton,
  InlineError,
  LoadingState,
  PageHeader,
  SectionCard,
  StatusBadge,
  WorkflowSteps,
} from "../components/ui.jsx";
import { DataTable } from "../components/DataTable.jsx";
import { RecordForm } from "../components/RecordForm.jsx";
import { ContractProcessingStatus } from "../components/ContractProcessingStatus.jsx";
import { ValidationResolutionDrawer } from "../components/ValidationResolutionDrawer.jsx";
import {
  ProjectControls,
  ProjectTargets,
  SourcePackageNotice,
} from "../components/ProjectPlanIntelligence.jsx";
import {
  hasExtractedFinanceTerms,
  planItemRequiresReview,
  planReviewInitialValues,
  requiresContractSource,
  summarizeRequiredProjectFields,
} from "../lib/contract-review.js";

const contractUat = import.meta.env.VITE_CONTRACT_UAT === "true";
const contractUatUploadLimit = 4 * 1024 * 1024;
const sourceValidationIssueCodes = new Set([
  "MISSING_SOURCE_REFERENCE",
  "UNKNOWN_SOURCE_UNIT",
  "SOURCE_EXCERPT_MISMATCH",
  "SOURCE_EXCERPT_HASH_MISMATCH",
  "SOURCE_VALUE_CONFLICT",
]);

const projectFields = [
  ["name", "Project name"],
  ["type", "Project type"],
  ["startDate", "Start date"],
  ["endDate", "End date"],
  ["description", "Project description"],
  ["leadId", "Project lead"],
  ["managerId", "Project manager"],
  ["reportingToId", "Reporting to"],
];
const requiredProjectFieldKeys = [
  "name",
  "type",
  "startDate",
  "endDate",
  "description",
  "managerId",
];

function validationTargetDetails(proposal, path) {
  const [section, key] = String(path || "").split(".");
  if (section === "project") {
    const label = projectFields.find(([fieldKey]) => fieldKey === key)?.[1];
    return {
      label: label || key || "Project field",
      value: proposal.project?.[key]?.value ?? "",
    };
  }
  if (section === "finance")
    return { label: "Finance and funding terms", value: "" };
  const row = proposal?.[section]?.[Number(key)];
  return {
    label:
      row?.title ||
      row?.name ||
      row?.clause ||
      row?.code ||
      `${section || "Proposal"} item`,
    value: row?.value || row?.description || "",
  };
}

function workflowPosition(state) {
  if (["QUARANTINED", "PROFILED", "VALIDATING_RESULT"].includes(state))
    return 1;
  if (["RETRYABLE_FAILED", "TERMINAL_FAILED"].includes(state)) return 2;
  return (
    {
      UPLOADED: 0,
      VALIDATING: 1,
      EXTRACTING: 2,
      PM_REVIEW: 3,
      IMPACT_REVIEW: 3,
      APPROVED: 3,
      ACTIVE: 4,
    }[state] ?? 0
  );
}

async function uploadContractFile(file, importId) {
  if (contractUat) {
    const completed = await uploadUatContractAsset(file, {
      ownerId: importId,
    });
    return completed.data;
  }
  if (
    (import.meta.env.VITE_CONTRACT_ASSET_STORE ||
      import.meta.env.VITE_CONTRACT_STORAGE) === "local"
  ) {
    const completed = await uploadLocalAsset(file, { ownerId: importId });
    return completed.data;
  }
  const issued = await api("/assets/upload-token", {
    method: "POST",
    body: {
      purpose: "CONTRACT_SOURCE",
      ownerType: "contractImport",
      ownerId: importId,
      fileName: file.name,
      mimeType: file.type,
      size: file.size,
      confidentiality: "RESTRICTED",
    },
  });
  const uploadedPathname = await uploadIssuedAsset(file, issued.data);
  const completed = await api("/assets/upload-complete", {
    method: "POST",
    body: {
      ticketId: issued.data.ticketId,
      pathname: uploadedPathname,
    },
  });
  return completed.data;
}

export function ContractImportsPage({ currentUser, showToast }) {
  const navigate = useNavigate();
  const inputRef = useRef(null);
  const [imports, setImports] = useState([]);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState(null);
  const canUpload = ["programme_manager", "platform_admin"].includes(
    currentUser?.role,
  );

  const load = async () => {
    try {
      setError(null);
      const response = await api("/contract-imports");
      setImports(response.data);
    } catch (reason) {
      setError(reason.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const deleteContractPackage = async ({ confirmation }) => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      const response = await api(`/contract-imports/${deleteTarget._id}`, {
        method: "DELETE",
        body: { confirmation },
      });
      setImports((current) =>
        current.filter((record) => record._id !== deleteTarget._id),
      );
      setDeleteTarget(null);
      showToast(
        response.meta?.sourceAssetsRetained
          ? "Contract package removed; active-project source files were retained"
          : "Contract package deleted",
      );
    } catch (reason) {
      showToast(reason.message, "danger");
    } finally {
      setDeleting(false);
    }
  };

  const upload = async (files) => {
    const selected = [...files];
    if (!selected.length) return;
    if (
      contractUat &&
      selected.some((file) => file.size > contractUatUploadLimit)
    ) {
      showToast("Sample UAT files cannot exceed 4 MB each", "danger");
      return;
    }
    if (
      selected.reduce((total, file) => total + file.size, 0) >
      200 * 1024 * 1024
    ) {
      showToast("The contract package cannot exceed 200 MB", "danger");
      return;
    }
    setUploading(true);
    try {
      const importId = `import-${crypto.randomUUID()}`;
      const assets = [];
      for (const file of selected) {
        assets.push(await uploadContractFile(file, importId));
      }
      const created = await api("/contract-imports", {
        method: "POST",
        body: {
          importId,
          assetIds: assets.map((asset) => asset._id),
          name: selected[0].name.replace(/\.[^.]+$/, ""),
        },
      });
      if (created.data.state === "UPLOADED") {
        const processingRequest = api(
          `/contract-imports/${created.data._id}/actions/start`,
          {
            method: "POST",
            body: {},
          },
        );
        showToast("Contract package uploaded and extraction started");
        navigate(`/contract-imports/${created.data._id}`);
        void processingRequest.catch((reason) =>
          showToast(reason.message, "danger"),
        );
        return;
      } else {
        showToast(
          "Contract package uploaded and quarantined until malware scanning completes",
          "warning",
        );
      }
      navigate(`/contract-imports/${created.data._id}`);
    } catch (reason) {
      showToast(reason.message, "danger");
    } finally {
      setUploading(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  };

  return (
    <>
      <PageHeader
        eyebrow="Projects / Contract intelligence"
        title="Contract imports"
        description="Upload a private agreement package, review the extracted proposal and create the project with one accountable owner approval."
        action={
          <>
            <input
              ref={inputRef}
              className="sr-only"
              type="file"
              multiple
              accept=".pdf,.docx,.xlsx,.jpg,.jpeg,.png"
              onChange={(event) => upload(event.target.files)}
            />
            <Button
              icon={FileArrowUp}
              disabled={!canUpload || uploading}
              onClick={() => inputRef.current?.click()}
              title={
                canUpload
                  ? "Upload a contract package"
                  : "Only a Programme Manager can upload contracts"
              }
            >
              {uploading ? "Validating files…" : "Upload contract"}
            </Button>
          </>
        }
      />
      <div className="contract-safety-strip">
        <ShieldCheck size={21} />
        <div>
          <strong>Human approval remains authoritative</strong>
          <span>
            AI proposals do not create live projects, events or report values
            until the contract owner reviews and approves the current version.
          </span>
        </div>
      </div>
      {contractUat && (
        <div className="contract-uat-strip">
          <WarningCircle size={21} />
          <div>
            <strong>Sample-contract UAT mode</strong>
            <span>
              Use non-sensitive sample documents only. Files receive structural
              validation, not production malware scanning, and a seven-day
              retention expiry is recorded for cleanup.
            </span>
          </div>
        </div>
      )}
      {error && <InlineError message={error} onRetry={load} />}
      <SectionCard
        title="Import queue"
        subtitle="Extraction state, accountable owner and project creation status"
      >
        {loading ? (
          <LoadingState rows={7} />
        ) : imports.length ? (
          <DataTable
            rows={imports}
            onRowClick={(row) => navigate(`/contract-imports/${row._id}`)}
            rowActions={(row) => (
              <div className="contract-import-row-actions">
                {row.createdBy === currentUser?._id && (
                  <IconButton
                    label={`Delete contract package ${row.name}`}
                    onClick={() => setDeleteTarget(row)}
                  >
                    <Trash size={18} />
                  </IconButton>
                )}
                <IconButton
                  label={`Open ${row.name}`}
                  onClick={() => navigate(`/contract-imports/${row._id}`)}
                >
                  <CaretRight size={17} />
                </IconButton>
              </div>
            )}
            columns={[
              {
                key: "name",
                label: "Contract package",
                render: (value, row) => (
                  <div className="primary-cell">
                    <strong>{value}</strong>
                    <small>{row.assetIds?.length || 0} source file(s)</small>
                  </div>
                ),
              },
              {
                key: "state",
                label: "Workflow state",
                render: (value) => (
                  <StatusBadge>{value.replaceAll("_", " ")}</StatusBadge>
                ),
              },
              {
                key: "updatedAt",
                label: "Last activity",
                render: (value) => formatDate(value),
              },
              {
                key: "approvals",
                label: "Review",
                render: (value, row) =>
                  value?.owner || row.state === "ACTIVE"
                    ? "Owner approval complete"
                    : ["PM_REVIEW", "IMPACT_REVIEW"].includes(row.state)
                      ? "Owner review due"
                      : "Not ready for review",
              },
            ]}
          />
        ) : (
          <EmptyState
            title="No contract imports yet"
            description="Upload an executed agreement, schedules and supporting reporting files as one package."
            action={
              canUpload ? (
                <Button
                  icon={FileArrowUp}
                  onClick={() => inputRef.current?.click()}
                >
                  Upload first contract
                </Button>
              ) : null
            }
          />
        )}
      </SectionCard>
      <RecordForm
        open={Boolean(deleteTarget)}
        title="Delete contract package"
        description={
          deleteTarget?.state === "ACTIVE"
            ? "This removes the package from the import queue. Source files supporting the active project are retained for audit integrity. Type DELETE exactly to continue."
            : "This removes the package and archives its uploaded source files and extraction records. Type DELETE exactly to continue."
        }
        fields={[
          {
            key: "confirmation",
            label: "Type DELETE to confirm",
            required: true,
            full: true,
            help: "The confirmation is case-sensitive.",
            validate: (value) =>
              value === "DELETE" ? null : "Enter DELETE exactly as shown",
          },
        ]}
        initialValues={{ confirmation: "" }}
        onClose={() => setDeleteTarget(null)}
        onSubmit={deleteContractPackage}
        busy={deleting}
        submitLabel="Delete package"
        submitVariant="danger"
      />
    </>
  );
}

function ProposedField({
  fieldKey,
  label,
  field,
  onSave,
  busy,
  required = true,
  users = [],
}) {
  const [value, setValue] = useState(field?.value ?? "");
  useEffect(() => setValue(field?.value ?? ""), [field?.value]);
  const dateField = ["startDate", "endDate"].includes(fieldKey);
  const personField = ["leadId", "managerId", "reportingToId"].includes(
    fieldKey,
  );
  const displayedStatus =
    !required && (!field?.value || field?.status === "MISSING")
      ? "OPTIONAL"
      : field?.status || "MISSING";
  return (
    <article
      className={`proposal-field proposal-field--${String(displayedStatus).toLowerCase()}`}
    >
      <header>
        <label htmlFor={`proposal-${fieldKey}`}>{label}</label>
        <StatusBadge>{displayedStatus}</StatusBadge>
      </header>
      {personField ? (
        <select
          id={`proposal-${fieldKey}`}
          value={value}
          onChange={(event) => setValue(event.target.value)}
        >
          <option value="">{required ? "Select a person" : "Not assigned"}</option>
          {value && !users.some((user) => user._id === value) && (
            <option value={value}>{value}</option>
          )}
          {users.map((user) => (
            <option key={user._id} value={user._id}>
              {user.name}
            </option>
          ))}
        </select>
      ) : fieldKey === "description" ? (
        <textarea
          id={`proposal-${fieldKey}`}
          value={value}
          onChange={(event) => setValue(event.target.value)}
        />
      ) : (
        <input
          id={`proposal-${fieldKey}`}
          type={dateField ? "date" : "text"}
          value={dateField && value ? String(value).slice(0, 10) : value}
          onChange={(event) => setValue(event.target.value)}
        />
      )}
      {field?.extractedValue && field.extractedValue !== field.value && (
        <div className="proposal-field__extracted">
          <strong>
            {field.resolution === "ROLE_ONLY"
              ? "Role in document"
              : field.resolution === "OVERSIGHT_ONLY"
                ? "Oversight in document"
                : "Named in document"}
          </strong>
          <span>{field.extractedValue}</span>
        </div>
      )}
      {field?.reviewNote && (
        <p className="proposal-field__note">{field.reviewNote}</p>
      )}
      <footer>
        <span>
          {field?.origin === "HUMAN"
            ? "Human confirmed"
            : `${Math.round(Number(field?.compositeConfidence || 0) * 100)}% composite confidence`}
          {` · ${field?.sourceRefs?.length || 0} source(s)`}
        </span>
        <Button
          size="sm"
          variant="secondary"
          disabled={busy || String(value) === String(field?.value ?? "")}
          onClick={() => onSave(fieldKey, value)}
        >
          Save correction
        </Button>
      </footer>
      {field?.sourceRefs?.map((source, index) => (
        <div
          className="source-reference"
          key={`${source.excerptHash}-${index}`}
        >
          <LinkSimple size={15} />
          <span>
            {source.section || source.locatorType}
            {source.page ? ` · page ${source.page}` : ""}: “{source.excerpt}”
          </span>
        </div>
      ))}
    </article>
  );
}

export function ContractImportDetailPage({ currentUser, showToast }) {
  const { id } = useParams();
  const navigate = useNavigate();
  const [record, setRecord] = useState(null);
  const [assets, setAssets] = useState([]);
  const [availableUsers, setAvailableUsers] = useState([]);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState("");
  const [sourceTarget, setSourceTarget] = useState(null);
  const [planTarget, setPlanTarget] = useState(null);
  const [resolutionTarget, setResolutionTarget] = useState(null);
  const [resolutionSuggestions, setResolutionSuggestions] = useState([]);
  const [resolutionLoading, setResolutionLoading] = useState(false);
  const [processing, setProcessing] = useState(null);
  const [deleteOpen, setDeleteOpen] = useState(false);

  const load = async () => {
    try {
      setError(null);
      const [response, progressResponse, usersResponse] = await Promise.all([
        api(`/contract-imports/${id}`),
        api(`/contract-imports/${id}/progress`),
        api("/users"),
      ]);
      setRecord(response.data);
      setProcessing(progressResponse.data);
      setAvailableUsers(usersResponse.data || []);
      const linked = await Promise.all(
        (response.data.assetIds || []).map((assetId) =>
          api(`/assets/${assetId}`).then((result) => result.data),
        ),
      );
      setAssets(linked);
    } catch (reason) {
      setError(reason.message);
    }
  };

  useEffect(() => {
    load();
  }, [id]);

  useEffect(() => {
    if (
      !record ||
      record.proposal ||
      ![
        "UPLOADED",
        "VALIDATING",
        "PROFILED",
        "EXTRACTING",
        "VALIDATING_RESULT",
      ].includes(record.state)
    )
      return undefined;
    const timer = window.setInterval(load, 1500);
    return () => window.clearInterval(timer);
  }, [id, record?.state, Boolean(record?.proposal)]);

  const correct = async (fieldKey, value) => {
    setBusy(fieldKey);
    try {
      await api(`/contract-imports/${id}/proposal`, {
        method: "PATCH",
        body: {
          expectedVersion: record.version,
          patch: {
            project: {
              [fieldKey]: {
                ...record.proposal.project[fieldKey],
                value: value || null,
                status: value ? "EXPLICIT" : "MISSING",
                reviewNote: `Corrected by ${currentUser.name}`,
              },
            },
          },
        },
      });
      showToast("Correction saved; the previous owner approval was cleared");
      await load();
    } catch (reason) {
      showToast(reason.message, "danger");
    } finally {
      setBusy("");
    }
  };

  const assignCurrentUserAsManager = async () => {
    setBusy("assign-project-manager");
    try {
      const current = record.proposal.project.managerId;
      await api(`/contract-imports/${id}/proposal`, {
        method: "PATCH",
        body: {
          expectedVersion: record.version,
          patch: {
            project: {
              managerId: {
                ...current,
                value: currentUser._id,
                status: "EXPLICIT",
                resolution: null,
                reviewNote: `${currentUser.name} accepted responsibility as project manager`,
              },
            },
          },
        },
      });
      showToast(`${currentUser.name} assigned as project manager`);
      await load();
    } catch (reason) {
      showToast(reason.message, "danger");
    } finally {
      setBusy("");
    }
  };

  const linkSource = async (values) => {
    setBusy("source-link");
    try {
      await api(`/contract-imports/${id}/proposal`, {
        method: "PATCH",
        body: {
          expectedVersion: record.version,
          patch: {
            sourceLink: {
              section: sourceTarget.section,
              ...(sourceTarget.section === "finance"
                ? {}
                : { index: sourceTarget.index }),
              assetId: values.assetId,
              locatorType: values.locatorType,
              page: values.page || "",
              sectionLabel: values.sectionLabel || "",
              range: values.range || "",
              excerpt: values.excerpt,
            },
          },
        },
      });
      setSourceTarget(null);
      showToast("Source linked; the previous owner approval was cleared");
      await load();
    } catch (reason) {
      showToast(reason.message, "danger");
    } finally {
      setBusy("");
    }
  };

  const resolveCoverage = async (row, index, status) => {
    setBusy(`coverage-${index}`);
    try {
      await api(`/contract-imports/${id}/proposal`, {
        method: "PATCH",
        body: {
          expectedVersion: record.version,
          patch: {
            coverageResolution: {
              index,
              status,
              reason:
                status === "EXCLUDED"
                  ? `Deliberately excluded after human review. ${row.reason}`
                  : `Confirmed against the linked source. ${row.reason}`,
            },
          },
        },
      });
      showToast("Coverage decision saved; owner approval is required again");
      await load();
    } catch (reason) {
      showToast(reason.message, "danger");
    } finally {
      setBusy("");
    }
  };

  const resolvePlanItem = async (values) => {
    setBusy("plan-item");
    try {
      const row = planTarget.row;
      await api(`/contract-imports/${id}/proposal`, {
        method: "PATCH",
        body: {
          expectedVersion: record.version,
          patch: {
            planItemResolution: {
              index: planTarget.index,
              decision: values.decision,
              name: values.name,
              workstream: values.workstream,
              ownerId: values.ownerId,
              startDate: values.startDate,
              endDate: values.endDate,
              dependencyIds: values.dependencyIds || [],
              reviewNote:
                values.reviewNote ||
                `Reviewed by ${currentUser.name}: ${row.timingRationale || "delivery timing confirmed"}`,
            },
          },
        },
      });
      setPlanTarget(null);
      showToast(
        values.decision === "EXCLUDED"
          ? "Plan item excluded; owner approval was cleared"
          : "Plan item confirmed; owner approval was cleared",
      );
      await load();
    } catch (reason) {
      showToast(reason.message, "danger");
    } finally {
      setBusy("");
    }
  };

  const approveAndCreate = async () => {
    setBusy("approve-and-create");
    try {
      const response = await api(
        `/contract-imports/${id}/actions/approve-and-create`,
        {
          method: "POST",
          body: {
            expectedVersion: record.version,
            reason:
              "Contract owner reviewed the extracted proposal and approved project creation",
          },
        },
      );
      showToast(
        "Contract approved; the project and delivery records are ready",
      );
      if (response.data.projectId) {
        navigate(`/projects/${response.data.projectId}`);
        return;
      }
      await load();
    } catch (reason) {
      showToast(reason.message, "danger");
    } finally {
      setBusy("");
    }
  };

  const rebuildPlan = async () => {
    setBusy("rebuild-plan");
    try {
      await api(`/contract-imports/${id}/actions/rebuild-plan`, {
        method: "POST",
        body: {
          expectedVersion: record.version,
          reason:
            "Upgrade legacy extraction to the source-backed planning pipeline",
        },
      });
      showToast(
        "Delivery plan rebuilt; review the proposed timing before approval",
      );
      await load();
    } catch (reason) {
      showToast(reason.message, "danger");
    } finally {
      setBusy("");
    }
  };

  const recheckSources = async () => {
    setBusy("recheck-sources");
    try {
      const response = await api(
        `/contract-imports/${id}/actions/recheck-sources`,
        {
          method: "POST",
          body: {
            expectedVersion: record.version,
            reason: "Recheck citations against the parsed source package",
          },
        },
      );
      const remaining = response.meta.sourceIssueCount;
      showToast(
        remaining
          ? `Sources rechecked; ${remaining} citation issue${remaining === 1 ? "" : "s"} still need attention`
          : "Sources rechecked; no citation blockers remain",
        remaining ? "warning" : undefined,
      );
      await load();
    } catch (reason) {
      showToast(reason.message, "danger");
    } finally {
      setBusy("");
    }
  };

  const openValidationResolution = async (issue) => {
    const acknowledgementOnly =
      issue.severity !== "BLOCKER" &&
      !sourceValidationIssueCodes.has(issue.code);
    const details = acknowledgementOnly
      ? { label: issue.message || issue.code, value: "" }
      : validationTargetDetails(record.proposal, issue.path);
    setResolutionTarget({ issue, acknowledgementOnly, ...details });
    setResolutionSuggestions([]);
    if (acknowledgementOnly) {
      setResolutionLoading(false);
      return;
    }
    if (issue.code === "SOURCE_VALUE_CONFLICT") {
      setResolutionLoading(false);
      return;
    }
    setResolutionLoading(true);
    try {
      const response = await api(
        `/contract-imports/${id}/source-suggestions?path=${encodeURIComponent(issue.path)}`,
      );
      setResolutionSuggestions(response.data || []);
    } catch (reason) {
      showToast(
        `${reason.message}. You can still confirm the item manually or exclude it.`,
        "warning",
      );
    } finally {
      setResolutionLoading(false);
    }
  };

  const resolveValidation = async (values) => {
    setBusy("resolve-validation");
    try {
      const response = await api(
        `/contract-imports/${id}/actions/resolve-validation`,
        {
          method: "POST",
          body: {
            expectedVersion: record.version,
            ...values,
          },
        },
      );
      const remaining = response.meta.remainingBlockerCount;
      setResolutionTarget(null);
      setResolutionSuggestions([]);
      showToast(
        remaining
          ? `Resolution saved and revalidated; ${remaining} blocker${remaining === 1 ? "" : "s"} remain`
          : "Resolution saved and revalidated; no blockers remain",
        remaining ? "warning" : undefined,
      );
      await load();
    } catch (reason) {
      showToast(reason.message, "danger");
    } finally {
      setBusy("");
    }
  };

  const acceptAllPlans = async () => {
    setBusy("accept-all-plans");
    try {
      const response = await api(
        `/contract-imports/${id}/actions/accept-all-plans`,
        {
          method: "POST",
          body: {
            expectedVersion: record.version,
            reason:
              "Contract owner accepted every included source-backed delivery plan",
          },
        },
      );
      const { acceptedCount, assignedCount, unresolvedCount } = response.meta;
      const acceptedMessage = `${acceptedCount} plan${acceptedCount === 1 ? "" : "s"} accepted; ${assignedCount} unassigned plan${assignedCount === 1 ? "" : "s"} assigned to ${currentUser.name}`;
      showToast(
        unresolvedCount
          ? `${acceptedMessage}. ${unresolvedCount} still need${unresolvedCount === 1 ? "s" : ""} dates before approval`
          : acceptedMessage,
        unresolvedCount ? "warning" : undefined,
      );
      await load();
    } catch (reason) {
      showToast(reason.message, "danger");
    } finally {
      setBusy("");
    }
  };

  const retry = async () => {
    setBusy("retry");
    try {
      await api(`/contract-imports/${id}/actions/retry`, {
        method: "POST",
        body: { reason: "Reviewed failure and requested a controlled retry" },
      });
      await api(`/contract-imports/${id}/actions/start`, {
        method: "POST",
        body: {},
      });
      showToast("Contract extraction retry started");
      await load();
    } catch (reason) {
      showToast(reason.message, "danger");
    } finally {
      setBusy("");
    }
  };

  const cancel = async () => {
    setBusy("cancel");
    try {
      await api(`/contract-imports/${id}/actions/cancel`, {
        method: "POST",
        body: {},
      });
      showToast(
        "Contract import cancelled; retention cleanup will remove rejected source files after 30 days",
      );
      await load();
    } catch (reason) {
      showToast(reason.message, "danger");
    } finally {
      setBusy("");
    }
  };

  const deleteContractPackage = async ({ confirmation }) => {
    setBusy("delete");
    try {
      const response = await api(`/contract-imports/${id}`, {
        method: "DELETE",
        body: { confirmation },
      });
      setDeleteOpen(false);
      showToast(
        response.meta?.sourceAssetsRetained
          ? "Contract package removed; active-project source files were retained"
          : "Contract package deleted",
      );
      navigate("/contract-imports", { replace: true });
    } catch (reason) {
      showToast(reason.message, "danger");
    } finally {
      setBusy("");
    }
  };

  const retryScan = async () => {
    setBusy("scan");
    try {
      const pending = assets.filter(
        (asset) => asset.quarantineStatus !== "CLEAN",
      );
      const rescanned = await Promise.all(
        pending.map((asset) =>
          api(`/assets/${asset._id}/actions/rescan`, {
            method: "POST",
            body: {},
          }).then((response) => response.data),
        ),
      );
      if (rescanned.some((asset) => asset.quarantineStatus !== "CLEAN")) {
        showToast(
          "One or more files are still awaiting malware clearance",
          "warning",
        );
        await load();
        return;
      }
      await api(`/contract-imports/${id}/actions/start`, {
        method: "POST",
        body: {},
      });
      showToast("Files are clean and contract extraction has started");
      await load();
    } catch (reason) {
      showToast(reason.message, "danger");
    } finally {
      setBusy("");
    }
  };

  const reviewSummary = useMemo(() => {
    if (!record?.proposal)
      return {
        missing: 0,
        conflicts: 0,
        valueConflicts: 0,
        sources: 0,
        coverageBlockers: 0,
        unsourcedObligations: 0,
        unsourcedOutputs: 0,
        financeMissingSource: 0,
        agentBlockers: 0,
        sourceValidationIssues: 0,
        planReviewRequired: 0,
        datedPlanReviewRequired: 0,
      };
    const coreFieldSummary = summarizeRequiredProjectFields(
      record.proposal.project,
      requiredProjectFieldKeys,
    );
    return {
      ...coreFieldSummary,
      valueConflicts: (record.proposal.targetProfile || []).filter(
        (target) =>
          target.status === "SOURCE_CONFLICT" &&
          target.resolutionStatus !== "HUMAN_PROVIDED" &&
          target.reviewStatus !== "EXCLUDED",
      ).length,
      coverageBlockers: !record.proposal.coverage?.length
        ? 1
        : record.proposal.coverage.filter(
            (row) =>
              row.status === "REVIEW_REQUIRED" ||
              (row.status === "EXTRACTED" &&
                requiresContractSource(row) &&
                !row.sourceRefs?.length),
          ).length,
      unsourcedObligations: (record.proposal.obligations || []).filter(
        (obligation) =>
          requiresContractSource(obligation) && !obligation.sourceRefs?.length,
      ).length,
      unsourcedOutputs: (record.proposal.outputs || []).filter(
        (output) =>
          requiresContractSource(output) && !output.sourceRefs?.length,
      ).length,
      financeMissingSource:
        hasExtractedFinanceTerms(record.proposal.finance) &&
        requiresContractSource(record.proposal.finance) &&
        !record.proposal.finance?.sourceRefs?.length
          ? 1
          : 0,
      agentBlockers: (record.validationIssues || []).filter(
        (issue) => issue.severity === "BLOCKER",
      ).length,
      sourceValidationIssues: (record.validationIssues || []).filter((issue) =>
        sourceValidationIssueCodes.has(issue.code),
      ).length,
      planReviewRequired: (record.proposal.planItems || []).filter(
        planItemRequiresReview,
      ).length,
      datedPlanReviewRequired: (record.proposal.planItems || []).filter(
        (item) =>
          item.reviewStatus === "REVIEW_REQUIRED" &&
          item.startDate &&
          item.endDate,
      ).length,
    };
  }, [record]);

  if (error) return <InlineError message={error} onRetry={load} />;
  if (!record) return <LoadingState rows={10} />;
  const proposal = record.proposal;
  const defaultPlanOwnerId =
    record.ownerId || record.createdBy || currentUser?._id;
  const defaultPlanOwner =
    availableUsers.find((user) => user._id === defaultPlanOwnerId) ||
    currentUser;
  const isOwner = (record.ownerId || record.createdBy) === currentUser?._id;
  const canOwnerApprove =
    ["PM_REVIEW", "IMPACT_REVIEW"].includes(record.state) &&
    isOwner &&
    ["programme_manager", "platform_admin"].includes(currentUser?.role);
  const canControl = ["programme_manager", "platform_admin"].includes(
    currentUser?.role,
  );
  const canDelete = record.createdBy === currentUser?._id;
  const canEditProposal = [
    "programme_manager",
    "impact_officer",
    "platform_admin",
  ].includes(currentUser?.role);
  const operationalBlocked =
    reviewSummary.missing > 0 ||
    reviewSummary.conflicts > 0 ||
    reviewSummary.valueConflicts > 0 ||
    reviewSummary.planReviewRequired > 0 ||
    reviewSummary.agentBlockers > 0;
  const impactBlocked =
    reviewSummary.coverageBlockers > 0 ||
    reviewSummary.unsourcedObligations > 0 ||
    reviewSummary.unsourcedOutputs > 0 ||
    reviewSummary.financeMissingSource > 0 ||
    reviewSummary.agentBlockers > 0;
  const ownerApprovalBlocked = operationalBlocked || impactBlocked;

  return (
    <>
      <PageHeader
        eyebrow="Projects / Contract intelligence / Review"
        title={record.name}
        description={`Proposal version ${record.version} · last updated ${formatDate(record.updatedAt)}`}
        action={
          <div className="action-row">
            <Button
              variant="secondary"
              icon={ArrowLeft}
              onClick={() => navigate("/contract-imports")}
            >
              Import queue
            </Button>
            {canOwnerApprove && (
              <Button
                icon={CheckCircle}
                disabled={Boolean(busy) || ownerApprovalBlocked}
                onClick={approveAndCreate}
                title={
                  ownerApprovalBlocked
                    ? "Resolve every field, planning, coverage and source blocker first"
                    : "Approve the reviewed contract proposal and create the project"
                }
              >
                Approve and create project
              </Button>
            )}
            {canOwnerApprove && ownerApprovalBlocked && (
              <Button
                variant="secondary"
                icon={WarningCircle}
                onClick={() =>
                  document
                    .getElementById("contract-resolution-centre")
                    ?.scrollIntoView({ behavior: "smooth", block: "start" })
                }
              >
                Review blockers
              </Button>
            )}
            {record.state === "QUARANTINED" && canControl && (
              <Button
                icon={ShieldCheck}
                disabled={Boolean(busy)}
                onClick={retryScan}
              >
                Check malware scan
              </Button>
            )}
            {["RETRYABLE_FAILED", "TERMINAL_FAILED"].includes(record.state) &&
              canControl && (
                <Button
                  icon={FileArrowUp}
                  disabled={Boolean(busy)}
                  onClick={retry}
                >
                  Retry extraction
                </Button>
              )}
            {canControl && !["ACTIVE", "CANCELLED"].includes(record.state) && (
              <Button variant="ghost" disabled={Boolean(busy)} onClick={cancel}>
                Cancel import
              </Button>
            )}
            {canDelete && (
              <Button
                variant="danger-ghost"
                icon={Trash}
                aria-label="Delete contract package"
                title="Delete contract package"
                disabled={Boolean(busy)}
                onClick={() => setDeleteOpen(true)}
              />
            )}
          </div>
        }
      >
        <StatusBadge>{record.state.replaceAll("_", " ")}</StatusBadge>
      </PageHeader>
      <SectionCard className="contract-workflow-card">
        <WorkflowSteps
          current={workflowPosition(record.state)}
          steps={[
            "Uploaded",
            "Validated",
            "Extracted",
            "Owner review",
            "Live records",
          ]}
        />
      </SectionCard>
      {processing && record.state !== "QUARANTINED" && !proposal && (
        <ContractProcessingStatus processing={processing} />
      )}
      {!proposal ? (
        <SectionCard
          title={
            record.state === "QUARANTINED"
              ? "Files awaiting malware clearance"
              : "Extraction in progress"
          }
          subtitle={
            record.state === "QUARANTINED"
              ? "Extraction remains blocked until every private source file is confirmed clean."
              : "This page refreshes safely without creating live records."
          }
        >
          {record.state === "QUARANTINED" ? (
            <div className="source-file-list">
              {assets.map((asset) => (
                <div key={asset._id} className="source-file-status">
                  <FileText size={20} />
                  <span>
                    <strong>{asset.name}</strong>
                    <small>{asset.quarantineStatus}</small>
                  </span>
                </div>
              ))}
            </div>
          ) : !processing ? (
            <LoadingState rows={7} />
          ) : null}
        </SectionCard>
      ) : (
        <div className="contract-review-grid">
          <aside className="contract-source-panel">
            <SectionCard
              title="Source package"
              subtitle="Private originals and source navigation"
              collapsible
              defaultCollapsed={record.state === "IMPACT_REVIEW"}
            >
              <div className="source-file-list">
                {assets.map((asset) => (
                  <button
                    key={asset._id}
                    onClick={() => openPrivateAsset(asset._id)}
                  >
                    <FileText size={20} />
                    <span>
                      <strong>{asset.name}</strong>
                      <small>
                        {(asset.size / 1024 / 1024).toFixed(1)} MB ·{" "}
                        {asset.quarantineStatus}
                      </small>
                    </span>
                  </button>
                ))}
              </div>
            </SectionCard>
            <SectionCard
              title="Review coverage"
              subtitle="Deterministic review signals"
              collapsible
              defaultCollapsed={
                record.state === "IMPACT_REVIEW" && !impactBlocked
              }
            >
              <dl className="detail-list">
                <div>
                  <dt>Missing core fields</dt>
                  <dd>{reviewSummary.missing}</dd>
                </div>
                <div>
                  <dt>Conflicts</dt>
                  <dd>{reviewSummary.conflicts}</dd>
                </div>
                <div>
                  <dt>Contract value conflicts</dt>
                  <dd>{reviewSummary.valueConflicts}</dd>
                </div>
                <div>
                  <dt>Source links</dt>
                  <dd>{reviewSummary.sources}</dd>
                </div>
                <div>
                  <dt>Obligations</dt>
                  <dd>{proposal.obligations?.length || 0}</dd>
                </div>
                <div>
                  <dt>Event commitments</dt>
                  <dd>{proposal.eventCommitments?.length || 0}</dd>
                </div>
                <div>
                  <dt>Coverage blockers</dt>
                  <dd>{reviewSummary.coverageBlockers}</dd>
                </div>
                <div>
                  <dt>Unsourced obligations</dt>
                  <dd>{reviewSummary.unsourcedObligations}</dd>
                </div>
                <div>
                  <dt>Unsourced outputs / finance</dt>
                  <dd>
                    {reviewSummary.unsourcedOutputs +
                      reviewSummary.financeMissingSource}
                  </dd>
                </div>
                <div>
                  <dt>Plan assumptions to confirm</dt>
                  <dd>{reviewSummary.planReviewRequired}</dd>
                </div>
                <div>
                  <dt>Validation blockers</dt>
                  <dd>{reviewSummary.agentBlockers}</dd>
                </div>
                <div>
                  <dt>Dated draft events</dt>
                  <dd>{proposal.events?.length || 0}</dd>
                </div>
              </dl>
            </SectionCard>
          </aside>
          <main className="proposal-workspace">
            <SourcePackageNotice sourcePackage={proposal.sourcePackage} />
            {["PM_REVIEW", "IMPACT_REVIEW"].includes(record.state) && (
              <SectionCard
                title="Contract owner review"
                subtitle="Confirm the project setup, delivery plan, reporting evidence and contract coverage before creating live records."
                className="impact-review-guide"
                action={
                  <StatusBadge>
                    {ownerApprovalBlocked
                      ? "Needs attention"
                      : "Ready to approve"}
                  </StatusBadge>
                }
              >
                <div className="impact-review-guide__intro">
                  <ShieldCheck size={24} />
                  <div>
                    <strong>What you need to do now</strong>
                    <p>
                      Review the project fields, plan, reporting and coverage
                      sections below. Green checks mean there is no
                      deterministic blocker; your approval creates the project.
                    </p>
                    {!isOwner && (
                      <small>
                        You have oversight access to this review. The
                        accountable contract owner completes the approval and
                        project setup.
                      </small>
                    )}
                  </div>
                </div>
                <div className="impact-review-checklist">
                  {[
                    {
                      label: "Contract clause coverage",
                      count: reviewSummary.coverageBlockers,
                      detail:
                        "Every relevant clause is extracted or deliberately excluded",
                    },
                    {
                      label: "Obligation source links",
                      count: reviewSummary.unsourcedObligations,
                      detail: `${proposal.obligations?.length || 0} obligations checked`,
                    },
                    {
                      label: "Output and outcome source links",
                      count: reviewSummary.unsourcedOutputs,
                      detail: `${proposal.outputs?.length || 0} reporting targets checked`,
                    },
                    {
                      label: "Finance evidence",
                      count: reviewSummary.financeMissingSource,
                      detail: "No unsupported finance term detected",
                    },
                    {
                      label: "Independent validation",
                      count: reviewSummary.agentBlockers,
                      detail: "Deterministic extraction checks",
                    },
                  ].map((item) => (
                    <article key={item.label}>
                      {item.count ? (
                        <WarningCircle size={19} />
                      ) : (
                        <CheckCircle size={19} />
                      )}
                      <span>
                        <strong>{item.label}</strong>
                        <small>
                          {item.count
                            ? `${item.count} item${item.count === 1 ? "" : "s"} to resolve`
                            : item.detail}
                        </small>
                      </span>
                      <StatusBadge>
                        {item.count ? "Needs attention" : "Checked"}
                      </StatusBadge>
                    </article>
                  ))}
                </div>
              </SectionCard>
            )}
            {(reviewSummary.missing > 0 || reviewSummary.conflicts > 0) && (
              <div className="inline-error" role="alert">
                <WarningCircle size={22} />
                <div>
                  <strong>Human review is required</strong>
                  <p>
                    Resolve missing and conflicting fields before approval. No
                    value below is treated as authoritative only because AI
                    proposed it.
                  </p>
                </div>
              </div>
            )}
            {record.validationIssues?.length > 0 && (
              <div id="contract-resolution-centre">
                <SectionCard
                  title="Resolution centre"
                  subtitle="Resolve unsupported information with stored evidence, an explicit owner decision or exclusion"
                  action={
                    reviewSummary.sourceValidationIssues > 0 &&
                    canOwnerApprove &&
                    record.state === "PM_REVIEW" ? (
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={Boolean(busy)}
                        onClick={recheckSources}
                      >
                        {busy === "recheck-sources"
                          ? "Rechecking sources…"
                          : "Recheck citations"}
                      </Button>
                    ) : null
                  }
                >
                  <DataTable
                    rows={record.validationIssues}
                    columns={[
                      {
                        key: "severity",
                        label: "Severity",
                        render: (value) => <StatusBadge>{value}</StatusBadge>,
                      },
                      { key: "code", label: "Check" },
                      {
                        key: "message",
                        label: "Message",
                        render: (value, row) =>
                          value || row.field || row.title || row.assetId || "—",
                      },
                      {
                        key: "sourceRefs",
                        label: "Sources",
                        render: (value) => `${value?.length || 0} linked`,
                      },
                      {
                        key: "resolutionAction",
                        label: "Action",
                        render: (_value, issue) => {
                          const match = /^planItems\.(\d+)$/.exec(
                            String(issue.path || ""),
                          );
                          const index = match ? Number(match[1]) : -1;
                          const row = proposal.planItems?.[index];
                          if (sourceValidationIssueCodes.has(issue.code))
                            return (
                              <Button
                                size="sm"
                                variant="secondary"
                                disabled={!canEditProposal || Boolean(busy)}
                                onClick={() => openValidationResolution(issue)}
                              >
                                Resolve
                              </Button>
                            );
                          if (issue.severity !== "BLOCKER")
                            return (
                              <Button
                                size="sm"
                                variant="secondary"
                                disabled={!canEditProposal || Boolean(busy)}
                                onClick={() => openValidationResolution(issue)}
                              >
                                Acknowledge
                              </Button>
                            );
                          return row ? (
                            <Button
                              size="sm"
                              variant="secondary"
                              disabled={!canEditProposal || Boolean(busy)}
                              onClick={() => setPlanTarget({ row, index })}
                            >
                              Review plan
                            </Button>
                          ) : (
                            "—"
                          );
                        },
                      },
                    ]}
                  />
                </SectionCard>
              </div>
            )}
            <SectionCard
              title="Core project fields"
              subtitle="Confirm required setup fields and optionally map contractual lead or reporting roles"
              action={
                canOwnerApprove &&
                (!proposal.project?.managerId?.value ||
                  proposal.project?.managerId?.status === "MISSING") ? (
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={Boolean(busy)}
                    onClick={assignCurrentUserAsManager}
                  >
                    {busy === "assign-project-manager"
                      ? "Assigning…"
                      : "Assign me as project manager"}
                  </Button>
                ) : null
              }
              collapsible
              defaultCollapsed={
                record.state === "IMPACT_REVIEW" &&
                reviewSummary.missing === 0 &&
                reviewSummary.conflicts === 0
              }
            >
              <div className="proposal-field-grid">
                {projectFields.map(([fieldKey, label]) => (
                  <ProposedField
                    key={fieldKey}
                    fieldKey={fieldKey}
                    label={label}
                    field={proposal.project?.[fieldKey]}
                    onSave={correct}
                    busy={Boolean(busy)}
                    required={requiredProjectFieldKeys.includes(fieldKey)}
                    users={availableUsers}
                  />
                ))}
              </div>
            </SectionCard>
            <SectionCard
              title="Obligations and delivery proposal"
              subtitle="Targets without explicit dates remain commitments, not fabricated events"
              collapsible
              defaultCollapsed={
                record.state === "IMPACT_REVIEW" &&
                reviewSummary.unsourcedObligations === 0
              }
            >
              <DataTable
                rows={proposal.obligations || []}
                columns={[
                  { key: "title", label: "Obligation" },
                  {
                    key: "type",
                    label: "Type",
                    render: (value) => <StatusBadge>{value}</StatusBadge>,
                  },
                  {
                    key: "target",
                    label: "Target",
                    render: (value) =>
                      value?.value == null
                        ? "—"
                        : `${value.value} ${value.unit || ""}`,
                  },
                  {
                    key: "endDate",
                    label: "Due",
                    render: (value) =>
                      value ? formatDate(value) : "Not specified",
                  },
                  {
                    key: "sourceRefs",
                    label: "Sources",
                    render: (value) => `${value?.length || 0} linked`,
                  },
                  {
                    key: "sourceAction",
                    label: "Source action",
                    render: (_value, row) => (
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={!canEditProposal || Boolean(busy)}
                        onClick={() =>
                          setSourceTarget({
                            section: "obligation",
                            index: proposal.obligations.indexOf(row),
                            label: row.title,
                          })
                        }
                      >
                        Link source
                      </Button>
                    ),
                  },
                ]}
              />
            </SectionCard>
            <SectionCard
              title="Source-backed delivery plan"
              subtitle={`${proposal.planItems?.filter((item) => item.reviewStatus !== "EXCLUDED").length || 0} operational activities · ${defaultPlanOwner?.name || "Contract owner"} is assigned by default · ${reviewSummary.planReviewRequired} timing assumption${reviewSummary.planReviewRequired === 1 ? "" : "s"} to confirm`}
              action={
                canOwnerApprove &&
                record.state === "PM_REVIEW" &&
                proposal.planItems?.some(
                  (item) => item.reviewStatus !== "EXCLUDED",
                ) ? (
                  <div className="action-row">
                    <Button
                      size="sm"
                      disabled={Boolean(busy)}
                      onClick={acceptAllPlans}
                      title="Assign the contract owner, keep supported dates and accept undated work as explicitly unscheduled"
                    >
                      {busy === "accept-all-plans"
                        ? "Accepting plans…"
                        : "Accept all plans"}
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={Boolean(busy)}
                      onClick={rebuildPlan}
                    >
                      {busy === "rebuild-plan"
                        ? "Rebuilding plan…"
                        : "Rebuild delivery plan"}
                    </Button>
                  </div>
                ) : null
              }
              collapsible
              defaultCollapsed={
                record.state === "IMPACT_REVIEW" &&
                reviewSummary.planReviewRequired === 0
              }
            >
              <div className="plan-review-explainer">
                <ShieldCheck size={20} />
                <div>
                  <strong>
                    Contract facts and planning assumptions stay separate
                  </strong>
                  <p>
                    Exact dates come directly from the source. If the document
                    does not state or deterministically anchor a date, the
                    activity stays undated until a person sets it. The contract
                    owner is assigned initially and can optionally reassign an
                    individual activity. Accepting all never invents dates:
                    undated activities are accepted as explicitly UNSCHEDULED
                    until a person later adds dates. Compliance clauses remain
                    in the control ledger instead of becoming schedule bars.
                  </p>
                </div>
              </div>
              <DataTable
                rows={(proposal.planItems || []).filter(
                  (item) => item.reviewStatus !== "EXCLUDED",
                )}
                columns={[
                  {
                    key: "name",
                    label: "Activity",
                    render: (value, row) => (
                      <div className="primary-cell">
                        <strong>{value}</strong>
                        <small>{row.description || "No delivery detail"}</small>
                      </div>
                    ),
                  },
                  {
                    key: "kind",
                    label: "Type",
                    render: (value) => <StatusBadge>{value}</StatusBadge>,
                  },
                  {
                    key: "workstream",
                    label: "Phase / workstream",
                    render: (value, row) => (
                      <div className="primary-cell">
                        <strong>{row.phase || "Delivery"}</strong>
                        <small>{value || row.deliveryStream || "—"}</small>
                      </div>
                    ),
                  },
                  {
                    key: "recurrence",
                    label: "Delivery pattern",
                    render: (value, row) =>
                      value ||
                      (row.plannedInstances > 1
                        ? `${row.plannedInstances} planned instances`
                        : "One-off"),
                  },
                  {
                    key: "startDate",
                    label: "Start",
                    render: (value) =>
                      value ? formatDate(value) : "Not specified",
                  },
                  {
                    key: "endDate",
                    label: "End",
                    render: (value) =>
                      value ? formatDate(value) : "Not specified",
                  },
                  {
                    key: "dateBasis",
                    label: "Timing evidence",
                    render: (value, row) => (
                      <div className="plan-evidence-cell">
                        <StatusBadge>{value?.replaceAll("_", " ")}</StatusBadge>
                        <small>{row.timingRationale || "—"}</small>
                      </div>
                    ),
                  },
                  {
                    key: "ownerId",
                    label: "Person in charge",
                    render: (value, row) => {
                      const owner =
                        availableUsers.find(
                          (user) => user._id === (value || defaultPlanOwnerId),
                        ) || defaultPlanOwner;
                      return (
                        <div className="primary-cell">
                          <strong>{owner?.name || "Needs assignment"}</strong>
                          {row.ownerRole && <small>{row.ownerRole}</small>}
                        </div>
                      );
                    },
                  },
                  {
                    key: "reviewStatus",
                    label: "Review",
                    render: (value) => (
                      <StatusBadge>
                        {value?.replaceAll("_", " ") || "NOT REQUIRED"}
                      </StatusBadge>
                    ),
                  },
                  {
                    key: "reviewAction",
                    label: "Action",
                    render: (_value, row) => (
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={!canEditProposal || Boolean(busy)}
                        onClick={() =>
                          setPlanTarget({
                            row,
                            index: proposal.planItems.indexOf(row),
                          })
                        }
                      >
                        {planItemRequiresReview(row)
                          ? "Review plan"
                          : "Edit plan"}
                      </Button>
                    ),
                  },
                ]}
              />
            </SectionCard>
            <SectionCard
              title="Event commitments and dated events"
              subtitle="A numerical event target remains one commitment; only explicit contract dates create draft event rows"
              collapsible
              defaultCollapsed={record.state === "IMPACT_REVIEW"}
            >
              <DataTable
                rows={proposal.eventCommitments || []}
                columns={[
                  { key: "name", label: "Commitment" },
                  { key: "targetCount", label: "Event target" },
                  { key: "participantTarget", label: "Participant target" },
                  {
                    key: "evidenceRequirements",
                    label: "Evidence rules",
                    render: (value) => value?.join(", ") || "None specified",
                  },
                  {
                    key: "sourceRefs",
                    label: "Sources",
                    render: (value) => `${value?.length || 0} linked`,
                  },
                  {
                    key: "sourceAction",
                    label: "Source action",
                    render: (_value, row) => (
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={!canEditProposal || Boolean(busy)}
                        onClick={() =>
                          setSourceTarget({
                            section: "output",
                            index: proposal.outputs.indexOf(row),
                            label: row.name || row.code,
                          })
                        }
                      >
                        Link source
                      </Button>
                    ),
                  },
                ]}
              />
              {proposal.events?.length > 0 && (
                <DataTable
                  rows={proposal.events}
                  columns={[
                    { key: "name", label: "Explicit dated event" },
                    {
                      key: "startDate",
                      label: "Start",
                      render: (value) => formatDate(value),
                    },
                    {
                      key: "endDate",
                      label: "End",
                      render: (value) => formatDate(value),
                    },
                    { key: "venue", label: "Venue" },
                  ]}
                />
              )}
            </SectionCard>
            <SectionCard
              title="Reporting, workbook and finance proposal"
              subtitle={`${proposal.outputs?.length || 0} indicators · ${reviewSummary.unsourcedOutputs + reviewSummary.financeMissingSource} source issue${reviewSummary.unsourcedOutputs + reviewSummary.financeMissingSource === 1 ? "" : "s"}`}
              collapsible
              defaultCollapsed={
                record.state !== "IMPACT_REVIEW" &&
                reviewSummary.unsourcedOutputs === 0 &&
                reviewSummary.financeMissingSource === 0
              }
            >
              <DataTable
                rows={proposal.outputs || []}
                columns={[
                  { key: "code", label: "Indicator" },
                  { key: "name", label: "Output or outcome" },
                  { key: "targetValue", label: "Target" },
                  { key: "targetUnit", label: "Unit" },
                  { key: "reportingPeriod", label: "Period" },
                  {
                    key: "sourceRefs",
                    label: "Sources",
                    render: (value) => `${value?.length || 0} linked`,
                  },
                ]}
              />
              <dl className="detail-list contract-reporting-summary">
                <div>
                  <dt>Workbook modules</dt>
                  <dd>
                    {proposal.reporting?.modules?.join(", ") ||
                      "Core modules only"}
                  </dd>
                </div>
                <div>
                  <dt>Contract value</dt>
                  <dd>
                    {proposal.finance?.contractValue == null
                      ? "Not specified"
                      : `${proposal.finance.currency || "GBP"} ${proposal.finance.contractValue.toLocaleString("en-GB")}`}
                  </dd>
                </div>
                <div>
                  <dt>Approved budget</dt>
                  <dd>
                    {proposal.finance?.approvedBudget == null
                      ? "Not specified"
                      : `${proposal.finance.currency || "GBP"} ${proposal.finance.approvedBudget.toLocaleString("en-GB")}`}
                  </dd>
                </div>
                <div>
                  <dt>Finance source links</dt>
                  <dd>
                    {proposal.finance?.sourceRefs?.length || 0}
                    {proposal.finance && (
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={!canEditProposal || Boolean(busy)}
                        onClick={() =>
                          setSourceTarget({
                            section: "finance",
                            label: "Finance terms",
                          })
                        }
                      >
                        Link source
                      </Button>
                    )}
                  </dd>
                </div>
              </dl>
            </SectionCard>
            <SectionCard
              title="Contract targets and PM controls"
              subtitle={`${proposal.targetProfile?.length || 0} target profile rows · ${proposal.contractControls?.length || 0} contractual controls · human approval pending`}
              collapsible
              defaultCollapsed={false}
            >
              <ProjectTargets rows={proposal.targetProfile || []} />
              <ProjectControls rows={proposal.contractControls || []} />
            </SectionCard>
            <SectionCard
              title="Coverage audit"
              subtitle={`${proposal.coverage?.length || 0} clauses · ${reviewSummary.coverageBlockers} blocker${reviewSummary.coverageBlockers === 1 ? "" : "s"}`}
              collapsible
              defaultCollapsed={
                record.state !== "IMPACT_REVIEW" &&
                reviewSummary.coverageBlockers === 0
              }
            >
              {proposal.coverage?.length ? (
                <DataTable
                  rows={proposal.coverage}
                  columns={[
                    { key: "clause", label: "Clause" },
                    {
                      key: "status",
                      label: "Coverage",
                      render: (value) => <StatusBadge>{value}</StatusBadge>,
                    },
                    { key: "reason", label: "Reason" },
                    {
                      key: "sourceRefs",
                      label: "Sources",
                      render: (value) => `${value?.length || 0} linked`,
                    },
                    {
                      key: "reviewAction",
                      label: "Review action",
                      render: (_value, row) => {
                        const index = proposal.coverage.indexOf(row);
                        return (
                          <div className="action-row">
                            <Button
                              size="sm"
                              variant="secondary"
                              disabled={!canEditProposal || Boolean(busy)}
                              onClick={() =>
                                setSourceTarget({
                                  section: "coverage",
                                  index,
                                  label: row.clause,
                                })
                              }
                            >
                              Link source
                            </Button>
                            {row.status === "REVIEW_REQUIRED" && (
                              <>
                                <Button
                                  size="sm"
                                  disabled={
                                    !canEditProposal ||
                                    Boolean(busy) ||
                                    !row.sourceRefs?.length
                                  }
                                  onClick={() =>
                                    resolveCoverage(row, index, "EXTRACTED")
                                  }
                                >
                                  Confirm extracted
                                </Button>
                                <Button
                                  size="sm"
                                  variant="secondary"
                                  disabled={!canEditProposal || Boolean(busy)}
                                  onClick={() =>
                                    resolveCoverage(row, index, "EXCLUDED")
                                  }
                                >
                                  Exclude
                                </Button>
                              </>
                            )}
                          </div>
                        );
                      },
                    },
                  ]}
                />
              ) : (
                <EmptyState
                  title="No coverage rows returned"
                  description="Treat this as a review blocker for a production contract extraction."
                />
              )}
            </SectionCard>
            {processing && (
              <SectionCard
                title="Technical processing details"
                subtitle={`${processing.manifest?.processedUnitCount || 0} of ${processing.manifest?.unitCount || 0} source units accounted for`}
                collapsible
                defaultCollapsed
              >
                <ContractProcessingStatus
                  processing={{
                    ...processing,
                    status: "COMPLETED",
                    questions: [],
                  }}
                />
              </SectionCard>
            )}
          </main>
        </div>
      )}
      <RecordForm
        open={deleteOpen}
        title="Delete contract package"
        description={
          record.state === "ACTIVE"
            ? "This removes the package from the import queue. Source files supporting the active project are retained for audit integrity. Type DELETE exactly to continue."
            : "This removes the package and archives its uploaded source files and extraction records. Type DELETE exactly to continue."
        }
        fields={[
          {
            key: "confirmation",
            label: "Type DELETE to confirm",
            required: true,
            full: true,
            help: "The confirmation is case-sensitive.",
            validate: (value) =>
              value === "DELETE" ? null : "Enter DELETE exactly as shown",
          },
        ]}
        initialValues={{ confirmation: "" }}
        onClose={() => setDeleteOpen(false)}
        onSubmit={deleteContractPackage}
        busy={busy === "delete"}
        submitLabel="Delete package"
        submitVariant="danger"
      />
      <RecordForm
        open={Boolean(planTarget)}
        title={`Review delivery activity${planTarget?.row?.name ? ` · ${planTarget.row.name}` : ""}`}
        description="Confirm or exclude this source-backed activity. The contract owner is assigned initially, but you can optionally reassign it. Dates absent from the source must be entered by a human before a timeline bar is created."
        fields={[
          { key: "name", label: "Activity", required: true, full: true },
          {
            key: "workstream",
            label: "Workstream",
            required: true,
          },
          {
            key: "ownerId",
            label: "Person in charge",
            type: "select",
            options: availableUsers.map((user) => ({
              value: user._id,
              label: user.name,
            })),
            required: true,
          },
          {
            key: "startDate",
            label: "Start date",
            type: "date",
            required: (values) => values.decision === "CONFIRMED",
            help: "Required only when this activity remains in the delivery plan.",
          },
          {
            key: "endDate",
            label: "End date",
            type: "date",
            required: (values) => values.decision === "CONFIRMED",
            help: "Required only when this activity remains in the delivery plan.",
          },
          {
            key: "dependencyIds",
            label: "Dependencies",
            type: "multiselect",
            options: (proposal?.planItems || [])
              .filter((item) => item.id !== planTarget?.row?.id)
              .map((item) => ({ value: item.id, label: item.name })),
            full: true,
          },
          {
            key: "decision",
            label: "Decision",
            type: "select",
            options: [
              { value: "CONFIRMED", label: "Confirm in delivery plan" },
              { value: "EXCLUDED", label: "Exclude from delivery plan" },
            ],
            required: true,
          },
          {
            key: "reviewNote",
            label: "Review note",
            type: "textarea",
            required: true,
            full: true,
          },
        ]}
        initialValues={planReviewInitialValues(
          planTarget?.row,
          defaultPlanOwnerId,
        )}
        onClose={() => setPlanTarget(null)}
        onSubmit={resolvePlanItem}
        busy={busy === "plan-item"}
        submitLabel="Save plan decision"
      />
      <RecordForm
        open={Boolean(sourceTarget)}
        title={`Link contract source${sourceTarget?.label ? ` · ${sourceTarget.label}` : ""}`}
        description="Record the exact source location and a short supporting excerpt. This correction resets the owner approval."
        fields={[
          {
            key: "assetId",
            label: "Source document",
            type: "select",
            options: assets.map((asset) => ({
              value: asset._id,
              label: asset.name,
            })),
            required: true,
          },
          {
            key: "locatorType",
            label: "Location type",
            type: "select",
            options: [
              { value: "pdf_page", label: "PDF page" },
              { value: "docx_section", label: "DOCX section" },
              { value: "paragraph", label: "Paragraph" },
              { value: "table", label: "Table" },
              { value: "xlsx_range", label: "XLSX range" },
            ],
            required: true,
          },
          {
            key: "page",
            label: "PDF page",
            type: "number",
            min: 1,
          },
          { key: "sectionLabel", label: "Section or table name" },
          { key: "range", label: "Workbook range, if applicable" },
          {
            key: "excerpt",
            label: "Supporting excerpt",
            type: "textarea",
            maxLength: 500,
            required: true,
          },
        ]}
        initialValues={{
          assetId: assets[0]?._id || "",
          locatorType: "pdf_page",
          page: "",
          sectionLabel: "",
          range: "",
          excerpt: "",
        }}
        onClose={() => setSourceTarget(null)}
        onSubmit={linkSource}
        busy={busy === "source-link"}
        submitLabel="Link source"
      />
      <ValidationResolutionDrawer
        open={Boolean(resolutionTarget)}
        issue={resolutionTarget?.issue}
        targetLabel={resolutionTarget?.label}
        targetValue={resolutionTarget?.value}
        acknowledgementOnly={resolutionTarget?.acknowledgementOnly}
        suggestions={resolutionSuggestions}
        loading={resolutionLoading}
        busy={busy === "resolve-validation"}
        onClose={() => {
          if (busy !== "resolve-validation") {
            setResolutionTarget(null);
            setResolutionSuggestions([]);
          }
        }}
        onSubmit={resolveValidation}
      />
    </>
  );
}
