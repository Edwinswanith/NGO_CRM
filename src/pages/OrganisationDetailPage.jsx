import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import {
  Briefcase,
  CheckCircle,
  Handshake,
  Plus,
  Target,
  UsersThree,
} from "@phosphor-icons/react";
import { api, resources } from "../lib/api.js";
import { formatDate } from "../lib/format.js";
import { DataTable } from "../components/DataTable.jsx";
import { RecordForm } from "../components/RecordForm.jsx";
import {
  ActivityItem,
  Button,
  InlineError,
  LoadingState,
  PageHeader,
  ProgressBar,
  SectionCard,
  StatusBadge,
  TabList,
  WorkflowSteps,
} from "../components/ui.jsx";
import { canWrite } from "../lib/permissions.js";

export function OrganisationDetailPage({ currentUser, showToast }) {
  const { id } = useParams();
  const navigate = useNavigate();
  const [state, setState] = useState(null);
  const [error, setError] = useState(null);
  const [tab, setTab] = useState("overview");
  const [activityOpen, setActivityOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const load = async () => {
    setError(null);
    try {
      const [
        organisation,
        cases,
        projects,
        memberships,
        introductions,
        users,
        tasks,
        outputs,
        evidence,
      ] = await Promise.all([
        resources.get("organisations", id),
        resources.list("programmeCases", { organisationId: id }),
        resources.list("projects", { organisationId: id }),
        resources.list("memberships", { organisationId: id }),
        resources.list("introductions", { organisationId: id }),
        resources.list("users"),
        resources.list("tasks", { organisationId: id }),
        resources.list("outputs", { organisationId: id }),
        resources.list("evidence", { organisationId: id }),
      ]);
      setState({
        organisation: organisation.data,
        cases: cases.data,
        projects: projects.data,
        membership: memberships.data[0],
        introductions: introductions.data,
        users: users.data,
        tasks: tasks.data,
        outputs: outputs.data,
        evidence: evidence.data,
      });
    } catch (reason) {
      setError(reason.message);
    }
  };
  useEffect(() => {
    load();
  }, [id]);

  const createFollowUp = async (payload) => {
    setSaving(true);
    try {
      await resources.create("tasks", {
        ...payload,
        ownerId: currentUser._id,
        organisationId: id,
      });
      setActivityOpen(false);
      setTab("activity");
      showToast("Relationship activity added");
      await load();
    } catch (reason) {
      showToast(reason.message, "danger");
    } finally {
      setSaving(false);
    }
  };

  if (error) return <InlineError message={error} onRetry={load} />;
  if (!state) return <LoadingState rows={9} />;
  const owner = state.users.find(
    (user) => user._id === state.organisation.relationshipOwnerId,
  );
  const activeCase = state.cases[0];
  const project = state.projects[0];
  return (
    <>
      <PageHeader
        eyebrow="Organisations / Connected record"
        title={state.organisation.name}
        description={`${state.organisation.sector} · ${state.organisation.city} · ${
          state.membership
            ? state.membership.tier === "Member"
              ? "Member"
              : `${state.membership.tier} member`
            : "Prospect"
        }`}
        action={
          <div className="action-row">
            <Button
              variant="secondary"
              icon={Plus}
              onClick={() => setActivityOpen(true)}
              disabled={!canWrite(currentUser, "tasks")}
            >
              Add activity
            </Button>
            <Button
              icon={Briefcase}
              onClick={() =>
                navigate(`/projects?create=1&organisationId=${id}`)
              }
              disabled={!canWrite(currentUser, "projects")}
            >
              Create work
            </Button>
          </div>
        }
      >
        <StatusBadge>{state.organisation.relationshipHealth}</StatusBadge>
      </PageHeader>
      <TabList
        label="Organisation record sections"
        value={tab}
        onChange={setTab}
        items={[
          { value: "overview", label: "Overview" },
          { value: "cases", label: "Programme cases" },
          { value: "projects", label: "Projects" },
          { value: "interventions", label: "Interventions" },
          { value: "outputs", label: "Outputs & evidence" },
          { value: "membership", label: "Membership" },
          { value: "activity", label: "Activity" },
        ]}
      />
      <div className="record-summary">
        <div>
          <small>Relationship owner</small>
          <strong>{owner?.name || "Unassigned"}</strong>
        </div>
        <div>
          <small>Active programme case</small>
          <strong>{activeCase ? "HealthTech Growth Sprint" : "None"}</strong>
        </div>
        <div>
          <small>Current project health</small>
          <strong className="text-positive">
            {project?.health || "No project"}
          </strong>
        </div>
        <div>
          <small>Membership</small>
          <strong>
            {state.membership
              ? `${state.membership.tier} · renews ${formatDate(state.membership.renewalDate)}`
              : "Not a member"}
          </strong>
        </div>
      </div>
      {tab === "overview" && (
        <div className="detail-grid" role="tabpanel">
          <SectionCard
            title="Connected delivery record"
            subtitle="Work, evidence and relationship history for this organisation"
          >
            <WorkflowSteps
              steps={[
                "Eligible",
                "Case opened",
                "Support plan",
                "Delivery",
                "Output",
                "Outcome",
              ]}
              current={project ? 3 : activeCase ? 2 : 0}
            />
            <div className="record-groups">
              <div>
                <header>
                  <strong>Active programme case</strong>
                  <button onClick={() => navigate("/programmes")}>
                    Open case →
                  </button>
                </header>
                {activeCase ? (
                  <>
                    <ActivityItem
                      icon={CheckCircle}
                      title="HealthTech Growth Sprint"
                      meta={`Stage: ${activeCase.stage} · ${activeCase.health}`}
                      tone="blue"
                    />
                    <ActivityItem
                      icon={Target}
                      title={activeCase.objectives[0]}
                      meta={`${activeCase.objectives.length} objectives connected`}
                      tone="blue"
                    />
                  </>
                ) : (
                  <p>No active programme case.</p>
                )}
              </div>
              <div>
                <header>
                  <strong>Current project and outputs</strong>
                  {project && (
                    <button
                      onClick={() => navigate(`/projects/${project._id}`)}
                    >
                      Open project →
                    </button>
                  )}
                </header>
                {project ? (
                  <>
                    <ActivityItem
                      icon={Briefcase}
                      title={project.name}
                      meta={`${project.progress}% complete · next milestone ${formatDate(project.nextMilestoneDate, { year: false })}`}
                      tone="blue"
                    />
                    <ProgressBar value={project.progress} />
                  </>
                ) : (
                  <p>No current project.</p>
                )}
              </div>
              <div>
                <header>
                  <strong>Recent engagement</strong>
                </header>
                {state.introductions.length ? (
                  state.introductions.map((item) => (
                    <ActivityItem
                      key={item._id}
                      icon={Handshake}
                      title={`Introduction to ${item.toContact}`}
                      meta={`${item.status} · follow-up ${formatDate(item.followUpDate, { year: false })}`}
                      tone="purple"
                    />
                  ))
                ) : (
                  <ActivityItem
                    icon={UsersThree}
                    title="No introductions recorded"
                    meta="Create an activity to begin the relationship history."
                  />
                )}
              </div>
            </div>
          </SectionCard>
          <SectionCard
            title="Relationship controls"
            subtitle="Key details and next actions"
          >
            <dl className="detail-list">
              <div>
                <dt>Primary contact</dt>
                <dd>{state.organisation.primaryContact?.name || "—"}</dd>
              </div>
              <div>
                <dt>Relationship owner</dt>
                <dd>{owner?.name || "—"}</dd>
              </div>
              <div>
                <dt>Sensitivity</dt>
                <dd>Standard</dd>
              </div>
              <div>
                <dt>Membership tier</dt>
                <dd>{state.membership?.tier || "—"}</dd>
              </div>
              <div>
                <dt>Status</dt>
                <dd>
                  <StatusBadge>
                    {state.membership?.status || "Prospect"}
                  </StatusBadge>
                </dd>
              </div>
              <div>
                <dt>Invoice status</dt>
                <dd>{state.membership?.invoiceStatus || "—"}</dd>
              </div>
            </dl>
          </SectionCard>
        </div>
      )}
      {tab === "cases" && (
        <SectionCard
          title="Programme cases"
          subtitle="Support plans connected to this organisation"
          className="view-panel"
        >
          <DataTable
            rows={state.cases}
            columns={[
              {
                key: "stage",
                label: "Stage",
                render: (value) => <StatusBadge>{value}</StatusBadge>,
              },
              {
                key: "health",
                label: "Health",
                render: (value) => <StatusBadge>{value}</StatusBadge>,
              },
              {
                key: "objectives",
                label: "Objectives",
                render: (value) => `${value?.length || 0} objectives`,
              },
              { key: "interventionCount", label: "Interventions" },
              {
                key: "openedAt",
                label: "Opened",
                render: (value) => formatDate(value),
              },
            ]}
          />
        </SectionCard>
      )}
      {tab === "projects" && (
        <SectionCard
          title="Connected projects"
          subtitle="Delivery work for this organisation"
          className="view-panel"
        >
          <DataTable
            rows={state.projects}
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
                render: (value) => <ProgressBar value={value} />,
              },
              { key: "nextMilestone", label: "Next milestone" },
              {
                key: "dueDate",
                label: "Due",
                render: (value) => formatDate(value),
              },
            ]}
            onRowClick={(row) => navigate(`/projects/${row._id}`)}
          />
        </SectionCard>
      )}
      {tab === "interventions" && (
        <SectionCard
          title="Interventions and tasks"
          subtitle="Relationship and delivery follow-up"
          className="view-panel"
        >
          <DataTable
            rows={state.tasks}
            columns={[
              {
                key: "title",
                label: "Action",
                render: (value, row) => (
                  <div className="primary-cell">
                    <strong>{value}</strong>
                    <small>{row.type}</small>
                  </div>
                ),
              },
              {
                key: "ownerId",
                label: "Owner",
                render: (value) =>
                  state.users.find((user) => user._id === value)?.name || value,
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
            ]}
          />
        </SectionCard>
      )}
      {tab === "outputs" && (
        <div className="dashboard-grid" role="tabpanel">
          <SectionCard
            title="Outputs"
            subtitle="Achievements connected to this organisation"
          >
            <DataTable
              rows={state.outputs}
              columns={[
                { key: "name", label: "Output" },
                {
                  key: "code",
                  label: "Code",
                  render: (value) => (
                    <StatusBadge tone="info">{value}</StatusBadge>
                  ),
                },
                {
                  key: "status",
                  label: "Status",
                  render: (value) => <StatusBadge>{value}</StatusBadge>,
                },
                { key: "reportingPeriod", label: "Period" },
              ]}
            />
          </SectionCard>
          <SectionCard
            title="Evidence"
            subtitle="Verification records and provenance"
          >
            <DataTable
              rows={state.evidence}
              columns={[
                { key: "name", label: "Evidence" },
                { key: "source", label: "Source" },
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
              ]}
            />
          </SectionCard>
        </div>
      )}
      {tab === "membership" && (
        <SectionCard
          title="Membership"
          subtitle="Current relationship and renewal controls"
          className="view-panel"
          action={
            state.membership ? (
              <Button
                size="sm"
                variant="secondary"
                onClick={() => navigate(`/membership/${state.membership._id}`)}
              >
                Open membership
              </Button>
            ) : undefined
          }
        >
          {state.membership ? (
            <dl className="detail-list">
              <div>
                <dt>Tier</dt>
                <dd>{state.membership.tier}</dd>
              </div>
              <div>
                <dt>Status</dt>
                <dd>
                  <StatusBadge>{state.membership.status}</StatusBadge>
                </dd>
              </div>
              <div>
                <dt>Renewal</dt>
                <dd>{formatDate(state.membership.renewalDate)}</dd>
              </div>
              <div>
                <dt>Invoice</dt>
                <dd>{state.membership.invoiceStatus}</dd>
              </div>
            </dl>
          ) : (
            <p className="panel-copy">
              This organisation is currently a prospect.
            </p>
          )}
        </SectionCard>
      )}
      {tab === "activity" && (
        <SectionCard
          title="Relationship activity"
          subtitle="Introductions and follow-up in one timeline"
          className="view-panel"
        >
          <div className="activity-list">
            {state.introductions.map((item) => (
              <ActivityItem
                key={item._id}
                icon={Handshake}
                title={`Introduction to ${item.toContact}`}
                meta={`${item.status} · follow-up ${formatDate(item.followUpDate)}`}
                tone="purple"
              />
            ))}
            {state.tasks.slice(0, 6).map((item) => (
              <ActivityItem
                key={item._id}
                icon={CheckCircle}
                title={item.title}
                meta={`${item.status} · ${formatDate(item.dueDate)}`}
                tone="blue"
              />
            ))}
          </div>
        </SectionCard>
      )}
      <RecordForm
        open={activityOpen}
        title="Add relationship activity"
        description={`Create a clear, owned follow-up for ${state.organisation.name}.`}
        fields={[
          { key: "title", label: "Activity title", required: true },
          {
            key: "type",
            label: "Activity type",
            type: "select",
            options: [
              "Intervention",
              "Relationship follow-up",
              "Membership",
              "Evidence review",
            ],
            required: true,
          },
          {
            key: "status",
            label: "Status",
            type: "select",
            options: ["Due now", "In progress", "Waiting", "Upcoming"],
            required: true,
          },
          {
            key: "priority",
            label: "Priority",
            type: "select",
            options: ["Low", "Medium", "High"],
            required: true,
          },
          { key: "dueDate", label: "Due date", type: "date", required: true },
          { key: "description", label: "Notes", type: "textarea", full: true },
        ]}
        initialValues={{
          type: "Relationship follow-up",
          status: "Upcoming",
          priority: "Medium",
        }}
        onClose={() => setActivityOpen(false)}
        onSubmit={createFollowUp}
        busy={saving}
        submitLabel="Add activity"
      />
    </>
  );
}
