import { beforeEach, afterEach, it, expect, vi } from "vitest";
import {
  render,
  screen,
  fireEvent,
  waitFor,
  cleanup,
} from "@testing-library/react";
import { MemoryRouter } from "react-router";
import {
  FilmEditor,
  FilmList,
} from "../src/features/films/components/FilmAdministration.jsx";
import FilmsPage from "../src/pages/FilmsPage.jsx";
const mocks = vi.hoisted(() => ({
  request: vi.fn(),
  role: "administrator",
  model: null,
}));
vi.mock("../src/features/session/hooks/useSession.js", () => ({
  useSession: () => ({
    session: { user: { role: mocks.role } },
    model: mocks.model,
  }),
}));
const film = {
  id: 7,
  title: "Retained film",
  description: "Original description",
  runtime_minutes: 101,
  version: 1,
  has_future_screenings: false,
  updated_at: null,
  updated_by_user_id: null,
  metadata_api_id: null,
};
const show = (component) => render(<MemoryRouter>{component}</MemoryRouter>);
beforeEach(() => {
  mocks.request.mockReset();
  mocks.role = "administrator";
  mocks.model = { request: mocks.request };
});
afterEach(cleanup);
it("loads films, searches explicitly and reports empty results", async () => {
  mocks.request
    .mockResolvedValueOnce({ films: [film], nextAfter: null })
    .mockResolvedValueOnce({ films: [], nextAfter: null });
  show(<FilmList />);
  expect(await screen.findByRole("link", { name: film.title })).toBeTruthy();
  fireEvent.change(screen.getByLabelText("Search film titles"), {
    target: { value: "unknown" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Search" }));
  expect(await screen.findByText("No films found.")).toBeTruthy();
  expect(mocks.request.mock.calls[1][0]).toBe("/staff/films?q=unknown");
});
it("offers retry after list failure", async () => {
  mocks.request
    .mockRejectedValueOnce(Error())
    .mockResolvedValueOnce({ films: [], nextAfter: null });
  show(<FilmList />);
  fireEvent.click(await screen.findByRole("button", { name: "Retry films" }));
  expect(await screen.findByText("No films found.")).toBeTruthy();
});
it("preserves draft on stale edits, shows latest saved text and sends its new revision only after explicit save", async () => {
  mocks.request
    .mockResolvedValueOnce(film)
    .mockRejectedValueOnce({ status: 409, message: "Film changed." })
    .mockResolvedValueOnce({ ...film, title: "Other editor", version: 2 })
    .mockResolvedValueOnce({ ...film, title: "My draft", version: 3 });
  show(<FilmEditor id="7" />);
  fireEvent.change(await screen.findByLabelText("Title"), {
    target: { value: "My draft" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save film" }));
  await screen.findByRole("alert");
  expect(screen.getByLabelText("Title").value).toBe("My draft");
  expect(screen.getByRole("button", { name: "Save film" }).disabled).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "Reload latest film" }));
  await screen.findByText("Other editor");
  expect(screen.getByLabelText("Title").value).toBe("My draft");
  expect(
    mocks.request.mock.calls.filter(([, options]) => options?.method === "PUT")
      .length,
  ).toBe(1);
  fireEvent.click(screen.getByRole("button", { name: "Save film" }));
  await screen.findByText("Film saved.");
  expect(mocks.request.mock.calls[3][1].body.expectedVersion).toBe(2);
});
it("keeps unknown scheduled runtime empty and disabled while allowing text correction", async () => {
  mocks.request
    .mockResolvedValueOnce({
      ...film,
      runtime_minutes: null,
      has_future_screenings: true,
    })
    .mockResolvedValueOnce({
      ...film,
      title: "Corrected",
      runtime_minutes: null,
      version: 2,
      has_future_screenings: true,
    });
  show(<FilmEditor id="7" />);
  const runtime = await screen.findByLabelText("Runtime (minutes)");
  expect(runtime.disabled).toBe(true);
  expect(runtime.value).toBe("");
  fireEvent.change(screen.getByLabelText("Title"), {
    target: { value: "Corrected" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save film" }));
  await screen.findByText("Film saved.");
  expect(mocks.request.mock.calls[1][1].body.runtimeMinutes).toBe(null);
});
it("validates creation and prevents blind replay after an uncertain outcome", async () => {
  mocks.request.mockRejectedValue(Error("Network"));
  show(<FilmEditor id="new" />);
  fireEvent.click(screen.getByRole("button", { name: "Create film" }));
  expect((await screen.findByRole("alert")).textContent).toMatch(/title/i);
  expect(mocks.request).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText("Title"), {
    target: { value: "New film" },
  });
  fireEvent.change(screen.getByLabelText("Runtime (minutes)"), {
    target: { value: "90" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Create film" }));
  await screen.findByText(/Check the film list/);
  expect(screen.getByRole("button", { name: "Create film" }).disabled).toBe(
    true,
  );
  expect(screen.getByLabelText("Title").value).toBe("New film");
  fireEvent.click(screen.getByRole("button", { name: "Create film" }));
  expect(mocks.request).toHaveBeenCalledTimes(1);
});
it("hides film maintenance from cashier direct navigation", () => {
  mocks.role = "cashier";
  show(<FilmsPage />);
  expect(screen.getByText("Access denied")).toBeTruthy();
  expect(mocks.request).not.toHaveBeenCalled();
});
it("ignores obsolete film reads after navigation", async () => {
  let resolve;
  mocks.request.mockImplementationOnce(
    () =>
      new Promise((r) => {
        resolve = r;
      }),
  );
  const rendered = show(<FilmEditor id="7" />);
  await waitFor(() => expect(mocks.request).toHaveBeenCalledTimes(1));
  rendered.unmount();
  resolve(film);
  expect(screen.queryByLabelText("Title")).toBe(null);
});

it("reload after a scheduling race preserves text and locks runtime to the saved value", async () => {
  mocks.request
    .mockResolvedValueOnce(film)
    .mockRejectedValueOnce({ status: 409, message: "Runtime cannot change." })
    .mockResolvedValueOnce({ ...film, has_future_screenings: true });
  show(<FilmEditor id="7" />);
  fireEvent.change(await screen.findByLabelText("Title"), {
    target: { value: "Keep my text" },
  });
  fireEvent.change(screen.getByLabelText("Runtime (minutes)"), {
    target: { value: "110" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save film" }));
  await screen.findByRole("alert");
  fireEvent.click(screen.getByRole("button", { name: "Reload latest film" }));
  await waitFor(() =>
    expect(screen.getByLabelText("Runtime (minutes)").disabled).toBe(true),
  );
  expect(screen.getByLabelText("Title").value).toBe("Keep my text");
  expect(screen.getByLabelText("Runtime (minutes)").value).toBe("101");
  expect(screen.getByRole("button", { name: "Save film" }).disabled).toBe(
    false,
  );
});
