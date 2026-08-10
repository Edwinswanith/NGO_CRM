import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AddressBook,
  Buildings,
  ChatCircleDots,
  ClockCountdown,
  FileCsv,
  HandHeart,
  Plus,
  UploadSimple,
} from "@phosphor-icons/react";
import { api } from "../lib/api.js";
import { parseCompanyCsv } from "../lib/company-csv.js";
import { formatDate } from "../lib/format.js";
import { DataTable } from "./DataTable.jsx";
import { RecordForm } from "./RecordForm.jsx";
import {
  ActivityItem,
  Button,
  Drawer,
  EmptyState,
  InlineError,
  LoadingState,
  MetricCard,
  SearchField,
  SectionCard,
  StatusBadge,
} from "./ui.jsx";

export const outreachStages = [
  "TO_CONTACT",
  "CONTACTED",
  "AWAITING_RESPONSE",
  "RESPONDED",
  "QUALIFIED",
  "ONBOARDED",
  "ACTIVE_SUPPORT",
  "COMPLETED",
  "DECLINED",
  "INELIGIBLE",
];

const stageLabel = (value) =>
  String(value || "Unknown")
    .toLowerCase()
    .replaceAll("_", " ")
    .replace(/^./, (letter) => letter.toUpperCase());

const selectOptions = (values) =>
  values.map((value) => ({ value, label: stageLabel(value) }));

const localDateTime = (date = new Date()) => {
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 16);
};

const toIso = (value) => (value ? new Date(value).toISOString() : "");

const canManageOutreach = (user) =>
  [
    "programme_manager",
    "membership_manager",
    "events_manager",
    "platform_admin",
  ].includes(user?.role);

function CompanyImportDrawer({
  open,
  projectId,
  onClose,
  onCommitted,
  showToast,
}) {
  const [fileName, setFileName] = useState("");
  const [rows, setRows] = useState([]);
  const [preview, setPreview] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");

  useEffect(() => {
    if (!open) return;
    setFileName("");
    setRows([]);
    setPreview(null);
    setError("");
    setBusy("");
  }, [open]);

  const readFile = async (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    try {
      const parsed = parseCompanyCsv(await file.text());
      if (parsed.length > 500)
        throw new Error("Import up to 500 companies at a time");
      setFileName(file.name);
      setRows(parsed);
      setPreview(null);
      setError("");
    } catch (reason) {
      setRows([]);
      setPreview(null);
      setError(reason.message);
    }
  };

  const previewImport = async () => {
    setBusy("preview");
    try {
      const response = await api(
        `/projects/${projectId}/company-imports/preview`,
        { method: "POST", body: { fileName, rows } },
      );
      setPreview(response.data);
      setError("");
    } catch (reason) {
      setError(reason.message);
    } finally {
      setBusy("");
    }
  };

  const commit = async () => {
    setBusy("commit");
    try {
      const response = await api(
        `/projects/${projectId}/company-imports/${preview._id}/actions/commit`,
        { method: "POST", body: {} },
      );
      showToast(
        `${response.data.summary.linked} companies added to the project`,
      );
      onCommitted();
      onClose();
    } catch (reason) {
      setError(reason.message);
    } finally {
      setBusy("");
    }
  };

  const actionable =
    Number(preview?.summary?.new || 0) + Number(preview?.summary?.matched || 0);
  return (
    <Drawer
      open={open}
      title="Import project companies"
      description="Preview every row before writing anything. Matching uses company number, website domain or contact email, never name alone."
      onClose={onClose}
      footer={
        <>
          <Button
            variant="secondary"
            onClick={onClose}
            disabled={Boolean(busy)}
          >
            Cancel
          </Button>
          {preview ? (
            <Button
              onClick={commit}
              disabled={Boolean(busy) || actionable === 0}
            >
              {busy === "commit"
                ? "Adding companies…"
                : `Add ${actionable} companies`}
            </Button>
          ) : (
            <Button
              onClick={previewImport}
              disabled={Boolean(busy) || rows.length === 0}
            >
              {busy === "preview" ? "Checking rows…" : "Preview import"}
            </Button>
          )}
        </>
      }
    >
      <div className="company-import">
        <label className="company-import__dropzone">
          <FileCsv size={30} />
          <strong>{fileName || "Choose a CSV file"}</strong>
          <span>
            Company name is required. Optional columns: company number, website,
            sector, city, contact name, contact email, contact role and stage.
          </span>
          <input type="file" accept=".csv,text/csv" onChange={readFile} />
        </label>
        {error && <InlineError message={error} />}
        {!preview && rows.length > 0 && (
          <p className="company-import__ready">
            {rows.length} row{rows.length === 1 ? "" : "s"} ready for
            server-side matching.
          </p>
        )}
        {preview && (
          <>
            <div className="import-summary">
              <span>
                <strong>{preview.summary.new}</strong> new
              </span>
              <span>
                <strong>{preview.summary.matched}</strong> matched
              </span>
              <span>
                <strong>{preview.summary.already_linked}</strong> already linked
              </span>
              <span>
                <strong>
                  {preview.summary.invalid + preview.summary.conflict}
                </strong>{" "}
                need attention
              </span>
            </div>
            <DataTable
              rows={preview.rows.map((row) => ({
                ...row,
                _id: `import-row-${row.rowNumber}`,
              }))}
              columns={[
                { key: "rowNumber", label: "Row" },
                { key: "companyName", label: "Company" },
                {
                  key: "status",
                  label: "Decision",
                  render: (value) => (
                    <StatusBadge>{stageLabel(value)}</StatusBadge>
                  ),
                },
                {
                  key: "errors",
                  label: "Reason",
                  render: (value, row) =>
                    value?.join(". ") ||
                    (row.status === "MATCHED"
                      ? "Existing CRM organisation"
                      : row.status === "NEW"
                        ? "New CRM organisation"
                        : "No write will be made"),
                },
              ]}
            />
          </>
        )}
      </div>
    </Drawer>
  );
}

