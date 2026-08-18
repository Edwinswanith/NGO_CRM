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
import { Button, Drawer, EmptyState, StatusBadge } from "./ui.jsx";
import { formatDate } from "../lib/format.js";
import {
  addDays,
  buildTimelineTicks,
  daysBetween,
  getPlanEvidenceStats,
  getPlanStats,
  getTimelineWindow,
  hasPlanDates,
  isDateWithinWindow,
  isoDate,
  planDateEvidence,
  planItemTone,
  positionPlanItem,
  runtimeToday,
  scheduleHealthLabel,
} from "../lib/gantt.js";

const planViews = [
  { value: "timeline", label: "Timeline" },
  { value: "activities", label: "Activities" },
  { value: "milestones", label: "Milestones" },
];

const kindIcons = {
  Workstream: FolderSimple,
  Deliverable: Flag,
  Activity: FolderSimple,
  "Recurring process": CalendarDots,
  Control: GitBranch,
  "External dependency": GitBranch,
  Milestone: Diamond,
};

function planItemInitialValues(item, project, today) {
  return {
    name: item?.name || "",
    kind: item?.kind || "Deliverable",
    workstream:
      item?.workstream || project.workstreams?.[0]?.name || "Delivery",
    ownerId: item ? item.ownerId || "" : project.managerId,
    startDate: isoDate(item?.startDate || today),
    endDate: isoDate(item?.endDate || item?.startDate || today),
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
  today = runtimeToday(),
}) {
  const [view, setView] = useState("timeline");
  const [zoom, setZoom] = useState("project");
  const [windowAnchor, setWindowAnchor] = useState(null);
  const [ownerFilter, setOwnerFilter] = useState("all");
  const [editingItem, setEditingItem] = useState(null);
  const [inspectingItem, setInspectingItem] = useState(null);
  const [formOpen, setFormOpen] = useState(false);
  const items = project.planItems || [];
  const evidenceById = useMemo(
    () =>
      new Map(items.map((item) => [item.id, planDateEvidence(item, project)])),
    [items, project],
  );
  const datedItems = items.filter(
    (item) => hasPlanDates(item) && evidenceById.get(item.id)?.trustworthy,
  );
  const undatedItems = items.filter(
    (item) => !hasPlanDates(item) || !evidenceById.get(item.id)?.trustworthy,
  );
  const baseWindow = getTimelineWindow(project, today);
  const datedStarts = datedItems
    .map((item) => isoDate(item.startDate))
    .filter(Boolean);
  const datedEnds = datedItems
    .map((item) => isoDate(item.endDate))
    .filter(Boolean);
  const projectStart = isoDate(project.startDate) || baseWindow.start;
  const projectEnd = isoDate(project.dueDate) || baseWindow.end;
  const projectWindow = {
    start: [projectStart, ...datedStarts].sort()[0],
    end: [projectEnd, ...datedEnds].sort().at(-1),
  };
  const windowDays =
    zoom === "project"
      ? Math.max(1, daysBetween(projectWindow.start, projectWindow.end))
      : zoom === "quarter"
        ? 90
        : 35;
  const window =
    zoom === "project"
      ? projectWindow
      : {
          start: windowAnchor || baseWindow.start,
          end: addDays(windowAnchor || baseWindow.start, windowDays),
        };
  const ticks = buildTimelineTicks(window.start, window.end);
  const stats = getPlanStats(items);
  const evidenceStats = getPlanEvidenceStats(items, project);
  const scheduleHealth = scheduleHealthLabel(items, project.planBaseline);
  const itemById = Object.fromEntries(items.map((item) => [item.id, item]));
  const userById = Object.fromEntries(users.map((user) => [user._id, user]));
  const todayPosition = isDateWithinWindow(today, window.start, window.end)
    ? positionPlanItem(
        { startDate: today, endDate: today, kind: "Milestone" },
        window.start,
        window.end,
      ).left
    : null;
  const rows = useMemo(
    () =>
      items.filter((item) => {
        if (view === "activities" && item.kind === "Milestone") return false;
        if (view === "milestones" && item.kind !== "Milestone") return false;
        if (ownerFilter !== "all" && item.ownerId !== ownerFilter) return false;
        if (!hasPlanDates(item) || !evidenceById.get(item.id)?.trustworthy)
          return false;
        return !(
          daysBetween(item.endDate || item.startDate, window.start) > 0 ||
          daysBetween(window.end, item.startDate) > 0
        );
      }),
    [evidenceById, items, ownerFilter, view, window.end, window.start],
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
      item || (kind ? { kind, startDate: today, endDate: today } : null),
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
            className={zoom === "project" ? "is-active" : ""}
            aria-pressed={zoom === "project"}
            onClick={() => {
              setZoom("project");
              setWindowAnchor(null);
            }}
          >
            Full plan
          </button>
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
            disabled={zoom === "project"}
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
            disabled={zoom === "project"}
            onClick={() => setWindowAnchor(addDays(window.start, windowDays))}
          >
            <CaretRight size={15} />
          </button>
          <button
            type="button"
            className="gantt-period-navigation__today"
            onClick={() => {
              setZoom("month");
              setWindowAnchor(today);
            }}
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
            <StatusBadge tone={scheduleHealth.tone}>
              {scheduleHealth.label}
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

        <div className="gantt-evidence-summary" aria-label="Planning evidence">
          <div>
            <strong>{evidenceStats.contractual}</strong>
            <span>Contract-dated</span>
          </div>
          <div>
            <strong>{evidenceStats.derived}</strong>
            <span>Derived spans</span>
          </div>
          <div>
            <strong>{evidenceStats.confirmed}</strong>
            <span>Human-confirmed</span>
          </div>
          <div>
            <strong>{evidenceStats.unscheduled}</strong>
            <span>Need dates</span>
          </div>
          <p>
            Bars show their evidence class. Derived spans are planning aids, not
            contract-stated activity dates.
          </p>
        </div>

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
                {todayPosition !== null && (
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
                const assignedOwner = userById[item.ownerId]?.name || null;
                const dateEvidence = evidenceById.get(item.id);
                const isCritical =
                  project.criticalPathStatus === "CALCULATED" &&
                  project.criticalPathIds?.includes(item.id);
                return (
                  <div
                    className={`gantt-row gantt-row--${dateEvidence.tone} ${isCritical ? "gantt-row--critical" : ""}`}
                    key={item.id}
                  >
                    <div className="gantt-row__label">
                      <Icon size={17} />
                      <div>
                        <strong>{item.name}</strong>
                        <small className="gantt-workstream-label">
                          {[item.phase, item.workstream]
                            .filter(Boolean)
                            .join(" · ")}
                        </small>
                        <small>
                          {item.kind} ·{" "}
                          {assignedOwner
                            ? `Assigned: ${assignedOwner}`
                            : "Named owner not assigned"}
                          {item.ownerRole
                            ? ` · Source role: ${item.ownerRole}`
                            : ""}
                          {item.plannedInstances > 1
                            ? ` · ${item.plannedInstances} planned instances`
                            : ""}
                          {isCritical ? " · Critical path" : ""}
                        </small>
                        <small
                          className={`gantt-source-basis gantt-source-basis--${dateEvidence.tone}`}
                        >
                          {dateEvidence.label}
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
                      {todayPosition !== null && (
                        <span
                          className="gantt-today-line"
                          style={{ left: `${todayPosition}%` }}
                          aria-hidden="true"
                        />
                      )}
                      <button
                        type="button"
                        className={`gantt-bar gantt-bar--${planItemTone(item)} gantt-bar--evidence-${dateEvidence.tone}${position.milestone ? " gantt-bar--milestone" : ""}${position.clippedStart ? " gantt-bar--clipped-start" : ""}`}
                        style={{
                          left: `${position.left}%`,
                          ...(position.milestone
                            ? {}
                            : { width: `${position.width}%` }),
                        }}
                        onClick={() => setInspectingItem(item)}
                        aria-disabled="false"
                        title={
                          canEdit
                            ? `Edit ${item.name}`
                            : `View source-backed detail for ${item.name}`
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
                : "No baseline recorded · critical path not calculated"}
            </span>
          </div>
        </footer>
      </section>

      {undatedItems.length > 0 && (
        <section className="gantt-undated" aria-label="Schedule input needed">
          <header>
            <div>
              <h2>Schedule input needed</h2>
              <p>
                These activities are source-backed, but the documents do not
                contain safe delivery dates. No timeline bar has been invented.
              </p>
            </div>
            <StatusBadge tone="warning">
              {undatedItems.length} awaiting dates
            </StatusBadge>
          </header>
          <div className="gantt-undated__list">
            {undatedItems.map((item) => (
              <button
                type="button"
                key={item.id}
                onClick={() => setInspectingItem(item)}
              >
                <span>
                  <strong>{item.name}</strong>
                  <small>
                    {[item.phase, item.workstream, item.ownerRole]
                      .filter(Boolean)
                      .join(" · ")}
                  </small>
                </span>
                <StatusBadge tone="warning">
                  {evidenceById.get(item.id)?.label || "Dates needed"}
                </StatusBadge>
              </button>
            ))}
          </div>
        </section>
      )}

      <Drawer
        open={Boolean(inspectingItem)}
        title={inspectingItem?.name || "Delivery activity"}
        description="Source-backed delivery detail and planning assumptions"
        onClose={() => setInspectingItem(null)}
        footer={
          canEdit ? (
            <Button
              onClick={() => {
                const item = inspectingItem;
                setInspectingItem(null);
                openForm(item);
              }}
            >
              Edit schedule item
            </Button>
          ) : null
        }
      >
        <dl className="detail-list gantt-detail-list">
          <div>
            <dt>Workstream</dt>
            <dd>{inspectingItem?.workstream || "Delivery"}</dd>
          </div>
          <div>
            <dt>Assigned owner</dt>
            <dd>{userById[inspectingItem?.ownerId]?.name || "Not assigned"}</dd>
          </div>
          <div>
            <dt>Source role</dt>
            <dd>{inspectingItem?.ownerRole || "Not stated"}</dd>
          </div>
          <div>
            <dt>Phase</dt>
            <dd>{inspectingItem?.phase || "Not classified"}</dd>
          </div>
          <div>
            <dt>Delivery stream</dt>
            <dd>{inspectingItem?.deliveryStream || "Shared"}</dd>
          </div>
          <div>
            <dt>Pattern</dt>
            <dd>
              {inspectingItem?.recurrence || "One-off"}
              {inspectingItem?.plannedInstances > 1
                ? ` · ${inspectingItem.plannedInstances} planned instances`
                : ""}
            </dd>
          </div>
          <div>
            <dt>Timing evidence</dt>
            <dd>
              {inspectingItem
                ? planDateEvidence(inspectingItem, project).label
                : "—"}
            </dd>
          </div>
          <div>
            <dt>Source links</dt>
            <dd>{inspectingItem?.sourceRefs?.length || 0}</dd>
          </div>
        </dl>
        {inspectingItem?.description && (
          <section className="gantt-detail-section">
            <strong>Delivery detail</strong>
            <p>{inspectingItem.description}</p>
          </section>
        )}
        {inspectingItem?.timingRationale && (
          <section className="gantt-detail-section">
            <strong>Why these dates</strong>
            <p>{inspectingItem.timingRationale}</p>
          </section>
        )}
        {inspectingItem?.dependencyRationale && (
          <section className="gantt-detail-section">
            <strong>
              Dependency rationale ·{" "}
              {(inspectingItem.dependencyBasis || "NONE").replaceAll("_", " ")}
            </strong>
            <p>{inspectingItem.dependencyRationale}</p>
          </section>
        )}
        {[
          ["Deliverables", inspectingItem?.deliverables],
          ["KPIs and targets", inspectingItem?.kpis],
          ["Evidence required", inspectingItem?.evidenceRequirements],
        ].map(([label, values]) =>
          values?.length ? (
            <section className="gantt-detail-section" key={label}>
              <strong>{label}</strong>
              <ul>
                {values.map((value) => (
                  <li key={value}>{value}</li>
                ))}
              </ul>
            </section>
          ) : null,
        )}
        {inspectingItem?.sourceRefs?.map((source, index) => (
          <div
            className="source-reference"
            key={`${source.excerptHash}-${index}`}
          >
            <FileText size={15} />
            <span>
              {source.section || source.locatorType}
              {source.page ? ` · page ${source.page}` : ""}: “{source.excerpt}”
            </span>
          </div>
        ))}
      </Drawer>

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
            options: [
              "Workstream",
              "Deliverable",
              "Activity",
              "Recurring process",
              "Control",
              "External dependency",
              "Milestone",
            ],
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
        initialValues={planItemInitialValues(editingItem, project, today)}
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
