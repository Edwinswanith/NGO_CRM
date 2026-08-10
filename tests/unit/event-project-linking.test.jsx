import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { EventsPage } from "../../src/pages/EngagementPages.jsx";
import { EventDetailPage } from "../../src/pages/EventDetailPage.jsx";

const project = {
  _id: "proj-diagnostic",
  name: "Diagnostic adoption plan",
};

function response(payload) {
  return {
    ok: true,
    status: 200,
    headers: new Headers({ "content-type": "application/json" }),
    json: async () => payload,
  };
}

function ProjectDestination() {
  const location = useLocation();
  return (
    <>
      <h1>Project destination</h1>
      <span>{new URLSearchParams(location.search).get("view")}</span>
    </>
  );
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("event project linking", () => {
  it("shows the parent project and preselects it when creating from a project", async () => {
    vi.stubGlobal("localStorage", {
      getItem: () => "usr-aisha",
      setItem: () => {},
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async (path) => {
        const url = String(path);
        if (url === "/api/projects?limit=500")
          return response({ data: [project] });
        if (url === "/api/events")
          return response({
            data: [
              {
                _id: "event-linked",
                projectId: project._id,
                name: "Founder workshop",
                type: "Workshop",
                venue: "Innovation Hub",
                startDate: "2026-09-22",
                status: "Planning",
                registrations: 12,
                capacity: 40,
                campaignReach: 80,
                attended: 0,
              },
            ],
          });
        throw new Error(`Unexpected request ${url}`);
      }),
    );

    render(
      <MemoryRouter
        initialEntries={["/events?create=1&projectId=proj-diagnostic"]}
      >
        <EventsPage
          currentUser={{ _id: "usr-aisha", role: "events_manager" }}
          showToast={() => {}}
        />
      </MemoryRouter>,
    );

    expect(await screen.findByText("Founder workshop")).toBeInTheDocument();
    expect(
      screen.getByRole("columnheader", { name: "Project" }),
    ).toBeInTheDocument();
    expect(
      screen.getAllByText("Diagnostic adoption plan").length,
    ).toBeGreaterThan(0);
    expect(screen.getByLabelText(/Project/)).toHaveValue("proj-diagnostic");
  });

  it("navigates from an event record to its parent project", async () => {
    vi.stubGlobal("localStorage", {
      getItem: () => "usr-aisha",
      setItem: () => {},
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async (path) => {
        const url = String(path);
        if (url === "/api/events/event-linked")
          return response({
            data: {
              _id: "event-linked",
              projectId: project._id,
              name: "Founder workshop",
              type: "Workshop",
              ownerId: "usr-aisha",
              status: "PLANNING",
              trackingMode: "AGGREGATE",
              startDate: "2026-09-22",
              endDate: "2026-09-22",
              venue: "Innovation Hub",
              capacity: 40,
              version: 1,
            },
          });
        if (url === "/api/events/event-linked/attendance-summary")
          return response({
            data: {
              registrations: 0,
              attended: 0,
              noShows: 0,
              organisationsRepresented: 0,
              version: 0,
            },
          });
        if (url === "/api/events/event-linked/assets")
          return response({ data: [] });
        if (url === "/api/users") return response({ data: [] });
        if (url === "/api/projects?limit=500")
          return response({ data: [project] });
        throw new Error(`Unexpected request ${url}`);
      }),
    );

    render(
      <MemoryRouter initialEntries={["/events/event-linked"]}>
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
          <Route path="/projects/:id" element={<ProjectDestination />} />
        </Routes>
      </MemoryRouter>,
    );

    const projectButton = await screen.findByRole("button", {
      name: "Open project",
    });
    expect(screen.getByText("Diagnostic adoption plan")).toBeInTheDocument();
    fireEvent.click(projectButton);
    expect(
      await screen.findByRole("heading", { name: "Project destination" }),
    ).toBeInTheDocument();
    expect(screen.getByText("events")).toBeInTheDocument();
  });
});
