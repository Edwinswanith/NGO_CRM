import React from "react";
import {
  cleanup,
  fireEvent,
  render,
  screen,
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

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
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
      source: "contract-intelligence",
    };
    const payloads = new Map([
      ["/api/projects/project-ed51f741cb37f793af", { data: project }],
      ["/api/tasks?projectId=project-ed51f741cb37f793af", { data: [] }],
      ["/api/organisations", { data: [] }],
      ["/api/users", { data: [] }],
      [
        "/api/projects/project-ed51f741cb37f793af/plan-items",
        { data: [], meta: {} },
      ],
    ]);
    vi.stubGlobal(
      "fetch",
      vi.fn(async (path) => ({
        ok: true,
        status: 200,
        headers: { get: () => "application/json" },
        json: async () => payloads.get(String(path)),
      })),
    );
    vi.stubGlobal("localStorage", {
      getItem: () => "usr-hannah",
      setItem: () => {},
    });

    render(
      <MemoryRouter
        initialEntries={["/projects/project-ed51f741cb37f793af"]}
      >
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
  });
});