function CompanyDetailDrawer({
  open,
  detail,
  loading,
  users,
  canManage,
  onClose,
  onAction,
}) {
  const userName = (id) => users.find((user) => user._id === id)?.name || id;
  return (
    <Drawer
      open={open}
      title={detail?.organisation?.name || "Company record"}
      description="Project-specific contacts, conversations, follow-ups and reportable support."
      onClose={onClose}
    >
      {loading || !detail ? (
        <LoadingState rows={8} />
      ) : (
        <div className="company-detail">
          <div className="company-detail__summary">
            <span>
              <small>Stage</small>
              <StatusBadge>{stageLabel(detail.stage)}</StatusBadge>
            </span>
            <span>
              <small>Owner</small>
              <strong>{userName(detail.ownerId)}</strong>
            </span>
            <span>
              <small>Contacts</small>
              <strong>{detail.contacts.length}</strong>
            </span>
            <span>
              <small>Support</small>
              <strong>{detail.totalSupportMinutes} minutes</strong>
            </span>
          </div>
          {canManage && (
            <div className="action-row company-detail__actions">
              <Button
                size="sm"
                variant="secondary"
                onClick={() => onAction("status")}
              >
                Update status
              </Button>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => onAction("contact")}
              >
                Add contact
              </Button>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => onAction("interaction")}
              >
                Log interaction
              </Button>
              <Button size="sm" onClick={() => onAction("support")}>
                Record support
              </Button>
            </div>
          )}
          <SectionCard
            title="Contacts"
            subtitle={`${detail.contacts.length} people connected to this project`}
            collapsible
          >
            {detail.contacts.length ? (
              <div className="activity-list">
                {detail.contacts.map((contact) => (
                  <ActivityItem
                    key={contact._id}
                    icon={AddressBook}
                    title={`${contact.name}${contact.isPrimary ? " · Primary" : ""}`}
                    meta={[contact.role, contact.email, contact.phone]
                      .filter(Boolean)
                      .join(" · ")}
                    tone="teal"
                  />
                ))}
              </div>
            ) : (
              <EmptyState
                title="No contacts recorded"
                description="Add the people your team is speaking with."
              />
            )}
          </SectionCard>
          <SectionCard
            title="Conversation and follow-up history"
            subtitle={`${detail.interactions.length} interactions recorded`}
            collapsible
          >
            {detail.interactions.length ? (
              <div className="activity-list">
                {detail.interactions.map((interaction) => (
                  <ActivityItem
                    key={interaction._id}
                    icon={ChatCircleDots}
                    title={interaction.subject || stageLabel(interaction.type)}
                    meta={`${formatDate(interaction.occurredAt)} · ${interaction.notes}`}
                    tone="blue"
                  />
                ))}
              </div>
            ) : (
              <EmptyState
                title="No interactions recorded"
                description="Log emails, calls, meetings and notes until Outlook sync is enabled."
              />
            )}
          </SectionCard>
          <SectionCard
            title="Support delivered"
            subtitle={`${detail.supportActivities.length} activities · ${detail.totalSupportMinutes} minutes`}
            collapsible
          >
            {detail.supportActivities.length ? (
              <div className="activity-list">
                {detail.supportActivities.map((activity) => (
                  <ActivityItem
                    key={activity._id}
                    icon={HandHeart}
                    title={`${stageLabel(activity.type)} · ${activity.durationMinutes} minutes`}
                    meta={`${formatDate(activity.occurredAt)} · ${activity.intervention}`}
                    tone="purple"
                  />
                ))}
              </div>
            ) : (
              <EmptyState
                title="No support recorded"
                description="Record structured support separately from ordinary contact notes."
              />
            )}
          </SectionCard>
          <SectionCard
            title="Follow-up tasks"
            subtitle={`${detail.tasks.filter((task) => task.status !== "Completed").length} open actions`}
            collapsible
            defaultCollapsed
          >
            <div className="activity-list">
              {detail.tasks.map((task) => (
                <ActivityItem
                  key={task._id}
                  icon={ClockCountdown}
                  title={task.title}
                  meta={`${task.status} · due ${formatDate(task.dueDate)}`}
                  tone="coral"
                />
              ))}
            </div>
          </SectionCard>
        </div>
      )}
    </Drawer>
  );
}

