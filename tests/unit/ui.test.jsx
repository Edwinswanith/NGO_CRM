import React from "react";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import {
  MetricCard,
  ProgressBar,
  SectionCard,
  StatusBadge,
  TabList,
  WorkflowSteps,
} from "../../src/components/ui.jsx";
import { RecordForm } from "../../src/components/RecordForm.jsx";
import { EventDetailPage } from "../../src/pages/EventDetailPage.jsx";
import { ProjectDetailPage } from "../../src/pages/ProjectDetailPage.jsx";
import { ContractImportsPage } from "../../src/pages/ContractImportsPage.jsx";
import { GanttPlan } from "../../src/components/GanttPlan.jsx";
import { ValidationResolutionDrawer } from "../../src/components/ValidationResolutionDrawer.jsx";
import {
  ProjectControls,
  ProjectTargets,
  SourcePackageNotice,
} from "../../src/components/ProjectPlanIntelligence.jsx";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("contract validation resolution", () => {
  it("offers one audited action for a documented source-value discrepancy", () => {
    const onSubmit = vi.fn();
    render(
      <ValidationResolutionDrawer
        open
        issue={{
          code: "SOURCE_VALUE_CONFLICT",
          severity: "BLOCKER",
          path: "targetProfile.0",
          message: "Annual and quarterly totals differ",
        }}
        targetLabel="Annual Grant Award"
        suggestions={[]}
        onClose={() => {}}
        onSubmit={onSubmit}
      />,
    );

    expect(
      screen.getByText("Accept the documented discrepancy"),
    ).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Decision reason"), {
      target: {
        value: "Keep both cited totals and record the one pound difference",
      },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save resolution" }));
    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        decision: "ACCEPT_DISCREPANCY",
        path: "targetProfile.0",
      }),
    );
  });
});

describe("contract package deletion", () => {
  it("requires DELETE and removes a creator-owned package from the queue", async () => {
    const contractPackage = {
      _id: "import-delete-package-12345678",
      name: "Delete test package",
      assetIds: ["asset-delete-package"],
      state: "PM_REVIEW",
      approvals: {},
      createdBy: "usr-maya",
      updatedAt: "2026-08-16T10:00:00.000Z",
    };
    const fetchMock = vi.fn(async (path, options) => ({
      ok: true,
      status: 200,
      headers: { get: () => "application/json" },
      json: async () =>
        options?.method === "DELETE"
          ? { data: { ...contractPackage, archived: true } }
          : { data: [contractPackage] },
    }));
    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal("localStorage", {
      getItem: () => "usr-maya",
      setItem: () => {},
    });

    render(
      <MemoryRouter initialEntries={["/contract-imports"]}>
        <Routes>
          <Route
            path="/contract-imports"
            element={
              <ContractImportsPage
                currentUser={{
                  _id: "usr-maya",
                  name: "Maya Patel",
                  role: "programme_manager",
                }}
                showToast={() => {}}
              />
            }
          />
        </Routes>
      </MemoryRouter>,
    );

    expect(await screen.findByText("Delete test package")).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", {
        name: "Delete contract package Delete test package",
      }),
    );
    const dialog = screen.getByRole("dialog", {
      name: "Delete contract package",
    });
    const confirmation = within(dialog).getByRole("textbox", {
      name: /Type DELETE to confirm/i,
    });
    fireEvent.change(confirmation, { target: { value: "delete" } });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Delete package" }),
    );
    expect(
      await within(dialog).findByText("Enter DELETE exactly as shown"),
    ).toBeInTheDocument();
    expect(
      fetchMock.mock.calls.some(([, options]) => options?.method === "DELETE"),
    ).toBe(false);

    fireEvent.change(confirmation, { target: { value: "DELETE" } });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Delete package" }),
    );
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(
          ([path, options]) =>
            path === "/api/contract-imports/import-delete-package-12345678" &&
            options?.method === "DELETE" &&
            options?.body === JSON.stringify({ confirmation: "DELETE" }),
        ),
      ).toBe(true),
    );
    expect(screen.queryByText("Delete test package")).not.toBeInTheDocument();
  });
});

