import React from "react";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  MetricCard,
  ProgressBar,
  StatusBadge,
  TabList,
  WorkflowSteps,
} from "../../src/components/ui.jsx";
import { RecordForm } from "../../src/components/RecordForm.jsx";

afterEach(cleanup);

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
});
