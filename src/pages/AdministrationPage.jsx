import { useState } from "react";
import {
  ArrowsClockwise,
  CheckCircle,
  Database,
  GearSix,
  Plus,
  ShieldCheck,
  WarningCircle,
} from "@phosphor-icons/react";
import { resources } from "../lib/api.js";
import { useResource } from "../lib/hooks.js";
import { DataTable } from "../components/DataTable.jsx";
import { RecordForm } from "../components/RecordForm.jsx";
import {
  Button,
  InlineError,
  MetricCard,
  PageHeader,
  ProgressBar,
  SectionCard,
  StatusBadge,
  TabList,
} from "../components/ui.jsx";
import { formatDate } from "../lib/format.js";
import { canWrite } from "../lib/permissions.js";

export function AdministrationPage({ currentUser, showToast }) {
  const [tab, setTab] = useState("quality");
  const [importOpen, setImportOpen] = useState(false);
  const [taxonomyOpen, setTaxonomyOpen] = useState(false);
  const [preparing, setPreparing] = useState(false);
  const [savingTaxonomy, setSavingTaxonomy] = useState(false);
  const organisations = useResource("organisations");
  const automations = useResource("automations");
  const taxonomies = useResource("taxonomies");
  const audits = useResource("auditEvents", { limit: 25 });
  const users = useResource("users");
  const toggle = async (row) => {
    try {
      const result = await resources.action("automations", row._id, "toggle");
      showToast(result.message);
      await Promise.all([automations.reload(), audits.reload()]);
    } catch (reason) {
      showToast(reason.message, "danger");
    }
  };
  const prepareImport = async (payload) => {
    setPreparing(true);
    try {
      await new Promise((resolve) => setTimeout(resolve, 350));
      setImportOpen(false);
      setTab("quality");
      showToast(`${payload.sourceSystem} mapping prepared as a safe dry run`);
    } finally {
      setPreparing(false);
    }
  };
  const createTaxonomy = async (payload) => {
    setSavingTaxonomy(true);
    try {
      await resources.create("taxonomies", {
        ...payload,
        status: "Active",
        ownerId: currentUser._id,
      });
      setTaxonomyOpen(false);
      setTab("taxonomy");
      showToast("Taxonomy term added");
      await Promise.all([taxonomies.reload(), audits.reload()]);
    } catch (reason) {
      showToast(reason.message, "danger");
    } finally {
      setSavingTaxonomy(false);
    }
  };
  const errors =
    organisations.error ||
    automations.error ||
    audits.error ||
    taxonomies.error;
  return (
    <>
      <PageHeader
        eyebrow="Administration"
        title="Data, automation and access control"
        description="Keep routine configuration, data quality and operational recovery in authorised hands."
        action={
          <Button
            icon={Database}
            onClick={() => setImportOpen(true)}
            disabled={!canWrite(currentUser, "automations")}
          >
            Import data
          </Button>
        }
      />
      <TabList
        label="Administration sections"
        value={tab}
        onChange={(nextTab) => {
          setTab(nextTab);
          if (nextTab === "audit") audits.reload();
        }}
        items={[
          { value: "quality", label: "Data quality" },
          { value: "automation", label: "Automation" },
          { value: "access", label: "Roles & permissions" },
          { value: "taxonomy", label: "Taxonomy" },
          { value: "audit", label: "Audit history" },
        ]}
      />
      <div className="metric-grid">
        <MetricCard
          icon={CheckCircle}
          value="91%"
          label="Overall completeness"
          note="+4 points this month"
        />
        <MetricCard
          icon={Database}
          value={organisations.data.length}
          label="Trusted organisations"
          note="Unique identifiers preserved"
          tone="blue"
        />
        <MetricCard
          icon={WarningCircle}
          value={
            organisations.data.filter(
              (item) => item.relationshipHealth === "At risk",
            ).length
          }
          label="Records needing attention"
          note="Owned by data stewards"
          tone="coral"
        />
        <MetricCard
          icon={ArrowsClockwise}
          value={
            automations.data.filter((item) => item.status === "Active").length
          }
          label="Active automations"
          note="Monitored and recoverable"
          tone="purple"
        />
      </div>
      {errors && (
        <InlineError
          message={errors}
          onRetry={() => {
            organisations.reload();
            automations.reload();
            audits.reload();
            taxonomies.reload();
          }}
        />
      )}
      {tab === "quality" && (
        <div className="dashboard-grid">
          <SectionCard
            title="Data quality issues"
            subtitle="Owned exceptions with safe resolution"
          >
            <div className="quality-list">
              {[
                {
                  title: "Duplicate organisations",
                  count: 24,
                  progress: 25,
                  tone: "danger",
                },
                {
                  title: "Missing sector",
                  count: 36,
                  progress: 39,
                  tone: "warning",
                },
                {
                  title: "Invalid contact consent",
                  count: 18,
                  progress: 39,
                  tone: "warning",
                },
                {
                  title: "Missing Companies House ID",
                  count: 22,
                  progress: 45,
                  tone: "info",
                },
                {
                  title: "Stale engagement",
                  count: 138,
                  progress: 16,
                  tone: "info",
                },
              ].map((item) => (
                <article key={item.title}>
                  <StatusBadge tone={item.tone}>{item.count}</StatusBadge>
                  <div>
                    <strong>{item.title}</strong>
                    <small>Data Team · review queue</small>
                  </div>
                  <ProgressBar value={item.progress} />
                </article>
              ))}
            </div>
          </SectionCard>
          <SectionCard
            title="Configuration readiness"
            subtitle="Changes administrators can make without code"
          >
            <div className="admin-actions">
              <button onClick={() => setTab("taxonomy")}>
                <GearSix size={20} />
                <span>
                  <strong>Taxonomy management</strong>
                  <small>Sectors, outcomes and regions</small>
                </span>
              </button>
              <button onClick={() => setTab("access")}>
                <ShieldCheck size={20} />
                <span>
                  <strong>Permission scopes</strong>
                  <small>Roles, programmes and sensitivity</small>
                </span>
              </button>
              <button onClick={() => setImportOpen(true)}>
                <Database size={20} />
                <span>
                  <strong>Import mapping</strong>
                  <small>Dry run, validation and reconciliation</small>
                </span>
              </button>
            </div>
          </SectionCard>
        </div>
      )}
      {tab === "automation" && (
        <SectionCard
          title="Automation centre"
          subtitle="Triggers, conditions, owners, safety and recovery"
        >
          <DataTable
            loading={automations.loading}
            rows={automations.data}
            columns={[
              {
                key: "name",
                label: "Automation",
                render: (value, row) => (
                  <div className="primary-cell">
                    <strong>{value}</strong>
                    <small>{row.trigger}</small>
                  </div>
                ),
              },
              {
                key: "ownerId",
                label: "Owner",
                render: (value) =>
                  users.data.find((user) => user._id === value)?.name || value,
              },
              {
                key: "status",
                label: "Status",
                render: (value) => <StatusBadge>{value}</StatusBadge>,
              },
              {
                key: "successRate",
                label: "Success",
                render: (value) => <ProgressBar value={value} />,
              },
              {
                key: "lastRunAt",
                label: "Last run",
                render: (value) => formatDate(value),
              },
            ]}
            rowActions={(row) => (
              <Button
                size="sm"
                variant="secondary"
                onClick={() => toggle(row)}
                disabled={!canWrite(currentUser, "automations")}
              >
                {row.status === "Active" ? "Pause" : "Activate"}
              </Button>
            )}
          />
        </SectionCard>
      )}
      {tab === "access" && (
        <SectionCard
          title="Roles and permissions"
          subtitle="Role grants apply to UI, exports, reports and AI"
        >
          <DataTable
            loading={users.loading}
            rows={users.data}
            columns={[
              {
                key: "name",
                label: "User",
                render: (value, row) => (
                  <div className="primary-cell">
                    <strong>{value}</strong>
                    <small>{row.email}</small>
                  </div>
                ),
              },
              { key: "roleLabel", label: "Role" },
              {
                key: "role",
                label: "System scope",
                render: (value) => (
                  <StatusBadge tone="info">
                    {value.replaceAll("_", " ")}
                  </StatusBadge>
                ),
              },
              {
                key: "_id",
                label: "Record scope",
                render: () => "Assigned portfolio + shared records",
              },
            ]}
          />
        </SectionCard>
      )}
      {tab === "taxonomy" && (
        <SectionCard
          title="Taxonomy management"
          subtitle="Controlled sectors, outcomes and regions used across CRM records"
          action={
            <Button
              size="sm"
              icon={Plus}
              onClick={() => setTaxonomyOpen(true)}
              disabled={!canWrite(currentUser, "taxonomies")}
            >
              Add term
            </Button>
          }
        >
          <DataTable
            loading={taxonomies.loading}
            rows={taxonomies.data}
            columns={[
              {
                key: "category",
                label: "Category",
                render: (value) => (
                  <StatusBadge tone="info">{value}</StatusBadge>
                ),
              },
              { key: "value", label: "Term" },
              {
                key: "status",
                label: "Status",
                render: (value) => <StatusBadge>{value}</StatusBadge>,
              },
              {
                key: "ownerId",
                label: "Owner",
                render: (value) =>
                  users.data.find((user) => user._id === value)?.name || value,
              },
            ]}
          />
        </SectionCard>
      )}
      {tab === "audit" && (
        <SectionCard
          title="Immutable audit history"
          subtitle="Significant user, automation, integration and AI-assisted actions"
        >
          <DataTable
            loading={audits.loading}
            rows={audits.data}
            columns={[
              {
                key: "createdAt",
                label: "When",
                render: (value) => formatDate(value),
              },
              {
                key: "actorId",
                label: "Actor",
                render: (value) =>
                  users.data.find((user) => user._id === value)?.name || value,
              },
              {
                key: "action",
                label: "Action",
                render: (value) => (
                  <StatusBadge tone="info">{value}</StatusBadge>
                ),
              },
              { key: "resource", label: "Resource" },
              { key: "summary", label: "Summary" },
            ]}
          />
        </SectionCard>
      )}
      <RecordForm
        open={taxonomyOpen}
        title="Add taxonomy term"
        description="Add a controlled value that can be reused consistently across CRM records."
        fields={[
          {
            key: "category",
            label: "Category",
            type: "select",
            options: ["Sector", "Outcome", "Region"],
            required: true,
          },
          { key: "value", label: "Term", required: true },
        ]}
        onClose={() => setTaxonomyOpen(false)}
        onSubmit={createTaxonomy}
        busy={savingTaxonomy}
        submitLabel="Add term"
      />
      <RecordForm
        open={importOpen}
        title="Prepare data import"
        description="Review a source mapping and validation dry run before any CRM record is written."
        fields={[
          {
            key: "sourceSystem",
            label: "Source system",
            type: "select",
            options: [
              "Monday.com",
              "Excel or CSV",
              "Legacy CRM",
              "Event platform",
            ],
            required: true,
          },
          {
            key: "fileName",
            label: "File or export name",
            required: true,
            help: "No file is written during this prototype dry run.",
          },
          {
            key: "mode",
            label: "Reconciliation mode",
            type: "select",
            options: [
              "Create new records only",
              "Update matched records",
              "Create and update",
            ],
            required: true,
          },
          {
            key: "notes",
            label: "Mapping notes",
            type: "textarea",
            full: true,
          },
        ]}
        initialValues={{ mode: "Create new records only" }}
        onClose={() => setImportOpen(false)}
        onSubmit={prepareImport}
        busy={preparing}
        submitLabel="Prepare dry run"
      />
    </>
  );
}