describe("shared product UI", () => {
  it("renders text and tone for status without relying on colour alone", () => {
    render(<StatusBadge>Blocked</StatusBadge>);
    expect(screen.getByText("Blocked")).toHaveClass("status--danger");
  });
  it("joins mixed status label children without punctuation artifacts", () => {
    render(<StatusBadge>{76}% ready</StatusBadge>);
    expect(screen.getByText("76% ready")).toBeInTheDocument();
  });
  it("provides a readable progress label", () => {
    render(<ProgressBar value={68} />);
    expect(screen.getByLabelText("68% complete")).toBeInTheDocument();
  });
  it("rounds fractional progress for a clean operational label", () => {
    render(<ProgressBar value={38.6301369863} />);
    expect(screen.getByLabelText("39% complete")).toBeInTheDocument();
    expect(screen.getByText("39%")).toBeInTheDocument();
  });
  it("renders the metric label and value", () => {
    render(<MetricCard value="18" label="Active projects" />);
    expect(screen.getByText("18")).toBeInTheDocument();
    expect(screen.getByText("Active projects")).toBeInTheDocument();
  });
  it("collapses completed sections with an accessible summary button", () => {
    render(
      <SectionCard
        title="Technical diagnostics"
        subtitle="633 source units accounted for"
        collapsible
        defaultCollapsed
      >
        <p>Specialist pipeline details</p>
      </SectionCard>,
    );

    const toggle = screen.getByRole("button", {
      name: /Technical diagnostics/i,
    });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("Specialist pipeline details")).toBeNull();
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("Specialist pipeline details")).toBeInTheDocument();
  });
  it("labels every workflow stage", () => {
    render(
      <WorkflowSteps steps={["Eligible", "Delivery", "Outcome"]} current={1} />,
    );
    expect(screen.getByText("Eligible")).toBeInTheDocument();
    expect(screen.getByText("Delivery")).toBeInTheDocument();
    expect(screen.getByText("Outcome")).toBeInTheDocument();
  });
  it("retains drawer form values while the user types", () => {
    render(
      <RecordForm
        open
        title="Add organisation"
        fields={[{ key: "name", label: "Organisation name", required: true }]}
        onClose={() => {}}
        onSubmit={() => {}}
      />,
    );
    const field = screen.getByLabelText(/Organisation name/);
    fireEvent.change(field, { target: { value: "Persona QA Labs" } });
    expect(field).toHaveValue("Persona QA Labs");
  });
  it("moves focus directly to the first drawer field", async () => {
    render(
      <RecordForm
        open
        title="Add organisation"
        fields={[{ key: "name", label: "Organisation name", required: true }]}
        onClose={() => {}}
        onSubmit={() => {}}
      />,
    );
    await waitFor(() =>
      expect(screen.getByLabelText(/Organisation name/)).toHaveFocus(),
    );
  });
  it("validates numeric limits before submitting a form", () => {
    const submit = vi.fn();
    render(
      <RecordForm
        open
        title="Weekly update"
        fields={[
          {
            key: "progress",
            label: "Progress",
            type: "number",
            min: 0,
            max: 100,
            required: true,
          },
        ]}
        onClose={() => {}}
        onSubmit={submit}
      />,
    );
    fireEvent.change(screen.getByLabelText(/Progress/), {
      target: { value: "150" },
    });
    fireEvent.submit(document.querySelector("#record-form"));
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Progress must be no more than 100",
    );
    expect(submit).not.toHaveBeenCalled();
  });
  it("preserves a blank optional number instead of inventing zero", () => {
    const submit = vi.fn();
    render(
      <RecordForm
        open
        title="Optional number"
        fields={[{ key: "page", label: "PDF page", type: "number" }]}
        onClose={() => {}}
        onSubmit={submit}
      />,
    );
    fireEvent.submit(document.querySelector("#record-form"));
    expect(submit).toHaveBeenCalledWith({ page: "" });
  });
  it("requires plan dates only when the activity remains included", () => {
    const submit = vi.fn();
    render(
      <RecordForm
        open
        title="Review delivery activity"
        fields={[
          {
            key: "decision",
            label: "Decision",
            type: "select",
            options: [
              { value: "CONFIRMED", label: "Confirm in delivery plan" },
              { value: "EXCLUDED", label: "Exclude from delivery plan" },
            ],
            required: true,
          },
          {
            key: "startDate",
            label: "Start date",
            type: "date",
            required: (values) => values.decision === "CONFIRMED",
          },
          {
            key: "endDate",
            label: "End date",
            type: "date",
            required: (values) => values.decision === "CONFIRMED",
          },
        ]}
        initialValues={{
          decision: "CONFIRMED",
          startDate: "",
          endDate: "",
        }}
        onClose={() => {}}
        onSubmit={submit}
      />,
    );

    fireEvent.submit(document.querySelector("#record-form"));
    expect(screen.getAllByRole("alert")).toHaveLength(2);
    expect(submit).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText(/Decision/), {
      target: { value: "EXCLUDED" },
    });
    fireEvent.submit(document.querySelector("#record-form"));
    expect(submit).toHaveBeenCalledWith({
      decision: "EXCLUDED",
      startDate: "",
      endDate: "",
    });
  });
  it("changes tab state with an explicit selected value", () => {
    function Fixture() {
      const [value, setValue] = React.useState("summary");
      return (
        <TabList
          value={value}
          onChange={setValue}
          items={[
            { value: "summary", label: "Summary" },
            { value: "history", label: "History" },
          ]}
        />
      );
    }
    render(<Fixture />);
    fireEvent.click(screen.getByRole("tab", { name: "History" }));
    expect(screen.getByRole("tab", { name: "History" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
  });
  it("closes a drawer with Escape", () => {
    const close = vi.fn();
    render(
      <RecordForm
        open
        title="Quick action"
        fields={[]}
        onClose={close}
        onSubmit={() => {}}
      />,
    );
    fireEvent.keyDown(document, { key: "Escape" });
    expect(close).toHaveBeenCalledOnce();
  });

  it("keeps undated source-backed work outside the Gantt timeline", () => {
    render(
      <GanttPlan
        project={{
          _id: "project-one",
          startDate: "2025-04-01",
          dueDate: "2026-03-31",
          workstreams: [],
          planItems: [
            {
              id: "plan-undated",
              name: "Deliver accelerator cohorts",
              kind: "Recurring process",
              workstream: "Business support",
              startDate: null,
              endDate: null,
              dateBasis: "HUMAN_REQUIRED",
              reviewStatus: "REVIEW_REQUIRED",
              status: "Planned",
              progress: 0,
              dependencyIds: [],
              sourceRefs: [],
            },
          ],
        }}
        users={[]}
        canEdit={false}
        canReport={false}
        busy={false}
        onSave={() => {}}
      />,
    );

    expect(screen.getByText("Schedule input needed")).toBeInTheDocument();
    expect(
      screen.getByText(/No timeline bar has been invented/i),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", {
        name: /Deliver accelerator cohorts, Planned/i,
      }),
    ).toBeNull();
    expect(screen.getByText("Schedule not started")).toBeInTheDocument();
  });

  it("shows date provenance and keeps unsupported dates off the Gantt", () => {
    render(
      <GanttPlan
        project={{
          _id: "project-evidence",
          startDate: "2025-04-01",
          dueDate: "2026-03-31",
          workstreams: [],
          planItems: [
            {
              id: "contract-date",
              name: "Project completion",
              kind: "Milestone",
              workstream: "Governance",
              startDate: "2026-03-31",
              endDate: "2026-03-31",
              dateBasis: "EXACT",
              status: "Planned",
              progress: 0,
              dependencyIds: [],
              sourceRefs: [{ excerpt: "Completion date: 31 March 2026" }],
            },
            {
              id: "derived-span",
              name: "Mentoring delivery",
              kind: "Recurring process",
              workstream: "Delivery",
              startDate: "2025-04-01",
              endDate: "2026-03-31",
              dateBasis: "PROJECT_PERIOD_DERIVED",
              status: "Planned",
              progress: 0,
              dependencyIds: [],
              sourceRefs: [{ excerpt: "Provide mentoring support." }],
            },
            {
              id: "unsupported-span",
              name: "Unsupported workshop dates",
              kind: "Activity",
              workstream: "Delivery",
              startDate: "2025-07-01",
              endDate: "2025-09-30",
              dateBasis: "EXACT",
              status: "Planned",
              progress: 0,
              dependencyIds: [],
              sourceRefs: [{ excerpt: "Deliver workshops." }],
            },
          ],
        }}
        users={[]}
        canEdit={false}
        canReport={false}
        busy={false}
        today="2025-08-01"
        onSave={() => {}}
      />,
    );

    const summary = screen.getByLabelText("Planning evidence");
    expect(
      within(summary).getAllByText("1", { selector: "strong" }),
    ).toHaveLength(3);
    expect(within(summary).getByText("Contract-dated")).toBeInTheDocument();
    expect(within(summary).getByText("Derived spans")).toBeInTheDocument();
    expect(screen.getByText("Derived from project period")).toBeInTheDocument();
    expect(screen.getByText("Date evidence missing")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", {
        name: /Unsupported workshop dates, Planned/i,
      }),
    ).toBeNull();
  });

  it("renders targets, contractual controls and source accounting separately", () => {
    render(
      <>
        <SourcePackageNotice
          sourcePackage={{
            status: "COMPLETE",
            uploadedAssetCount: 1,
            embeddedAssetCount: 6,
          }}
        />
        <ProjectTargets
          rows={[
            {
              id: "target-one",
              metric: "Enterprises receiving support",
              unit: "count",
              periods: [{ label: "Apr-Jun", targetValue: 2 }],
              total: 16,
              sourceRefs: [{ excerpt: "Enterprises receiving support | 2" }],
            },
          ]}
        />
        <ProjectControls
          rows={[
            {
              id: "control-one",
              title: "Performance below contractual profile",
              category: "PERFORMANCE",
              assertionType: "CONTRACTUAL",
              threshold: 85,
              sourceRefs: [{ excerpt: "performance below 85% of profile" }],
            },
          ]}
        />
      </>,
    );

    expect(
      screen.getByText("Source package accounted for"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Enterprises receiving support"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Performance below contractual profile"),
    ).toBeInTheDocument();
    expect(screen.getAllByText("CONTRACTUAL").length).toBeGreaterThan(0);
  });
  it("renders the event detail route without unresolved component references", () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => new Promise(() => {})),
    );
    expect(() =>
      render(
        <MemoryRouter initialEntries={["/events/event-test"]}>
          <Routes>
            <Route
              path="/events/:id"
              element={
                <EventDetailPage
                  currentUser={{ _id: "usr-aisha", role: "events_manager" }}
                  showToast={() => {}}
                />
              }
            />
          </Routes>
        </MemoryRouter>,
      ),
    ).not.toThrow();
    expect(screen.getByLabelText("Loading")).toBeInTheDocument();
  });

  it("renders a newly materialised contract project before its first weekly update", async () => {
    const project = {
      _id: "project-ed51f741cb37f793af",
      name: "Testing 1",
      type: "Business Support Programme",
      managerId: "Raghul",
      leadId: "Melanie Davidson",
      reportingToId: "Edwin Swanith",
      startDate: "2025-04-01T00:00:00.000Z",
      dueDate: "2026-03-31T00:00:00.000Z",
      status: "In progress",
      health: "On track",
      progress: 0,
      createdBy: "usr-hannah",
      source: "contract-intelligence",
    };
    const payloads = new Map([
      ["/api/projects/project-ed51f741cb37f793af", { data: project }],
      ["/api/tasks?projectId=project-ed51f741cb37f793af", { data: [] }],
      ["/api/organisations", { data: [] }],
      [
        "/api/users",
        {
          data: [
            {
              _id: "usr-hannah",
              name: "Hannah Lewis",
              role: "impact_officer",
            },
          ],
        },
      ],
      [
        "/api/projects/project-ed51f741cb37f793af/plan-items",
        { data: [], meta: {} },
      ],
      [
        "/api/projects/project-ed51f741cb37f793af/plan-intelligence",
        {
          data: { targetProfile: [], contractControls: [] },
          meta: { sourcePackage: null },
        },
      ],
    ]);
    const fetchMock = vi.fn(async (path, options) => ({
      ok: true,
      status: 200,
      headers: { get: () => "application/json" },
      json: async () =>
        options?.method === "DELETE"
          ? { data: { ...project, archived: true } }
          : payloads.get(String(path)),
    }));
    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal("localStorage", {
      getItem: () => "usr-hannah",
      setItem: () => {},
    });

    render(
      <MemoryRouter initialEntries={["/projects/project-ed51f741cb37f793af"]}>
        <Routes>
          <Route
            path="/projects/:id"
            element={
              <ProjectDetailPage
                currentUser={{ _id: "usr-hannah", role: "impact_officer" }}
                showToast={() => {}}
              />
            }
          />
        </Routes>
      </MemoryRouter>,
    );

    expect(
      await screen.findByRole("heading", { name: "Testing 1" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Not scheduled")).toBeInTheDocument();
    expect(screen.getByText("Created by")).toBeInTheDocument();
    expect(screen.getByText("Hannah Lewis")).toBeInTheDocument();
    expect(screen.queryByText("Sponsor")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Delete project" }));
    expect(
      screen.getByRole("dialog", { name: "Delete project" }),
    ).toBeInTheDocument();
    const confirmation = screen.getByRole("textbox", {
      name: /Type DELETE to confirm/i,
    });
    fireEvent.change(confirmation, { target: { value: "delete" } });
    fireEvent.click(
      within(screen.getByRole("dialog", { name: "Delete project" })).getByRole(
        "button",
        { name: "Delete project" },
      ),
    );
    expect(
      await screen.findByText("Enter DELETE exactly as shown"),
    ).toBeInTheDocument();
    expect(
      fetchMock.mock.calls.some(([, options]) => options?.method === "DELETE"),
    ).toBe(false);

    fireEvent.change(confirmation, { target: { value: "DELETE" } });
    fireEvent.click(
      within(screen.getByRole("dialog", { name: "Delete project" })).getByRole(
        "button",
        { name: "Delete project" },
      ),
    );
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(
          ([path, options]) =>
            path === "/api/projects/project-ed51f741cb37f793af" &&
            options?.method === "DELETE" &&
            options?.body === JSON.stringify({ confirmation: "DELETE" }),
        ),
      ).toBe(true),
    );
  });
});
