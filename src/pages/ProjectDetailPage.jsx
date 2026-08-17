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
  Trash,
} from "@phosphor-icons/react";
import { api, resources } from "../lib/api.js";
import { DataTable } from "../components/DataTable.jsx";
import { RecordForm } from "../components/RecordForm.jsx";
import {
  ActivityItem,
  Button,
  Drawer,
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
import { formatDate, formatDateInput } from "../lib/format.js";
import { canWrite } from "../lib/permissions.js";
import { GanttPlan } from "../components/GanttPlan.jsx";
import { ProjectWorkbook } from "../components/ProjectWorkbook.jsx";
import { ProjectEvents } from "../components/ProjectEvents.jsx";
import { ProjectCompanies } from "../components/ProjectCompanies.jsx";
import {
  ProjectControls,
  ProjectTargets,
  SourcePackageNotice,
} from "../components/ProjectPlanIntelligence.jsx";

const projectViews = [
  "overview",
  "companies",
  "plan",
  "workbook",
  "events",
  "tasks",
  "milestones",
  "risks",
  "decisions",
  "files",
  "updates",
];

export function ProjectDetailPage({ currentUser, showToast }) {
  const { id } = useParams();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [state, setState] = useState(null);
  const [error, setError] = useState(null);
  const [tab, setTab] = useState(
    projectViews.includes(searchParams.get("view"))
      ? searchParams.get("view")
      : "overview",
  );
  const [updateOpen, setUpdateOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [planBusy, setPlanBusy] = useState("");
  const [planAddRequest, setPlanAddRequest] = useState(0);
  const [baselineOpen, setBaselineOpen] = useState(false);
  const [reschedule, setReschedule] = useState(null);
  const load = async () => {
    try {
      const [project, tasks, orgs, users, plan, intelligence] = await Promise.all([
        resources.get("projects", id),
        resources.list("tasks", { projectId: id }),
        resources.list("organisations"),
        resources.list("users"),
        api(`/projects/${id}/plan-items`).catch((reason) =>
          reason.status === 404 ? null : Promise.reject(reason),
        ),
        api(`/projects/${id}/plan-intelligence`).catch((reason) =>
          reason.status === 404 ? null : Promise.reject(reason),
        ),
      ]);
      const projectRecord = project.data;
      if (plan) {
        projectRecord.planItems = plan.data.map((item) => ({
          ...item,
          id: item._id || item.id,
        }));
        projectRecord.planBaseline = plan.meta?.baseline || null;
        projectRecord.criticalPathIds = plan.meta?.criticalPathIds || [];
        projectRecord.criticalPathStatus =
          plan.meta?.criticalPathStatus || "NOT_BASELINED";
      }
      setState({
        project: projectRecord,
        tasks: tasks.data,
        orgs: orgs.data,
        users: users.data,
        planIntelligence: intelligence?.data || {
          targetProfile: [],
          contractControls: [],
        },
        sourcePackage: intelligence?.meta?.sourcePackage || null,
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
  const deleteProject = async ({ confirmation }) => {
    setDeleting(true);
    try {
      await api(`/projects/${id}`, {
        method: "DELETE",
        body: { confirmation },
      });
      setDeleteOpen(false);
      showToast(`${state.project.name} deleted`);
      navigate("/projects", { replace: true });
    } catch (reason) {
      showToast(reason.message, "danger");
    } finally {
      setDeleting(false);
    }
  };
  const savePlanItem = async (payload) => {
    setPlanBusy("item");
    try {
      try {
        await api(
          payload.id
            ? `/projects/${id}/plan-items/${payload.id}`
            : `/projects/${id}/plan-items`,
          {
            method: payload.id ? "PATCH" : "POST",
            body: Object.fromEntries(
              Object.entries(payload).filter(([key]) => key !== "id"),
            ),
          },
        );
      } catch (reason) {
        if (reason.status !== 404) throw reason;
        const result = await resources.action(
          "projects",
          id,
          "save-plan-item",
          payload,
        );
        showToast(result.message);
      }
      showToast(payload.id ? "Schedule item updated" : "Schedule item added");
      await load();
    } catch (reason) {
      showToast(reason.message, "danger");
      throw reason;
    } finally {
      setPlanBusy("");
    }
  };
  const baselinePlan = async ({ note }) => {
    setPlanBusy("baseline");
    try {
      try {
        await api(`/projects/${id}/plan/actions/baseline`, {
          method: "POST",
          body: { note },
        });
        showToast("Immutable project baseline recorded");
      } catch (reason) {
        if (reason.status !== 404) throw reason;
        const result = await resources.action("projects", id, "baseline-plan");
        showToast(result.message);
      }
      setBaselineOpen(false);
      await load();
    } catch (reason) {
      showToast(reason.message, "danger");
    } finally {
      setPlanBusy("");
    }
  };
  const previewReschedule = async (payload, shiftDependants = false) => {
    setPlanBusy("reschedule");
    try {
      const response = await api(
        `/projects/${id}/plan/actions/reschedule-preview`,
        {
          method: "POST",
          body: {
            itemId: payload.id,
            startDate: payload.startDate,
            endDate: payload.endDate,
            shiftDependants,
          },
        },
      );
      setReschedule({ payload, preview: response.data });
    } catch (reason) {
      showToast(reason.message, "danger");
      throw reason;
    } finally {
      setPlanBusy("");
    }
  };
  const applyReschedule = async (shiftDependants) => {
    setPlanBusy("reschedule");
    try {
      let preview = reschedule.preview;
      if (preview.shiftDependants !== shiftDependants) {
        const response = await api(
          `/projects/${id}/plan/actions/reschedule-preview`,
          {
            method: "POST",
            body: {
              itemId: reschedule.payload.id,
              startDate: reschedule.payload.startDate,
              endDate: reschedule.payload.endDate,
              shiftDependants,
            },
          },
        );
        preview = response.data;
      }
      await api(`/projects/${id}/plan/actions/apply-reschedule`, {
        method: "POST",
        body: { preview },
      });
      const refreshed = await api(`/projects/${id}/plan-items`);
      const moved = refreshed.data.find(
        (item) => (item._id || item.id) === reschedule.payload.id,
      );
      if (moved) {
        await api(`/projects/${id}/plan-items/${reschedule.payload.id}`, {
          method: "PATCH",
          body: {
            ...Object.fromEntries(
              Object.entries(reschedule.payload).filter(
                ([key]) => !["id", "expectedVersion"].includes(key),
              ),
            ),
            expectedVersion: moved.version,
          },
        });
      }
      showToast(
        shiftDependants
          ? "Schedule and dependent tasks moved"
          : "Schedule item moved; dependent dates were retained",
      );
      setReschedule(null);
      await load();
    } catch (reason) {
      showToast(reason.message, "danger");
    } finally {
      setPlanBusy("");
    }
  };
  const createEvidenceReport = async () => {
    setPlanBusy("report");
    try {
      const response = await api("/reports", {
        method: "POST",
        body: {
          evidenceBacked: true,
          projectId: id,
          name: `${state.project.name} delivery report`,
          type: "Project status",
          reportingPeriod: `As at ${new Date().toLocaleDateString("en-GB")}`,
          audience: "Funder and approved stakeholders",
          asOf: new Date().toISOString(),
        },
      });
      navigate(`/reports/${response.data._id}`);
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
  const creator = state.users.find((user) => user._id === project.createdBy);
  const canDeleteProject = project.createdBy === currentUser?._id;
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
              {canDeleteProject && (
                <Button
                  variant="danger-ghost"
                  icon={Trash}
                  aria-label="Delete project"
                  title="Delete project"
                  onClick={() => setDeleteOpen(true)}
                />
              )}
              <Button
                variant="secondary"
                icon={GitBranch}
                onClick={() => setBaselineOpen(true)}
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
              {canDeleteProject && (
                <Button
                  variant="danger-ghost"
                  icon={Trash}
                  aria-label="Delete project"
                  title="Delete project"
                  onClick={() => setDeleteOpen(true)}
                />
              )}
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
          { value: "companies", label: "Companies" },
          { value: "plan", label: "Plan" },
          { value: "workbook", label: "Workbook" },
          { value: "events", label: "Events" },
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
            <strong>
              {manager?.name || project.managerId || "Not assigned"}
            </strong>
          </div>
          <div>
            <small>Created by</small>
            <strong>
              {creator?.name || project.createdBy || "Not recorded"}
            </strong>
          </div>
          <div>
            <small>Progress</small>
            <strong>{project.progress}%</strong>
          </div>
          <div>
            <small>Next milestone</small>
            <strong>
              {project.nextMilestone || "Not scheduled"}
              {project.nextMilestoneDate
                ? ` · ${formatDate(project.nextMilestoneDate, { year: false })}`
                : ""}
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
        <div className="project-plan-stack">
          <SourcePackageNotice sourcePackage={state.sourcePackage} />
          <GanttPlan
            project={project}
            users={state.users}
            canEdit={canWrite(currentUser, "projects")}
            canReport={canWrite(currentUser, "reports")}
            busy={Boolean(planBusy)}
            addRequest={planAddRequest}
            onSave={savePlanItem}
            onPreviewReschedule={previewReschedule}
            onCreateReport={createEvidenceReport}
          />
          <ProjectTargets rows={state.planIntelligence.targetProfile} />
          <ProjectControls rows={state.planIntelligence.contractControls} />
        </div>
      )}
      {tab === "companies" && (
        <ProjectCompanies
          project={project}
          users={state.users}
          currentUser={currentUser}
          showToast={showToast}
        />
      )}
      {tab === "workbook" && (
        <ProjectWorkbook
          projectId={id}
          currentUser={currentUser}
          showToast={showToast}
        />
      )}
      {tab === "events" && (
        <ProjectEvents
          project={project}
          users={state.users}
          canManage={canWrite(currentUser, "events")}
          showToast={showToast}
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
        open={deleteOpen}
        title="Delete project"
        description="This two-step safety check removes the project and its linked delivery records from active views. Type DELETE exactly to continue."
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
        onSubmit={deleteProject}
        busy={deleting}
        submitLabel="Delete project"
        submitVariant="danger"
      />
      <RecordForm
        open={baselineOpen}
        title="Record an immutable plan baseline"
        description="Explain the approved planning point. Future schedule changes are compared against this snapshot."
        fields={[
          {
            key: "note",
            label: "Baseline reason",
            type: "textarea",
            required: true,
            full: true,
            validate: (value) =>
              value?.trim().length < 8
                ? "Give a reason of at least 8 characters"
                : null,
          },
        ]}
        initialValues={{ note: "Approved delivery plan baseline" }}
        onClose={() => setBaselineOpen(false)}
        onSubmit={baselinePlan}
        busy={planBusy === "baseline"}
        submitLabel="Record baseline"
      />
      <Drawer
        open={Boolean(reschedule)}
        title="Review schedule impact"
        description="Choose whether this date change should move only the selected item or also shift its downstream dependants."
        onClose={() => setReschedule(null)}
        footer={
          <div className="action-row">
            <Button variant="secondary" onClick={() => setReschedule(null)}>
              Cancel
            </Button>
            <Button
              variant="secondary"
              disabled={planBusy === "reschedule"}
              onClick={() => applyReschedule(false)}
            >
              Move only this item
            </Button>
            <Button
              disabled={planBusy === "reschedule"}
              onClick={() => applyReschedule(true)}
            >
              Shift dependent tasks
            </Button>
          </div>
        }
      >
        <div className="reschedule-preview">
          <strong>
            {reschedule?.preview.changes.length || 0} planned change(s)
          </strong>
          <p>
            The initial preview keeps downstream dates fixed. Selecting “Shift
            dependent tasks” recalculates the preview server-side before it is
            applied.
          </p>
          {reschedule?.preview.changes.map((change) => (
            <article key={change.id}>
              <span>{change.name || change.id}</span>
              <small>
                {String(change.from.startDate).slice(0, 10)} –{" "}
                {String(change.from.endDate).slice(0, 10)}
                {" → "}
                {String(change.to.startDate).slice(0, 10)} –{" "}
                {String(change.to.endDate).slice(0, 10)}
              </small>
            </article>
          ))}
        </div>
      </Drawer>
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
          nextMilestone: project.nextMilestone || "",
          nextMilestoneDate: formatDateInput(project.nextMilestoneDate),
        }}
        onClose={() => setUpdateOpen(false)}
        onSubmit={saveUpdate}
        busy={saving}
        submitLabel="Save weekly update"
      />
    </>
  );
}
