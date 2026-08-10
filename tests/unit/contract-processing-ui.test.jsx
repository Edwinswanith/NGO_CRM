import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ContractProcessingStatus } from "../../src/components/ContractProcessingStatus.jsx";

describe("ContractProcessingStatus", () => {
  it("shows server-authoritative specialist progress and source coverage", () => {
    render(
      <ContractProcessingStatus
        processing={{
          status: "RUNNING",
          progress: 40,
          currentStage: "schedule",
          manifest: {
            unitCount: 84,
            processedUnitCount: 35,
            unreadableUnitCount: 0,
          },
          stages: [
            {
              id: "ingest",
              label: "Read source documents",
              status: "COMPLETED",
            },
            {
              id: "project",
              label: "Extract project details",
              status: "COMPLETED",
            },
            {
              id: "schedule",
              label: "Extract schedule and Gantt",
              status: "RUNNING",
            },
            {
              id: "finance",
              label: "Validate finance and workbooks",
              status: "PENDING",
            },
          ],
        }}
      />,
    );

    expect(screen.getByRole("progressbar")).toHaveAttribute(
      "aria-valuenow",
      "40",
    );
    expect(screen.getByText("Extract schedule and Gantt")).toBeInTheDocument();
    expect(
      screen.getByText(/35 of 84 source units accounted for/i),
    ).toBeInTheDocument();
  });

  it("shows human-input questions instead of an indefinite loader", () => {
    render(
      <ContractProcessingStatus
        processing={{
          status: "NEEDS_INPUT",
          progress: 100,
          currentStage: "human-review",
          manifest: {
            unitCount: 10,
            processedUnitCount: 10,
            unreadableUnitCount: 1,
          },
          stages: [],
          questions: [
            {
              _id: "question-start-date",
              prompt: "Confirm the project start date",
              reason: "Two source documents contain different dates",
              status: "OPEN",
            },
          ],
        }}
      />,
    );

    expect(screen.getByText("Your input is needed")).toBeInTheDocument();
    expect(
      screen.getByText("Confirm the project start date"),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/1 source unit needs attention/i),
    ).toBeInTheDocument();
  });
});
