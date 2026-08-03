import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  Briefcase,
  Checks,
  FileText,
  Plus,
  ShieldWarning,
} from "@phosphor-icons/react";
import { api } from "../lib/api.js";
import {
  ActivityItem,
  Button,
  InlineError,
  LoadingState,
  MetricCard,
  PageHeader,
  ProgressBar,
  SectionCard,
  StatusBadge,
} from "../components/ui.jsx";
import { DataTable } from "../components/DataTable.jsx";
import { formatDate } from "../lib/format.js";
import { canWrite } from "../lib/permissions.js";

export function DashboardPage({ currentUser }) {
  const [dashboard, setDashboard] = useState(null);
  const [error, setError] = useState(null);
  const navigate = useNavigate();
  const load = () => {
    setError(null);
    api("/dashboard")
      .then((payload) => setDashboard(payload.data))
      .catch((reason) => setError(reason.message));
  };
  useEffect(load, [currentUser?._id]);

  return (
    <>
      <PageHeader
        eyebrow="Portfolio overview"
        title={`Good morning, ${currentUser?.name?.split(" ")[0] || "Maya"}`}
        description="Your delivery priorities across projects, programmes and membership."
        action={
          <Button
            icon={Plus}
            onClick={() => navigate("/projects?create=1")}
            disabled={!canWrite(currentUser, "projects")}
            title={
              !canWrite(currentUser, "projects")
                ? "Your role can view project delivery but cannot create projects."
                : undefined
            }
          >
            Add work
          </Button>
        }
      />
      {error && <InlineError message={error} onRetry={load} />}
      {!dashboard ? (
        <LoadingState rows={8} />
      ) : (
        <>
          <div className="metric-grid">
            <MetricCard
              icon={Briefcase}
              value={dashboard.metrics.activeProjects}
              label="Active projects"
              note={`${dashboard.projects.filter((item) => item.health === "On track").length} healthy · ${dashboard.projects.filter((item) => item.health !== "On track").length} need attention`}
            />
            <MetricCard
              icon={Checks}
              value={dashboard.metrics.actionsDue}
              label="My actions due"
              note="Prioritised by deadline and impact"
              tone="blue"
            />
            <MetricCard
              icon={ShieldWarning}
              value={dashboard.metrics.evidenceBlockers}
              label="Evidence blockers"
              note="Across current reporting periods"
              tone="coral"
            />
            <MetricCard
              icon={FileText}
              value={dashboard.metrics.reportsDue}
              label="Reports due"
              note="Next submission: 14 Aug"
              tone="purple"
            />
          </div>
          <div className="dashboard-grid">
            <SectionCard
              title="Delivery portfolio"
              subtitle="Project health, programme links and next control points"
              action={
                <button
                  className="link-button"
                  onClick={() => navigate("/projects")}
                >
                  View all →
                </button>
              }
            >
              <DataTable
                rows={dashboard.projects.slice(0, 5)}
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
                    key: "nextMilestone",
                    label: "Next milestone",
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
              />
            </SectionCard>
            <SectionCard
              title="My priority work"
              subtitle="Ordered by urgency and delivery impact"
            >
              <div className="activity-list">
                {dashboard.priorityWork.map((task, index) => (
                  <ActivityItem
                    key={task._id}
                    title={task.title}
                    meta={`${task.type} · ${formatDate(task.dueDate, { year: false })}`}
                    tone={
                      index === 0
                        ? "coral"
                        : index === 1
                          ? "amber"
                          : index === 2
                            ? "purple"
                            : "blue"
                    }
                    action={<StatusBadge>{task.status}</StatusBadge>}
                  />
                ))}
              </div>
            </SectionCard>
          </div>
          <SectionCard
            title="Connected organisation journey"
            subtitle="CardiaSense across programme delivery and membership"
            className="journey-card"
          >
            <div className="connected-journey">
              <button onClick={() => navigate("/programmes")}>
                <StatusBadge tone="info">Case</StatusBadge>
                <strong>Programme case active</strong>
                <small>Objectives agreed · 4 interventions</small>
              </button>
              <button onClick={() => navigate("/projects/proj-diagnostic")}>
                <StatusBadge tone="positive">Project</StatusBadge>
                <strong>Diagnostic adoption plan</strong>
                <small>6 of 9 tasks completed</small>
              </button>
              <button onClick={() => navigate("/outputs")}>
                <StatusBadge tone="purple">Output</StatusBadge>
                <strong>NHS pilot readiness</strong>
                <small>Evidence awaiting verification</small>
              </button>
              <button onClick={() => navigate("/membership/mem-cardiasense")}>
                <StatusBadge tone="warning">Member</StatusBadge>
                <strong>Member · renews Mar 2027</strong>
                <small>Relationship health: strong</small>
              </button>
            </div>
          </SectionCard>
        </>
      )}
    </>
  );
}
