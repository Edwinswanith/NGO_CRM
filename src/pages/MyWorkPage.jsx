import { useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { CheckCircle, Clock, Plus } from "@phosphor-icons/react";
import { resources } from "../lib/api.js";
import { useResource } from "../lib/hooks.js";
import { DataTable } from "../components/DataTable.jsx";
import { RecordForm } from "../components/RecordForm.jsx";
import {
  Button,
  InlineError,
  LoadingState,
  PageHeader,
  SectionCard,
  StatusBadge,
} from "../components/ui.jsx";
import { formatDate } from "../lib/format.js";

const columns = ["Due now", "In progress", "Waiting", "Upcoming", "Completed"];

export function MyWorkPage({ currentUser, showToast }) {
  const [searchParams] = useSearchParams();
  const connectedProjectId = searchParams.get("projectId");
  const { data, loading, error, reload, setData } = useResource("tasks", {
    ownerId: currentUser?._id,
  });
  const [busy, setBusy] = useState(null);
  const [draggedTaskId, setDraggedTaskId] = useState(null);
  const [dropTarget, setDropTarget] = useState(null);
  const [announcement, setAnnouncement] = useState("");
  const [view, setView] = useState("board");
  const [createOpen, setCreateOpen] = useState(searchParams.has("create"));
  const [saving, setSaving] = useState(false);
  const grouped = useMemo(
    () =>
      Object.fromEntries(
        columns.map((column) => [
          column,
          data.filter((item) => item.status === column),
        ]),
      ),
    [data],
  );
  const ordered = useMemo(
    () =>
      [...data].sort(
        (left, right) =>
          new Date(left.dueDate || "2999-12-31") -
          new Date(right.dueDate || "2999-12-31"),
      ),
    [data],
  );
  const moveTask = async (task, status) => {
    if (!task || task.status === status || busy === task._id) return;
    const previous = task;
    setBusy(task._id);
    setData((current) =>
      current.map((item) =>
        item._id === task._id ? { ...item, status } : item,
      ),
    );
    setAnnouncement(`${task.title} moved to ${status}`);
    try {
      const result = await resources.action("tasks", task._id, "move", {
        status,
      });
      setData((current) =>
        current.map((item) => (item._id === task._id ? result.data : item)),
      );
      showToast(
        status === "Completed"
          ? `${task.title} completed`
          : `${task.title} moved to ${status}`,
      );
    } catch (reason) {
      setData((current) =>
        current.map((item) => (item._id === task._id ? previous : item)),
      );
      setAnnouncement(
        `${task.title} could not be moved and remains in ${previous.status}`,
      );
      showToast(reason.message, "danger");
    } finally {
      setBusy(null);
    }
  };
  const complete = (task) => moveTask(task, "Completed");
  const dropTask = (event, status) => {
    event.preventDefault();
    const taskId =
      event.dataTransfer?.getData("text/plain") || draggedTaskId || "";
    const task = data.find((item) => item._id === taskId);
    setDraggedTaskId(null);
    setDropTarget(null);
    if (task) void moveTask(task, status);
  };
  const create = async (payload) => {
    setSaving(true);
    try {
      await resources.create("tasks", {
        ...payload,
        ownerId: currentUser._id,
        ...(connectedProjectId ? { projectId: connectedProjectId } : {}),
      });
      setCreateOpen(false);
      showToast("Task added to My work");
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
        eyebrow="My work"
        title="My work"
        description="Tasks, approvals and evidence reviews assigned to you."
        action={
          <Button
            icon={Plus}
            onClick={() => setCreateOpen(true)}
            disabled={!currentUser}
          >
            Add task
          </Button>
        }
      />
      <div className="view-switch" role="tablist" aria-label="My work views">
        {[
          ["board", "Board"],
          ["list", "List"],
          ["calendar", "Calendar"],
        ].map(([value, label]) => (
          <button
            key={value}
            type="button"
            role="tab"
            aria-selected={view === value}
            className={view === value ? "view-switch__active" : ""}
            onClick={() => setView(value)}
          >
            {label}
          </button>
        ))}
      </div>
      {error && <InlineError message={error} onRetry={reload} />}
      {loading ? (
        <LoadingState rows={7} />
      ) : view === "board" ? (
        <div
          className="work-board"
          role="tabpanel"
          aria-label="Task board"
          aria-describedby="task-board-instructions"
        >
          <p id="task-board-instructions" className="sr-only">
            Drag a task card into another column, or use its Move to selector.
          </p>
          <span className="sr-only" aria-live="polite">
            {announcement}
          </span>
          {columns.map((column) => (
            <section
              key={column}
              role="region"
              aria-label={`${column} task column`}
              className={`work-column${dropTarget === column ? " work-column--drop-target" : ""}`}
              onDragEnter={(event) => {
                event.preventDefault();
                setDropTarget(column);
              }}
              onDragOver={(event) => {
                event.preventDefault();
                if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
                setDropTarget(column);
              }}
              onDragLeave={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget))
                  setDropTarget((current) =>
                    current === column ? null : current,
                  );
              }}
              onDrop={(event) => dropTask(event, column)}
            >
              <header>
                <span>{column}</span>
                <b>{grouped[column]?.length || 0}</b>
              </header>
              <div className="work-column__tasks">
                {(grouped[column] || []).map((task) => (
                  <article
                    key={task._id}
                    className={`task-card${draggedTaskId === task._id ? " task-card--dragging" : ""}`}
                    role="article"
                    aria-label={`${task.title}, ${task.status}`}
                    draggable={busy !== task._id}
                    onDragStart={(event) => {
                      event.dataTransfer.effectAllowed = "move";
                      event.dataTransfer.setData("text/plain", task._id);
                      setDraggedTaskId(task._id);
                      setAnnouncement(
                        `${task.title} picked up from ${task.status}`,
                      );
                    }}
                    onDragEnd={() => {
                      setDraggedTaskId(null);
                      setDropTarget(null);
                    }}
                  >
                    <div className="task-card__top">
                      <StatusBadge>{task.type}</StatusBadge>
                      <StatusBadge>{task.priority}</StatusBadge>
                    </div>
                    <h3>{task.title}</h3>
                    <p>{task.description}</p>
                    <footer>
                      <span>
                        <Clock size={15} />
                        {formatDate(task.dueDate, { year: false })}
                      </span>
                      <div className="task-card__actions">
                        <select
                          className="task-status-select"
                          aria-label={`Move ${task.title} to`}
                          value={task.status}
                          disabled={busy === task._id}
                          onChange={(event) =>
                            moveTask(task, event.target.value)
                          }
                        >
                          {columns.map((status) => (
                            <option key={status} value={status}>
                              {status}
                            </option>
                          ))}
                        </select>
                        {task.status !== "Completed" && (
                          <button
                            type="button"
                            disabled={busy === task._id}
                            onClick={() => complete(task)}
                          >
                            <CheckCircle size={18} />
                            <span className="sr-only">
                              Complete {task.title}
                            </span>
                          </button>
                        )}
                      </div>
                    </footer>
                  </article>
                ))}
              </div>
            </section>
          ))}
        </div>
      ) : view === "list" ? (
        <SectionCard
          title="Task list"
          subtitle="The same work queue, ordered by due date"
          className="view-panel"
        >
          <DataTable
            rows={ordered}
            columns={[
              {
                key: "title",
                label: "Task",
                render: (value, row) => (
                  <div className="primary-cell">
                    <strong>{value}</strong>
                    <small>{row.description}</small>
                  </div>
                ),
              },
              { key: "type", label: "Type" },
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
            rowActions={(row) => (
              <Button
                size="sm"
                variant="secondary"
                disabled={row.status === "Completed" || busy === row._id}
                onClick={() => complete(row)}
              >
                {row.status === "Completed" ? "Completed" : "Complete"}
              </Button>
            )}
          />
        </SectionCard>
      ) : (
        <SectionCard
          title="Upcoming schedule"
          subtitle="Tasks arranged chronologically for planning"
          className="view-panel"
        >
          <div
            className="calendar-agenda"
            role="tabpanel"
            aria-label="Task calendar"
          >
            {ordered.map((task) => (
              <article key={task._id} className="calendar-agenda__item">
                <time dateTime={String(task.dueDate)}>
                  <strong>{formatDate(task.dueDate, { year: false })}</strong>
                  <small>{task.status}</small>
                </time>
                <div>
                  <strong>{task.title}</strong>
                  <small>
                    {task.type} · {task.description}
                  </small>
                </div>
                <StatusBadge>{task.priority}</StatusBadge>
              </article>
            ))}
          </div>
        </SectionCard>
      )}
      <RecordForm
        open={createOpen}
        title="Add task"
        description="Assign a clear next action to your current work queue."
        fields={[
          { key: "title", label: "Task title", required: true },
          {
            key: "type",
            label: "Type",
            type: "select",
            options: [
              "Project",
              "Intervention",
              "Evidence review",
              "Report",
              "Membership",
              "Event",
              "Campaign",
              "Data quality",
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
          {
            key: "description",
            label: "Description",
            type: "textarea",
            full: true,
          },
        ]}
        initialValues={{ status: "Upcoming", priority: "Medium" }}
        onClose={() => setCreateOpen(false)}
        onSubmit={create}
        busy={saving}
        submitLabel="Add task"
      />
    </>
  );
}
