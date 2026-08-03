import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  Buildings,
  Handshake,
  Plus,
  RocketLaunch,
  UsersThree,
} from "@phosphor-icons/react";
import { resources } from "../lib/api.js";
import { canWrite } from "../lib/permissions.js";
import { useResource } from "../lib/hooks.js";
import { DataTable } from "../components/DataTable.jsx";
import { RecordForm } from "../components/RecordForm.jsx";
import {
  Button,
  InlineError,
  MetricCard,
  PageHeader,
  SearchField,
  SectionCard,
  StatusBadge,
} from "../components/ui.jsx";

const sectors = [
  "HealthTech",
  "BioTech",
  "MedTech",
  "LegalTech",
  "ClimateTech",
  "CleanTech",
  "AgriTech",
  "FinTech",
  "AI",
];

export function OrganisationsPage({ currentUser, showToast }) {
  const navigate = useNavigate();
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("all");
  const [createOpen, setCreateOpen] = useState(
    new URLSearchParams(location.search).has("create"),
  );
  const [saving, setSaving] = useState(false);
  const { data, loading, error, reload } = useResource("organisations");
  const filtered = useMemo(
    () =>
      data
        .filter((item) =>
          [item.name, item.sector, item.stage, item.city].some((value) =>
            value?.toLowerCase().includes(query.toLowerCase()),
          ),
        )
        .filter((item) =>
          filter === "members"
            ? item.membershipStatus === "Active"
            : filter === "attention"
              ? ["At risk", "Watch"].includes(item.relationshipHealth)
              : true,
        ),
    [data, query, filter],
  );
  const activeMembers = data.filter(
    (item) => item.membershipStatus === "Active",
  ).length;

  const create = async (payload) => {
    setSaving(true);
    try {
      const result = await resources.create("organisations", {
        ...payload,
        relationshipOwnerId: currentUser._id,
        membershipStatus: "Prospect",
        relationshipHealth: "New",
        createdAt: new Date().toISOString(),
      });
      setCreateOpen(false);
      showToast(`${result.data.name} was added`);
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
        title="Organisations"
        description="One trusted record for every organisation, contact and engagement."
        action={
          <Button
            icon={Plus}
            onClick={() => setCreateOpen(true)}
            disabled={!canWrite(currentUser, "organisations")}
            title={
              !canWrite(currentUser, "organisations")
                ? "Your role has read-only access to organisation records."
                : undefined
            }
          >
            Add organisation
          </Button>
        }
      />
      <div className="toolbar">
        <SearchField
          value={query}
          onChange={setQuery}
          placeholder="Search organisations"
        />
        <div className="filter-pills">
          <button
            className={`filter-pill ${filter === "all" ? "filter-pill--active" : ""}`}
            onClick={() => setFilter("all")}
          >
            All sectors
          </button>
          <button
            className={`filter-pill ${filter === "members" ? "filter-pill--active" : ""}`}
            onClick={() => setFilter("members")}
          >
            Active members
          </button>
          <button
            className={`filter-pill ${filter === "attention" ? "filter-pill--active" : ""}`}
            onClick={() => setFilter("attention")}
          >
            Needs attention
          </button>
        </div>
      </div>
      <div className="metric-grid">
        <MetricCard
          icon={RocketLaunch}
          value={data.length}
          label="Active startups"
          note="Across the connected portfolio"
        />
        <MetricCard
          icon={UsersThree}
          value={activeMembers}
          label="Members"
          note="Connected to wider engagement"
          tone="blue"
        />
        <MetricCard
          icon={Handshake}
          value={
            data.filter((item) => item.relationshipHealth === "Healthy").length
          }
          label="Healthy relationships"
          note="Named internal owners"
          tone="coral"
        />
        <MetricCard
          icon={Buildings}
          value={new Set(data.map((item) => item.sector)).size}
          label="Sectors represented"
          note="Multi-sector support network"
          tone="purple"
        />
      </div>
      {error && <InlineError message={error} onRetry={reload} />}
      <SectionCard
        title="Organisation directory"
        subtitle={`${filtered.length} trusted partner records`}
      >
        <DataTable
          loading={loading}
          rows={filtered}
          columns={[
            {
              key: "name",
              label: "Organisation",
              render: (value, row) => (
                <div className="primary-cell">
                  <strong>{value}</strong>
                  <small>
                    {row.city} · {row.region}
                  </small>
                </div>
              ),
            },
            {
              key: "sector",
              label: "Sector",
              render: (value) => (
                <StatusBadge tone="positive">{value}</StatusBadge>
              ),
            },
            { key: "stage", label: "Stage" },
            {
              key: "membershipStatus",
              label: "Membership",
              render: (value) => <StatusBadge>{value}</StatusBadge>,
            },
            {
              key: "relationshipHealth",
              label: "Relationship",
              render: (value) => <StatusBadge>{value}</StatusBadge>,
            },
          ]}
          onRowClick={(row) => navigate(`/organisations/${row._id}`)}
        />
      </SectionCard>
      <RecordForm
        open={createOpen}
        title="Add organisation"
        description="Create one trusted record and check its connected history."
        fields={[
          { key: "name", label: "Organisation name", required: true },
          { key: "legalName", label: "Legal name" },
          {
            key: "sector",
            label: "Sector",
            type: "select",
            options: sectors,
            required: true,
          },
          {
            key: "stage",
            label: "Stage",
            type: "select",
            options: [
              "Pre-seed",
              "Seed",
              "Early Stage",
              "Series A",
              "Scale-up",
            ],
            required: true,
          },
          { key: "companyNumber", label: "Companies House number" },
          { key: "city", label: "City" },
          { key: "region", label: "Region" },
          { key: "website", label: "Website" },
          {
            key: "description",
            label: "Description",
            type: "textarea",
            full: true,
          },
        ]}
        onClose={() => setCreateOpen(false)}
        onSubmit={create}
        busy={saving}
        submitLabel="Create organisation"
      />
    </>
  );
}
