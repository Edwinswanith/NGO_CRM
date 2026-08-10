import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ProjectCompanies } from "../../src/components/ProjectCompanies.jsx";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("ProjectCompanies", () => {
  it("shows the scalable company workspace and its manual/import entry points", async () => {
    vi.stubGlobal("localStorage", {
      getItem: vi.fn(() => "usr-maya"),
      setItem: vi.fn(),
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        headers: new Headers({ "content-type": "application/json" }),
        json: async () => ({
          data: [],
          meta: { total: 0, limit: 25, offset: 0, stages: {} },
        }),
      })),
    );

    render(
      <ProjectCompanies
        project={{ _id: "project-test", name: "Business support" }}
        users={[{ _id: "usr-maya", name: "Maya Patel" }]}
        currentUser={{ _id: "usr-maya", role: "programme_manager" }}
        showToast={() => {}}
      />,
    );

    expect(
      await screen.findByRole("heading", {
        name: "Company outreach and support",
      }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add company" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Import CSV" })).toBeEnabled();
    await waitFor(() =>
      expect(screen.getByText("No companies linked yet")).toBeInTheDocument(),
    );
  });
});
