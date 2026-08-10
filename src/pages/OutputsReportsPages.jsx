import { useEffect, useMemo, useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle,
  Database,
  Eye,
  FileArrowDown,
  FileText,
  FloppyDisk,
  Gauge,
  LinkSimple,
  MagnifyingGlass,
  MagicWand,
  PaperPlaneTilt,
  PencilSimple,
  Plus,
  SealCheck,
  ShieldWarning,
  Sparkle,
  UsersThree,
} from "@phosphor-icons/react";
import {
  api,
  downloadReportPdf,
  openPrivateAsset,
  resources,
} from "../lib/api.js";
import { useResource } from "../lib/hooks.js";
import { DataTable } from "../components/DataTable.jsx";
import { RecordForm } from "../components/RecordForm.jsx";
import {
  Button,
  Drawer,
  EmptyState,
  InlineError,
  LoadingState,
  MetricCard,
  PageHeader,
  ProgressBar,
  SectionCard,
  StatusBadge,
  TabList,
  WorkflowSteps,
} from "../components/ui.jsx";
import { formatDate } from "../lib/format.js";
import { canWrite } from "../lib/permissions.js";
import {
  createReportSections,
  reportQualityChecks,
  reportStage,
  reportTemplates,
  sectionId,
} from "../lib/reporting.js";

export function OutputsPage({ currentUser, showToast }) {
  const [tab, setTab] = useState("outputs");
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const outputs = useResource("outputs");
  const evidence = useResource("evidence");
  const { data: organisations } = useResource("organisations");
  const byOrg = Object.fromEntries(
    organisations.map((item) => [item._id, item]),
  );
  const verify = async (row) => {
    try {
      const result = await resources.action("evidence", row._id, "verify");
      showToast(result.message);
      await Promise.all([evidence.reload(), outputs.reload()]);
    } catch (reason) {
      showToast(reason.message, "danger");
    }
  };
  const create = async (payload) => {
    setSaving(true);
    try {
      await resources.create("outputs", {
        ...payload,
        ownerId: currentUser._id,
        status: "Draft",
        achievedAt: payload.achievedAt || null,
        evidenceIds: [],
      });
      setOpen(false);
      showToast("Achievement recorded");
      await outputs.reload();
    } catch (reason) {
      showToast(reason.message, "danger");
    } finally {
      setSaving(false);
    }
  };
  return (
    <>
      <PageHeader
        eyebrow="Outputs & evidence"
        title="Outputs, evidence and verification"
        description="Record achievements once, prove eligibility and keep reporting readiness continuous."
        action={
          <Button
            icon={Plus}
            onClick={() => setOpen(true)}
            disabled={!canWrite(currentUser, "outputs")}
          >
            Record achievement
          </Button>
        }
      />
      <div className="metric-grid">
        <MetricCard
          icon={CheckCircle}
          value={outputs.data.length}
          label="Output achievements"
          note="Across current reporting periods"
        />
        <MetricCard
          icon={SealCheck}
          value={
            outputs.data.filter((item) => item.status === "Verified").length
          }
          label="Verified outputs"
          note="Eligible for formal reporting"
          tone="blue"
        />
        <MetricCard
          icon={ShieldWarning}
          value={
            evidence.data.filter((item) => item.status !== "Verified").length
          }
          label="Evidence awaiting review"
          note="Named reviewers required"
          tone="coral"
        />
        <MetricCard
          icon={FileText}
          value={new Set(outputs.data.map((item) => item.reportingPeriod)).size}
          label="Reporting periods"
          note="Continuous readiness"
          tone="purple"
        />
      </div>
      <TabList
        label="Outputs and evidence sections"
        value={tab}
        onChange={setTab}
        items={[
          { value: "outputs", label: "Achievements" },
          { value: "evidence", label: "Evidence verification" },
          { value: "definitions", label: "Definitions" },
          { value: "outcomes", label: "Outcomes" },
        ]}
      />
      {(outputs.error || evidence.error) && (
        <InlineError
          message={outputs.error || evidence.error}
          onRetry={() => {
            outputs.reload();
            evidence.reload();
          }}
        />
      )}
      {tab === "outputs" ? (
        <SectionCard
          title="Recorded achievements"
          subtitle="Only verified outputs feed formal reporting"
        >
          <DataTable
            loading={outputs.loading}
            rows={outputs.data}
            columns={[
              {
                key: "code",
                label: "Code",
                render: (value) => (
                  <StatusBadge tone="info">{value}</StatusBadge>
                ),
              },
              {
                key: "name",
                label: "Output",
                render: (value, row) => (
                  <div className="primary-cell">
                    <strong>{value}</strong>
                    <small>{byOrg[row.organisationId]?.name}</small>
                  </div>
                ),
              },
              { key: "reportingPeriod", label: "Reporting period" },
              { key: "quantity", label: "Quantity" },
              {
                key: "status",
                label: "Status",
                render: (value) => <StatusBadge>{value}</StatusBadge>,
              },
              {
                key: "achievedAt",
                label: "Achieved",
                render: (value) => formatDate(value),
              },
            ]}
          />
        </SectionCard>
      ) : tab === "evidence" ? (
        <SectionCard
          title="Evidence verification queue"
          subtitle="Review provenance, confidentiality and eligibility before reporting"
        >
          <DataTable
            loading={evidence.loading}
            rows={evidence.data}
            columns={[
              {
                key: "name",
                label: "Evidence",
                render: (value, row) => (
                  <div className="primary-cell">
                    <strong>{value}</strong>
                    <small>
                      {row.type} · {row.source}
                    </small>
                  </div>
                ),
              },
              { key: "confidentiality", label: "Confidentiality" },
              {
                key: "status",
                label: "Status",
                render: (value) => <StatusBadge>{value}</StatusBadge>,
              },
              {
                key: "uploadedAt",
                label: "Uploaded",
                render: (value) => formatDate(value),
              },
              {
                key: "version",
                label: "Version",
                render: (value) => `v${value}`,
              },
            ]}
            rowActions={(row) => (
              <Button
                size="sm"
                variant={row.status === "Verified" ? "ghost" : "secondary"}
                disabled={
                  row.status === "Verified" ||
                  !canWrite(currentUser, "evidence")
                }
                onClick={() => verify(row)}
              >
                {row.status === "Verified" ? "Verified" : "Verify"}
              </Button>
            )}
          />
        </SectionCard>
      ) : tab === "definitions" ? (
        <SectionCard
          title="Output definitions"
          subtitle="Shared definitions keep programme and funder reporting consistent"
          className="view-panel"
        >
          <DataTable
            rows={[
              {
                _id: "def-ht",
                code: "HT",
                definition: "HealthTech adoption or readiness achievement",
                evidence: "Assessment, governance record or verified milestone",
              },
              {
                _id: "def-mem",
                code: "MEM",
                definition: "Member relationship or network outcome",
                evidence: "Consent record and verified follow-up",
              },
              {
                _id: "def-evt",
                code: "EVT",
                definition: "Qualified event engagement or follow-up",
                evidence: "Attendance export and outcome note",
              },
            ]}
            columns={[
              {
                key: "code",
                label: "Code family",
                render: (value) => (
                  <StatusBadge tone="info">{value}</StatusBadge>
                ),
              },
              { key: "definition", label: "Definition" },
              { key: "evidence", label: "Minimum evidence" },
            ]}
          />
        </SectionCard>
      ) : (
        <SectionCard
          title="Verified outcomes"
          subtitle="Achievements ready to support outcome reporting"
          className="view-panel"
        >
          <DataTable
            rows={outputs.data.filter((item) => item.status === "Verified")}
            emptyTitle="No verified outcomes yet"
            columns={[
              {
                key: "name",
                label: "Outcome",
                render: (value, row) => (
                  <div className="primary-cell">
                    <strong>{value}</strong>
                    <small>{row.code}</small>
                  </div>
                ),
              },
              {
                key: "organisationId",
                label: "Organisation",
                render: (value) => byOrg[value]?.name || value,
              },
              { key: "quantity", label: "Quantity" },
              { key: "reportingPeriod", label: "Reporting period" },
              {
                key: "achievedAt",
                label: "Achieved",
                render: (value) => formatDate(value),
              },
            ]}
          />
        </SectionCard>
      )}
      <RecordForm
        open={open}
        title="Record output achievement"
        description="Capture the measurable result and connect it to an organisation and reporting period."
        fields={[
          { key: "code", label: "Output code", required: true },
          { key: "name", label: "Achievement", required: true },
          {
            key: "organisationId",
            label: "Organisation",
            type: "select",
            options: organisations.map((item) => ({
              value: item._id,
              label: item.name,
            })),
            required: true,
          },
          {
            key: "quantity",
            label: "Quantity",
            type: "number",
            min: 0,
            required: true,
          },
          { key: "reportingPeriod", label: "Reporting period", required: true },
          { key: "achievedAt", label: "Achievement date", type: "date" },
        ]}
        initialValues={{ quantity: 1, reportingPeriod: "Q3 2026" }}
        onClose={() => setOpen(false)}
        onSubmit={create}
        busy={saving}
        submitLabel="Record achievement"
      />
    </>
  );
}

