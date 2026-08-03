import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import {
  CheckCircle,
  FileArrowDown,
  FileText,
  Gauge,
  Plus,
  SealCheck,
  ShieldWarning,
  Sparkle,
  UsersThree,
} from "@phosphor-icons/react";
import { resources } from "../lib/api.js";
import { useResource } from "../lib/hooks.js";
import { DataTable } from "../components/DataTable.jsx";
import { RecordForm } from "../components/RecordForm.jsx";
import {
  Button,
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

export function ReportsPage({ currentUser, showToast }) {
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const { data, loading, error, reload } = useResource("reports");
  const { data: users } = useResource("users");
  const byUser = Object.fromEntries(users.map((item) => [item._id, item]));
  const create = async (payload) => {
    setSaving(true);
    try {
      const result = await resources.create("reports", {
        ...payload,
        ownerId: currentUser._id,
        status: "Draft",
        readiness: 0,
        sections: [],
        sources: [],
        version: 1,
      });
      setOpen(false);
      showToast("Report workspace created");
      await reload();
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
        title="Reports and impact portfolio"
        description="Readiness, source records, reviewers, approvals and outputs across every report."
        action={
          <Button
            icon={Plus}
            onClick={() => setOpen(true)}
            disabled={!canWrite(currentUser, "reports")}
          >
            Create report
          </Button>
        }
      />
      <div className="metric-grid">
        <MetricCard
          icon={FileText}
          value={data.length}
          label="Active reports"
          note="Funder, project and membership"
        />
        <MetricCard
          icon={SealCheck}
          value={Math.round(
            data.reduce((sum, item) => sum + item.readiness, 0) /
              (data.length || 1),
          )}
          label="Portfolio readiness"
          note="Evidence and approvals included"
          tone="blue"
        />
        <MetricCard
          icon={UsersThree}
          value={data.filter((item) => item.status !== "Approved").length}
          label="Reports in workflow"
          note="Named contributors and reviewers"
          tone="coral"
        />
        <MetricCard
          icon={ShieldWarning}
          value={
            data.filter((item) =>
              item.sections?.some((section) => section.blocker),
            ).length
          }
          label="Reports with blockers"
          note="Actionable before submission"
          tone="purple"
        />
      </div>
      {error && <InlineError message={error} onRetry={reload} />}
      <SectionCard
        title="Active reporting portfolio"
        subtitle="Programme, project, leadership and membership reporting"
      >
        <DataTable
          loading={loading}
          rows={data}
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
              label: "Workflow",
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
      <RecordForm
        open={open}
        title="Create report"
        description="Create a controlled reporting workspace with a named owner and submission date."
        fields={[
          { key: "name", label: "Report name", required: true },
          {
            key: "type",
            label: "Report type",
            type: "select",
            options: ["Funder", "Project", "Membership", "Board", "Impact"],
            required: true,
          },
          { key: "reportingPeriod", label: "Reporting period", required: true },
          {
            key: "submissionDate",
            label: "Submission date",
            type: "date",
            required: true,
          },
        ]}
        onClose={() => setOpen(false)}
        onSubmit={create}
        busy={saving}
        submitLabel="Create report"
      />
    </>
  );
}

export function ReportDetailPage({ currentUser, showToast }) {
  const { id } = useParams();
  const [report, setReport] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState("readiness");
  const users = useResource("users");
  const outputs = useResource("outputs");
  const evidence = useResource("evidence");
  const load = async () => {
    try {
      setReport((await resources.get("reports", id)).data);
    } catch (reason) {
      setError(reason.message);
    }
  };
  useEffect(() => {
    load();
  }, [id]);
  const approve = async () => {
    setBusy(true);
    try {
      const result = await resources.action("reports", id, "approve");
      showToast(result.message);
      await load();
    } catch (reason) {
      showToast(reason.message, "danger");
    } finally {
      setBusy(false);
    }
  };
  if (error) return <InlineError message={error} onRetry={load} />;
  if (!report) return <LoadingState rows={9} />;
  const blockers = report.sections?.filter((section) => section.blocker) || [];
  const linkedSources = (report.sources || []).map((sourceId) => {
    const output = outputs.data.find((item) => item._id === sourceId);
    const evidenceRecord = evidence.data.find((item) => item._id === sourceId);
    const record = output || evidenceRecord;
    return {
      _id: sourceId,
      name: record?.name || sourceId.replaceAll("-", " "),
      type: output
        ? "Output"
        : evidenceRecord
          ? "Evidence"
          : sourceId.startsWith("proj-")
            ? "Project"
            : sourceId.startsWith("case-")
              ? "Programme case"
              : "Connected record",
      status: record?.status || "Linked",
    };
  });
  return (
    <>
      <PageHeader
        eyebrow={`Reports / ${report.type}`}
        title={`${report.name} readiness`}
        description={`${report.reportingPeriod} · submission ${formatDate(report.submissionDate)} · version ${report.version}`}
        action={
          <Button
            icon={report.status === "Approved" ? FileArrowDown : SealCheck}
            onClick={approve}
            disabled={
              busy ||
              report.status === "Approved" ||
              blockers.length > 0 ||
              !canWrite(currentUser, "reports")
            }
            title={
              blockers.length > 0
                ? "Resolve all readiness blockers before approval."
                : undefined
            }
          >
            {report.status === "Approved" ? "Approved" : "Approve report"}
          </Button>
        }
      >
        <StatusBadge tone="info">{report.readiness}% ready</StatusBadge>
      </PageHeader>
      <TabList
        label="Report workspace sections"
        value={tab}
        onChange={setTab}
        items={[
          { value: "readiness", label: "Readiness" },
          { value: "contributors", label: "Contributors" },
          { value: "sources", label: "Outputs & evidence" },
          { value: "narrative", label: "Narrative" },
          { value: "approval", label: "Review & approval" },
        ]}
      />
      <div className="metric-grid">
        <MetricCard
          icon={Gauge}
          value={`${report.readiness}%`}
          label="Overall readiness"
          note={`${blockers.length} blockers identified`}
          tone="blue"
        />
        <MetricCard
          icon={SealCheck}
          value={report.sources?.length || 0}
          label="Linked sources"
          note="Visible throughout drafting"
        />
        <MetricCard
          icon={Sparkle}
          value={
            report.sections?.filter((item) => item.status === "Draft ready")
              .length || 0
          }
          label="AI-assisted sections"
          note="Human approval required"
          tone="purple"
        />
        <MetricCard
          icon={UsersThree}
          value={
            report.sections?.filter((item) => item.status !== "Approved")
              .length || 0
          }
          label="Contributors pending"
          note="Named owners"
          tone="coral"
        />
      </div>
      {tab === "readiness" && (
        <div className="dashboard-grid" role="tabpanel">
          <SectionCard
            title="Section readiness"
            subtitle="Structured data, verified evidence and contributor status"
          >
            <DataTable
              rows={report.sections.map((item, index) => ({
                ...item,
                _id: `section-${index}`,
              }))}
              columns={[
                { key: "name", label: "Section" },
                {
                  key: "ownerId",
                  label: "Owner",
                  render: (value) =>
                    users.data.find((user) => user._id === value)?.name ||
                    value,
                },
                {
                  key: "readiness",
                  label: "Sources",
                  render: (value) => <ProgressBar value={value} />,
                },
                {
                  key: "status",
                  label: "Workflow",
                  render: (value) => <StatusBadge>{value}</StatusBadge>,
                },
                {
                  key: "blocker",
                  label: "Readiness blocker",
                  render: (value) => value || "None",
                },
              ]}
            />
          </SectionCard>
          <SectionCard
            title="Resolve blockers"
            subtitle="Critical path to named approval"
          >
            <div className="blocker-list">
              {blockers.length ? (
                blockers.map((item) => (
                  <article key={item.name}>
                    <ShieldWarning size={20} />
                    <div>
                      <strong>{item.blocker}</strong>
                      <small>{item.name} · owner assigned</small>
                    </div>
                  </article>
                ))
              ) : (
                <article>
                  <CheckCircle size={20} />
                  <div>
                    <strong>No blockers remain</strong>
                    <small>Ready for named approval</small>
                  </div>
                </article>
              )}
            </div>
          </SectionCard>
        </div>
      )}
      {tab === "readiness" && (
        <SectionCard
          title="Reporting workflow"
          subtitle="Sources and approvals remain visible through export"
        >
          <WorkflowSteps
            steps={[
              "Prepare sources",
              "Draft with assistance",
              "Review and approve",
              "Export and submit",
            ]}
            current={report.status === "Approved" ? 3 : 2}
          />
        </SectionCard>
      )}
      {tab === "contributors" && (
        <SectionCard
          title="Contributors"
          subtitle="Named ownership and workflow for every report section"
          className="view-panel"
        >
          <DataTable
            rows={report.sections.map((item, index) => ({
              ...item,
              _id: `contributor-${index}`,
            }))}
            columns={[
              { key: "name", label: "Section" },
              {
                key: "ownerId",
                label: "Owner",
                render: (value) =>
                  users.data.find((user) => user._id === value)?.name || value,
              },
              {
                key: "status",
                label: "Contribution status",
                render: (value) => <StatusBadge>{value}</StatusBadge>,
              },
              {
                key: "readiness",
                label: "Readiness",
                render: (value) => <ProgressBar value={value} />,
              },
              {
                key: "blocker",
                label: "Next action",
                render: (value) => value || "No action required",
              },
            ]}
          />
        </SectionCard>
      )}
      {tab === "sources" && (
        <SectionCard
          title="Outputs and evidence"
          subtitle="Source records remain visible through drafting and approval"
          className="view-panel"
        >
          <DataTable
            loading={outputs.loading || evidence.loading}
            rows={linkedSources}
            columns={[
              { key: "name", label: "Source" },
              { key: "type", label: "Record type" },
              {
                key: "status",
                label: "Status",
                render: (value) => <StatusBadge>{value}</StatusBadge>,
              },
              { key: "_id", label: "Reference" },
            ]}
          />
        </SectionCard>
      )}
      {tab === "narrative" && (
        <SectionCard
          title="Narrative workspace"
          subtitle="Assisted drafting remains provisional until named review"
          className="view-panel"
        >
          <div className="narrative-sections">
            {report.sections.map((section) => (
              <article key={section.name}>
                <header>
                  <strong>{section.name}</strong>
                  <StatusBadge>{section.status}</StatusBadge>
                </header>
                <p>
                  {section.readiness >= 90
                    ? "Draft narrative is ready for reviewer confirmation."
                    : `Draft remains provisional at ${section.readiness}% readiness. ${section.blocker || "Additional contributor input is required."}`}
                </p>
                <small>
                  Owner:{" "}
                  {users.data.find((user) => user._id === section.ownerId)
                    ?.name || section.ownerId}
                </small>
              </article>
            ))}
          </div>
        </SectionCard>
      )}
      {tab === "approval" && (
        <div role="tabpanel">
          <div className="dashboard-grid">
            <SectionCard
              title="Approval gate"
              subtitle="Every blocker must be resolved before approval"
            >
              <div className="blocker-list">
                {blockers.length ? (
                  blockers.map((item) => (
                    <article key={item.name}>
                      <ShieldWarning size={20} />
                      <div>
                        <strong>{item.blocker}</strong>
                        <small>{item.name} · named owner required</small>
                      </div>
                    </article>
                  ))
                ) : (
                  <article>
                    <CheckCircle size={20} />
                    <div>
                      <strong>No blockers remain</strong>
                      <small>Ready for named approval</small>
                    </div>
                  </article>
                )}
              </div>
            </SectionCard>
            <SectionCard
              title="Review record"
              subtitle="Version and accountable approver"
            >
              <dl className="detail-list">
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
                  <dt>Submission</dt>
                  <dd>{formatDate(report.submissionDate)}</dd>
                </div>
                <div>
                  <dt>Owner</dt>
                  <dd>
                    {users.data.find((user) => user._id === report.ownerId)
                      ?.name || report.ownerId}
                  </dd>
                </div>
              </dl>
            </SectionCard>
          </div>
          <SectionCard
            title="Reporting workflow"
            subtitle="Named approval is recorded before export"
          >
            <WorkflowSteps
              steps={[
                "Prepare sources",
                "Draft with assistance",
                "Review and approve",
                "Export and submit",
              ]}
              current={report.status === "Approved" ? 3 : 2}
            />
          </SectionCard>
        </div>
      )}
    </>
  );
}
