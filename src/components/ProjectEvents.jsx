import { useEffect, useState } from "react";
import { CalendarPlus, Flag } from "@phosphor-icons/react";
import { useNavigate } from "react-router-dom";
import { api, resources } from "../lib/api.js";
import { formatDate } from "../lib/format.js";
import { DataTable } from "./DataTable.jsx";
import { RecordForm } from "./RecordForm.jsx";
import {
  Button,
  EmptyState,
  InlineError,
  LoadingState,
  ProgressBar,
  SectionCard,
  StatusBadge,
} from "./ui.jsx";

export function ProjectEvents({ project, users, canManage, showToast }) {
  const navigate = useNavigate();
  const [commitments, setCommitments] = useState(null);
  const [events, setEvents] = useState([]);
  const [selected, setSelected] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const load = async () => {
    try {
      const [commitmentResult, eventResult] = await Promise.all([
        api(`/projects/${project._id}/event-commitments`),
        resources.list("events", { projectId: project._id }),
      ]);
      setCommitments(commitmentResult.data);
      setEvents(eventResult.data);
      setError(null);
    } catch (reason) {
      setError(reason.message);
    }
  };

  useEffect(() => {
    load();
  }, [project._id]);

  const schedule = async (values) => {
    setBusy(true);
    try {
      await api(
        `/projects/${project._id}/event-commitments/${selected._id}/events`,
        {
          method: "POST",
          body: {
            ...values,
            capacity: Number(values.capacity),
            endDate: values.endDate || values.startDate,
          },
        },
      );
      setSelected(null);
      showToast("Event scheduled and linked to the project Gantt");
      await load();
    } catch (reason) {
      showToast(reason.message, "danger");
    } finally {
      setBusy(false);
    }
  };

  if (error) return <InlineError message={error} onRetry={load} />;
  if (!commitments) return <LoadingState rows={7} />;
  return (
    <div className="project-events" role="tabpanel">
      <SectionCard
        title="Contract event commitments"
        subtitle="Targets remain separate from dated events so the schedule never fabricates delivery dates"
      >
        {commitments.length ? (
          <div className="event-commitment-grid">
            {commitments.map((commitment) => {
              const remaining = Math.max(
                0,
                Number(commitment.targetCount || 0) -
                  Number(commitment.deliveredCount || 0) -
                  Number(commitment.cancelledCount || 0),
              );
              return (
                <article key={commitment._id}>
                  <header>
                    <span className="event-commitment-icon">
                      <Flag size={20} />
                    </span>
                    <div>
                      <strong>{commitment.name}</strong>
                      <small>
                        {commitment.evidenceRequirements?.length || 0} evidence
                        requirement(s)
                      </small>
                    </div>
                    <StatusBadge>{commitment.status}</StatusBadge>
                  </header>
                  <ProgressBar
                    value={
                      commitment.targetCount
                        ? Math.round(
                            (commitment.deliveredCount /
                              commitment.targetCount) *
                              100,
                          )
                        : 0
                    }
                  />
                  <dl>
                    <div>
                      <dt>Target</dt>
                      <dd>{commitment.targetCount}</dd>
                    </div>
                    <div>
                      <dt>Scheduled</dt>
                      <dd>{commitment.scheduledCount}</dd>
                    </div>
                    <div>
                      <dt>Delivered</dt>
                      <dd>{commitment.deliveredCount}</dd>
                    </div>
                    <div>
                      <dt>Remaining</dt>
                      <dd>{remaining}</dd>
                    </div>
                  </dl>
                  <Button
                    size="sm"
                    variant="secondary"
                    icon={CalendarPlus}
                    disabled={
                      !canManage ||
                      commitment.scheduledCount >= commitment.targetCount
                    }
                    onClick={() => setSelected(commitment)}
                  >
                    Schedule event
                  </Button>
                </article>
              );
            })}
          </div>
        ) : (
          <EmptyState
            title="No contract event commitment"
            description="This project has no approved event-delivery obligation. Events can still be managed from the Events module."
          />
        )}
      </SectionCard>
      <SectionCard
        title="Scheduled project events"
        subtitle="Each dated event owns its date and projects a milestone into the Gantt"
        action={
          canManage ? (
            <Button
              size="sm"
              icon={CalendarPlus}
              onClick={() =>
                navigate(`/events?create=1&projectId=${project._id}`)
              }
            >
              Create project event
            </Button>
          ) : null
        }
      >
        {events.length ? (
          <DataTable
            rows={events}
            onRowClick={(event) => navigate(`/events/${event._id}`)}
            columns={[
              { key: "name", label: "Event" },
              {
                key: "startDate",
                label: "Date",
                render: (value) => formatDate(value),
              },
              { key: "venue", label: "Venue" },
              {
                key: "status",
                label: "Status",
                render: (value) => (
                  <StatusBadge>{value?.replaceAll("_", " ")}</StatusBadge>
                ),
              },
              { key: "capacity", label: "Capacity" },
            ]}
          />
        ) : (
          <EmptyState
            title="No dated events yet"
            description="Create an event for this project when its delivery date and venue are genuinely agreed."
          />
        )}
      </SectionCard>
      <RecordForm
        open={Boolean(selected)}
        title="Schedule a contract event"
        description={`${selected?.name || "Event commitment"} · the date will also appear as a controlled Gantt milestone.`}
        fields={[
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
        ]}
        initialValues={{
          name: selected?.name || "",
          ownerId: project.managerId,
          startDate: "",
          endDate: "",
          capacity: selected?.participantTarget || 0,
        }}
        onClose={() => setSelected(null)}
        onSubmit={schedule}
        busy={busy}
        submitLabel="Schedule and add to Gantt"
      />
    </div>
  );
}
