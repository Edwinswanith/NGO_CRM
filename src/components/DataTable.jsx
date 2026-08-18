import { CaretRight, DotsThree } from "@phosphor-icons/react";
import { EmptyState, LoadingState, ProgressBar, StatusBadge } from "./ui.jsx";

export function dataTableRowKey(row, index) {
  return (
    row._id ||
    row.id ||
    [row.code, row.path, index]
      .filter((value) => value !== undefined)
      .join(":") ||
    `row-${index}`
  );
}

export function DataTable({
  columns,
  rows,
  loading,
  onRowClick,
  emptyTitle,
  rowActions,
  rowLabel,
}) {
  if (loading) return <LoadingState rows={6} />;
  if (!rows?.length)
    return <EmptyState title={emptyTitle || "No records match"} />;
  return (
    <div className="table-scroll">
      <table className="data-table">
        <thead>
          <tr>
            {columns.map((column) => (
              <th key={column.key}>{column.label}</th>
            ))}
            {(onRowClick || rowActions) && (
              <th className="table-actions">
                <span className="sr-only">Actions</span>
              </th>
            )}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr
              key={dataTableRowKey(row, index)}
              onClick={() => onRowClick?.(row)}
              className={onRowClick ? "data-row--clickable" : ""}
            >
              {columns.map((column) => (
                <td key={column.key} data-label={column.label}>
                  {column.render
                    ? column.render(row[column.key], row)
                    : (row[column.key] ?? "—")}
                </td>
              ))}
              {(onRowClick || rowActions) && (
                <td
                  className="table-actions"
                  onClick={(event) => event.stopPropagation()}
                >
                  {rowActions ? (
                    rowActions(row)
                  ) : (
                    <button
                      className="row-open"
                      aria-label={`Open ${rowLabel?.(row) || row.name || row.title || row.code || "record"}`}
                      onClick={() => onRowClick?.(row)}
                    >
                      <CaretRight size={17} />
                    </button>
                  )}
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export const renderers = {
  status: (value) => <StatusBadge>{value}</StatusBadge>,
  progress: (value, row) => (
    <ProgressBar
      value={value}
      tone={
        row.health === "Blocked"
          ? "coral"
          : row.health === "At risk"
            ? "amber"
            : "teal"
      }
    />
  ),
  menu: () => <DotsThree size={20} weight="bold" />,
};
