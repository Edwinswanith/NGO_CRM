import { useEffect, useMemo, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import {
  ArrowClockwise,
  Gift,
  Plus,
  UserPlus,
  UsersThree,
  Warning,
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
  SearchField,
  SectionCard,
  StatusBadge,
  TabList,
  WorkflowSteps,
} from "../components/ui.jsx";
import { daysUntil, formatDate } from "../lib/format.js";
import { canWrite } from "../lib/permissions.js";

export function MembershipPage({ currentUser, showToast }) {
  const navigate = useNavigate();
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("all");
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const { data, loading, error, reload } = useResource("memberships");
  const { data: organisations } = useResource("organisations");
  const { data: users } = useResource("users");
  const byOrg = Object.fromEntries(
    organisations.map((item) => [item._id, item]),
  );
  const byUser = Object.fromEntries(users.map((item) => [item._id, item]));
  const filtered = useMemo(
    () =>
      data.filter((item) => {
        const org = byOrg[item.organisationId];
        return (
          (!query ||
            [org?.name, org?.sector, item.tier, item.status].some((value) =>
              value?.toLowerCase().includes(query.toLowerCase()),
            )) &&
          (filter === "renewal"
            ? daysUntil(item.renewalDate) <= 90
            : filter === "risk"
              ? item.status === "At risk"
              : true)
        );
      }),
    [data, query, organisations, filter],
  );
  const create = async (payload) => {
    setSaving(true);
    try {
      await resources.create("memberships", {
        ...payload,
        relationshipOwnerId: currentUser._id,
        status: "Active",
        invoiceStatus: "Pending",
        benefitsUsed: 0,
        eventsAttended: 0,
        introductionsMade: 0,
        periods: [
          { startDate: payload.startDate, endDate: null, tier: payload.tier },
        ],
      });
      setOpen(false);
      showToast("Membership created");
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
        title="Membership directory"
        description="Applications, lifecycle, engagement, renewal and relationship health."
        action={
          <Button
            icon={Plus}
            onClick={() => setOpen(true)}
            disabled={!canWrite(currentUser, "memberships")}
          >
            Add member
          </Button>
        }
      />
      <div className="metric-grid">
        <MetricCard
          icon={UsersThree}
          value={data.filter((item) => item.status === "Active").length}
          label="Active members"
          note="Connected demonstration portfolio"
        />
        <MetricCard
          icon={ArrowClockwise}
          value={
            data.filter((item) => daysUntil(item.renewalDate) <= 90).length
          }
          label="Renewals due in 90 days"
          note="Review and communication required"
          tone="blue"
        />
        <MetricCard
          icon={Warning}
          value={data.filter((item) => item.status === "At risk").length}
          label="At risk"
          note="Relationship review required"
          tone="coral"
        />
        <MetricCard
          icon={UserPlus}
          value={
            data.filter(
              (item) => new Date(item.startDate) > new Date("2026-01-01"),
            ).length
          }
          label="New this year"
          note="Onboarding and benefits"
          tone="purple"
        />
      </div>
      <div className="toolbar">
        <SearchField
          value={query}
          onChange={setQuery}
          placeholder="Search members"
        />
        <div className="filter-pills">
          <button
            className={`filter-pill ${filter === "all" ? "filter-pill--active" : ""}`}
            onClick={() => setFilter("all")}
          >
            All tiers
          </button>
          <button
            className={`filter-pill ${filter === "renewal" ? "filter-pill--active" : ""}`}
            onClick={() => setFilter("renewal")}
          >
            Renewal window
          </button>
          <button
            className={`filter-pill ${filter === "risk" ? "filter-pill--active" : ""}`}
            onClick={() => setFilter("risk")}
          >
            At risk
          </button>
        </div>
      </div>
      {error && <InlineError message={error} onRetry={reload} />}
      <SectionCard
        title="Member portfolio"
        subtitle={`${filtered.length} membership records`}
      >
        <DataTable
          loading={loading}
          rows={filtered}
          columns={[
            {
              key: "organisationId",
              label: "Organisation",
              render: (value) => (
                <div className="primary-cell">
                  <strong>{byOrg[value]?.name || value}</strong>
                  <small>{byOrg[value]?.sector}</small>
                </div>
              ),
            },
            {
              key: "tier",
              label: "Tier",
              render: (value) => (
                <StatusBadge tone="positive">{value}</StatusBadge>
              ),
            },
            {
              key: "status",
              label: "Status",
              render: (value) => <StatusBadge>{value}</StatusBadge>,
            },
            {
              key: "renewalDate",
              label: "Renewal",
              render: (value) => (
                <div className="primary-cell">
                  <span>{formatDate(value)}</span>
                  <small>{daysUntil(value)} days</small>
                </div>
              ),
            },
            {
              key: "relationshipOwnerId",
              label: "Relationship owner",
              render: (value) => byUser[value]?.name || value,
            },
            {
              key: "invoiceStatus",
              label: "Invoice",
              render: (value) => <StatusBadge>{value}</StatusBadge>,
            },
          ]}
          rowLabel={(row) => byOrg[row.organisationId]?.name}
          onRowClick={(row) => navigate(`/membership/${row._id}`)}
        />
      </SectionCard>
      <RecordForm
        open={open}
        title="Add membership"
        description="Create a new membership period without losing organisational history."
        fields={[
          {
            key: "organisationId",
            label: "Organisation",
            type: "select",
            options: organisations
              .filter(
                (org) =>
                  !data.some(
                    (membership) => membership.organisationId === org._id,
                  ),
              )
              .map((item) => ({ value: item._id, label: item.name })),
            required: true,
          },
          {
            key: "tier",
            label: "Tier",
            type: "select",
            options: ["Member", "Patron", "Associate"],
            required: true,
          },
          {
            key: "startDate",
            label: "Start date",
            type: "date",
            required: true,
          },
          {
            key: "renewalDate",
            label: "Renewal date",
            type: "date",
            required: true,
            validate: (value, values) =>
              value &&
              values.startDate &&
              new Date(value) <= new Date(values.startDate)
                ? "Renewal date must be after the start date"
                : null,
          },
        ]}
        onClose={() => setOpen(false)}
        onSubmit={create}
        busy={saving}
      />
    </>
  );
}

export function MembershipDetailPage({ currentUser, showToast }) {
  const { id } = useParams();
  const [state, setState] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState("summary");
  const [renewOpen, setRenewOpen] = useState(false);
  const load = async () => {
    try {
      const membership = await resources.get("memberships", id);
      const [org, user] = await Promise.all([
        resources.get("organisations", membership.data.organisationId),
        resources.get("users", membership.data.relationshipOwnerId),
      ]);
      setState({
        membership: membership.data,
        organisation: org.data,
        owner: user.data,
      });
    } catch (reason) {
      setError(reason.message);
    }
  };
  useEffect(() => {
    load();
  }, [id]);
  const renew = async (payload) => {
    setBusy(true);
    try {
      const result = await resources.action(
        "memberships",
        id,
        "renew",
        payload,
      );
      setRenewOpen(false);
      setTab("renewals");
      showToast(result.message);
      await load();
    } catch (reason) {
      showToast(reason.message, "danger");
    } finally {
      setBusy(false);
    }
  };
  if (error) return <InlineError message={error} onRetry={load} />;
  if (!state) return <LoadingState rows={9} />;
  const { membership, organisation, owner } = state;
  return (
    <>
      <PageHeader
        eyebrow="Membership / Member profile"
        title={`${organisation.name} membership`}
        description={`${membership.tier} · ${membership.status} · relationship owner ${owner.name}`}
        action={
          <Button
            icon={ArrowClockwise}
            onClick={() => setRenewOpen(true)}
            disabled={busy || !canWrite(currentUser, "memberships")}
          >
            {busy ? "Renewing…" : "Start renewal"}
          </Button>
        }
      >
        <StatusBadge>{membership.status}</StatusBadge>
      </PageHeader>
      <TabList
        label="Membership profile sections"
        value={tab}
        onChange={setTab}
        items={[
          { value: "summary", label: "Summary" },
          { value: "benefits", label: "Benefits" },
          { value: "engagement", label: "Engagement" },
          { value: "documents", label: "Documents" },
          { value: "renewals", label: "Renewal history" },
        ]}
      />
      {tab === "summary" && (
        <div className="membership-layout" role="tabpanel">
          <SectionCard title="Membership lifecycle">
            <WorkflowSteps
              steps={[
                "Applied",
                "Approved",
                "Welcome pack",
                "Certificate issued",
                "Active",
                "Renewal due",
              ]}
              current={4}
            />
            <dl className="detail-list">
              <div>
                <dt>Organisation</dt>
                <dd>{organisation.name}</dd>
              </div>
              <div>
                <dt>Membership tier</dt>
                <dd>{membership.tier}</dd>
              </div>
              <div>
                <dt>Member since</dt>
                <dd>{formatDate(membership.startDate)}</dd>
              </div>
              <div>
                <dt>Renewal date</dt>
                <dd>{formatDate(membership.renewalDate)}</dd>
              </div>
              <div>
                <dt>Primary sector</dt>
                <dd>
                  <StatusBadge tone="positive">
                    {organisation.sector}
                  </StatusBadge>
                </dd>
              </div>
            </dl>
          </SectionCard>
          <div className="benefit-grid">
            <article>
              <Gift size={24} />
              <strong>{membership.benefitsUsed}</strong>
              <span>Benefits used</span>
              <small>Across current period</small>
            </article>
            <article>
              <UsersThree size={24} />
              <strong>{membership.eventsAttended}</strong>
              <span>Events attended</span>
              <small>In the last 12 months</small>
            </article>
            <article>
              <UserPlus size={24} />
              <strong>{membership.introductionsMade}</strong>
              <span>Introductions made</span>
              <small>Across the network</small>
            </article>
            <article>
              <ArrowClockwise size={24} />
              <strong>{daysUntil(membership.renewalDate)}</strong>
              <span>Days to renewal</span>
              <ProgressBar
                value={Math.max(
                  0,
                  100 - daysUntil(membership.renewalDate) / 3.65,
                )}
                tone="blue"
              />
            </article>
          </div>
          <SectionCard title="Relationship and renewal controls">
            <dl className="detail-list">
              <div>
                <dt>Relationship owner</dt>
                <dd>{owner.name}</dd>
              </div>
              <div>
                <dt>Invoice status</dt>
                <dd>
                  <StatusBadge>{membership.invoiceStatus}</StatusBadge>
                </dd>
              </div>
              <div>
                <dt>Current period</dt>
                <dd>
                  {formatDate(membership.startDate)} –{" "}
                  {formatDate(membership.renewalDate)}
                </dd>
              </div>
              <div>
                <dt>Historical periods</dt>
                <dd>{membership.periods?.length || 1}</dd>
              </div>
            </dl>
          </SectionCard>
        </div>
      )}
      {tab === "benefits" && (
        <div className="dashboard-grid" role="tabpanel">
          <SectionCard
            title="Benefit usage"
            subtitle="Entitlements used in the current membership period"
          >
            <DataTable
              rows={[
                {
                  _id: "advice",
                  benefit: "Specialist advice sessions",
                  used: membership.benefitsUsed,
                  allowance: 16,
                  status: membership.benefitsUsed >= 16 ? "Used" : "Available",
                },
                {
                  _id: "events",
                  benefit: "Member event places",
                  used: membership.eventsAttended,
                  allowance: 12,
                  status: "Available",
                },
                {
                  _id: "introductions",
                  benefit: "Curated introductions",
                  used: membership.introductionsMade,
                  allowance: 12,
                  status: "Available",
                },
              ]}
              columns={[
                { key: "benefit", label: "Benefit" },
                { key: "used", label: "Used" },
                { key: "allowance", label: "Allowance" },
                {
                  key: "status",
                  label: "Status",
                  render: (value) => <StatusBadge>{value}</StatusBadge>,
                },
              ]}
            />
          </SectionCard>
          <SectionCard
            title="Benefit controls"
            subtitle="Current tier and service period"
          >
            <dl className="detail-list">
              <div>
                <dt>Tier</dt>
                <dd>{membership.tier}</dd>
              </div>
              <div>
                <dt>Period starts</dt>
                <dd>{formatDate(membership.startDate)}</dd>
              </div>
              <div>
                <dt>Period renews</dt>
                <dd>{formatDate(membership.renewalDate)}</dd>
              </div>
              <div>
                <dt>Relationship owner</dt>
                <dd>{owner.name}</dd>
              </div>
            </dl>
          </SectionCard>
        </div>
      )}
      {tab === "engagement" && (
        <div role="tabpanel">
          <div className="metric-grid">
            <MetricCard
              icon={Gift}
              value={membership.benefitsUsed}
              label="Benefits used"
              note="Current period"
            />
            <MetricCard
              icon={UsersThree}
              value={membership.eventsAttended}
              label="Events attended"
              note="Last 12 months"
              tone="blue"
            />
            <MetricCard
              icon={UserPlus}
              value={membership.introductionsMade}
              label="Introductions"
              note="Across the network"
              tone="coral"
            />
            <MetricCard
              icon={ArrowClockwise}
              value={daysUntil(membership.renewalDate)}
              label="Days to renewal"
              note="Next relationship review"
              tone="purple"
            />
          </div>
          <SectionCard
            title="Engagement summary"
            subtitle="Relationship activity that informs renewal"
          >
            <dl className="detail-list">
              <div>
                <dt>Relationship health</dt>
                <dd>
                  <StatusBadge>{organisation.relationshipHealth}</StatusBadge>
                </dd>
              </div>
              <div>
                <dt>Primary contact</dt>
                <dd>{organisation.primaryContact?.name || "—"}</dd>
              </div>
              <div>
                <dt>Sector</dt>
                <dd>{organisation.sector}</dd>
              </div>
              <div>
                <dt>Invoice</dt>
                <dd>{membership.invoiceStatus}</dd>
              </div>
            </dl>
          </SectionCard>
        </div>
      )}
      {tab === "documents" && (
        <SectionCard
          title="Membership documents"
          subtitle="Controlled records for the current period"
          className="view-panel"
          role="tabpanel"
        >
          <DataTable
            rows={[
              {
                _id: "certificate",
                document: "Membership certificate",
                type: "Certificate",
                date: membership.startDate,
                status: "Available",
              },
              {
                _id: "welcome",
                document: "Welcome pack acknowledgement",
                type: "Onboarding",
                date: membership.startDate,
                status: "Completed",
              },
              {
                _id: "invoice",
                document: `Membership invoice · ${membership.tier}`,
                type: "Invoice",
                date: membership.startDate,
                status: membership.invoiceStatus,
              },
            ]}
            columns={[
              { key: "document", label: "Document" },
              { key: "type", label: "Type" },
              {
                key: "date",
                label: "Date",
                render: (value) => formatDate(value),
              },
              {
                key: "status",
                label: "Status",
                render: (value) => <StatusBadge>{value}</StatusBadge>,
              },
            ]}
          />
        </SectionCard>
      )}
      {tab === "renewals" && (
        <SectionCard
          title="Renewal history"
          subtitle="Every membership period is retained"
          className="view-panel"
          role="tabpanel"
        >
          <DataTable
            rows={(
              membership.periods || [
                {
                  startDate: membership.startDate,
                  endDate: null,
                  tier: membership.tier,
                },
              ]
            ).map((period, index) => ({
              ...period,
              _id: `period-${index}`,
              status: period.endDate ? "Closed" : "Current",
            }))}
            columns={[
              { key: "tier", label: "Tier" },
              {
                key: "startDate",
                label: "Start",
                render: (value) => formatDate(value),
              },
              {
                key: "endDate",
                label: "End",
                render: (value) => (value ? formatDate(value) : "Ongoing"),
              },
              {
                key: "status",
                label: "Status",
                render: (value) => <StatusBadge>{value}</StatusBadge>,
              },
            ]}
          />
        </SectionCard>
      )}
      <RecordForm
        open={renewOpen}
        title="Confirm membership renewal"
        description="Review the tier before creating a new period. The current period will remain in renewal history."
        fields={[
          {
            key: "tier",
            label: "Renewal tier",
            type: "select",
            options: ["Member", "Patron", "Associate"],
            required: true,
          },
          {
            key: "note",
            label: "Renewal decision note",
            type: "textarea",
            full: true,
            required: true,
          },
        ]}
        initialValues={{ tier: membership.tier }}
        onClose={() => setRenewOpen(false)}
        onSubmit={renew}
        busy={busy}
        submitLabel="Confirm renewal"
      />
    </>
  );
}
