import { useEffect, useRef, useState } from "react";
import { put } from "@vercel/blob/client";
import { useNavigate, useParams } from "react-router-dom";
import {
  ArrowLeft,
  CalendarCheck,
  Camera,
  CheckCircle,
  ClipboardText,
  FileArrowUp,
  FolderOpen,
  MapPin,
  PencilSimple,
  Trash,
  UserPlus,
  UsersThree,
} from "@phosphor-icons/react";
import { api, openPrivateAsset, resources } from "../lib/api.js";
import { formatDate } from "../lib/format.js";
import { RecordForm } from "../components/RecordForm.jsx";
import {
  Button,
  EmptyState,
  InlineError,
  LoadingState,
  PageHeader,
  SectionCard,
  StatusBadge,
  TabList,
} from "../components/ui.jsx";

const emptyAttendance = {
  registrations: 0,
  attended: 0,
  noShows: 0,
  organisationsRepresented: 0,
  breakdowns: {},
  version: 0,
};

const eventTransitions = {
  CONTRACT_REQUIREMENT: ["CONTRACT_REQUIREMENT", "PLANNING"],
  PLANNING: ["PLANNING", "SCHEDULED"],
  SCHEDULED: ["SCHEDULED", "PLANNING", "REGISTRATION_OPEN", "DELIVERED"],
  REGISTRATION_OPEN: ["REGISTRATION_OPEN", "SCHEDULED", "DELIVERED"],
  DELIVERED: ["DELIVERED"],
  EVIDENCE_PENDING: ["EVIDENCE_PENDING"],
  VERIFIED_COMPLETE: ["VERIFIED_COMPLETE"],
};

function lifecycleLabel(value = "") {
  const text = value.replaceAll("_", " ").toLowerCase();
  return text ? `${text[0].toUpperCase()}${text.slice(1)}` : "Unknown";
}

async function uploadEventAsset(file, eventId, purpose) {
  const issued = await api("/assets/upload-token", {
    method: "POST",
    body: {
      purpose,
      ownerType: "event",
      ownerId: eventId,
      fileName: file.name,
      mimeType: file.type,
      size: file.size,
      confidentiality: "RESTRICTED",
    },
  });
  const uploaded = await put(issued.data.pathname, file, {
    access: "private",
    token: issued.data.token,
  });
  const completed = await api("/assets/upload-complete", {
    method: "POST",
    body: { ticketId: issued.data.ticketId, pathname: uploaded.pathname },
  });
  if (completed.data.quarantineStatus !== "CLEAN") {
    throw new Error(
      "The evidence remains quarantined pending malware scanning",
    );
  }
  await api(`/events/${eventId}/assets`, {
    method: "POST",
    body: { assetId: completed.data._id },
  });
  return completed.data;
}