const reportFlowSteps = [
  "Define scope",
  "Collect sources",
  "Generate draft",
  "Review and approve",
  "Export and submit",
];

const sourceTypeLabels = {
  outputs: "Output",
  evidence: "Evidence",
  projects: "Project",
  programmes: "Programme",
  programmeCases: "Programme case",
  memberships: "Membership",
  events: "Event",
};

function buildSourceCatalogue(resourcesByType, organisations = []) {
  const byOrganisation = Object.fromEntries(
    organisations.map((item) => [item._id, item]),
  );
  return Object.entries(resourcesByType).flatMap(([resource, records]) =>
    records.map((record) => ({
      ...record,
      name:
        record.name ||
        record.title ||
        byOrganisation[record.organisationId]?.name ||
        record.code ||
        record._id,
      type: sourceTypeLabels[resource] || "Connected record",
      resource,
    })),
  );
}

function suggestedReportSources(type, scopeId, catalogue) {
  const exact = catalogue.filter(
    (item) =>
      item._id === scopeId ||
      item.projectId === scopeId ||
      item.programmeId === scopeId ||
      item.membershipId === scopeId,
  );
  const verified = catalogue.filter(
    (item) =>
      ["Verified", "Approved", "Active", "Completed"].includes(item.status) &&
      ["Output", "Evidence", "Event", "Membership"].includes(item.type),
  );
  const preferred =
    type === "Board"
      ? [...verified, ...catalogue]
      : exact.length
        ? exact
        : verified;
  return [...new Map(preferred.map((item) => [item._id, item])).values()].slice(
    0,
    8,
  );
}

