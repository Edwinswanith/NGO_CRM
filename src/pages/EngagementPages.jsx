import { useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import {
  CalendarBlank,
  Checks,
  Envelope,
  Handshake,
  Megaphone,
  Plus,
  Target,
  UsersThree,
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
  WorkflowSteps,
} from "../components/ui.jsx";
import { formatDate } from "../lib/format.js";
import { canWrite } from "../lib/permissions.js";

export function ProgrammesPage({ currentUser, showToast }) {
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const { data, loading, error, reload } = useResource("programmes");
  const { data: cases } = useResource("programmeCases");
  const { data: users } = useResource("users");
  const byUser = Object.fromEntries(users.map((item) => [item._id, item]));
  const create = async (payload) => {
    setSaving(true);
    try {
      await resources.create("programmes", {
        ...payload,
        ownerId: currentUser._id,
        progress: 0,
        targets: { organisations: 0, outputs: 0 },
      });
      setOpen(false);
      showToast("Programme created");
      await reload();
    } catch (reason) {
      showToast(reason.message, "danger");
    } finally {
      setSaving(false);
    }
  };
  return (
    <>
      <PageHeader
        eyebrow="Programmes"
        title="Programmes portfolio"
        description="Eligibility, cases, targets, outputs and reporting periods in one delivery view."
        action={
          <Button
            icon={Plus}
            onClick={() => setOpen(true)}
            disabled={!canWrite(currentUser, "programmes")}
          >
            Create programme
          </Button>
        }
      />
      <div className="metric-grid">
        <MetricCard
          icon={Checks}
          value={data.filter((item) => item.status === "Active").length}
          label="Active programmes"
          note="Across funded and internal delivery"
        />
        <MetricCard
          icon={UsersThree}
          value={cases.length}
          label="Active cases"
          note="Organisations in delivery"
          tone="blue"
        />
        <MetricCard
          icon={Target}
          value={data.reduce(
            (sum, item) => sum + (item.targets?.outputs || 0),
            0,
          )}
          label="Output target"
          note="Across current programmes"
          tone="coral"
        />
        <MetricCard
          icon={CalendarBlank}
          value={data.filter((item) => item.reportingPeriod).length}
          label="Reporting periods"
          note="Continuous readiness enabled"
          tone="purple"
        />
      </div>
      {error && <InlineError message={error} onRetry={reload} />}
      <SectionCard
        title="Programme delivery"
        subtitle="Owners, periods, targets and case health"
      >
        <DataTable
          loading={loading}
          rows={data}
          columns={[
            {
              key: "name",
              label: "Programme",
              render: (value, row) => (
                <div className="primary-cell">
                  <strong>{value}</strong>
                  <small>
                    {row.sector} · {row.reportingPeriod}
                  </small>
                </div>
              ),
            },
            {
              key: "ownerId",
              label: "Programme lead",
              render: (value) => byUser[value]?.name || value,
            },
            {
              key: "status",
              label: "Status",
              render: (value) => <StatusBadge>{value}</StatusBadge>,
            },
            {
              key: "progress",
              label: "Progress",
              render: (value) => <ProgressBar value={value} />,
            },
            {
              key: "endDate",
              label: "Delivery period",
              render: (value) => formatDate(value),
            },
          ]}
          onRowClick={() => navigate("/projects")}
        />
      </SectionCard>
      <SectionCard
        title="Programme case flow"
        subtitle="Cases remain connected to organisation, project, output and evidence"
      >
        <WorkflowSteps
          steps={[
            "Eligibility",
            "Case opened",
            "Support plan",
            "Delivery",
            "Output",
            "Outcome",
          ]}
          current={3}
        />
      </SectionCard>
      <RecordForm
        open={open}
        title="Create programme"
        description="Configure ownership, delivery period and reporting context."
        fields={[
          { key: "name", label: "Programme name", required: true },
          { key: "sector", label: "Sector", required: true },
          {
            key: "status",
            label: "Status",
            type: "select",
            options: ["Active", "Planning", "Paused"],
            required: true,
          },
          {
            key: "startDate",
            label: "Start date",
            type: "date",
            required: true,
          },
          {
            key: "endDate",
            label: "End date",
            type: "date",
            required: true,
            validate: (value, values) =>
              value &&
              values.startDate &&
              new Date(value) < new Date(values.startDate)
                ? "End date cannot be before the start date"
                : null,
          },
          { key: "reportingPeriod", label: "Reporting period", required: true },
        ]}
        initialValues={{ status: "Planning" }}
        onClose={() => setOpen(false)}
        onSubmit={create}
        busy={saving}
      />
    </>
  );
}

export function EventsPage({ currentUser, showToast }) {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const requestedProjectId = searchParams.get("projectId") || "";
  const [open, setOpen] = useState(() => searchParams.get("create") === "1");
  const [saving, setSaving] = useState(false);
  const [suggestedEventDate] = useState(() => {
    const date = new Date();
    date.setDate(date.getDate() + 30);
    return date.toISOString().slice(0, 10);
  });
  const { data, loading, error, reload } = useResource("events");
  const { data: projects, error: projectError } = useResource("projects", {
    limit: 500,
  });
  const projectById = Object.fromEntries(
    projects.map((project) => [project._id, project]),
  );
  const create = async (payload) => {
    setSaving(true);
    try {
      const result = await resources.create("events", {
        ...payload,
        ownerId: currentUser._id,
        registrations: 0,
        attended: 0,
        campaignReach: 0,
      });
      setOpen(false);
      showToast("Event created and linked to its project");
      navigate(`/events/${result.data._id}`);
    } catch (reason) {
      showToast(reason.message, "danger");
    } finally {
      setSaving(false);
    }
  };
  return (
    <>
      <PageHeader
        eyebrow="Events"
        title="Events and engagement"
        description="Plan events, monitor registrations, confirm attendance and capture follow-up outcomes."
        action={
          <Button
            icon={Plus}
            onClick={() => setOpen(true)}
            disabled={!canWrite(currentUser, "events")}
          >
            Create event
          </Button>
        }
      />
      <div className="metric-grid">
        <MetricCard
          icon={CalendarBlank}
          value={data.filter((item) => item.status !== "Completed").length}
          label="Upcoming events"
          note="Across programmes and sectors"
        />
        <MetricCard
          icon={UsersThree}
          value={data.reduce((sum, item) => sum + item.registrations, 0)}
          label="Registrations"
          note="Matched to CRM records"
          tone="blue"
        />
        <MetricCard
          icon={Checks}
          value={data.reduce((sum, item) => sum + item.attended, 0)}
          label="Attendance confirmed"
          note="Registration and attendance separated"
          tone="coral"
        />
        <MetricCard
          icon={Megaphone}
          value={data
            .reduce((sum, item) => sum + item.campaignReach, 0)
            .toLocaleString()}
          label="Campaign reach"
          note="Consent-aware audiences"
          tone="purple"
        />
      </div>
      {(error || projectError) && (
        <InlineError message={error || projectError} onRetry={reload} />
      )}
      <SectionCard
        title="Event operations"
        subtitle="Registration, readiness and outcome ownership"
      >
        <DataTable
          loading={loading}
          rows={data}
          onRowClick={(row) => navigate(`/events/${row._id}`)}
          columns={[
            {
              key: "name",
              label: "Event",
              render: (value, row) => (
                <div className="primary-cell">
                  <strong>{value}</strong>
                  <small>
                    {row.type} · {row.venue}
                  </small>
                </div>
              ),
            },
            {
              key: "projectId",
              label: "Project",
              render: (value) =>
                projectById[value]?.name || "Project not assigned",
            },
            {
              key: "startDate",
              label: "Date",
              render: (value) => formatDate(value),
            },
            {
              key: "status",
              label: "Status",
              render: (value) => <StatusBadge>{value}</StatusBadge>,
            },
            {
              key: "registrations",
              label: "Registrations",
              render: (value, row) => (
                <div className="primary-cell">
                  <strong>
                    {value} / {row.capacity}
                  </strong>
                  <ProgressBar
                    value={Math.round((value / row.capacity) * 100)}
                    label={false}
                  />
                </div>
              ),
            },
            {
              key: "campaignReach",
              label: "Campaign reach",
              render: (value) => value.toLocaleString(),
            },
          ]}
        />
      </SectionCard>
      <RecordForm
        open={open}
        title="Create event"
        description="Set the operational information required before publication."
        fields={[
          {
            key: "projectId",
            label: "Project",
            type: "select",
            options: projects.map((project) => ({
              value: project._id,
              label: project.name,
            })),
            required: true,
            full: true,
          },
          { key: "name", label: "Event name", required: true },
          {
            key: "type",
            label: "Type",
            type: "select",
            options: ["Forum", "Showcase", "Clinic", "Roundtable", "Workshop"],
            required: true,
          },
          {
            key: "status",
            label: "Starting status",
            type: "select",
            options: ["Planning", "Registration open", "At risk"],
            required: true,
          },
          { key: "startDate", label: "Date", type: "date", required: true },
          { key: "venue", label: "Venue", required: true },
          {
            key: "capacity",
            label: "Capacity",
            type: "number",
            min: 1,
            required: true,
          },
        ]}
        initialValues={{
          projectId: requestedProjectId,
          status: "Planning",
          startDate: suggestedEventDate,
        }}
        onClose={() => setOpen(false)}
        onSubmit={create}
        busy={saving}
      />
    </>
  );
}

export function CampaignsPage({ currentUser, showToast }) {
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const { data, loading, error, reload } = useResource("campaigns");
  const { data: users } = useResource("users");
  const byUser = Object.fromEntries(users.map((item) => [item._id, item]));
  const approve = async (row) => {
    try {
      const result = await resources.action("campaigns", row._id, "approve");
      showToast(result.message);
      await reload();
    } catch (reason) {
      showToast(reason.message, "danger");
    }
  };
  const create = async (payload) => {
    setSaving(true);
    try {
      await resources.create("campaigns", {
        ...payload,
        ownerId: currentUser._id,
        status: "Draft",
        reach: 0,
        opened: 0,
        clicked: 0,
      });
      setOpen(false);
      showToast("Campaign draft created");
      await reload();
    } catch (reason) {
      showToast(reason.message, "danger");
    } finally {
      setSaving(false);
    }
  };
  return (
    <>
      <PageHeader
        eyebrow="Campaigns"
        title="Campaigns and communications"
        description="Build consent-aware audiences, review content and control approval before sending."
        action={
          <Button
            icon={Plus}
            onClick={() => setOpen(true)}
            disabled={!canWrite(currentUser, "campaigns")}
          >
            Create campaign
          </Button>
        }
      />
      <div className="metric-grid">
        <MetricCard
          icon={Megaphone}
          value={data.length}
          label="Active campaigns"
          note="Operational and marketing"
        />
        <MetricCard
          icon={Envelope}
          value={data
            .reduce((sum, item) => sum + item.reach, 0)
            .toLocaleString()}
          label="Audience reach"
          note="Consent rules applied"
          tone="blue"
        />
        <MetricCard
          icon={Checks}
          value={data.filter((item) => item.status === "Scheduled").length}
          label="Approved"
          note="Ready for scheduled delivery"
          tone="coral"
        />
        <MetricCard
          icon={CalendarBlank}
          value={data.filter((item) => item.status === "Draft").length}
          label="Drafts"
          note="Require review"
          tone="purple"
        />
      </div>
      {error && <InlineError message={error} onRetry={reload} />}
      <SectionCard
        title="Campaign portfolio"
        subtitle="Audience, consent, owner and approval state"
      >
        <DataTable
          loading={loading}
          rows={data}
          columns={[
            {
              key: "name",
              label: "Campaign",
              render: (value, row) => (
                <div className="primary-cell">
                  <strong>{value}</strong>
                  <small>{row.audience}</small>
                </div>
              ),
            },
            {
              key: "ownerId",
              label: "Owner",
              render: (value) => byUser[value]?.name || value,
            },
            { key: "consentRule", label: "Consent rule" },
            {
              key: "reach",
              label: "Reach",
              render: (value) => value.toLocaleString(),
            },
            {
              key: "status",
              label: "Status",
              render: (value) => <StatusBadge>{value}</StatusBadge>,
            },
            {
              key: "sendAt",
              label: "Send",
              render: (value) => formatDate(value),
            },
          ]}
          rowActions={(row) => (
            <Button
              size="sm"
              variant={row.status === "Scheduled" ? "ghost" : "secondary"}
              disabled={
                row.status === "Scheduled" ||
                !canWrite(currentUser, "campaigns")
              }
              onClick={() => approve(row)}
            >
              {row.status === "Scheduled" ? "Approved" : "Approve"}
            </Button>
          )}
        />
      </SectionCard>
      <RecordForm
        open={open}
        title="Create campaign"
        description="Define the audience and consent basis before drafting content."
        fields={[
          { key: "name", label: "Campaign name", required: true },
          { key: "audience", label: "Audience", required: true },
          {
            key: "consentRule",
            label: "Consent rule",
            type: "select",
            options: ["Active marketing consent", "Operational communication"],
            required: true,
          },
          { key: "sendAt", label: "Proposed send date", type: "date" },
        ]}
        onClose={() => setOpen(false)}
        onSubmit={create}
        busy={saving}
      />
    </>
  );
}

export function NetworkPage({ currentUser, showToast }) {
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const { data, loading, error, reload } = useResource("introductions");
  const { data: organisations } = useResource("organisations");
  const byOrg = Object.fromEntries(
    organisations.map((item) => [item._id, item]),
  );
  const create = async (payload) => {
    setSaving(true);
    try {
      await resources.create("introductions", {
        ...payload,
        ownerId: currentUser._id,
        status: "Proposed",
        consent: { from: false, to: false },
      });
      setOpen(false);
      showToast("Introduction recorded for consent review");
      await reload();
    } catch (reason) {
      showToast(reason.message, "danger");
    } finally {
      setSaving(false);
    }
  };
  return (
    <>
      <PageHeader
        eyebrow="Network"
        title="Introductions and relationship opportunities"
        description="Staff-reviewed matches, specific consent and accountable outcome follow-up."
        action={
          <Button
            icon={Handshake}
            onClick={() => setOpen(true)}
            disabled={!canWrite(currentUser, "introductions")}
          >
            Record introduction
          </Button>
        }
      />
      <div className="metric-grid">
        <MetricCard
          icon={Handshake}
          value={data.length}
          label="Open introductions"
          note="Across the connected network"
        />
        <MetricCard
          icon={Checks}
          value={
            data.filter((item) => item.consent?.from && item.consent?.to).length
          }
          label="Two-party consent"
          note="Ready to connect"
          tone="blue"
        />
        <MetricCard
          icon={CalendarBlank}
          value={data.filter((item) => item.followUpDate).length}
          label="Follow-ups scheduled"
          note="Outcome capture due"
          tone="coral"
        />
        <MetricCard
          icon={UsersThree}
          value={
            new Set(data.flatMap((item) => [item.fromContact, item.toContact]))
              .size
          }
          label="People connected"
          note="With relationship context"
          tone="purple"
        />
      </div>
      {error && <InlineError message={error} onRetry={reload} />}
      <SectionCard
        title="Networking opportunity queue"
        subtitle="Permission, rationale and next step remain visible"
      >
        <DataTable
          loading={loading}
          rows={data}
          columns={[
            {
              key: "organisationId",
              label: "Organisation",
              render: (value) => byOrg[value]?.name || value,
            },
            { key: "fromContact", label: "Founder" },
            { key: "toContact", label: "Best match" },
            { key: "purpose", label: "Match reason" },
            {
              key: "status",
              label: "Status",
              render: (value) => <StatusBadge>{value}</StatusBadge>,
            },
            {
              key: "followUpDate",
              label: "Follow-up",
              render: (value) => formatDate(value),
            },
          ]}
        />
      </SectionCard>
      <RecordForm
        open={open}
        title="Record introduction"
        description="Capture the purpose and follow-up before requesting two-party consent."
        fields={[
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
          { key: "fromContact", label: "Founder or contact", required: true },
          { key: "toContact", label: "Proposed match", required: true },
          { key: "purpose", label: "Purpose", required: true },
          {
            key: "followUpDate",
            label: "Follow-up date",
            type: "date",
            required: true,
          },
        ]}
        onClose={() => setOpen(false)}
        onSubmit={create}
        busy={saving}
      />
    </>
  );
}
