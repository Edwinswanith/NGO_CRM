import { useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import {
  Briefcase,
  CalendarDots,
  ChartLineUp,
  Flag,
  Plus,
  ShieldWarning,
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
  SearchField,
  SectionCard,
  StatusBadge,
} from "../components/ui.jsx";
import { formatDate } from "../lib/format.js";
import { canWrite } from "../lib/permissions.js";

export function ProjectsPage({ currentUser, showToast }) {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("all");
  const [createOpen, setCreateOpen] = useState(searchParams.has("create"));
  const [saving, setSaving] = useState(false);
  const { data, loading, error, reload } = useResource("projects");
  const { data: organisations } = useResource("organisations");
  const { data: programmes } = useResource("programmes");
  const filtered = useMemo(
    () =>
      data
        .filter((item) =>
          [item.name, item.type, item.health, item.status].some((value) =>
            value?.toLowerCase().includes(query.toLowerCase()),
          ),
        )
        .filter((item) =>
          filter === "mine"
            ? item.managerId === currentUser?._id
            : filter === "attention"
              ? ["At risk", "Blocked", "Watch"].includes(item.health)
              : true,
        ),
    [data, query, filter, currentUser?._id],
  );
  const create = async (payload) => {
    setSaving(true);
    try {
      const result = await resources.create("projects", {
        ...payload,
        managerId: currentUser._id,
        status: "In progress",
        progress: 0,
        nextMilestone: "Project kickoff",
        nextMilestoneDate: payload.startDate,
        workstreams: [],
        planItems: [],
        planHealth: "On track",
      });
      setCreateOpen(false);
      showToast(`${result.data.name} was created`);
      await reload();
      navigate(`/projects/${result.data._id}`);
    } catch (reason) {
      showToast(reason.message, "danger");
    } finally {
      setSaving(false);
    }
  };
  return (
    <>
      <PageHeader
        eyebrow="Projects"
        title="Projects portfolio"
        description="Internal and programme-delivery work in one controlled portfolio."
        action={
          <div className="action-row">
            {["programme_manager", "impact_officer", "platform_admin"].includes(
              currentUser?.role,
            ) && (
              <Button
                variant="secondary"
                icon={CalendarDots}
                onClick={() => navigate("/contract-imports")}
              >
                Contract imports
              </Button>
            )}
            <Button
              icon={Plus}
              onClick={() => setCreateOpen(true)}
              disabled={!canWrite(currentUser, "projects")}
              title={
                !canWrite(currentUser, "projects")
                  ? "Your role can view project delivery but cannot create projects."
                  : undefined
              }
            >
              Create project
            </Button>
          </div>
        }
      />
      <div className="metric-grid">
        <MetricCard
          icon={Briefcase}
          value={data.length}
          label="Active projects"
          note={`${data.filter((item) => item.health === "On track").length} healthy · ${data.filter((item) => item.health !== "On track").length} attention`}
        />
        <MetricCard
          icon={ChartLineUp}
          value={`${Math.round(data.reduce((sum, item) => sum + item.progress, 0) / (data.length || 1))}%`}
          label="Portfolio progress"
          note="Calculated from current delivery"
          tone="blue"
        />
        <MetricCard
          icon={ShieldWarning}
          value={
            data.filter((item) => ["At risk", "Blocked"].includes(item.health))
              .length
          }
          label="High risks & issues"
          note="Requires active control"
          tone="coral"
        />
        <MetricCard
          icon={Flag}
          value={data.filter((item) => item.nextMilestoneDate).length}
          label="Upcoming milestones"
          note="Across the current portfolio"
          tone="purple"
        />
      </div>
      <div className="toolbar">
        <SearchField
          value={query}
          onChange={setQuery}
          placeholder="Search projects"
        />
        <div className="filter-pills">
          <button
            className={`filter-pill ${filter === "all" ? "filter-pill--active" : ""}`}
            onClick={() => setFilter("all")}
          >
            All projects
          </button>
          <button
            className={`filter-pill ${filter === "mine" ? "filter-pill--active" : ""}`}
            onClick={() => setFilter("mine")}
          >
            My projects
          </button>
          <button
            className={`filter-pill ${filter === "attention" ? "filter-pill--active" : ""}`}
            onClick={() => setFilter("attention")}
          >
            Attention
          </button>
        </div>
      </div>
      {error && <InlineError message={error} onRetry={reload} />}
      <SectionCard
        title="Active project portfolio"
        subtitle="Health is calculated from milestones, tasks, risks and dependencies"
      >
        <DataTable
          loading={loading}
          rows={filtered}
          columns={[
            {
              key: "name",
              label: "Project",
              render: (value, row) => (
                <div className="primary-cell">
                  <strong>{value}</strong>
                  <small>{row.type}</small>
                </div>
              ),
            },
            {
              key: "health",
              label: "Health",
              render: (value) => <StatusBadge>{value}</StatusBadge>,
            },
            {
              key: "progress",
              label: "Progress",
              render: (value, row) => (
                <ProgressBar
                  value={value}
                  tone={
                    row.health === "Blocked"
                      ? "coral"
                      : row.health === "At risk"
                        ? "amber"
                        : "teal"
                  }
                />
              ),
            },
            {
              key: "priority",
              label: "Priority",
              render: (value) => <StatusBadge>{value}</StatusBadge>,
            },
            {
              key: "nextMilestone",
              label: "Next control point",
              render: (value, row) => (
                <div className="primary-cell">
                  <span>{value}</span>
                  <small>
                    {formatDate(row.nextMilestoneDate, { year: false })}
                  </small>
                </div>
              ),
            },
          ]}
          onRowClick={(row) => navigate(`/projects/${row._id}`)}
          rowActions={(row) => (
            <Button
              size="sm"
              variant="secondary"
              icon={CalendarDots}
              onClick={() => navigate(`/projects/${row._id}?view=plan`)}
            >
              Gantt plan
            </Button>
          )}
        />
      </SectionCard>
      <RecordForm
        open={createOpen}
        title="Create project from template"
        description="Connect the project to its organisation and programme context."
        fields={[
          { key: "name", label: "Project name", required: true },
          {
            key: "type",
            label: "Project type",
            type: "select",
            options: ["Programme delivery", "Internal", "Event delivery"],
            required: true,
          },
          {
            key: "organisationId",
            label: "Organisation",
            type: "select",
            options: organisations.map((item) => ({
              value: item._id,
              label: item.name,
            })),
          },
          {
            key: "programmeId",
            label: "Programme",
            type: "select",
            options: programmes.map((item) => ({
              value: item._id,
              label: item.name,
            })),
          },
          {
            key: "priority",
            label: "Priority",
            type: "select",
            options: ["Low", "Medium", "High"],
            required: true,
          },
          {
            key: "health",
            label: "Starting health",
            type: "select",
            options: ["On track", "Watch", "At risk", "Blocked"],
            required: true,
          },
          {
            key: "startDate",
            label: "Start date",
            type: "date",
            required: true,
          },
          {
            key: "dueDate",
            label: "Due date",
            type: "date",
            required: true,
            validate: (value, values) =>
              value &&
              values.startDate &&
              new Date(value) < new Date(values.startDate)
                ? "Due date cannot be before the start date"
                : null,
          },
        ]}
        initialValues={{
          priority: "Medium",
          health: "On track",
          organisationId: searchParams.get("organisationId") || "",
        }}
        onClose={() => setCreateOpen(false)}
        onSubmit={create}
        busy={saving}
        submitLabel="Create project"
      />
    </>
  );
}
