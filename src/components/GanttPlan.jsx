import { useEffect, useMemo, useState } from "react";
import {
  CaretLeft,
  CaretRight,
  CalendarDots,
  Diamond,
  FileText,
  Flag,
  FolderSimple,
  GitBranch,
  Plus,
} from "@phosphor-icons/react";
import { RecordForm } from "./RecordForm.jsx";
import { Button, EmptyState, StatusBadge } from "./ui.jsx";
import { formatDate } from "../lib/format.js";
import {
  DEMO_TODAY,
  addDays,
  buildTimelineTicks,
  daysBetween,
  getPlanStats,
  getTimelineWindow,
  isoDate,
  planItemTone,
  positionPlanItem,
} from "../lib/gantt.js";

const planViews = [
  { value: "timeline", label: "Timeline" },
  { value: "workstreams", label: "Workstreams" },
  { value: "milestones", label: "Milestones" },
];

const kindIcons = {
  Workstream: FolderSimple,
  Deliverable: Flag,
  Milestone: Diamond,
};

function planItemInitialValues(item, project) {
  return {
    name: item?.name || "",
    kind: item?.kind || "Deliverable",
    workstream:
      item?.workstream || project.workstreams?.[0]?.name || "Delivery",
    ownerId: item?.ownerId || project.managerId,
    startDate: isoDate(item?.startDate || DEMO_TODAY),
    endDate: isoDate(item?.endDate || item?.startDate || DEMO_TODAY),
    status: item?.status || "Planned",
    progress: item?.progress ?? 0,
    dependencyIds: item?.dependencyIds || [],
  };
}