export function ProjectCompanies({ project, users, currentUser, showToast }) {
  const [rows, setRows] = useState([]);
  const [meta, setMeta] = useState({
    total: 0,
    limit: 25,
    offset: 0,
    stages: {},
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  const [stage, setStage] = useState("");
  const [offset, setOffset] = useState(0);
  const [addOpen, setAddOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [selectedId, setSelectedId] = useState("");
  const [detailOpen, setDetailOpen] = useState(false);
  const [detail, setDetail] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [form, setForm] = useState("");
  const [saving, setSaving] = useState(false);
  const canManage = canManageOutreach(currentUser);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setOffset(0);
      setSearch(query.trim());
    }, 250);
    return () => window.clearTimeout(timer);
  }, [query]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({
        limit: "25",
        offset: String(offset),
      });
      if (search) params.set("q", search);
      if (stage) params.set("stage", stage);
      const response = await api(`/projects/${project._id}/outreach?${params}`);
      setRows(response.data);
      setMeta(response.meta);
      setError("");
    } catch (reason) {
      setError(reason.message);
    } finally {
      setLoading(false);
    }
  }, [project._id, search, stage, offset]);

  useEffect(() => {
    load();
  }, [load]);

  const loadDetail = useCallback(
    async (companyId = selectedId) => {
      if (!companyId) return;
      setDetailLoading(true);
      try {
        const response = await api(
          `/projects/${project._id}/companies/${companyId}`,
        );
        setDetail(response.data);
      } catch (reason) {
        showToast(reason.message, "danger");
        setDetailOpen(false);
      } finally {
        setDetailLoading(false);
      }
    },
    [project._id, selectedId, showToast],
  );

  const openCompany = (row) => {
    setSelectedId(row._id);
    setDetail(null);
    setDetailOpen(true);
    loadDetail(row._id);
  };

  const saveCompany = async (values) => {
    setSaving(true);
    try {
      await api(`/projects/${project._id}/companies`, {
        method: "POST",
        body: values,
      });
      setAddOpen(false);
      showToast(`${values.companyName} added to the project`);
      await load();
    } catch (reason) {
      showToast(reason.message, "danger");
    } finally {
      setSaving(false);
    }
  };

  const beginDetailAction = (nextForm) => {
    setDetailOpen(false);
    setForm(nextForm);
  };

  const finishDetailAction = async (message) => {
    setForm("");
    showToast(message);
    await Promise.all([load(), loadDetail(selectedId)]);
    setDetailOpen(true);
  };

  const saveStatus = async (values) => {
    setSaving(true);
    try {
      await api(`/projects/${project._id}/companies/${selectedId}`, {
        method: "PATCH",
        body: values,
      });
      await finishDetailAction("Company status updated");
    } catch (reason) {
      showToast(reason.message, "danger");
    } finally {
      setSaving(false);
    }
  };

  const saveContact = async (values) => {
    setSaving(true);
    try {
      await api(`/projects/${project._id}/companies/${selectedId}/contacts`, {
        method: "POST",
        body: values,
      });
      await finishDetailAction("Contact added");
    } catch (reason) {
      showToast(reason.message, "danger");
    } finally {
      setSaving(false);
    }
  };

  const saveInteraction = async (values) => {
    setSaving(true);
    try {
      await api(
        `/projects/${project._id}/companies/${selectedId}/interactions`,
        {
          method: "POST",
          body: {
            ...values,
            occurredAt: toIso(values.occurredAt),
            followUpAt: toIso(values.followUpAt),
          },
        },
      );
      await finishDetailAction("Interaction and follow-up saved");
    } catch (reason) {
      showToast(reason.message, "danger");
    } finally {
      setSaving(false);
    }
  };

  const saveSupport = async (values) => {
    setSaving(true);
    try {
      await api(
        `/projects/${project._id}/companies/${selectedId}/support-activities`,
        {
          method: "POST",
          body: { ...values, occurredAt: toIso(values.occurredAt) },
        },
      );
      await finishDetailAction("Support activity recorded");
    } catch (reason) {
      showToast(reason.message, "danger");
    } finally {
      setSaving(false);
    }
  };

  const userOptions = users.map((user) => ({
    value: user._id,
    label: user.name,
  }));
  const contactOptions = (detail?.contacts || []).map((contact) => ({
    value: contact._id,
    label: `${contact.name}${contact.email ? ` · ${contact.email}` : ""}`,
  }));
  const activeSupport = Number(meta.stages?.ACTIVE_SUPPORT || 0);
  const awaiting = Number(meta.stages?.AWAITING_RESPONSE || 0);
  const followUps = rows.filter((row) => row.nextFollowUpAt).length;

  const tableColumns = useMemo(
    () => [
      {
        key: "organisation",
        label: "Company",
        render: (value, row) => (
          <div className="primary-cell">
            <strong>{value?.name || "Unnamed company"}</strong>
            <small>
              {[value?.companyNumber, value?.sector]
                .filter(Boolean)
                .join(" · ") || "CRM organisation"}
            </small>
          </div>
        ),
      },
      {
        key: "primaryContact",
        label: "Primary contact",
        render: (value, row) =>
          value ? (
            <div className="primary-cell">
              <strong>{value.name}</strong>
              <small>{value.email || `${row.contactCount} contact(s)`}</small>
            </div>
          ) : (
            "Not recorded"
          ),
      },
      {
        key: "stage",
        label: "Engagement stage",
        render: (value) => <StatusBadge>{stageLabel(value)}</StatusBadge>,
      },
      {
        key: "ownerId",
        label: "Adviser",
        render: (value) =>
          users.find((user) => user._id === value)?.name || value,
      },
      {
        key: "lastContactAt",
        label: "Last contact",
        render: (value) => (value ? formatDate(value) : "Not contacted"),
      },
      {
        key: "nextFollowUpAt",
        label: "Next follow-up",
        render: (value, row) =>
          value
            ? `${formatDate(value)} · ${row.nextAction || "Follow up"}`
            : "None scheduled",
      },
      {
        key: "totalSupportMinutes",
        label: "Support",
        render: (value) => `${value || 0} min`,
      },
    ],
    [users],
  );

  return (
    <div className="project-companies" role="tabpanel">
      <div className="metric-grid">
        <MetricCard
          icon={Buildings}
          value={meta.total}
          label="Companies linked"
          note="Project-specific portfolio"
          tone="teal"
        />
        <MetricCard
          icon={ChatCircleDots}
          value={awaiting}
          label="Awaiting response"
          note="Follow-up may be needed"
          tone="amber"
        />
        <MetricCard
          icon={ClockCountdown}
          value={followUps}
          label="Follow-ups on this page"
          note="Open scheduled actions"
          tone="coral"
        />
        <MetricCard
          icon={HandHeart}
          value={activeSupport}
          label="In active support"
          note="Structured delivery records"
          tone="purple"
        />
      </div>
      <SectionCard
        title="Company outreach and support"
        subtitle="Manage up to hundreds of companies, contacts, conversations, follow-ups and support records without mixing them into the project document."
        action={
          <div className="action-row">
            <Button
              variant="secondary"
              icon={UploadSimple}
              onClick={() => setImportOpen(true)}
              disabled={!canManage}
            >
              Import CSV
            </Button>
            <Button
              icon={Plus}
              onClick={() => setAddOpen(true)}
              disabled={!canManage}
            >
              Add company
            </Button>
          </div>
        }
      >
        <div className="outreach-toolbar">
          <SearchField
            value={query}
            onChange={setQuery}
            placeholder="Search company, contact or email"
          />
          <label>
            <span className="sr-only">Filter by engagement stage</span>
            <select
              value={stage}
              onChange={(event) => {
                setStage(event.target.value);
                setOffset(0);
              }}
            >
              <option value="">All engagement stages</option>
              {selectOptions(outreachStages).map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
        </div>
        {error ? (
          <InlineError message={error} onRetry={load} />
        ) : (
          <DataTable
            rows={rows}
            columns={tableColumns}
            loading={loading}
            onRowClick={openCompany}
            rowLabel={(row) => row.organisation?.name}
            emptyTitle="No companies linked yet"
          />
        )}
        {meta.total > meta.limit && (
          <div className="pagination-row">
            <span>
              Showing {meta.offset + 1}–
              {Math.min(meta.offset + meta.limit, meta.total)} of {meta.total}
            </span>
            <div className="action-row">
              <Button
                size="sm"
                variant="secondary"
                disabled={offset === 0}
                onClick={() => setOffset(Math.max(0, offset - meta.limit))}
              >
                Previous
              </Button>
              <Button
                size="sm"
                variant="secondary"
                disabled={offset + meta.limit >= meta.total}
                onClick={() => setOffset(offset + meta.limit)}
              >
                Next
              </Button>
            </div>
          </div>
        )}
      </SectionCard>
      <RecordForm
        open={addOpen}
        title="Add a company to this project"
        description="If the company number, website domain or contact email already exists, the existing CRM organisation will be reused."
        fields={[
          {
            key: "companyName",
            label: "Company name",
            required: true,
            full: true,
          },
          { key: "companyNumber", label: "Company number" },
          { key: "website", label: "Website", type: "url" },
          { key: "sector", label: "Sector", required: true },
          { key: "city", label: "City" },
          {
            key: "ownerId",
            label: "Adviser / owner",
            type: "select",
            options: userOptions,
            required: true,
          },
          {
            key: "stage",
            label: "Engagement stage",
            type: "select",
            options: selectOptions(outreachStages),
            required: true,
          },
          { key: "primaryContactName", label: "Primary contact name" },
          {
            key: "primaryContactEmail",
            label: "Primary contact email",
            type: "email",
          },
          { key: "primaryContactRole", label: "Primary contact role" },
        ]}
        initialValues={{
          ownerId: currentUser._id,
          stage: "TO_CONTACT",
          sector: "Not specified",
        }}
        onClose={() => setAddOpen(false)}
        onSubmit={saveCompany}
        busy={saving}
        submitLabel="Add company"
      />
      <CompanyImportDrawer
        open={importOpen}
        projectId={project._id}
        onClose={() => setImportOpen(false)}
        onCommitted={load}
        showToast={showToast}
      />
      <CompanyDetailDrawer
        open={detailOpen}
        detail={detail}
        loading={detailLoading}
        users={users}
        canManage={canManage}
        onClose={() => setDetailOpen(false)}
        onAction={beginDetailAction}
      />
      <RecordForm
        open={form === "status"}
        title="Update company status"
        fields={[
          {
            key: "stage",
            label: "Engagement stage",
            type: "select",
            options: selectOptions(outreachStages),
            required: true,
          },
          {
            key: "ownerId",
            label: "Adviser / owner",
            type: "select",
            options: userOptions,
            required: true,
          },
          {
            key: "eligibilityStatus",
            label: "Eligibility",
            type: "select",
            options: selectOptions([
              "UNKNOWN",
              "PENDING",
              "ELIGIBLE",
              "INELIGIBLE",
            ]),
            required: true,
          },
          {
            key: "onboardingStatus",
            label: "Onboarding",
            type: "select",
            options: selectOptions(["NOT_STARTED", "IN_PROGRESS", "COMPLETE"]),
            required: true,
          },
          {
            key: "notes",
            label: "Project relationship notes",
            type: "textarea",
            full: true,
          },
        ]}
        initialValues={{
          stage: detail?.stage || "TO_CONTACT",
          ownerId: detail?.ownerId || currentUser._id,
          eligibilityStatus: detail?.eligibilityStatus || "UNKNOWN",
          onboardingStatus: detail?.onboardingStatus || "NOT_STARTED",
          notes: detail?.notes || "",
        }}
        onClose={() => {
          setForm("");
          setDetailOpen(true);
        }}
        onSubmit={saveStatus}
        busy={saving}
        submitLabel="Save status"
      />
      <RecordForm
        open={form === "contact"}
        title="Add project contact"
        fields={[
          { key: "name", label: "Contact name", required: true },
          { key: "email", label: "Email", type: "email" },
          { key: "role", label: "Role / job title" },
          { key: "phone", label: "Phone" },
          {
            key: "consentStatus",
            label: "Contact basis",
            type: "select",
            options: selectOptions([
              "UNKNOWN",
              "LEGITIMATE_INTEREST",
              "CONSENTED",
              "OPTED_OUT",
            ]),
            required: true,
          },
          { key: "isPrimary", label: "Make primary contact", type: "checkbox" },
          { key: "notes", label: "Notes", type: "textarea", full: true },
        ]}
        initialValues={{ consentStatus: "UNKNOWN", isPrimary: false }}
        onClose={() => {
          setForm("");
          setDetailOpen(true);
        }}
        onSubmit={saveContact}
        busy={saving}
        submitLabel="Add contact"
      />
      <RecordForm
        open={form === "interaction"}
        title="Log an interaction"
        description="Use this until Outlook synchronisation is enabled. A dated next action also creates a project follow-up task."
        fields={[
          {
            key: "type",
            label: "Interaction type",
            type: "select",
            options: selectOptions([
              "EMAIL_SENT",
              "EMAIL_RECEIVED",
              "CALL",
              "MEETING",
              "LINKEDIN",
              "EVENT_INVITE",
              "EVENT_ATTENDANCE",
              "REFERRAL",
              "NOTE",
            ]),
            required: true,
          },
          {
            key: "occurredAt",
            label: "Date and time",
            type: "datetime-local",
            required: true,
          },
          {
            key: "contactId",
            label: "Contact",
            type: "select",
            options: contactOptions,
          },
          {
            key: "direction",
            label: "Direction",
            type: "select",
            options: selectOptions(["INBOUND", "OUTBOUND", "INTERNAL"]),
            required: true,
          },
          { key: "subject", label: "Subject" },
          {
            key: "responseStatus",
            label: "Response status",
            type: "select",
            options: selectOptions([
              "NOT_APPLICABLE",
              "AWAITING_RESPONSE",
              "RESPONDED",
              "NO_RESPONSE",
            ]),
            required: true,
          },
          {
            key: "notes",
            label: "Conversation notes",
            type: "textarea",
            full: true,
            required: true,
          },
          { key: "nextAction", label: "Next action" },
          {
            key: "followUpAt",
            label: "Follow-up date and time",
            type: "datetime-local",
          },
          {
            key: "confidentiality",
            label: "Confidentiality",
            type: "select",
            options: selectOptions(["INTERNAL", "RESTRICTED", "PUBLIC"]),
            required: true,
          },
        ]}
        initialValues={{
          type: "EMAIL_SENT",
          occurredAt: localDateTime(),
          direction: "OUTBOUND",
          responseStatus: "AWAITING_RESPONSE",
          confidentiality: "INTERNAL",
        }}
        onClose={() => {
          setForm("");
          setDetailOpen(true);
        }}
        onSubmit={saveInteraction}
        busy={saving}
        submitLabel="Save interaction"
      />
      <RecordForm
        open={form === "support"}
        title="Record support delivered"
        description="Capture reportable delivery evidence separately from ordinary outreach notes."
        fields={[
          {
            key: "type",
            label: "Support type",
            type: "select",
            options: selectOptions([
              "ADVISORY_SESSION",
              "DIAGNOSTIC",
              "WORKSHOP",
              "MENTORING",
              "REFERRAL",
              "FUNDING_SUPPORT",
              "NETWORKING_SUPPORT",
              "OTHER",
            ]),
            required: true,
          },
          {
            key: "occurredAt",
            label: "Date and time",
            type: "datetime-local",
            required: true,
          },
          {
            key: "contactId",
            label: "Contact",
            type: "select",
            options: contactOptions,
          },
          {
            key: "durationMinutes",
            label: "Duration (minutes)",
            type: "number",
            min: 1,
            max: 1440,
            required: true,
          },
          {
            key: "method",
            label: "Method",
            type: "select",
            options: selectOptions([
              "IN_PERSON",
              "ONLINE",
              "PHONE",
              "EMAIL",
              "OTHER",
            ]),
            required: true,
          },
          {
            key: "need",
            label: "Business need",
            type: "textarea",
            full: true,
            required: true,
          },
          {
            key: "intervention",
            label: "Support provided",
            type: "textarea",
            full: true,
            required: true,
          },
          {
            key: "actions",
            label: "Agreed actions",
            type: "textarea",
            full: true,
          },
          {
            key: "outcome",
            label: "Immediate outcome",
            type: "textarea",
            full: true,
          },
          { key: "evidence", label: "Evidence reference" },
          { key: "indicatorCode", label: "Indicator code" },
          {
            key: "reportable",
            label: "Include in reporting",
            type: "checkbox",
          },
          {
            key: "confidentiality",
            label: "Confidentiality",
            type: "select",
            options: selectOptions(["INTERNAL", "RESTRICTED", "PUBLIC"]),
            required: true,
          },
        ]}
        initialValues={{
          type: "ADVISORY_SESSION",
          occurredAt: localDateTime(),
          durationMinutes: 60,
          method: "ONLINE",
          reportable: true,
          confidentiality: "INTERNAL",
        }}
        onClose={() => {
          setForm("");
          setDetailOpen(true);
        }}
        onSubmit={saveSupport}
        busy={saving}
        submitLabel="Record support"
      />
    </div>
  );
}
