import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import {
  ArrowLeft,
  CheckCircle,
  FileArrowUp,
  FileText,
  LinkSimple,
  MagnifyingGlass,
  ShieldCheck,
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

const lifecycle = [
  "UPLOADED",
  "VALIDATING",
  "EXTRACTING",
  "PM_REVIEW",
  "IMPACT_REVIEW",
  "ACTIVE",
];
const contractUat = import.meta.env.VITE_CONTRACT_UAT === "true";
const contractUatUploadLimit = 4 * 1024 * 1024;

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

function workflowPosition(state) {
  if (["QUARANTINED", "PROFILED", "VALIDATING_RESULT"].includes(state))
    return 1;
  if (["RETRYABLE_FAILED", "TERMINAL_FAILED"].includes(state)) return 2;
  const index = lifecycle.indexOf(state);
  return Math.max(0, index);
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
        description="Upload a private agreement package, review extracted obligations and create controlled delivery records only after two approvals."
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
            until current-version operational and impact reviews are complete.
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
        subtitle="Extraction state, approval owner and materialisation status"
      >
        {loading ? (
          <LoadingState rows={7} />
        ) : imports.length ? (
          <DataTable
            rows={imports}
            onRowClick={(row) => navigate(`/contract-imports/${row._id}`)}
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
                render: (value) =>
                  value?.impact
                    ? "Both reviews complete"
                    : value?.operational
                      ? "Impact review due"
                      : "Operational review due",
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
    </>
  );
}

function ProposedField({ fieldKey, label, field, onSave, busy }) {
  const [value, setValue] = useState(field?.value ?? "");
  useEffect(() => setValue(field?.value ?? ""), [field?.value]);
  const dateField = ["startDate", "endDate"].includes(fieldKey);
  return (
    <article
      className={`proposal-field proposal-field--${String(field?.status || "MISSING").toLowerCase()}`}
    >
      <header>
        <label htmlFor={`proposal-${fieldKey}`}>{label}</label>
        <StatusBadge>{field?.status || "MISSING"}</StatusBadge>
      </header>
      {fieldKey === "description" ? (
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
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState("");
  const [sourceTarget, setSourceTarget] = useState(null);
  const [processing, setProcessing] = useState(null);

  const load = async () => {
    try {
      setError(null);
      const [response, progressResponse] = await Promise.all([
        api(`/contract-imports/${id}`),
        api(`/contract-imports/${id}/progress`),
      ]);
      setRecord(response.data);
      setProcessing(progressResponse.data);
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
      showToast("Correction saved; previous approvals were cleared");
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
      showToast("Source linked; previous approvals were cleared");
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
      showToast(
        "Coverage decision saved; operational approval is required again",
      );
      await load();
    } catch (reason) {
      showToast(reason.message, "danger");
    } finally {
      setBusy("");
    }
  };

  const approve = async (stage) => {
    setBusy(stage);
    try {
      const response = await api(
        `/contract-imports/${id}/actions/approve-${stage}`,
        {
          method: "POST",
          body: {
            expectedVersion: record.version,
            reason: `Reviewed in the ${stage} contract workspace`,
          },
        },
      );
      showToast(
        stage === "impact"
          ? "Outputs and evidence approved; live records created"
          : "Operational review approved",
      );
      if (response.data.projectId && stage === "impact") {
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
        sources: 0,
        coverageBlockers: 0,
        unsourcedObligations: 0,
        unsourcedOutputs: 0,
        financeMissingSource: 0,
        agentBlockers: 0,
      };
    const fields = Object.values(record.proposal.project || {});
    return {
      missing: fields.filter((field) => field.status === "MISSING").length,
      conflicts: fields.filter((field) => field.status === "CONFLICT").length,
      sources: fields.reduce(
        (total, field) => total + (field.sourceRefs?.length || 0),
        0,
      ),
      coverageBlockers: !record.proposal.coverage?.length
        ? 1
        : record.proposal.coverage.filter(
            (row) =>
              row.status === "REVIEW_REQUIRED" ||
              (row.status === "EXTRACTED" && !row.sourceRefs?.length),
          ).length,
      unsourcedObligations: (record.proposal.obligations || []).filter(
        (obligation) => !obligation.sourceRefs?.length,
      ).length,
      unsourcedOutputs: (record.proposal.outputs || []).filter(
        (output) => !output.sourceRefs?.length,
      ).length,
      financeMissingSource:
        [
          record.proposal.finance?.contractValue,
          record.proposal.finance?.approvedBudget,
          record.proposal.finance?.matchFunding,
        ].some(
          (value) => value !== null && value !== undefined && value !== "",
        ) && !record.proposal.finance?.sourceRefs?.length
          ? 1
          : 0,
      agentBlockers: (record.validationIssues || []).filter(
        (issue) => issue.severity === "BLOCKER",
      ).length,
    };
  }, [record]);

  if (error) return <InlineError message={error} onRetry={load} />;
  if (!record) return <LoadingState rows={10} />;
  const proposal = record.proposal;
  const canOperational =
    record.state === "PM_REVIEW" &&
    ["programme_manager", "platform_admin"].includes(currentUser?.role);
  const canImpact =
    record.state === "IMPACT_REVIEW" &&
    ["impact_officer", "platform_admin"].includes(currentUser?.role);
  const canControl = ["programme_manager", "platform_admin"].includes(
    currentUser?.role,
  );
  const canEditProposal = [
    "programme_manager",
    "impact_officer",
    "platform_admin",
  ].includes(currentUser?.role);
  const operationalBlocked =
    reviewSummary.missing > 0 ||
    reviewSummary.conflicts > 0 ||
    reviewSummary.agentBlockers > 0;
  const impactBlocked =
    reviewSummary.coverageBlockers > 0 ||
    reviewSummary.unsourcedObligations > 0 ||
    reviewSummary.unsourcedOutputs > 0 ||
    reviewSummary.financeMissingSource > 0 ||
    reviewSummary.agentBlockers > 0;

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
            {canOperational && (
              <Button
                icon={CheckCircle}
                disabled={Boolean(busy) || operationalBlocked}
                onClick={() => approve("operational")}
                title={
                  operationalBlocked
                    ? "Resolve missing fields, conflicts and validation blockers first"
                    : "Approve operational extraction"
                }
              >
                Approve operational data
              </Button>
            )}
            {canImpact && (
              <Button
                icon={ShieldCheck}
                disabled={Boolean(busy) || impactBlocked}
                onClick={() => approve("impact")}
                title={
                  impactBlocked
                    ? "Resolve coverage, source-link and validation blockers first"
                    : "Approve outputs and evidence"
                }
              >
                Approve outputs & evidence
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
            "Operational review",
            "Outputs & evidence",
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
            {record.state === "IMPACT_REVIEW" && (
              <SectionCard
                title="Outputs & evidence review"
                subtitle="Confirm what will be reported, how it is evidenced and whether every relevant contract clause is accounted for before live records are created."
                className="impact-review-guide"
                action={
                  <StatusBadge>
                    {impactBlocked ? "Needs attention" : "Ready to approve"}
                  </StatusBadge>
                }
              >
                <div className="impact-review-guide__intro">
                  <ShieldCheck size={24} />
                  <div>
                    <strong>What you need to do now</strong>
                    <p>
                      Review the expanded Reporting and Coverage sections below.
                      Green checks mean there is no deterministic blocker; final
                      approval remains a human decision.
                    </p>
                    {!canImpact && (
                      <small>
                        You can read this review, but an Impact Officer must
                        sign in to approve it. The operational and impact
                        approvers must be different people.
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
              <SectionCard
                title="Validation messages"
                subtitle="Independent review and deterministic checks that require attention"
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
                  ]}
                />
              </SectionCard>
            )}
            <SectionCard
              title="Core project fields"
              subtitle="Correct values against the cited source before approval"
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
              title="Proposed Gantt plan"
              subtitle="Dates labelled estimated remain editable after approval; event-owned milestones stay linked to their event record"
              collapsible
              defaultCollapsed={record.state === "IMPACT_REVIEW"}
            >
              <DataTable
                rows={proposal.planItems || []}
                columns={[
                  { key: "name", label: "Plan item" },
                  {
                    key: "kind",
                    label: "Type",
                    render: (value) => <StatusBadge>{value}</StatusBadge>,
                  },
                  { key: "workstream", label: "Workstream" },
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
                    label: "Date basis",
                    render: (value) => <StatusBadge>{value}</StatusBadge>,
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
        open={Boolean(sourceTarget)}
        title={`Link contract source${sourceTarget?.label ? ` · ${sourceTarget.label}` : ""}`}
        description="Record the exact source location and a short supporting excerpt. This correction resets both approvals."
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
    </>
  );
}