export function GanttPlan({
  project,
  users,
  canEdit,
  canReport,
  busy,
  addRequest,
  onSave,
  onPreviewReschedule,
  onCreateReport,
}) {
  const [view, setView] = useState("timeline");
  const [zoom, setZoom] = useState("month");
  const [windowAnchor, setWindowAnchor] = useState(null);
  const [ownerFilter, setOwnerFilter] = useState("all");
  const [editingItem, setEditingItem] = useState(null);
  const [formOpen, setFormOpen] = useState(false);
  const items = project.planItems || [];
  const baseWindow = getTimelineWindow(project);
  const windowDays = zoom === "quarter" ? 90 : 35;
  const window = {
    start: windowAnchor || baseWindow.start,
    end: addDays(windowAnchor || baseWindow.start, windowDays),
  };
  const ticks = buildTimelineTicks(window.start, window.end);
  const stats = getPlanStats(items);
  const itemById = Object.fromEntries(items.map((item) => [item.id, item]));
  const userById = Object.fromEntries(users.map((user) => [user._id, user]));
  const todayPosition = positionPlanItem(
    {
      startDate: DEMO_TODAY,
      endDate: DEMO_TODAY,
      kind: "Milestone",
    },
    window.start,
    window.end,
  ).left;
  const rows = useMemo(
    () =>
      items.filter((item) => {
        if (view === "workstreams" && item.kind !== "Workstream") return false;
        if (view === "milestones" && item.kind !== "Milestone") return false;
        if (ownerFilter !== "all" && item.ownerId !== ownerFilter) return false;
        return !(
          daysBetween(item.endDate || item.startDate, window.start) > 0 ||
          daysBetween(window.end, item.startDate) > 0
        );
      }),
    [items, ownerFilter, view, window.end, window.start],
  );
  const baselineById = new Map(
    (project.planBaseline?.items || []).map((item) => [item._id, item]),
  );
  const varianceById = new Map(
    items.map((item) => [
      item.id,
      baselineById.has(item.id)
        ? daysBetween(baselineById.get(item.id).endDate, item.endDate)
        : 0,
    ]),
  );
  const largestDelay = Math.max(0, ...varianceById.values());
  const workstreamOptions = [
    ...new Set([
      ...(project.workstreams || []).map((item) => item.name),
      ...items.map((item) => item.workstream),
      "Delivery",
    ]),
  ].filter(Boolean);

  const openForm = (item = null, kind = null) => {
    setEditingItem(
      item ||
        (kind ? { kind, startDate: DEMO_TODAY, endDate: DEMO_TODAY } : null),
    );
    setFormOpen(true);
  };

  useEffect(() => {
    if (addRequest) openForm();
  }, [addRequest]);

  useEffect(() => {
    setWindowAnchor(null);
  }, [project._id]);

  const save = async (values) => {
    const payload = {
      ...(editingItem?.id ? { id: editingItem.id } : {}),
      name: values.name,
      kind: values.kind,
      workstream: values.workstream,
      ownerId: values.ownerId,
      startDate: values.startDate,
      endDate: values.kind === "Milestone" ? values.startDate : values.endDate,
      status: values.status,
      progress: Number(values.progress),
      dependencyIds: values.dependencyIds || [],
      reportable: true,
      weight: editingItem?.weight || 1,
      obligationId: editingItem?.obligationId || null,
      linkedRecordType: editingItem?.linkedRecordType || null,
      linkedRecordId: editingItem?.linkedRecordId || null,
      dateBasis: editingItem?.dateBasis || "USER_SET",
      ...(editingItem?.id
        ? { expectedVersion: Number(editingItem.version || 0) }
        : {}),
    };
    const moved =
      editingItem?.id &&
      (isoDate(editingItem.startDate) !== isoDate(payload.startDate) ||
        isoDate(editingItem.endDate) !== isoDate(payload.endDate));
    if (moved && onPreviewReschedule) await onPreviewReschedule(payload);
    else await onSave(payload);
    setFormOpen(false);
    setEditingItem(null);
  };

  return (
    <div className="gantt-workspace" role="tabpanel">
      <section className="gantt-toolbar" aria-label="Project plan controls">
        <div
          className="gantt-view-switcher"
          role="group"
          aria-label="Plan view"
        >
          {planViews.map((option) => (
            <button
              key={option.value}
              type="button"
              className={view === option.value ? "is-active" : ""}
              aria-pressed={view === option.value}
              onClick={() => setView(option.value)}
            >
              {option.label}
            </button>
          ))}
        </div>
        <label className="gantt-owner-filter">
          <span>Owner</span>
          <select
            value={ownerFilter}
            onChange={(event) => setOwnerFilter(event.target.value)}
          >
            <option value="all">All owners</option>
            {users.map((user) => (
              <option key={user._id} value={user._id}>
                {user.name}
              </option>
            ))}
          </select>
        </label>
        <div
          className="gantt-zoom-switcher"
          role="group"
          aria-label="Timeline zoom"
        >
          <button
            type="button"
            className={zoom === "month" ? "is-active" : ""}
            aria-pressed={zoom === "month"}
            onClick={() => setZoom("month")}
          >
            Monthly
          </button>
          <button
            type="button"
            className={zoom === "quarter" ? "is-active" : ""}
            aria-pressed={zoom === "quarter"}
            onClick={() => setZoom("quarter")}
          >
            Quarterly
          </button>
        </div>
        <div className="gantt-toolbar__dates gantt-period-navigation">
          <button
            type="button"
            aria-label={`Show previous ${zoom}`}
            onClick={() => setWindowAnchor(addDays(window.start, -windowDays))}
          >
            <CaretLeft size={15} />
          </button>
          <CalendarDots size={17} />
          <span>
            {formatDate(window.start, { year: false })} –{" "}
            {formatDate(window.end)}
          </span>
          <button
            type="button"
            aria-label={`Show next ${zoom}`}
            onClick={() => setWindowAnchor(addDays(window.start, windowDays))}
          >
            <CaretRight size={15} />
          </button>
          <button
            type="button"
            className="gantt-period-navigation__today"
            onClick={() => setWindowAnchor(DEMO_TODAY)}
          >
            Today
          </button>
        </div>
        <Button
          icon={Plus}
          onClick={() => openForm(null, "Milestone")}
          disabled={!canEdit || busy}
        >
          Add milestone
        </Button>
      </section>

      <section className="gantt-card">
        <header>
          <div>
            <h2>Delivery plan</h2>
            <p>Drag-free review view · schedule changes require confirmation</p>
          </div>
          <div className="gantt-card__actions">
            <StatusBadge tone={stats.attention ? "warning" : "positive"}>
              {stats.attention
                ? `${stats.attention} schedule item${stats.attention === 1 ? "" : "s"} need attention`
                : "Schedule healthy"}
            </StatusBadge>
            <button
              className="link-button"
              type="button"
              onClick={onCreateReport}
              disabled={!canReport}
              title={
                canReport
                  ? "Start a source-backed project report"
                  : "Your role can view the plan but cannot create reports."
              }
            >
              Use plan in report →
            </button>
          </div>
        </header>

        {rows.length ? (
          <div
            className="gantt-scroll"
            tabIndex="0"
            aria-label="Scrollable project Gantt chart"
          >
            <div className="gantt-chart">
              <div className="gantt-heading gantt-heading--label">
                Workstream / deliverable
              </div>
              <div className="gantt-heading gantt-heading--timeline">
                {ticks.map((tick) => (
                  <span
                    key={tick.value}
                    style={{
                      left: `${tick.left}%`,
                      ...(tick.left === 100
                        ? { transform: "translateX(-100%)" }
                        : {}),
                    }}
                  >
                    {tick.label}
                  </span>
                ))}
                {todayPosition >= 0 && todayPosition <= 100 && (
                  <span
                    className="gantt-today-label"
                    style={{ left: `${todayPosition}%` }}
                  >
                    Today
                  </span>
                )}
              </div>
              {rows.map((item) => {
                const position = positionPlanItem(
                  item,
                  window.start,
                  window.end,
                );
                const Icon = kindIcons[item.kind] || FolderSimple;
                const dependencyNames = (item.dependencyIds || [])
                  .map((dependencyId) => itemById[dependencyId]?.name)
                  .filter(Boolean);
                return (
                  <div
                    className={`gantt-row ${project.criticalPathIds?.includes(item.id) ? "gantt-row--critical" : ""}`}
                    key={item.id}
                  >
                    <div className="gantt-row__label">
                      <Icon size={17} />
                      <div>
                        <strong>{item.name}</strong>
                        <small>
                          {item.kind} ·{" "}
                          {userById[item.ownerId]?.name || item.ownerId}
                          {project.criticalPathIds?.includes(item.id)
                            ? " · Critical path"
                            : ""}
                        </small>
                        {dependencyNames.length > 0 && (
                          <small className="gantt-dependency-label">
                            <GitBranch size={12} /> Depends on{" "}
                            {dependencyNames.join(", ")}
                          </small>
                        )}
                        {varianceById.get(item.id) !== 0 && (
                          <small className="gantt-variance-label">
                            {varianceById.get(item.id) > 0 ? "+" : ""}
                            {varianceById.get(item.id)} days vs baseline
                          </small>
                        )}
                      </div>
                    </div>
                    <div className="gantt-row__timeline">
                      {ticks.map((tick) => (
                        <span
                          className="gantt-gridline"
                          key={tick.value}
                          style={{ left: `${tick.left}%` }}
                          aria-hidden="true"
                        />
                      ))}
                      {todayPosition >= 0 && todayPosition <= 100 && (
                        <span
                          className="gantt-today-line"
                          style={{ left: `${todayPosition}%` }}
                          aria-hidden="true"
                        />
                      )}
                      <button
                        type="button"
                        className={`gantt-bar gantt-bar--${planItemTone(item)}${position.milestone ? " gantt-bar--milestone" : ""}${position.clippedStart ? " gantt-bar--clipped-start" : ""}`}
                        style={{
                          left: `${position.left}%`,
                          ...(position.milestone
                            ? {}
                            : { width: `${position.width}%` }),
                        }}
                        onClick={() => canEdit && openForm(item)}
                        aria-disabled={!canEdit}
                        title={
                          canEdit
                            ? `Edit ${item.name}`
                            : `View only: ${item.name}`
                        }
                        aria-label={`${item.name}, ${item.status}, ${item.progress}% complete`}
                      >
                        {position.milestone ? (
                          <>
                            <span>{item.status}</span>
                            <Diamond size={17} weight="fill" />
                          </>
                        ) : (
                          <span>
                            {item.status === "In progress" ||
                            (item.kind === "Workstream" &&
                              item.status !== "Blocked")
                              ? `${item.progress}% complete`
                              : item.status}
                          </span>
                        )}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ) : (
          <EmptyState
            title="No plan items in this view"
            description="Adjust the owner filter or add the first schedule item."
            action={
              <Button
                icon={Plus}
                onClick={() => openForm()}
                disabled={!canEdit}
              >
                Add plan item
              </Button>
            }
          />
        )}

        <footer className="gantt-summary">
          <div>
            <strong>{items.length}</strong>
            <span>Schedule items</span>
          </div>
          <div>
            <strong>{stats.milestones}</strong>
            <span>Milestones</span>
          </div>
          <div>
            <strong>{stats.dependencies}</strong>
            <span>Dependencies</span>
          </div>
          <div>
            <strong>{stats.completed}</strong>
            <span>Completed</span>
          </div>
          <div className="gantt-summary__baseline">
            <GitBranch size={16} />
            <span>
              {project.planBaseline
                ? `Baseline v${project.planBaseline.version} · ${formatDate(project.planBaseline.createdAt)}${largestDelay ? ` · largest delay +${largestDelay} days` : " · no schedule delay"}`
                : "No baseline recorded"}
            </span>
          </div>
        </footer>
      </section>

      <RecordForm
        open={formOpen}
        title={editingItem?.id ? "Update schedule item" : "Add schedule item"}
        description="Confirm dates, accountability and dependencies before the plan changes."
        fields={[
          { key: "name", label: "Item name", required: true, full: true },
          {
            key: "kind",
            label: "Item type",
            type: "select",
            options: ["Workstream", "Deliverable", "Milestone"],
            required: true,
          },
          {
            key: "workstream",
            label: "Workstream",
            type: "select",
            options: workstreamOptions,
            required: true,
          },
          {
            key: "ownerId",
            label: "Accountable owner",
            type: "select",
            options: users.map((user) => ({
              value: user._id,
              label: user.name,
            })),
            required: true,
          },
          {
            key: "status",
            label: "Schedule status",
            type: "select",
            options: [
              "Planned",
              "In progress",
              "At risk",
              "Blocked",
              "Complete",
            ],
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
            help: "Milestones use the start date as their single control point.",
            validate: (value, values) =>
              values.kind !== "Milestone" &&
              value &&
              values.startDate &&
              new Date(value) < new Date(values.startDate)
                ? "End date cannot be before the start date"
                : null,
          },
          {
            key: "progress",
            label: "Progress",
            type: "number",
            min: 0,
            max: 100,
            required: true,
          },
          {
            key: "dependencyIds",
            label: "Depends on",
            type: "multiselect",
            options: items
              .filter((item) => item.id !== editingItem?.id)
              .map((item) => ({ value: item.id, label: item.name })),
            help: "Choose the item that must finish first, if any.",
          },
        ]}
        initialValues={planItemInitialValues(editingItem, project)}
        onClose={() => {
          setFormOpen(false);
          setEditingItem(null);
        }}
        onSubmit={save}
        busy={busy}
        submitLabel="Confirm schedule change"
      />
    </div>
  );
}
