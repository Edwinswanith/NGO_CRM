import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { MyWorkPage } from "../../src/pages/MyWorkPage.jsx";

const task = {
  _id: "task-drag-test",
  title: "Prepare founder workshop",
  description: "Confirm speakers and venue.",
  type: "Event",
  ownerId: "usr-maya",
  status: "Due now",
  priority: "High",
  dueDate: "2026-08-12T00:00:00.000Z",
};

function jsonResponse(payload, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers({ "content-type": "application/json" }),
    json: async () => payload,
  };
}

function dataTransfer() {
  const values = new Map();
  return {
    effectAllowed: "move",
    dropEffect: "move",
    setData: (type, value) => values.set(type, value),
    getData: (type) => values.get(type) || "",
  };
}

function renderBoard(fetchMock, showToast = vi.fn()) {
  vi.stubGlobal("localStorage", {
    getItem: () => "usr-maya",
    setItem: () => {},
  });
  vi.stubGlobal("fetch", fetchMock);
  render(
    <MemoryRouter initialEntries={["/my-work"]}>
      <MyWorkPage
        currentUser={{ _id: "usr-maya", role: "programme_manager" }}
        showToast={showToast}
      />
    </MemoryRouter>,
  );
  return showToast;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("My Work drag and drop", () => {
  it("moves a task between columns and persists the new status", async () => {
    const fetchMock = vi.fn(async (path, options = {}) => {
      if (String(path) === "/api/tasks?ownerId=usr-maya")
        return jsonResponse({ data: [task] });
      if (
        String(path) === "/api/tasks/task-drag-test/actions/move" &&
        options.method === "POST"
      )
        return jsonResponse({
          data: { ...task, status: "In progress" },
          message: "Task moved to In progress",
        });
      throw new Error(`Unexpected request ${path}`);
    });
    renderBoard(fetchMock);

    const card = await screen.findByRole("article", {
      name: /Prepare founder workshop, Due now/i,
    });
    const target = screen.getByRole("region", {
      name: "In progress task column",
    });
    const transfer = dataTransfer();
    fireEvent.dragStart(card, { dataTransfer: transfer });
    fireEvent.dragOver(target, { dataTransfer: transfer });
    fireEvent.drop(target, { dataTransfer: transfer });

    await waitFor(() =>
      expect(
        within(target).getByText("Prepare founder workshop"),
      ).toBeInTheDocument(),
    );
    expect(
      screen.getByText("Prepare founder workshop moved to In progress"),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/tasks/task-drag-test/actions/move",
        expect.objectContaining({
          method: "POST",
          body: JSON.stringify({ status: "In progress" }),
        }),
      ),
    );
  });

  it("offers a keyboard-friendly status selector and rolls back failed moves", async () => {
    const showToast = vi.fn();
    const fetchMock = vi.fn(async (path, options = {}) => {
      if (String(path) === "/api/tasks?ownerId=usr-maya")
        return jsonResponse({ data: [task] });
      if (
        String(path) === "/api/tasks/task-drag-test/actions/move" &&
        options.method === "POST"
      )
        return jsonResponse({ error: "Task could not be moved" }, 409);
      throw new Error(`Unexpected request ${path}`);
    });
    renderBoard(fetchMock, showToast);

    const selector = await screen.findByLabelText(
      "Move Prepare founder workshop to",
    );
    fireEvent.change(selector, { target: { value: "Waiting" } });

    await waitFor(() =>
      expect(showToast).toHaveBeenCalledWith(
        "Task could not be moved",
        "danger",
      ),
    );
    const dueNow = screen.getByRole("region", {
      name: "Due now task column",
    });
    expect(
      within(dueNow).getByText("Prepare founder workshop"),
    ).toBeInTheDocument();
  });
});
