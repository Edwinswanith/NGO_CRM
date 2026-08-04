import { useEffect, useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import {
  CalendarCheck,
  CheckCircle,
  ClipboardText,
  Flag,
  GitBranch,
  Plus,
  ShieldWarning,
} from "@phosphor-icons/react";
import { resources } from "../lib/api.js";
import { DataTable } from "../components/DataTable.jsx";
import { RecordForm } from "../components/RecordForm.jsx";
import {
  ActivityItem,
  Button,
  EmptyState,
  InlineError,
  LoadingState,
  PageHeader,
  ProgressBar,
  SectionCard,
  StatusBadge,
  TabList,
  WorkflowSteps,
} from "../components/ui.jsx";
import { formatDate } from "../lib/format.js";
import { canWrite } from "../lib/permissions.js";
import { GanttPlan } from "../components/GanttPlan.jsx";

export function ProjectDetailPage({ currentUser, showToast }) {
  const { id } = useParams();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [state, setState] = useState(null);
  const [error, setError] = useState(null);
  const [tab, setTab] = useState(
    searchParams.get("view") === "plan" ? "plan" : "overview",
  );
  const [updateOpen, setUpdateOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [planBusy, setPlanBusy] = useState("");
  const [planAddRequest, setPlanAddRequest] = useState(0);
  const load = async () => {
    try {
      const [project, tasks, orgs, users] = await Promise.all([
        resources.get("projects", id),
        resources.list("tasks", { projectId: id }),
        resources.list("organisations"),
        resources.list("users"),
      ]);
      setState({
        project: project.data,
        tasks: tasks.data,
        orgs: orgs.data,
        users: users.data,
      });
    } catch (reason) {
      setError(reason.message);
    }
  };
  useEffect(() => {
    load();
  }, [id]);
  const complete = async (task) => {
    try {
      await resources.action("tasks", task._id, "complete");
      showToast(`${task.title} completed`);
      await load();
    } catch (reason) {
      showToast(reason.message, "danger");
    }
  };
  const saveUpdate = async (payload) => {
    setSaving(true);
    try {
      await resources.update("projects", id, {
        health: payload.health,
        progress: Number(payload.progress),
        nextMilestone: payload.nextMilestone,
        nextMilestoneDate: payload.nextMilestoneDate,
        lastUpdate: {
          summary: payload.summary,
          updatedAt: new Date().toISOString(),
          updatedBy: currentUser._id,
        },
      });
      setUpdateOpen(false);
      setTab("updates");
      showToast("Weekly update saved");
      await load();
    } catch (reason) {
      showToast(reason.message, "danger");
    } finally {
      setSaving(false);
    }
  };
  const savePlanItem = async (payload) => {
    setPlanBusy("item");
    try {
      const result = await resources.action(
        "projects",
        id,
        "save-plan-item",
        payload,
      );
      showToast(result.message);
      await load();
    } catch (reason) {
      showToast(reason.message, "danger");
      throw reason;
    } finally {
      setPlanBusy("");
    }
  };
  const baselinePlan = async () => {
    setPlanBusy("baseline");
    try {
      const result = await resources.action("projects", id, "baseline-plan");
      showToast(result.message);
      await load();
    } catch (reason) {
      showToast(reason.message, "danger");
    } finally {
      setPlanBusy("");
    }
  };
  if (error) return <InlineError message={error} onRetry={load} />;
  if (!state) return <LoadingState rows={9} />;
  const { project, tasks } = state;
  const manager = state.users.find((user) => user._id === project.managerId);
  const organisation = state.orgs.find(
    (org) => org._id === project.organisationId,
  );
  return (
    <>
      <PageHeader
        eyebrow={
          tab === "plan"
            ? `Projects / ${project.name}`
            : "Projects / Delivery workspace"
        }
        title={tab === "plan" ? "Project plan and dependencies" : project.name}
        description={
          tab === "plan"
            ? "Workstreams, milestones and schedule impact on one timeline."
            : `${organisation?.name || project.type} · ${formatDate(project.startDate)} – ${formatDate(project.dueDate)}`
        }
        action={
          tab === "plan" ? (
            <div className="action-row">
              <Button
                variant="secondary"
                icon={GitBranch}
                onClick={baselinePlan}
                disabled={
                  !canWrite(currentUser, "projects") || planBusy === "baseline"
                }
              >
                {planBusy === "baseline" ? "Saving baseline…" : "Baseline plan"}
              </Button>
              <Button
                icon={Plus}
                onClick={() => setPlanAddRequest(Date.now())}
                disabled={!canWrite(currentUser, "projects")}
              >
                Add item
              </Button>
            </div>
          ) : (
            <div className="action-row">
              <Button
                variant="secondary"
                icon={ClipboardText}
                onClick={() => setUpdateOpen(true)}
                disabled={!canWrite(currentUser, "projects")}
                title={
                  !canWrite(currentUser, "projects")
                    ? "Your role can view project updates but cannot edit projects."
                    : undefined
                }
              >
                Weekly update
              </Button>
              <Button
                icon={Plus}
                onClick={() => navigate(`/my-work?create=1&projectId=${id}`)}
                disabled={!canWrite(currentUser, "tasks")}
              >
                Add work
              </Button>
            </div>
          )
        }
      >
        <StatusBadge>{project.health}</StatusBadge>
      </PageHeader>
      <TabList
        label="Project workspace sections"
        value={tab}
        onChange={setTab}
        items={[
          { value: "overview", label: "Overview" },
          { value: "plan", label: "Plan" },
          { value: "tasks", label: "Tasks" },
          { value: "milestones", label: "Milestones" },
          { value: "risks", label: "Risks & issues" },
          { value: "decisions", label: "Decisions" },
          { value: "files", label: "Files" },
          { value: "updates", label: "Updates" },
        ]}
      />
      {tab !== "plan" && (
        <div className="record-summary">
          <div>
            <small>Project manager</small>
            <strong>{manager?.name}</strong>
          </div>
          <div>
            <small>Sponsor</small>
            <strong>Hannah Lewis</strong>
          </div>
          <div>
            <small>Progress</small>
            <strong>{project.progress}%</strong>
          </div>
          <div>
            <small>Next milestone</small>
            <strong>
              {project.nextMilestone} ·{" "}
              {formatDate(project.nextMilestoneDate, { year: false })}
            </strong>
          </div>
        </div>
      )}
      {tab === "overview" && (
        <div className="detail-grid" role="tabpanel">
          <SectionCard
            title="Delivery overview"
            subtitle="Progress, workstreams and control points"
            action={
              <button
                type="button"
                className="link-button"
                onClick={() => setTab("plan")}
              >
                Open project plan →
              </button>
            }
          >
            <WorkflowSteps
              steps={[
                "Discovery",
                "Baseline",
                "Support delivery",
                "Pilot readiness",
                "Close",
              ]}
              current={3}
            />
            <div className="workstream-list">
              {(project.workstreams || []).map((stream) => (
                <div key={stream.name}>
                  <span>
                    <CheckCircle size={18} />
                    <strong>{stream.name}</strong>
                  </span>
                  <ProgressBar value={stream.progress} />
                </div>
              ))}
            </div>
            <h3 className="subsection-title">Current work</h3>
            <DataTable
              rows={tasks.slice(0, 5)}
              columns={[
                {
                  key: "title",
                  label: "Task",
                  render: (value, row) => (
                    <div className="primary-cell">
                      <strong>{value}</strong>
                      <small>{row.type}</small>
                    </div>
                  ),
                },
                {
                  key: "status",
                  label: "Status",
                  render: (value) => <StatusBadge>{value}</StatusBadge>,
                },
                {
                  key: "priority",
                  label: "Priority",
                  render: (value) => <StatusBadge>{value}</StatusBadge>,
                },
                {
                  key: "dueDate",
                  label: "Due",
                  render: (value) => formatDate(value, { year: false }),
                },
              ]}
              rowActions={(row) => (
                <Button
                  size="sm"
                  variant={row.status === "Completed" ? "ghost" : "secondary"}
                  disabled={row.status === "Completed"}
                  onClick={() => complete(row)}
                >
                  {row.status === "Completed" ? "Completed" : "Mark complete"}
                </Button>
              )}
            />
          </SectionCard>
          <SectionCard
            title="Project controls"
            subtitle="Health drivers and governance"
          >
            <dl className="detail-list">
              <div>
                <dt>Current health</dt>
                <dd>
                  <StatusBadge>{project.health}</StatusBadge>
                </dd>
              </div>
              <div>
                <dt>Tasks</dt>
                <dd>
                  {tasks.filter((task) => task.status === "Completed").length}{" "}
                  of {tasks.length} complete
                </dd>
              </div>
              <div>
                <dt>Overdue</dt>
                <dd>
                  {tasks.filter((task) => task.status === "Due now").length}{" "}
                  tasks
                </dd>
              </div>
              <div>
                <dt>Blocked dependencies</dt>
                <dd>{project.health === "Blocked" ? 1 : 0}</dd>
              </div>
              <div>
                <dt>Output readiness</dt>
                <dd>{Math.min(100, project.progress + 12)}%</dd>
              </div>
            </dl>
            <div className="activity-list">
              <ActivityItem
                icon={CalendarCheck}
                title="Next governance review"
                meta={formatDate(project.nextMilestoneDate)}
              />
              <ActivityItem
                icon={ShieldWarning}
                title="Risk review"
                meta={
                  project.health === "On track"
                    ? "No high risks"
                    : "Attention required"
                }
                tone="coral"
              />
              <ActivityItem
                icon={Flag}
                title="Reporting action"
                meta="Programme delivery"
                tone="purple"
              />
            </div>
          </SectionCard>
        </div>
      )}
      {tab === "plan" && (
        <GanttPlan
          project={project}
          users={state.users}
          canEdit={canWrite(currentUser, "projects")}
          canReport={canWrite(currentUser, "reports")}
          busy={Boolean(planBusy)}
          addRequest={planAddRequest}
          onSave={savePlanItem}
          onCreateReport={() =>
            navigate(
              `/reports?create=1&type=Project&scopeId=${id}&name=${encodeURIComponent(`${project.name} delivery report`)}`,
            )
          }
        />
      )}
      {tab === "tasks" && (
        <SectionCard
          title="Project tasks"
          subtitle={`${tasks.length} connected actions`}
          className="view-panel"
        >
          <DataTable
            rows={tasks}
            columns={[
              {
                key: "title",
                label: "Task",
                render: (value, row) => (
                  <div className="primary-cell">
                    <strong>{value}</strong>
                    <small>{row.type}</small>
                  </div>
                ),
              },
              {
                key: "status",
                label: "Status",
                render: (value) => <StatusBadge>{value}</StatusBadge>,
              },
              {
                key: "priority",
                label: "Priority",
                render: (value) => <StatusBadge>{value}</StatusBadge>,
              },
              {
                key: "dueDate",
                label: "Due",
                render: (value) => formatDate(value),
              },
              {
                key: "ownerId",
                label: "Owner",
                render: (value) =>
                  state.users.find((user) => user._id === value)?.name || value,
              },
            ]}
            rowActions={(row) => (
              <Button
                size="sm"
                variant="secondary"
                disabled={
                  row.status === "Completed" || !canWrite(currentUser, "tasks")
                }
                onClick={() => complete(row)}
              >
                {row.status === "Completed" ? "Completed" : "Complete"}
              </Button>
            )}
          />
        </SectionCard>
      )}
      {tab === "milestones" && (
        <div role="tabpanel">
          <SectionCard
            title="Milestones"
            subtitle="Current control point and workstream gates"
          >
            <DataTable
              rows={[
                {
                  _id: "next",
                  name: project.nextMilestone,
                  dueDate: project.nextMilestoneDate,
                  status: "Next",
                  progress: project.progress,
                },
                ...(project.workstreams || []).map((stream, index) => ({
                  _id: `stream-${index}`,
                  name: `${stream.name} readiness`,
                  dueDate: project.dueDate,
                  status: stream.progress === 100 ? "Completed" : "In progress",
                  progress: stream.progress,
                })),
              ]}
              columns={[
                { key: "name", label: "Milestone" },
                {
                  key: "dueDate",
                  label: "Due",
                  render: (value) => formatDate(value),
                },
                {
                  key: "status",
                  label: "Status",
                  render: (value) => <StatusBadge>{value}</StatusBadge>,
                },
                {
                  key: "progress",
                  label: "Readiness",
                  render: (value) => <ProgressBar value={value} />,
                },
              ]}
            />
          </SectionCard>
        </div>
      )}
      {tab === "risks" && (
        <div className="dashboard-grid" role="tabpanel">
          <SectionCard
            title="Active risks and issues"
            subtitle="Signals derived from project health and due work"
          >
            <div className="blocker-list">
              <article>
                <ShieldWarning size={20} />
                <div>
                  <strong>
                    {project.health === "On track"
                      ? "No high-severity project risk"
                      : `${project.health} project health`}
                  </strong>
                  <small>
                    Current delivery health · owned by {manager?.name}
                  </small>
                </div>
              </article>
              {tasks
                .filter((task) => task.status === "Due now")
                .map((task) => (
                  <article key={task._id}>
                    <Flag size={20} />
                    <div>
                      <strong>{task.title}</strong>
                      <small>Due now · {task.priority} priority</small>
                    </div>
                  </article>
                ))}
            </div>
          </SectionCard>
          <SectionCard title="Risk control" subtitle="Next review point">
            <dl className="detail-list">
              <div>
                <dt>Next review</dt>
                <dd>{formatDate(project.nextMilestoneDate)}</dd>
              </div>
              <div>
                <dt>Blocked dependencies</dt>
                <dd>{project.health === "Blocked" ? 1 : 0}</dd>
              </div>
              <div>
                <dt>Overdue actions</dt>
                <dd>
                  {tasks.filter((task) => task.status === "Due now").length}
                </dd>
              </div>
            </dl>
          </SectionCard>
        </div>
      )}
      {tab === "decisions" && (
        <SectionCard
          title="Decision log"
          subtitle="Named governance decisions for this project"
          className="view-panel"
        >
          <EmptyState
            title="No decisions recorded"
            description="Record material decisions in the next weekly update."
          />
        </SectionCard>
      )}
      {tab === "files" && (
        <SectionCard
          title="Project files"
          subtitle="Controlled documents linked to this delivery record"
          className="view-panel"
        >
          <EmptyState
            title="No project files linked"
            description="Evidence files remain managed in Outputs & evidence."
          />
        </SectionCard>
      )}
      {tab === "updates" && (
        <SectionCard
          title="Project updates"
          subtitle="Latest named delivery update"
          className="view-panel"
        >
          {project.lastUpdate ? (
            <div className="record-groups">
              <div>
                <ActivityItem
                  icon={ClipboardText}
                  title={project.lastUpdate.summary}
                  meta={`Updated by ${state.users.find((user) => user._id === project.lastUpdate.updatedBy)?.name || project.lastUpdate.updatedBy} · ${formatDate(project.lastUpdate.updatedAt)}`}
                  tone="teal"
                />
              </div>
            </div>
          ) : (
            <EmptyState
              title="No weekly update recorded"
              description="Use Weekly update to record progress, health and the next control point."
              action={
                <Button
                  icon={ClipboardText}
                  onClick={() => setUpdateOpen(true)}
                  disabled={!canWrite(currentUser, "projects")}
                >
                  Add weekly update
                </Button>
              }
            />
          )}
        </SectionCard>
      )}
      <RecordForm
        open={updateOpen}
        title="Record weekly update"
        description="Update delivery health, progress and the next control point in one transaction."
        fields={[
          {
            key: "health",
            label: "Project health",
            type: "select",
            options: ["On track", "Watch", "At risk", "Blocked"],
            required: true,
          },
          {
            key: "progress",
            label: "Progress",
            type: "number",
            min: 0,
            max: 100,
            required: true,
            help: "Enter a value from 0 to 100.",
          },
          { key: "nextMilestone", label: "Next milestone", required: true },
          {
            key: "nextMilestoneDate",
            label: "Milestone date",
            type: "date",
            required: true,
          },
          {
            key: "summary",
            label: "Update summary",
            type: "textarea",
            full: true,
            required: true,
          },
        ]}
        initialValues={{
          health: project.health,
          progress: project.progress,
          nextMilestone: project.nextMilestone,
          nextMilestoneDate: new Date(project.nextMilestoneDate)
            .toISOString()
            .slice(0, 10),
        }}
        onClose={() => setUpdateOpen(false)}
        onSubmit={saveUpdate}
        busy={saving}
        submitLabel="Save weekly update"
      />
    </>
  );
}