function ReportSetupWizard({
  open,
  onClose,
  onCreate,
  busy,
  currentUser,
  programmes,
  projects,
  memberships,
  organisations,
  catalogue,
  initialValues = {},
}) {
  const [step, setStep] = useState(0);
  const [error, setError] = useState("");
  const [values, setValues] = useState({});
  const [sourceIds, setSourceIds] = useState([]);
  const template = reportTemplates[values.type];
  const membershipOptions = memberships.map((item) => ({
    value: item._id,
    label:
      organisations.find((org) => org._id === item.organisationId)?.name ||
      item._id,
  }));
  const scopeOptions =
    template?.scopeType === "project"
      ? projects.map((item) => ({ value: item._id, label: item.name }))
      : template?.scopeType === "membership"
        ? membershipOptions
        : template?.scopeType === "portfolio"
          ? [{ value: "portfolio-all", label: "Entire CRM portfolio" }]
          : programmes.map((item) => ({ value: item._id, label: item.name }));
  const suggestions = useMemo(
    () => suggestedReportSources(values.type, values.scopeId, catalogue),
    [values.type, values.scopeId, catalogue],
  );

  useEffect(() => {
    if (!open) return;
    setStep(0);
    setError("");
    setValues({
      type: initialValues.type || "",
      name: initialValues.name || "",
      reportingPeriod: initialValues.reportingPeriod || "Q3 2026",
      submissionDate: initialValues.submissionDate || "2026-08-31",
      audience: initialValues.audience || "",
      scopeId: initialValues.scopeId || "",
    });
    setSourceIds([]);
  }, [open]);

  const updateValue = (key, value) =>
    setValues((current) => ({ ...current, [key]: value }));

  const continueWizard = () => {
    setError("");
    if (step === 0 && !values.type) {
      setError("Choose the purpose of this report.");
      return;
    }
    if (step === 0) {
      const selected = reportTemplates[values.type];
      setValues((current) => ({
        ...current,
        name: current.name || selected.label,
        audience: current.audience || selected.audience,
        scopeId:
          selected.scopeType === "portfolio"
            ? "portfolio-all"
            : current.scopeId,
      }));
      setStep(1);
      return;
    }
    if (
      step === 1 &&
      (!values.name ||
        !values.reportingPeriod ||
        !values.submissionDate ||
        !values.audience ||
        !values.scopeId)
    ) {
      setError("Complete the report brief and select its CRM scope.");
      return;
    }
    if (step === 1) {
      setSourceIds(suggestions.map((item) => item._id));
      setStep(2);
    }
  };

  const submit = async () => {
    if (!sourceIds.length) {
      setError("Select at least one source record for the first draft.");
      return;
    }
    const scopeKey =
      template.scopeType === "project"
        ? "projectId"
        : template.scopeType === "programme"
          ? "programmeId"
          : template.scopeType === "membership"
            ? "membershipId"
            : null;
    await onCreate({
      ...values,
      scopeType: template.scopeType,
      templateId: values.type.toLowerCase(),
      ownerId: currentUser._id,
      status: "Preparing",
      readiness: 45,
      sections: createReportSections(
        values.type,
        currentUser._id,
        sourceIds.length,
      ),
      sources: sourceIds,
      version: 1,
      generationStage: "sources",
      ...(scopeKey ? { [scopeKey]: values.scopeId } : {}),
    });
  };

  return (
    <Drawer
      open={open}
      title="Generate a report"
      description="Start with purpose and scope; the CRM will prepare the evidence and draft structure."
      onClose={onClose}
      footer={
        <>
          {step > 0 && (
            <Button
              variant="secondary"
              icon={ArrowLeft}
              onClick={() => {
                setError("");
                setStep((current) => current - 1);
              }}
            >
              Back
            </Button>
          )}
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          {step < 2 ? (
            <Button icon={ArrowRight} onClick={continueWizard}>
              Continue
            </Button>
          ) : (
            <Button icon={MagicWand} onClick={submit} disabled={busy}>
              {busy ? "Creating…" : "Create report workspace"}
            </Button>
          )}
        </>
      }
    >
      <WorkflowSteps
        steps={["Purpose", "Scope", "Source data"]}
        current={step}
      />
      {error && (
        <p className="form-alert" role="alert">
          {error}
        </p>
      )}
      {step === 0 && (
        <div className="report-template-list">
          {Object.entries(reportTemplates).map(([value, option]) => (
            <button
              key={value}
              type="button"
              className={`report-template-card${values.type === value ? " report-template-card--selected" : ""}`}
              onClick={() => updateValue("type", value)}
            >
              <span>
                <FileText size={20} />
              </span>
              <div>
                <strong>{option.label}</strong>
                <small>{option.description}</small>
              </div>
              <StatusBadge tone="info">{value}</StatusBadge>
            </button>
          ))}
        </div>
      )}
      {step === 1 && (
        <div className="record-form report-brief-form">
          <label className="field field--full">
            <span>
              Report name <i aria-hidden="true">*</i>
            </span>
            <input
              value={values.name || ""}
              onChange={(event) => updateValue("name", event.target.value)}
            />
          </label>
          <label className="field">
            <span>
              Reporting period <i aria-hidden="true">*</i>
            </span>
            <input
              value={values.reportingPeriod || ""}
              onChange={(event) =>
                updateValue("reportingPeriod", event.target.value)
              }
            />
          </label>
          <label className="field">
            <span>
              Submission date <i aria-hidden="true">*</i>
            </span>
            <input
              type="date"
              value={values.submissionDate || ""}
              onChange={(event) =>
                updateValue("submissionDate", event.target.value)
              }
            />
          </label>
          <label className="field field--full">
            <span>
              Intended audience <i aria-hidden="true">*</i>
            </span>
            <input
              value={values.audience || ""}
              onChange={(event) => updateValue("audience", event.target.value)}
            />
            <small>This appears in the report brief and export.</small>
          </label>
          <label className="field field--full">
            <span>
              CRM scope <i aria-hidden="true">*</i>
            </span>
            <select
              value={values.scopeId || ""}
              onChange={(event) => updateValue("scopeId", event.target.value)}
            >
              <option value="">Select {template?.scopeType || "scope"}</option>
              {scopeOptions.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
            <small>
              Only connected records are suggested as report sources.
            </small>
          </label>
        </div>
      )}
      {step === 2 && (
        <div className="wizard-source-review">
          <header>
            <div>
              <strong>Suggested CRM records</strong>
              <small>
                Select the records that may be used in the first draft.
              </small>
            </div>
            <StatusBadge tone="info">{sourceIds.length} selected</StatusBadge>
          </header>
          <div className="source-selector-list source-selector-list--compact">
            {suggestions.map((source) => (
              <label key={source._id} className="source-selector-row">
                <input
                  type="checkbox"
                  checked={sourceIds.includes(source._id)}
                  onChange={() =>
                    setSourceIds((current) =>
                      current.includes(source._id)
                        ? current.filter((id) => id !== source._id)
                        : [...current, source._id],
                    )
                  }
                />
                <span className="source-type-icon">
                  <Database size={17} />
                </span>
                <div>
                  <strong>{source.name}</strong>
                  <small>
                    {source.type} · {source._id}
                  </small>
                </div>
                <StatusBadge>{source.status || "Linked"}</StatusBadge>
              </label>
            ))}
          </div>
          <p className="assistance-note">
            <Sparkle size={17} /> Assisted drafting uses only the selected
            records. Every generated statement remains provisional until a named
            person approves it.
          </p>
        </div>
      )}
    </Drawer>
  );
}

function ReportDocumentPreview({ report, users, sources }) {
  const userName = (id) => users.find((user) => user._id === id)?.name || id;
  return (
    <article className="report-document" aria-label="Report document preview">
      <header>
        <span>Connected Growth Lab</span>
        <StatusBadge>{report.status}</StatusBadge>
        <h2>{report.name}</h2>
        <p>
          {report.type} report · {report.reportingPeriod} · Version{" "}
          {report.version}
        </p>
        <dl>
          <div>
            <dt>Audience</dt>
            <dd>{report.audience || "Named stakeholders"}</dd>
          </div>
          <div>
            <dt>Owner</dt>
            <dd>{userName(report.ownerId)}</dd>
          </div>
          <div>
            <dt>Submission</dt>
            <dd>{formatDate(report.submissionDate)}</dd>
          </div>
        </dl>
      </header>
      <div className="report-document__body">
        {(report.sections || []).map((section) => (
          <section key={section.id || section.name}>
            <h3>{section.name}</h3>
            <p>
              {section.narrative || "This section has not yet been drafted."}
            </p>
            <small>
              Section owner: {userName(section.ownerId)} · {section.status}
            </small>
          </section>
        ))}
        <section className="report-source-register">
          <h3>Source register</h3>
          {sources.length ? (
            <ul>
              {sources.map((source) => (
                <li key={source._id}>
                  <strong>{source.name}</strong>
                  <span>
                    {source.type} · {source.status || "Linked"}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p>No source records are linked.</p>
          )}
        </section>
      </div>
    </article>
  );
}

export function ReportsPage({ currentUser, showToast }) {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [open, setOpen] = useState(searchParams.has("create"));
  const [saving, setSaving] = useState(false);
  const reports = useResource("reports");
  const users = useResource("users");
  const programmes = useResource("programmes");
  const projects = useResource("projects");
  const memberships = useResource("memberships");
  const organisations = useResource("organisations");
  const outputs = useResource("outputs");
  const evidence = useResource("evidence");
  const events = useResource("events");
  const byUser = Object.fromEntries(users.data.map((item) => [item._id, item]));
  const catalogue = useMemo(
    () =>
      buildSourceCatalogue(
        {
          outputs: outputs.data,
          evidence: evidence.data,
          projects: projects.data,
          programmes: programmes.data,
          memberships: memberships.data,
          events: events.data,
        },
        organisations.data,
      ),
    [
      outputs.data,
      evidence.data,
      projects.data,
      programmes.data,
      memberships.data,
      events.data,
      organisations.data,
    ],
  );

  const create = async (payload) => {
    setSaving(true);
    try {
      const result = await resources.create("reports", payload);
      setOpen(false);
      showToast("Report workspace created with suggested CRM sources");
      await reports.reload();
      navigate(`/reports/${result.data._id}`);
    } catch (reason) {
      showToast(reason.message, "danger");
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <PageHeader
        eyebrow="Reports"
        title="Reporting and impact"
        description="Generate evidence-backed reports, coordinate review and export an approved version."
        action={
          <Button
            icon={MagicWand}
            onClick={() => setOpen(true)}
            disabled={!canWrite(currentUser, "reports")}
          >
            Generate report
          </Button>
        }
      />
      <div className="metric-grid">
        <MetricCard
          icon={FileText}
          value={reports.data.length}
          label="Report workspaces"
          note="Funder, project, board and impact"
        />
        <MetricCard
          icon={SealCheck}
          value={Math.round(
            reports.data.reduce((sum, item) => sum + item.readiness, 0) /
              (reports.data.length || 1),
          )}
          label="Portfolio readiness"
          note="Calculated from sources and review"
          tone="blue"
        />
        <MetricCard
          icon={UsersThree}
          value={
            reports.data.filter(
              (item) => !["Approved", "Submitted"].includes(item.status),
            ).length
          }
          label="Reports in progress"
          note="Drafting and named review"
          tone="coral"
        />
        <MetricCard
          icon={ShieldWarning}
          value={
            reports.data.filter((item) =>
              item.sections?.some((section) => section.blocker),
            ).length
          }
          label="Reports needing action"
          note="Open the report to resolve gaps"
          tone="purple"
        />
      </div>
      {reports.error && (
        <InlineError message={reports.error} onRetry={reports.reload} />
      )}
      <SectionCard
        title="Reporting portfolio"
        subtitle="Every row continues into source review, drafting, approval and export"
      >
        <DataTable
          loading={reports.loading}
          rows={reports.data}
          columns={[
            {
              key: "name",
              label: "Report",
              render: (value, row) => (
                <div className="primary-cell">
                  <strong>{value}</strong>
                  <small>
                    {row.type} · {row.reportingPeriod}
                  </small>
                </div>
              ),
            },
            {
              key: "ownerId",
              label: "Owner",
              render: (value) => byUser[value]?.name || value,
            },
            {
              key: "readiness",
              label: "Readiness",
              render: (value) => <ProgressBar value={value} />,
            },
            {
              key: "status",
              label: "Current stage",
              render: (value) => <StatusBadge>{value}</StatusBadge>,
            },
            {
              key: "submissionDate",
              label: "Submission",
              render: (value) => formatDate(value),
            },
          ]}
          onRowClick={(row) => navigate(`/reports/${row._id}`)}
        />
      </SectionCard>
      <ReportSetupWizard
        open={open}
        onClose={() => setOpen(false)}
        onCreate={create}
        busy={saving}
        currentUser={currentUser}
        programmes={programmes.data}
        projects={projects.data}
        memberships={memberships.data}
        organisations={organisations.data}
        catalogue={catalogue}
        initialValues={{
          type: searchParams.get("type") || "",
          scopeId: searchParams.get("scopeId") || "",
          name: searchParams.get("name") || "",
          reportingPeriod: searchParams.get("reportingPeriod") || "Q3 2026",
          audience:
            searchParams.get("type") === "Project"
              ? "Project stakeholders"
              : "",
        }}
      />
    </>
  );
}

const evidenceReportSteps = [
  "Setup",
  "Sources",
  "Draft",
  "Fact review",
  "Approval",
  "Export",
];

function evidenceReportStage(report) {
  return (
    {
      SETUP: 0,
      SOURCES: 1,
      DRAFT: 2,
      FACT_REVIEW: 3,
      APPROVAL: 4,
      EXPORT: 5,
    }[report.workflowStage || report.status] ?? 0
  );
}

function EvidenceBackedReportDetail({
  report,
  currentUser,
  showToast,
  reload,
}) {
  const navigate = useNavigate();
  const [claims, setClaims] = useState([]);
  const [reportPhotos, setReportPhotos] = useState([]);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState(null);

  const loadClaims = async () => {
    try {
      const response = await api(`/reports/${report._id}/claims`);
      setClaims(response.data);
      setError(null);
    } catch (reason) {
      setError(reason.message);
    }
  };

  useEffect(() => {
    loadClaims();
  }, [report._id, report.status]);

  useEffect(() => {
    if (report.status !== "SETUP") {
      setReportPhotos([]);
      return;
    }
    api(`/projects/${report.projectId}/report-assets`)
      .then((response) => setReportPhotos(response.data))
      .catch((reason) => setError(reason.message));
  }, [report._id, report.projectId, report.status]);

  const toggleReportPhoto = async (assetId, selected) => {
    if (
      selected &&
      !(report.selectedAssetIds || []).includes(assetId) &&
      (report.selectedAssetIds || []).length >= 6
    ) {
      showToast("Select no more than six report photographs", "danger");
      return;
    }
    setBusy("sources");
    try {
      const current = new Set(report.selectedAssetIds || []);
      if (selected) current.add(assetId);
      else current.delete(assetId);
      await api(`/reports/${report._id}/sources`, {
        method: "PATCH",
        body: {
          selectedAssetIds: [...current],
          expectedVersion: report.version,
        },
      });
      showToast(
        selected
          ? "Verified photograph added to this report version"
          : "Photograph removed from this report version",
      );
      await reload();
    } catch (reason) {
      showToast(reason.message, "danger");
    } finally {
      setBusy("");
    }
  };

  const run = async (action) => {
    setBusy(action);
    try {
      await api(`/reports/${report._id}/actions/${action}`, {
        method: "POST",
        body: {},
      });
      showToast(
        action === "snapshot"
          ? "Immutable source snapshot created"
          : action === "generate"
            ? "Source-linked claims generated"
            : action === "verify-facts"
              ? "All report facts verified"
              : "Report approved for controlled export",
      );
      await reload();
      await loadClaims();
    } catch (reason) {
      showToast(reason.message, "danger");
    } finally {
      setBusy("");
    }
  };

  const exportReport = async (format) => {
    setBusy(format);
    try {
      const response = await api(`/reports/${report._id}/exports`, {
        method: "POST",
        body: { format },
      });
      await openPrivateAsset(response.data._id);
      showToast(`${format} report generated from the approved snapshot`);
    } catch (reason) {
      showToast(reason.message, "danger");
    } finally {
      setBusy("");
    }
  };

  const createNewVersion = async () => {
    setBusy("new-version");
    try {
      const response = await api(`/reports/${report._id}/actions/new-version`, {
        method: "POST",
        body: { asOf: new Date().toISOString() },
      });
      showToast("New report version created with a fresh as-of date");
      navigate(`/reports/${response.data._id}`);
    } catch (reason) {
      showToast(reason.message, "danger");
    } finally {
      setBusy("");
    }
  };

  const stage = evidenceReportStage(report);
  const canSnapshot =
    report.status === "SETUP" &&
    [
      "programme_manager",
      "impact_officer",
      "events_manager",
      "platform_admin",
    ].includes(currentUser?.role);
  const canGenerate =
    report.status === "SOURCES" &&
    [
      "programme_manager",
      "impact_officer",
      "events_manager",
      "platform_admin",
    ].includes(currentUser?.role);
  const canVerify =
    report.status === "DRAFT" &&
    ["impact_officer", "platform_admin"].includes(currentUser?.role);
  const canApprove =
    report.status === "FACT_REVIEW" &&
    ["programme_manager", "platform_admin"].includes(currentUser?.role);
  const blockers = report.readinessBlockers || [];

  return (
    <>
      <PageHeader
        eyebrow="Reports / Evidence-backed workflow"
        title={report.name}
        description={`${report.reportingPeriod} · ${report.audience} · immutable as-of ${formatDate(report.asOf)}`}
        action={
          <div className="action-row">
            <Button
              variant="secondary"
              icon={ArrowLeft}
              onClick={() => navigate("/reports")}
            >
              Reports
            </Button>
            {canSnapshot && (
              <Button
                icon={Database}
                disabled={Boolean(busy)}
                onClick={() => run("snapshot")}
              >
                Create fact snapshot
              </Button>
            )}
            {canGenerate && (
              <Button
                icon={MagicWand}
                disabled={Boolean(busy)}
                onClick={() => run("generate")}
              >
                Generate claims
              </Button>
            )}
            {canVerify && (
              <Button
                icon={SealCheck}
                disabled={Boolean(busy) || blockers.length > 0}
                onClick={() => run("verify-facts")}
              >
                Verify facts
              </Button>
            )}
            {canApprove && (
              <Button
                icon={CheckCircle}
                disabled={Boolean(busy)}
                onClick={() => run("approve")}
              >
                Approve report
              </Button>
            )}
            {report.status === "APPROVED" && (
              <>
                <Button
                  variant="ghost"
                  disabled={Boolean(busy)}
                  onClick={createNewVersion}
                >
                  New version
                </Button>
                <Button
                  variant="secondary"
                  icon={FileArrowDown}
                  disabled={Boolean(busy)}
                  onClick={() => exportReport("DOCX")}
                >
                  DOCX
                </Button>
                <Button
                  icon={FileArrowDown}
                  disabled={Boolean(busy)}
                  onClick={() => exportReport("PDF")}
                >
                  PDF
                </Button>
              </>
            )}
          </div>
        }
      >
        <StatusBadge>{report.status.replaceAll("_", " ")}</StatusBadge>
        <StatusBadge tone={blockers.length ? "danger" : "positive"}>
          {blockers.length
            ? `${blockers.length} blocker(s)`
            : `${report.readiness}% ready`}
        </StatusBadge>
      </PageHeader>
      <SectionCard
        title="Controlled report generation"
        subtitle="Numbers are calculated once in the immutable fact pack; narrative claims can only cite that snapshot"
      >
        <WorkflowSteps steps={evidenceReportSteps} current={stage} />
      </SectionCard>
      {report.status === "SETUP" && (
        <SectionCard
          title="Optional report photographs"
          subtitle="Photographs are excluded by default. Select up to six verified event images with publication consent before the fact snapshot is locked."
        >
          {reportPhotos.length ? (
            <div className="report-photo-list">
              {reportPhotos.map((asset) => (
                <label key={asset._id}>
                  <input
                    type="checkbox"
                    checked={(report.selectedAssetIds || []).includes(
                      asset._id,
                    )}
                    disabled={
                      Boolean(busy) ||
                      !canSnapshot ||
                      (!(report.selectedAssetIds || []).includes(asset._id) &&
                        (report.selectedAssetIds || []).length >= 6)
                    }
                    onChange={(event) =>
                      toggleReportPhoto(asset._id, event.target.checked)
                    }
                  />
                  <span>
                    <strong>{asset.name}</strong>
                    <small>
                      {asset.eventName} · verified and publication-consented
                    </small>
                  </span>
                </label>
              ))}
            </div>
          ) : (
            <EmptyState
              title="No publishable photographs available"
              description="Verify an event photograph and record publication consent in the event evidence workspace to make it selectable here."
            />
          )}
        </SectionCard>
      )}
      <div className="metric-grid evidence-report-metrics">
        <MetricCard
          icon={Gauge}
          value={`${report.readiness}%`}
          label="Readiness"
          note="Evidence and approval gates"
          tone="blue"
        />
        <MetricCard
          icon={Database}
          value={report.snapshotId ? "Locked" : "Pending"}
          label="Fact snapshot"
          note="Future project edits do not change it"
        />
        <MetricCard
          icon={LinkSimple}
          value={claims.length}
          label="Source-linked claims"
          note="Every factual statement keeps provenance"
          tone="purple"
        />
        <MetricCard
          icon={ShieldWarning}
          value={blockers.length}
          label="Readiness blockers"
          note="Must be resolved before fact verification"
          tone="coral"
        />
      </div>
      {error && <InlineError message={error} onRetry={loadClaims} />}
      {blockers.length > 0 && (
        <SectionCard
          title="Readiness blockers"
          subtitle="Resolve these in the owning event, evidence, obligation or finance record"
        >
          <div className="report-blocker-grid">
            {blockers.map((blocker, index) => (
              <article key={`${blocker.code}-${blocker.recordId}-${index}`}>
                <ShieldWarning size={19} />
                <div>
                  <strong>{blocker.code.replaceAll("_", " ")}</strong>
                  <small>Source record {blocker.recordId}</small>
                </div>
              </article>
            ))}
          </div>
        </SectionCard>
      )}
      <SectionCard
        title="Report claims and provenance"
        subtitle="The verifier reviews facts, units and exact source versions—not an untraceable block of AI prose"
      >
        {claims.length ? (
          <DataTable
            rows={claims}
            columns={[
              {
                key: "text",
                label: "Claim",
                render: (value, row) => (
                  <div className="primary-cell">
                    <strong>{value}</strong>
                    <small>{row.factKey}</small>
                  </div>
                ),
              },
              {
                key: "value",
                label: "Value",
                render: (value, row) =>
                  `${value}${row.unit === "percent" ? "%" : ` ${row.unit}`}`,
              },
              {
                key: "sourceRecordIds",
                label: "Sources",
                render: (value, row) => (
                  <div className="primary-cell">
                    <strong>{value.length} record(s)</strong>
                    <small>
                      {row.sourceVersions?.length || 0} version reference(s)
                    </small>
                  </div>
                ),
              },
              {
                key: "verificationStatus",
                label: "Fact review",
                render: (value) => <StatusBadge>{value}</StatusBadge>,
              },
              {
                key: "publicationStatus",
                label: "Publication",
                render: (value) => <StatusBadge>{value}</StatusBadge>,
              },
            ]}
          />
        ) : (
          <EmptyState
            title={
              report.snapshotId
                ? "No claims generated yet"
                : "Create the immutable fact snapshot first"
            }
            description={
              report.snapshotId
                ? "Generate source-linked claims from the locked fact pack."
                : "The snapshot freezes project, Gantt, event, output, evidence and approved finance values for this report version."
            }
          />
        )}
      </SectionCard>
      <SectionCard
        title="Separation of duties"
        subtitle="Funder-facing reports require distinct named actors"
      >
        <dl className="detail-list separation-list">
          <div>
            <dt>Generator</dt>
            <dd>{report.generatedBy || "Not assigned"}</dd>
          </div>
          <div>
            <dt>Fact verifier</dt>
            <dd>{report.factVerifiedBy || "Impact review pending"}</dd>
          </div>
          <div>
            <dt>Final approver</dt>
            <dd>{report.approvedBy || "Approval pending"}</dd>
          </div>
          <div>
            <dt>Snapshot version</dt>
            <dd>{report.snapshotId || "Not created"}</dd>
          </div>
        </dl>
      </SectionCard>
    </>
  );
}

export function ReportDetailPage({ currentUser, showToast }) {
  const { id } = useParams();
  const [report, setReport] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState("");
  const [tab, setTab] = useState(null);
  const [draftSections, setDraftSections] = useState([]);
  const [selectedSources, setSelectedSources] = useState([]);
  const [sourceQuery, setSourceQuery] = useState("");
  const [resolutionSection, setResolutionSection] = useState(null);
  const [resolutionNote, setResolutionNote] = useState("");
  const users = useResource("users");
  const organisations = useResource("organisations");
  const outputs = useResource("outputs");
  const evidence = useResource("evidence");
  const projects = useResource("projects");
  const programmes = useResource("programmes");
  const programmeCases = useResource("programmeCases");
  const memberships = useResource("memberships");
  const events = useResource("events");
  const catalogue = useMemo(
    () =>
      buildSourceCatalogue(
        {
          outputs: outputs.data,
          evidence: evidence.data,
          projects: projects.data,
          programmes: programmes.data,
          programmeCases: programmeCases.data,
          memberships: memberships.data,
          events: events.data,
        },
        organisations.data,
      ),
    [
      outputs.data,
      evidence.data,
      projects.data,
      programmes.data,
      programmeCases.data,
      memberships.data,
      events.data,
      organisations.data,
    ],
  );

  const load = async (nextTab) => {
    try {
      const nextReport = (await resources.get("reports", id)).data;
      setReport(nextReport);
      setDraftSections(
        (nextReport.sections || []).map((section, index) => ({
          ...section,
          id: section.id || sectionId(section.name, index),
        })),
      );
      setSelectedSources(nextReport.sources || []);
      if (nextTab) setTab(nextTab);
      else if (tab == null) {
        const stage = nextReport.generationStage;
        setTab(
          stage === "sources"
            ? "sources"
            : stage === "draft"
              ? "draft"
              : stage === "review"
                ? "review"
                : stage === "export"
                  ? "export"
                  : "setup",
        );
      }
      setError(null);
    } catch (reason) {
      setError(reason.message);
    }
  };

  useEffect(() => {
    load();
  }, [id]);

  const runAction = async (action, body = {}, nextTab) => {
    setBusy(action);
    try {
      const result = await resources.action("reports", id, action, body);
      showToast(result.message);
      await load(nextTab);
      return true;
    } catch (reason) {
      showToast(reason.message, "danger");
      return false;
    } finally {
      setBusy("");
    }
  };

  if (error) return <InlineError message={error} onRetry={() => load()} />;
  if (!report) return <LoadingState rows={9} />;
  if (report.workflowStage) {
    return (
      <EvidenceBackedReportDetail
        report={report}
        currentUser={currentUser}
        showToast={showToast}
        reload={() => load()}
      />
    );
  }

  const linkedSources = (report.sources || []).map(
    (sourceId) =>
      catalogue.find((item) => item._id === sourceId) || {
        _id: sourceId,
        name: sourceId.replaceAll("-", " "),
        type: "Connected record",
        status: "Linked",
      },
  );
  const filteredSources = catalogue.filter((source) =>
    `${source.name} ${source.type} ${source.status || ""}`
      .toLowerCase()
      .includes(sourceQuery.toLowerCase()),
  );
  const blockers = draftSections.filter((section) => section.blocker);
  const qualityChecks = reportQualityChecks(
    { ...report, sections: draftSections },
    linkedSources,
  );
  const blockedChecks = qualityChecks.filter(
    (check) => check.status === "Blocked",
  );
  const blockingIssueCount =
    blockers.length +
    blockedChecks.filter((check) => check.id !== "blockers").length;
  const canEdit =
    canWrite(currentUser, "reports") &&
    !["Approved", "Submitted"].includes(report.status);
  const currentStage = reportStage({ ...report, sections: draftSections });
  const nextAction =
    currentStage >= 4
      ? {
          icon: FileArrowDown,
          title: "Download the controlled report",
          description:
            "The approved version, approval record and source register are ready for export.",
          label: "Open export",
          tab: "export",
        }
      : currentStage >= 3
        ? {
            icon: blockers.length ? ShieldWarning : Eye,
            title: blockers.length
              ? `Resolve ${blockers.length} readiness blocker${blockers.length === 1 ? "" : "s"}`
              : "Complete the named review",
            description: blockers.length
              ? "Open the approval gate and record a named resolution for each outstanding item."
              : "Preview the complete document and record the accountable approval decision.",
            label: "Open review",
            tab: "review",
          }
        : currentStage >= 2
          ? {
              icon: MagicWand,
              title: "Generate the first report draft",
              description:
                "Turn the selected CRM records into editable, source-aware narrative sections.",
              label: "Open draft",
              tab: "draft",
            }
          : {
              icon: Database,
              title: "Confirm the source data",
              description:
                "Review the records suggested from the CRM scope before generating narrative.",
              label: "Review source data",
              tab: "sources",
            };
  const filename = `${report.name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "")}-v${report.version}.pdf`;
  const scopeRecord = catalogue.find(
    (item) =>
      item._id ===
      (report.scopeId ||
        report.programmeId ||
        report.projectId ||
        report.membershipId),
  );

  const download = async () => {
    setBusy("download");
    try {
      await downloadReportPdf(id, filename);
      showToast(
        `${report.status === "Approved" || report.status === "Submitted" ? "Approved" : "Draft"} PDF downloaded`,
      );
    } catch (reason) {
      showToast(reason.message, "danger");
    } finally {
      setBusy("");
    }
  };

  const saveDraft = () =>
    runAction("save-draft", { sections: draftSections }, "review");
  const resolveBlocker = async () => {
    const resolved = await runAction(
      "resolve-blocker",
      { sectionId: resolutionSection.id, note: resolutionNote },
      "review",
    );
    if (resolved) {
      setResolutionSection(null);
      setResolutionNote("");
    }
  };

  return (
    <>
      <PageHeader
        eyebrow={`Reports / ${report.type}`}
        title={report.name}
        description={`${report.reportingPeriod} · for ${report.audience || "named stakeholders"} · submission ${formatDate(report.submissionDate)} · version ${report.version}`}
        action={
          ["Approved", "Submitted"].includes(report.status) ? (
            <Button
              icon={FileArrowDown}
              onClick={download}
              disabled={busy === "download"}
            >
              {busy === "download" ? "Preparing PDF…" : "Download PDF"}
            </Button>
          ) : report.generatedAt ||
            draftSections.some((item) => item.narrative) ? (
            <Button icon={Eye} onClick={() => setTab("review")}>
              Review report
            </Button>
          ) : (
            <Button
              icon={MagicWand}
              onClick={() => runAction("generate", {}, "draft")}
              disabled={!canEdit || busy === "generate"}
            >
              {busy === "generate" ? "Generating…" : "Generate draft"}
            </Button>
          )
        }
      >
        <StatusBadge tone="info">{report.readiness}% ready</StatusBadge>
        <StatusBadge>{report.status}</StatusBadge>
      </PageHeader>

      <SectionCard
        title="Report generation flow"
        subtitle="A guided path from CRM data to an approved, downloadable document"
      >
        <WorkflowSteps steps={reportFlowSteps} current={currentStage} />
      </SectionCard>

      <TabList
        label="Report generation sections"
        value={tab || "setup"}
        onChange={setTab}
        items={[
          { value: "setup", label: "1. Setup & quality" },
          { value: "sources", label: "2. Source data" },
          { value: "draft", label: "3. Draft report" },
          { value: "review", label: "4. Review" },
          { value: "export", label: "5. Export" },
        ]}
      />

      <div className="metric-grid">
        <MetricCard
          icon={Gauge}
          value={`${report.readiness}%`}
          label="Overall readiness"
          note="Sources, ownership, blockers and review"
          tone="blue"
        />
        <MetricCard
          icon={LinkSimple}
          value={report.sources?.length || 0}
          label="Included sources"
          note="Traceable in the final document"
        />
        <MetricCard
          icon={PencilSimple}
          value={
            draftSections.filter(
              (item) => String(item.narrative || "").trim().length >= 40,
            ).length
          }
          label="Drafted sections"
          note={`of ${draftSections.length} report sections`}
          tone="purple"
        />
        <MetricCard
          icon={ShieldWarning}
          value={blockingIssueCount}
          label="Open blockers"
          note={
            blockingIssueCount
              ? "Action required before approval"
              : "Approval gate is clear"
          }
          tone="coral"
        />
      </div>

      {tab === "setup" && (
        <div role="tabpanel">
          <div className="dashboard-grid">
            <SectionCard
              title="Report brief"
              subtitle="Purpose, scope and accountable owner"
            >
              <dl className="detail-list report-brief-list">
                <div>
                  <dt>Template</dt>
                  <dd>{reportTemplates[report.type]?.label || report.type}</dd>
                </div>
                <div>
                  <dt>CRM scope</dt>
                  <dd>
                    {scopeRecord?.name ||
                      (report.scopeId === "portfolio-all"
                        ? "Entire CRM portfolio"
                        : "Connected portfolio")}
                  </dd>
                </div>
                <div>
                  <dt>Audience</dt>
                  <dd>{report.audience || "Named stakeholders"}</dd>
                </div>
                <div>
                  <dt>Owner</dt>
                  <dd>
                    {users.data.find((user) => user._id === report.ownerId)
                      ?.name || report.ownerId}
                  </dd>
                </div>
                <div>
                  <dt>Reporting period</dt>
                  <dd>{report.reportingPeriod}</dd>
                </div>
                <div>
                  <dt>Submission date</dt>
                  <dd>{formatDate(report.submissionDate)}</dd>
                </div>
              </dl>
            </SectionCard>
            <SectionCard
              title="Your next action"
              subtitle="The workflow always shows what to do next"
            >
              <div className="next-action-panel">
                <nextAction.icon size={28} />
                <strong>{nextAction.title}</strong>
                <p>{nextAction.description}</p>
                <Button
                  icon={ArrowRight}
                  onClick={() => setTab(nextAction.tab)}
                >
                  {nextAction.label}
                </Button>
              </div>
            </SectionCard>
          </div>
          <SectionCard
            title="Data quality gate"
            subtitle="Every check explains its impact and opens the place where it can be fixed"
          >
            <div className="report-quality-list">
              {qualityChecks.map((check) => (
                <article key={check.id}>
                  {check.status === "Ready" ? (
                    <CheckCircle size={20} />
                  ) : (
                    <ShieldWarning size={20} />
                  )}
                  <div>
                    <strong>{check.label}</strong>
                    <small>{check.detail}</small>
                  </div>
                  <StatusBadge>{check.status}</StatusBadge>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => setTab(check.tab)}
                  >
                    {check.status === "Ready" ? "View" : "Fix"}
                  </Button>
                </article>
              ))}
            </div>
          </SectionCard>
        </div>
      )}

      {tab === "sources" && (
        <SectionCard
          title="Source data"
          subtitle="Select the exact CRM records that may feed the assisted draft"
          className="view-panel"
        >
          <div className="report-toolbar">
            <label className="report-search">
              <MagnifyingGlass size={17} />
              <input
                aria-label="Search source records"
                placeholder="Search outputs, evidence or projects"
                value={sourceQuery}
                onChange={(event) => setSourceQuery(event.target.value)}
              />
            </label>
            <span>{selectedSources.length} selected</span>
            <Button
              icon={FloppyDisk}
              onClick={() =>
                runAction(
                  "set-sources",
                  { sources: selectedSources },
                  "sources",
                )
              }
              disabled={!canEdit || busy === "set-sources"}
            >
              {busy === "set-sources" ? "Saving…" : "Save source selection"}
            </Button>
          </div>
          <div className="source-selector-list">
            {filteredSources.map((source) => (
              <label
                key={source._id}
                className={`source-selector-row${selectedSources.includes(source._id) ? " source-selector-row--selected" : ""}`}
              >
                <input
                  type="checkbox"
                  checked={selectedSources.includes(source._id)}
                  disabled={!canEdit}
                  onChange={() =>
                    setSelectedSources((current) =>
                      current.includes(source._id)
                        ? current.filter((sourceId) => sourceId !== source._id)
                        : [...current, source._id],
                    )
                  }
                />
                <span className="source-type-icon">
                  <Database size={17} />
                </span>
                <div>
                  <strong>{source.name}</strong>
                  <small>
                    {source.type} · {source._id}
                  </small>
                </div>
                <StatusBadge>{source.status || "Linked"}</StatusBadge>
              </label>
            ))}
          </div>
          <div className="panel-footer-actions">
            <p>
              <Sparkle size={16} /> Only selected records will be used and cited
              in the report.
            </p>
            <Button
              icon={MagicWand}
              onClick={() => runAction("generate", {}, "draft")}
              disabled={
                !canEdit || !report.sources?.length || busy === "generate"
              }
            >
              {busy === "generate" ? "Generating…" : "Generate report draft"}
            </Button>
          </div>
        </SectionCard>
      )}

      {tab === "draft" && (
        <div role="tabpanel">
          <SectionCard
            title="Draft report"
            subtitle="Edit the assisted draft, assign section owners and save it for review"
          >
            <div className="report-toolbar report-toolbar--end">
              <p>
                <Sparkle size={16} /> Generated text is provisional and always
                requires named human review.
              </p>
              <Button
                variant="secondary"
                icon={MagicWand}
                onClick={() => runAction("generate", {}, "draft")}
                disabled={!canEdit || busy === "generate"}
              >
                Generate missing sections
              </Button>
              <Button
                icon={FloppyDisk}
                onClick={saveDraft}
                disabled={!canEdit || busy === "save-draft"}
              >
                {busy === "save-draft"
                  ? "Saving…"
                  : "Save and continue to review"}
              </Button>
            </div>
            <div className="report-section-editors">
              {draftSections.map((section, index) => (
                <article key={section.id}>
                  <header>
                    <div>
                      <span>Section {index + 1}</span>
                      <strong>{section.name}</strong>
                    </div>
                    <StatusBadge>{section.status}</StatusBadge>
                  </header>
                  <label className="field">
                    <span>Section owner</span>
                    <select
                      value={section.ownerId || ""}
                      disabled={!canEdit}
                      onChange={(event) =>
                        setDraftSections((current) =>
                          current.map((item) =>
                            item.id === section.id
                              ? { ...item, ownerId: event.target.value }
                              : item,
                          ),
                        )
                      }
                    >
                      <option value="">Select owner</option>
                      {users.data.map((user) => (
                        <option key={user._id} value={user._id}>
                          {user.name} · {user.roleLabel}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="field">
                    <span>Narrative</span>
                    <textarea
                      rows={7}
                      value={section.narrative || ""}
                      disabled={!canEdit}
                      onChange={(event) =>
                        setDraftSections((current) =>
                          current.map((item) =>
                            item.id === section.id
                              ? { ...item, narrative: event.target.value }
                              : item,
                          ),
                        )
                      }
                    />
                    <small>
                      {(section.narrative || "").length} characters ·{" "}
                      {section.generated
                        ? "assisted first draft"
                        : "human-authored or edited"}
                    </small>
                  </label>
                  {section.blocker && (
                    <p className="section-blocker">
                      <ShieldWarning size={16} /> {section.blocker}
                    </p>
                  )}
                </article>
              ))}
            </div>
          </SectionCard>
        </div>
      )}

      {tab === "review" && (
        <div className="report-review-layout" role="tabpanel">
          <ReportDocumentPreview
            report={{ ...report, sections: draftSections }}
            users={users.data}
            sources={linkedSources}
          />
          <aside>
            <SectionCard
              title="Approval gate"
              subtitle="Resolve every blocking check before approval"
            >
              <div className="blocker-list blocker-list--actions">
                {blockers.length ? (
                  blockers.map((section) => (
                    <article key={section.id || section.name}>
                      <ShieldWarning size={20} />
                      <div>
                        <strong>{section.blocker}</strong>
                        <small>
                          {section.name} · owner{" "}
                          {users.data.find(
                            (user) => user._id === section.ownerId,
                          )?.name || "required"}
                        </small>
                      </div>
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => {
                          setResolutionSection(section);
                          setResolutionNote("");
                        }}
                        disabled={!canEdit}
                      >
                        Resolve
                      </Button>
                    </article>
                  ))
                ) : (
                  <article>
                    <CheckCircle size={20} />
                    <div>
                      <strong>No section blockers remain</strong>
                      <small>
                        Run through the remaining quality checks below.
                      </small>
                    </div>
                  </article>
                )}
              </div>
              <div className="approval-checks">
                {qualityChecks.map((check) => (
                  <p
                    key={check.id}
                    className={`approval-check approval-check--${check.status.toLowerCase()}`}
                  >
                    <span>{check.status === "Ready" ? "✓" : "!"}</span>
                    {check.label}
                  </p>
                ))}
              </div>
              <div className="approval-actions">
                {blockingIssueCount > 0 && (
                  <p id="approval-help">
                    {blockingIssueCount} blocking issue
                    {blockingIssueCount === 1 ? "" : "s"} must be resolved
                    before approval.
                  </p>
                )}
                <Button
                  icon={SealCheck}
                  onClick={() => runAction("approve", {}, "export")}
                  disabled={
                    !canWrite(currentUser, "reports") ||
                    busy === "approve" ||
                    blockingIssueCount > 0 ||
                    ["Approved", "Submitted"].includes(report.status)
                  }
                  aria-describedby="approval-help"
                >
                  {report.status === "Approved"
                    ? "Approved"
                    : busy === "approve"
                      ? "Approving…"
                      : "Approve report"}
                </Button>
              </div>
            </SectionCard>
          </aside>
        </div>
      )}

      {tab === "export" && (
        <div className="report-review-layout" role="tabpanel">
          <ReportDocumentPreview
            report={{ ...report, sections: draftSections }}
            users={users.data}
            sources={linkedSources}
          />
          <aside>
            <SectionCard
              title="Export and submit"
              subtitle="Download the controlled version and retain its status"
            >
              <div className="export-panel">
                <FileArrowDown size={34} />
                <strong>
                  {["Approved", "Submitted"].includes(report.status)
                    ? "Approved PDF is ready"
                    : "Draft PDF preview"}
                </strong>
                <p>
                  {["Approved", "Submitted"].includes(report.status)
                    ? `Version ${report.version} includes the approval record and source register.`
                    : "The PDF will be clearly marked as an unapproved draft."}
                </p>
                <Button
                  icon={FileArrowDown}
                  onClick={download}
                  disabled={busy === "download"}
                >
                  {busy === "download"
                    ? "Preparing PDF…"
                    : `Download ${["Approved", "Submitted"].includes(report.status) ? "approved" : "draft"} PDF`}
                </Button>
                <Button
                  variant="secondary"
                  icon={PaperPlaneTilt}
                  onClick={() => runAction("submit", {}, "export")}
                  disabled={
                    report.status !== "Approved" ||
                    !canWrite(currentUser, "reports") ||
                    busy === "submit"
                  }
                >
                  {report.status === "Submitted"
                    ? "Submitted"
                    : busy === "submit"
                      ? "Saving…"
                      : "Mark as submitted"}
                </Button>
                {!["Approved", "Submitted"].includes(report.status) && (
                  <button
                    className="link-button"
                    type="button"
                    onClick={() => setTab("review")}
                  >
                    Return to review and approval
                  </button>
                )}
              </div>
              <dl className="detail-list export-record">
                <div>
                  <dt>Status</dt>
                  <dd>
                    <StatusBadge>{report.status}</StatusBadge>
                  </dd>
                </div>
                <div>
                  <dt>Version</dt>
                  <dd>v{report.version}</dd>
                </div>
                <div>
                  <dt>Approved by</dt>
                  <dd>
                    {report.approvedBy
                      ? users.data.find(
                          (user) => user._id === report.approvedBy,
                        )?.name || report.approvedBy
                      : "Pending"}
                  </dd>
                </div>
                <div>
                  <dt>Submitted by</dt>
                  <dd>
                    {report.submittedBy
                      ? users.data.find(
                          (user) => user._id === report.submittedBy,
                        )?.name || report.submittedBy
                      : "Not submitted"}
                  </dd>
                </div>
              </dl>
            </SectionCard>
          </aside>
        </div>
      )}

      <Drawer
        open={Boolean(resolutionSection)}
        title="Resolve report blocker"
        description="Record what changed. The named user and note will be retained in the audit trail."
        onClose={() => setResolutionSection(null)}
        footer={
          <>
            <Button
              variant="secondary"
              onClick={() => setResolutionSection(null)}
            >
              Cancel
            </Button>
            <Button
              icon={CheckCircle}
              onClick={resolveBlocker}
              disabled={busy === "resolve-blocker"}
            >
              {busy === "resolve-blocker" ? "Saving…" : "Mark blocker resolved"}
            </Button>
          </>
        }
      >
        {resolutionSection && (
          <div className="resolution-form">
            <div className="resolution-summary">
              <ShieldWarning size={20} />
              <div>
                <strong>{resolutionSection.blocker}</strong>
                <small>{resolutionSection.name}</small>
              </div>
            </div>
            <label className="field">
              <span>
                Resolution note <i aria-hidden="true">*</i>
              </span>
              <textarea
                rows={6}
                value={resolutionNote}
                onChange={(event) => setResolutionNote(event.target.value)}
                placeholder="Describe the evidence, decision or update that resolved this blocker."
              />
              <small>
                Minimum 8 characters. This note is attributed to{" "}
                {currentUser.name}.
              </small>
            </label>
          </div>
        )}
      </Drawer>
    </>
  );
}