export function EventDetailPage({ currentUser, showToast }) {
  const { id } = useParams();
  const navigate = useNavigate();
  const inputRef = useRef(null);
  const [tab, setTab] = useState("summary");
  const [event, setEvent] = useState(null);
  const [attendance, setAttendance] = useState(emptyAttendance);
  const [assets, setAssets] = useState([]);
  const [participants, setParticipants] = useState([]);
  const [users, setUsers] = useState([]);
  const [projects, setProjects] = useState([]);
  const [uploadPurpose, setUploadPurpose] = useState("EVENT_PHOTO");
  const [editOpen, setEditOpen] = useState(false);
  const [participantOpen, setParticipantOpen] = useState(false);
  const [verificationTarget, setVerificationTarget] = useState(null);
  const [exceptionOpen, setExceptionOpen] = useState(false);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState("");
  const canManage = ["events_manager", "platform_admin"].includes(
    currentUser?.role,
  );
  const canVerify = ["impact_officer", "platform_admin"].includes(
    currentUser?.role,
  );

  const load = async () => {
    try {
      setError(null);
      const [
        eventResult,
        attendanceResult,
        assetResult,
        userResult,
        projectResult,
      ] = await Promise.all([
        resources.get("events", id),
        api(`/events/${id}/attendance-summary`).catch(() => ({ data: null })),
        api(`/events/${id}/assets`).catch(() => ({ data: [] })),
        resources.list("users"),
        resources.list("projects", { limit: 500 }),
      ]);
      setEvent(eventResult.data);
      setAttendance(attendanceResult.data || emptyAttendance);
      setAssets(assetResult.data || []);
      setUsers(userResult.data || []);
      setProjects(projectResult.data || []);
      if (
        eventResult.data.trackingMode === "PERSON_LEVEL" &&
        ["events_manager", "impact_officer", "platform_admin"].includes(
          currentUser?.role,
        )
      ) {
        const people = await api(`/events/${id}/participants`);
        setParticipants(people.data);
      }
    } catch (reason) {
      setError(reason.message);
    }
  };

  useEffect(() => {
    load();
  }, [id, currentUser?._id]);

  const saveAttendance = async (form) => {
    setBusy("attendance");
    try {
      await api(`/events/${id}/attendance-summary`, {
        method: "PUT",
        body: {
          ...Object.fromEntries(
            Object.entries(form).map(([key, value]) => [key, Number(value)]),
          ),
          breakdowns: attendance.breakdowns || {},
          expectedVersion: Number(attendance.version || 0),
        },
      });
      showToast("Aggregate attendance saved");
      await load();
    } catch (reason) {
      showToast(reason.message, "danger");
    } finally {
      setBusy("");
    }
  };

  const upload = async (files) => {
    const file = files?.[0];
    if (!file) return;
    setBusy("upload");
    try {
      await uploadEventAsset(file, id, uploadPurpose);
      showToast("Evidence uploaded and linked to the event");
      await load();
    } catch (reason) {
      showToast(reason.message, "danger");
    } finally {
      setBusy("");
      if (inputRef.current) inputRef.current.value = "";
    }
  };

  const verifyAsset = async (values) => {
    const asset = verificationTarget;
    setBusy(asset._id);
    try {
      await api(`/assets/${asset._id}/actions/verify`, {
        method: "POST",
        body: {
          publicationConsent:
            asset.purpose === "EVENT_PHOTO"
              ? Boolean(values.publicationConsent)
              : false,
          note: values.note,
        },
      });
      setVerificationTarget(null);
      showToast("Evidence verified");
      await load();
    } catch (reason) {
      showToast(reason.message, "danger");
    } finally {
      setBusy("");
    }
  };

  const complete = async (exception = null) => {
    setBusy("complete");
    try {
      await api(`/events/${id}/actions/complete`, {
        method: "POST",
        body: exception ? { exception } : {},
      });
      setExceptionOpen(false);
      showToast("Event completion verified and delivery records reconciled");
      await load();
    } catch (reason) {
      showToast(reason.message, "danger");
    } finally {
      setBusy("");
    }
  };

  const saveEvent = async (values) => {
    setBusy("event");
    try {
      await api(`/events/${id}`, {
        method: "PATCH",
        body: {
          ...values,
          capacity: Number(values.capacity),
          trackingReason: values.trackingReason || undefined,
          expectedVersion: event.version,
        },
      });
      setEditOpen(false);
      showToast("Event controls updated and the linked Gantt reconciled");
      await load();
    } catch (reason) {
      showToast(reason.message, "danger");
    } finally {
      setBusy("");
    }
  };

  const addParticipant = async (values) => {
    setBusy("participant");
    try {
      await api(`/events/${id}/participants`, {
        method: "POST",
        body: values,
      });
      setParticipantOpen(false);
      showToast("Restricted participant record added");
      await load();
    } catch (reason) {
      showToast(reason.message, "danger");
    } finally {
      setBusy("");
    }
  };

  const deleteParticipant = async (participant) => {
    setBusy(participant._id);
    try {
      await api(`/events/${id}/participants/${participant._id}`, {
        method: "DELETE",
      });
      showToast("Restricted participant record removed");
      await load();
    } catch (reason) {
      showToast(reason.message, "danger");
    } finally {
      setBusy("");
    }
  };

  if (error) return <InlineError message={error} onRetry={load} />;
  if (!event) return <LoadingState rows={9} />;

  const evidenceReady = assets.filter(
    (asset) => asset.evidenceStatus === "VERIFIED",
  ).length;
  const requiredEvidence = event.evidenceRequirements?.length || 0;
  const canAttemptCompletion =
    ["DELIVERED", "EVIDENCE_PENDING"].includes(event.status) &&
    (canManage || canVerify);
  const project = projects.find((item) => item._id === event.projectId);
  return (
    <>
      <PageHeader
        eyebrow={
          project ? `Events / ${project.name}` : "Events / Project not assigned"
        }
        title={event.name}
        description={`${event.type || "Contract event"} · ${formatDate(event.startDate)} · ${event.venue || "Venue not confirmed"}`}
        action={
          <div className="action-row">
            {project && (
              <Button
                variant="secondary"
                icon={FolderOpen}
                onClick={() => navigate(`/projects/${project._id}?view=events`)}
              >
                Open project
              </Button>
            )}
            <Button
              variant="secondary"
              icon={ArrowLeft}
              onClick={() => navigate("/events")}
            >
              Events
            </Button>
            <Button
              variant="secondary"
              icon={PencilSimple}
              disabled={!canManage || Boolean(busy)}
              onClick={() => setEditOpen(true)}
            >
              Edit event
            </Button>
            <Button
              icon={CheckCircle}
              disabled={
                !canAttemptCompletion ||
                busy === "complete" ||
                event.status === "VERIFIED_COMPLETE"
              }
              onClick={() =>
                canVerify && evidenceReady < requiredEvidence
                  ? setExceptionOpen(true)
                  : complete()
              }
            >
              {event.status === "VERIFIED_COMPLETE"
                ? "Verified complete"
                : "Complete event"}
            </Button>
          </div>
        }
      >
        <StatusBadge>{lifecycleLabel(event.status)}</StatusBadge>
      </PageHeader>
      <TabList
        value={tab}
        onChange={setTab}
        label="Event record sections"
        items={[
          { value: "summary", label: "Summary" },
          { value: "attendance", label: "Attendance" },
          { value: "evidence", label: "Evidence" },
          { value: "outcomes", label: "Outcomes" },
          { value: "activity", label: "Activity" },
        ]}
      />
      <div className="record-summary">
        <div>
          <small>Registrations</small>
          <strong>{attendance.registrations}</strong>
        </div>
        <div>
          <small>Attended</small>
          <strong>{attendance.attended}</strong>
        </div>
        <div>
          <small>Organisations</small>
          <strong>{attendance.organisationsRepresented}</strong>
        </div>
        <div>
          <small>Verified evidence</small>
          <strong>
            {evidenceReady} / {assets.length}
          </strong>
        </div>
      </div>
      {tab === "summary" && (
        <div className="detail-grid" role="tabpanel">
          <SectionCard
            title="Event control"
            subtitle="Operational ownership and contract connection"
          >
            <div className="activity-list">
              <div className="activity-item">
                <span className="activity-icon activity-icon--teal">
                  <FolderOpen size={18} />
                </span>
                <div>
                  <strong>{project?.name || "Project not assigned"}</strong>
                  <small>
                    {project
                      ? "Parent project for this event"
                      : "Assign a project before completing this event"}
                  </small>
                </div>
              </div>
              <div className="activity-item">
                <span className="activity-icon activity-icon--teal">
                  <CalendarCheck size={18} />
                </span>
                <div>
                  <strong>{formatDate(event.startDate)}</strong>
                  <small>
                    {event.endDate && event.endDate !== event.startDate
                      ? `Ends ${formatDate(event.endDate)}`
                      : "Single-day event"}
                  </small>
                </div>
              </div>
              <div className="activity-item">
                <span className="activity-icon activity-icon--blue">
                  <MapPin size={18} />
                </span>
                <div>
                  <strong>{event.venue || "Venue not confirmed"}</strong>
                  <small>Location required before completion</small>
                </div>
              </div>
              <div className="activity-item">
                <span className="activity-icon activity-icon--purple">
                  <UsersThree size={18} />
                </span>
                <div>
                  <strong>
                    {event.trackingMode === "PERSON_LEVEL"
                      ? "Person-level tracking"
                      : "Aggregate attendance"}
                  </strong>
                  <small>Minimum-data collection mode</small>
                </div>
              </div>
            </div>
          </SectionCard>
          <SectionCard
            title="Completion readiness"
            subtitle="Evidence gates protect funder reporting"
          >
            <dl className="detail-list">
              <div>
                <dt>Project linked</dt>
                <dd>{project ? "Ready" : "Missing"}</dd>
              </div>
              <div>
                <dt>Owner assigned</dt>
                <dd>{event.ownerId ? "Ready" : "Missing"}</dd>
              </div>
              <div>
                <dt>Date confirmed</dt>
                <dd>{event.startDate ? "Ready" : "Missing"}</dd>
              </div>
              <div>
                <dt>Venue confirmed</dt>
                <dd>{event.venue ? "Ready" : "Missing"}</dd>
              </div>
              <div>
                <dt>Attendance recorded</dt>
                <dd>{attendance.version ? "Ready" : "Missing"}</dd>
              </div>
              <div>
                <dt>Evidence verified</dt>
                <dd>{evidenceReady ? "Ready" : "Missing"}</dd>
              </div>
            </dl>
          </SectionCard>
        </div>
      )}
      {tab === "attendance" && (
        <SectionCard
          title="Aggregate attendance"
          subtitle="Person-level data is not required unless the event has an approved tracking reason"
        >
          <form
            className="attendance-form"
            onSubmit={(submitEvent) => {
              submitEvent.preventDefault();
              saveAttendance(
                Object.fromEntries(new FormData(submitEvent.currentTarget)),
              );
            }}
          >
            {[
              ["registrations", "Registrations"],
              ["attended", "Attended"],
              ["noShows", "No-shows"],
              ["organisationsRepresented", "Organisations represented"],
            ].map(([key, label]) => (
              <label key={key}>
                <span>{label}</span>
                <input
                  name={key}
                  type="number"
                  min="0"
                  defaultValue={attendance[key] || 0}
                  disabled={!canManage}
                />
              </label>
            ))}
            <Button disabled={!canManage || busy === "attendance"}>
              {busy === "attendance" ? "Saving…" : "Save attendance"}
            </Button>
          </form>
          {event.trackingMode === "PERSON_LEVEL" && (
            <div className="participant-note">
              <strong>
                {participants.length} identifiable participant records
              </strong>
              <span>
                These records are restricted and never enter donor exports.
              </span>
            </div>
          )}
          {event.trackingMode === "PERSON_LEVEL" && (
            <div className="restricted-participant-list">
              <header>
                <div>
                  <strong>Restricted participant register</strong>
                  <small>
                    Visible only to Events, Impact and Platform Admin roles
                  </small>
                </div>
                {canManage && (
                  <Button
                    size="sm"
                    variant="secondary"
                    icon={UserPlus}
                    onClick={() => setParticipantOpen(true)}
                  >
                    Add participant
                  </Button>
                )}
              </header>
              {participants.length ? (
                participants.map((participant) => (
                  <article key={participant._id}>
                    <div>
                      <strong>{participant.name}</strong>
                      <small>
                        {participant.email || "No email recorded"} ·{" "}
                        {participant.attended ? "Attended" : "Did not attend"}
                      </small>
                    </div>
                    <StatusBadge>
                      {participant.publicationConsent
                        ? "Publication consent"
                        : "Internal only"}
                    </StatusBadge>
                    {canManage && (
                      <Button
                        size="sm"
                        variant="ghost"
                        icon={Trash}
                        disabled={busy === participant._id}
                        onClick={() => deleteParticipant(participant)}
                      >
                        Remove
                      </Button>
                    )}
                  </article>
                ))
              ) : (
                <p>No restricted participant records have been added.</p>
              )}
            </div>
          )}
        </SectionCard>
      )}
      {tab === "evidence" && (
        <SectionCard
          title="Event evidence"
          subtitle="Files remain private; photographs are excluded from reports until separately publication-consented"
          action={
            canManage ? (
              <div className="evidence-upload-control">
                <select
                  value={uploadPurpose}
                  onChange={(changeEvent) =>
                    setUploadPurpose(changeEvent.target.value)
                  }
                >
                  <option value="EVENT_PHOTO">Event photo</option>
                  <option value="EVENT_ATTENDANCE">Attendance file</option>
                  <option value="EVENT_FEEDBACK">Feedback file</option>
                </select>
                <input
                  ref={inputRef}
                  type="file"
                  className="sr-only"
                  accept=".pdf,.docx,.xlsx,.jpg,.jpeg,.png"
                  onChange={(changeEvent) => upload(changeEvent.target.files)}
                />
                <Button
                  icon={FileArrowUp}
                  disabled={busy === "upload"}
                  onClick={() => inputRef.current?.click()}
                >
                  {busy === "upload" ? "Uploading…" : "Add evidence"}
                </Button>
              </div>
            ) : null
          }
        >
          {assets.length ? (
            <div className="evidence-file-grid">
              {assets.map((asset) => (
                <article key={asset._id}>
                  <span className="evidence-file-icon">
                    {asset.purpose === "EVENT_PHOTO" ? (
                      <Camera size={22} />
                    ) : (
                      <ClipboardText size={22} />
                    )}
                  </span>
                  <div>
                    <strong>{asset.name}</strong>
                    <small>
                      {asset.purpose.replaceAll("_", " ")} ·{" "}
                      {asset.publicationConsent
                        ? "Publication consented"
                        : "Internal only"}
                    </small>
                  </div>
                  <StatusBadge>{asset.evidenceStatus}</StatusBadge>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => openPrivateAsset(asset._id)}
                  >
                    View
                  </Button>
                  {canVerify && asset.evidenceStatus !== "VERIFIED" && (
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={busy === asset._id}
                      onClick={() => setVerificationTarget(asset)}
                    >
                      Verify
                    </Button>
                  )}
                </article>
              ))}
            </div>
          ) : (
            <EmptyState
              title="No evidence linked"
              description="Add the attendance register, approved event photographs or feedback evidence required by the contract."
            />
          )}
        </SectionCard>
      )}
      {tab === "outcomes" && (
        <SectionCard
          title="Event outcomes"
          subtitle="Delivery totals flow to the workbook and report snapshot from verified records"
        >
          <dl className="detail-list outcomes-list">
            <div>
              <dt>Attendance rate</dt>
              <dd>
                {attendance.registrations
                  ? `${Math.round((attendance.attended / attendance.registrations) * 100)}%`
                  : "Not available"}
              </dd>
            </div>
            <div>
              <dt>Organisations reached</dt>
              <dd>{attendance.organisationsRepresented}</dd>
            </div>
            <div>
              <dt>Evidence readiness</dt>
              <dd>
                {assets.length
                  ? `${Math.round((evidenceReady / assets.length) * 100)}%`
                  : "0%"}
              </dd>
            </div>
            <div>
              <dt>Reporting status</dt>
              <dd>
                {event.status === "VERIFIED_COMPLETE"
                  ? "Included in future snapshots"
                  : "Not yet verified"}
              </dd>
            </div>
          </dl>
        </SectionCard>
      )}
      {tab === "activity" && (
        <SectionCard
          title="Activity and provenance"
          subtitle="Named actions and linked-record effects"
        >
          <div className="activity-list">
            <div className="activity-item">
              <span className="activity-icon activity-icon--teal">
                <CheckCircle size={18} />
              </span>
              <div>
                <strong>Event record created</strong>
                <small>
                  {formatDate(event.createdAt)} ·{" "}
                  {event.createdBy || event.ownerId}
                </small>
              </div>
            </div>
            {attendance.updatedAt && (
              <div className="activity-item">
                <span className="activity-icon activity-icon--blue">
                  <UsersThree size={18} />
                </span>
                <div>
                  <strong>Attendance updated</strong>
                  <small>
                    {formatDate(attendance.updatedAt)} · version{" "}
                    {attendance.version}
                  </small>
                </div>
              </div>
            )}
            {event.completedAt && (
              <div className="activity-item">
                <span className="activity-icon activity-icon--purple">
                  <CalendarCheck size={18} />
                </span>
                <div>
                  <strong>Completion evaluated</strong>
                  <small>
                    {formatDate(event.completedAt)} · Gantt and commitment
                    reconciled
                  </small>
                </div>
              </div>
            )}
          </div>
        </SectionCard>
      )}
      <RecordForm
        open={editOpen}
        title="Edit event controls"
        description="Lifecycle, dates and tracking mode remain connected to the project plan and evidence controls."
        fields={[
          ...(!event.projectId
            ? [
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
              ]
            : []),
          { key: "name", label: "Event name", required: true, full: true },
          {
            key: "ownerId",
            label: "Event owner",
            type: "select",
            options: users.map((user) => ({
              value: user._id,
              label: user.name,
            })),
            required: true,
          },
          {
            key: "status",
            label: "Lifecycle status",
            type: "select",
            options: eventTransitions[event.status] || [event.status],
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
              value && new Date(value) < new Date(values.startDate)
                ? "End date cannot be before start date"
                : null,
          },
          { key: "venue", label: "Venue or online location", required: true },
          {
            key: "capacity",
            label: "Capacity",
            type: "number",
            min: 0,
            required: true,
          },
          {
            key: "trackingMode",
            label: "Attendance tracking",
            type: "select",
            options: [
              { value: "AGGREGATE", label: "Aggregate totals" },
              { value: "PERSON_LEVEL", label: "Restricted person-level" },
            ],
            required: true,
          },
          {
            key: "trackingReason",
            label: "Person-level tracking reason",
            type: "textarea",
            full: true,
            help: "Required when person-level tracking is enabled for the first time.",
            validate: (value, values) =>
              values.trackingMode === "PERSON_LEVEL" &&
              event.trackingMode !== "PERSON_LEVEL" &&
              String(value || "").trim().length < 12
                ? "Record an approved reason of at least 12 characters"
                : null,
          },
        ]}
        initialValues={{
          projectId: event.projectId || "",
          name: event.name,
          ownerId: event.ownerId,
          status: event.status,
          startDate: String(event.startDate || "").slice(0, 10),
          endDate: String(event.endDate || event.startDate || "").slice(0, 10),
          venue: event.venue || "",
          capacity: event.capacity || 0,
          trackingMode: event.trackingMode || "AGGREGATE",
          trackingReason: event.trackingReason || "",
        }}
        onClose={() => setEditOpen(false)}
        onSubmit={saveEvent}
        busy={busy === "event"}
        submitLabel="Save event controls"
      />
      <RecordForm
        open={participantOpen}
        title="Add restricted participant"
        description="Collect only the minimum data required by the approved person-level tracking reason."
        fields={[
          { key: "name", label: "Participant name", required: true },
          { key: "email", label: "Email", type: "email" },
          {
            key: "lawfulBasis",
            label: "Lawful basis or consent record",
            required: true,
            full: true,
          },
          { key: "attended", label: "Confirmed attendance", type: "checkbox" },
          {
            key: "publicationConsent",
            label: "Publication consent recorded",
            type: "checkbox",
          },
        ]}
        initialValues={{ attended: true, publicationConsent: false }}
        onClose={() => setParticipantOpen(false)}
        onSubmit={addParticipant}
        busy={busy === "participant"}
        submitLabel="Add restricted record"
      />
      <RecordForm
        open={Boolean(verificationTarget)}
        title="Verify event evidence"
        description="Confirm the file matches the event record. Photographs remain internal unless publication consent is explicitly recorded."
        fields={[
          {
            key: "note",
            label: "Verification note",
            type: "textarea",
            required: true,
            full: true,
          },
          ...(verificationTarget?.purpose === "EVENT_PHOTO"
            ? [
                {
                  key: "publicationConsent",
                  label: "Publication consent verified",
                  type: "checkbox",
                },
              ]
            : []),
        ]}
        initialValues={{ publicationConsent: false, note: "" }}
        onClose={() => setVerificationTarget(null)}
        onSubmit={verifyAsset}
        busy={Boolean(verificationTarget && busy === verificationTarget._id)}
        submitLabel="Verify evidence"
      />
      <RecordForm
        open={exceptionOpen}
        title="Record an evidence exception"
        description="Impact review can document missing evidence, but cannot override missing ownership, date, venue or attendance controls."
        fields={[
          {
            key: "exception",
            label: "Evidence exception and rationale",
            type: "textarea",
            required: true,
            full: true,
            validate: (value) =>
              String(value || "").trim().length < 12
                ? "Explain the exception in at least 12 characters"
                : null,
          },
        ]}
        initialValues={{ exception: "" }}
        onClose={() => setExceptionOpen(false)}
        onSubmit={(values) => complete(values.exception)}
        busy={busy === "complete"}
        submitLabel="Record exception"
      />
    </>
  );
}
