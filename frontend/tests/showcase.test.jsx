import { afterEach, expect, test, vi } from "vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import TrailerPlayer from "../src/features/showcase/TrailerPlayer.jsx";
import MovieShowcase from "../src/features/showcase/MovieShowcase.jsx";
import { readShowcase } from "../src/features/showcase/showcaseService.js";
import { loadYouTube } from "../src/features/showcase/youtubePlayer.js";
import { response } from "./fixtures/seatData.js";
vi.mock("../src/features/showcase/youtubePlayer.js", () => ({
  loadYouTube: vi.fn(),
}));
const clip = {
  provider: "youtube",
  key: "abcdefghijk",
  name: "Official trailer",
};
const film = {
  id: 1,
  title: "First film",
  description: "A retained story",
  runtimeMinutes: 90,
  artworkUrl: null,
  trailers: [clip],
};
function install({
  motion = false,
  initialRatio = 1,
  silentInitialPause = false,
} = {}) {
  const players = [],
    observers = [];
  let visibility = "visible";
  vi.spyOn(document, "visibilityState", "get").mockImplementation(
    () => visibility,
  );
  vi.stubGlobal("matchMedia", () => ({
    matches: motion,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(callback) {
        this.callback = callback;
        observers.push(this);
      }
      observe() {
        this.callback([{ intersectionRatio: initialRatio }]);
      }
      disconnect() {}
    },
  );
  loadYouTube.mockResolvedValue({
    Player: class {
      constructor(node, options) {
        this.events = options.events;
        this.playerVars = options.playerVars;
        this.iframe = document.createElement("iframe");
        node.replaceWith(this.iframe);
        this.muted = true;
        this.started = false;
        this.mute = vi.fn(() => {
          this.muted = true;
        });
        this.unMute = vi.fn(() => {
          this.muted = false;
        });
        this.isMuted = () => this.muted;
        this.playVideo = vi.fn(() => {
          this.started = true;
          queueMicrotask(() =>
            this.events.onStateChange({ target: this, data: 1 }),
          );
        });
        this.pauseVideo = vi.fn(() => {
          if (silentInitialPause && !this.started) return;
          queueMicrotask(() =>
            this.events.onStateChange({ target: this, data: 2 }),
          );
        });
        this.destroy = vi.fn(() => this.iframe.remove());
        this.getIframe = () => this.iframe;
        players.push(this);
        queueMicrotask(() => this.events.onReady({ target: this }));
      }
    },
  });
  return {
    players,
    observers,
    hide: () => {
      visibility = "hidden";
      document.dispatchEvent(new Event("visibilitychange"));
    },
    show: () => {
      visibility = "visible";
      document.dispatchEvent(new Event("visibilitychange"));
    },
  };
}
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  loadYouTube.mockReset();
});
test("native pause survives tab return when an unstarted player never emitted its initial pause event", async () => {
  const f = install({ initialRatio: 0, silentInitialPause: true });
  render(<TrailerPlayer film={film} />);
  await waitFor(() => expect(f.players[0]?.pauseVideo).toHaveBeenCalled());
  await act(async () => f.observers[0].callback([{ intersectionRatio: 1 }]));
  await screen.findByRole("button", { name: "Pause trailer" });
  await act(async () => f.players[0].events.onStateChange({ data: 2 }));
  await screen.findByRole("button", { name: "Play trailer" });
  const plays = f.players[0].playVideo.mock.calls.length;
  await act(async () => f.hide());
  await act(async () => f.show());
  expect(f.players[0].playVideo).toHaveBeenCalledTimes(plays);
});
test("the sound label follows changes made through native player controls", async () => {
  const { players } = install();
  render(<TrailerPlayer film={film} />);
  await screen.findByRole("button", { name: "Pause trailer" });
  players[0].unMute();
  await screen.findByRole(
    "button",
    { name: "Mute trailer" },
    { timeout: 2000 },
  );
});
test("visible trailer starts muted; explicit pause and unmute controls use the player without autofocus", async () => {
  const { players } = install(),
    user = userEvent.setup();
  render(<TrailerPlayer film={film} />);
  await screen.findByRole("button", { name: "Pause trailer" });
  expect(players[0].mute).toHaveBeenCalled();
  expect(players[0].playerVars.controls).toBe(0);
  expect(
    screen.getByRole("button", { name: "Pause trailer" }).querySelector("svg"),
  ).toBeNull();
  expect(players[0].iframe.getAttribute("tabindex")).toBe("-1");
  expect(
    screen.getByRole("button", { name: "Unmute trailer" }).querySelector("svg"),
  ).toBeTruthy();
  expect(players[0].playVideo).toHaveBeenCalledTimes(1);
  expect(document.activeElement.tagName).toBe("BODY");
  await user.click(screen.getByRole("button", { name: "Unmute trailer" }));
  expect(players[0].unMute).toHaveBeenCalledTimes(1);
  await user.click(screen.getByRole("button", { name: "Pause trailer" }));
  await screen.findByRole("button", { name: "Play trailer" });
  expect(screen.getByText("Trailer paused.").className).toBe("playback-status");
  expect(screen.getByRole("button", { name: "Play trailer" }).textContent).toBe(
    "",
  );
  expect(players[0].pauseVideo).toHaveBeenCalled();
});
test("offscreen and hidden playback pauses; an explicit user pause survives tab return", async () => {
  const f = install(),
    user = userEvent.setup();
  render(<TrailerPlayer film={film} />);
  await screen.findByRole("button", { name: "Pause trailer" });
  await act(async () => f.observers[0].callback([{ intersectionRatio: 0.4 }]));
  await screen.findByRole("button", { name: "Play trailer" });
  await act(async () => f.observers[0].callback([{ intersectionRatio: 1 }]));
  await screen.findByRole("button", { name: "Pause trailer" });
  await user.click(screen.getByRole("button", { name: "Pause trailer" }));
  const plays = f.players[0].playVideo.mock.calls.length;
  await act(async () => f.hide());
  await act(async () => f.show());
  expect(f.players[0].playVideo).toHaveBeenCalledTimes(plays);
});
test("reduced motion waits for explicit Play and blocked autoplay does not loop", async () => {
  const { players } = install({ motion: true }),
    user = userEvent.setup();
  render(<TrailerPlayer film={film} />);
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Play trailer" }).disabled).toBe(
      false,
    ),
  );
  expect(players[0].playVideo).not.toHaveBeenCalled();
  expect(screen.getByText("Press Play to watch the trailer.")).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Play trailer" }));
  await screen.findByRole("button", { name: "Pause trailer" });
  act(() => players[0].events.onAutoplayBlocked());
  expect(screen.getByText("Press Play to watch the trailer.")).toBeTruthy();
});
test("finished trailers return to the poster without automatic replay and explicitly replay muted with reduced motion", async () => {
  const f = install({ motion: true }),
    user = userEvent.setup();
  render(<TrailerPlayer film={film} />);
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Play trailer" }).disabled).toBe(
      false,
    ),
  );
  await user.click(screen.getByRole("button", { name: "Play trailer" }));
  await screen.findByRole("button", { name: "Pause trailer" });
  await act(async () => f.players[0].events.onStateChange({ data: 0 }));
  await screen.findByRole("button", { name: "Replay trailer" });
  expect(f.players[0].destroy).toHaveBeenCalled();
  expect(screen.getByRole("img", { name: "First film poster" })).toBeTruthy();
  const plays = f.players[0].playVideo.mock.calls.length;
  await act(async () => {
    f.hide();
    f.show();
  });
  expect(f.players[0].playVideo).toHaveBeenCalledTimes(plays);
  // Late provider events cannot replace the terminal poster/replay state.
  await act(async () => f.players[0].events.onStateChange({ data: 2 }));
  expect(screen.getByRole("button", { name: "Replay trailer" })).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Replay trailer" }));
  await screen.findByRole("button", { name: "Pause trailer" });
  expect(f.players).toHaveLength(2);
  expect(f.players[1].muted).toBe(true);
});
test("buffering exposes pause and sound controls, and a stalled stream reaches bounded poster recovery", async () => {
  const f = install();
  render(<TrailerPlayer film={film} />);
  await screen.findByRole("button", { name: "Pause trailer" });
  vi.useFakeTimers();
  try {
    await act(async () => f.players[0].events.onStateChange({ data: 3 }));
    expect(screen.getByText("Buffering trailer…")).toBeTruthy();
    await act(async () => f.players[0].events.onStateChange({ data: 1 }));
    expect(screen.queryByText("Buffering trailer…")).toBeNull();
    await act(async () => f.players[0].events.onStateChange({ data: 3 }));
    expect(screen.getByText("Buffering trailer…")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Pause trailer" }).disabled).toBe(
      false,
    );
    await act(async () => vi.advanceTimersByTimeAsync(12000));
    expect(
      screen.getByRole("button", { name: "Try trailer again" }),
    ).toBeTruthy();
    expect(f.players[0].destroy).toHaveBeenCalled();
    await act(async () => f.players[0].events.onStateChange({ data: 1 }));
    expect(
      screen.getByRole("button", { name: "Try trailer again" }),
    ).toBeTruthy();
  } finally {
    vi.useRealTimers();
  }
});
test("player readiness times out to a poster when the provider never becomes ready", async () => {
  const f = install(),
    api = await loadYouTube();
  loadYouTube.mockResolvedValue({
    Player: class extends api.Player {
      constructor(node, options) {
        super(node, {
          ...options,
          events: { ...options.events, onReady: () => {} },
        });
      }
    },
  });
  vi.useFakeTimers();
  try {
    render(<TrailerPlayer film={film} />);
    await act(async () => {});
    expect(
      screen.getByRole("button", { name: "Loading trailer" }).disabled,
    ).toBe(true);
    await act(async () => vi.advanceTimersByTimeAsync(12000));
    expect(
      screen.getByRole("button", { name: "Try trailer again" }),
    ).toBeTruthy();
    expect(f.players[0].destroy).toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
  }
});
test("SDK failures retain the poster and explicit retry restores the muted player", async () => {
  const f = install(),
    user = userEvent.setup();
  const api = await loadYouTube();
  loadYouTube.mockRejectedValueOnce(Error("SDK offline"));
  render(<TrailerPlayer film={film} />);
  await screen.findByRole("button", { name: "Try trailer again" });
  expect(screen.getByRole("img", { name: "First film poster" })).toBeTruthy();
  loadYouTube.mockResolvedValue(api);
  await user.click(screen.getByRole("button", { name: "Try trailer again" }));
  await screen.findByRole("button", { name: "Pause trailer" });
  expect(f.players).toHaveLength(1);
  expect(f.players[0].muted).toBe(true);
});
test("failed embeds try a bounded alternate, then show a poster; switching/unmount destroys the old player", async () => {
  const { players } = install();
  const view = render(
    <TrailerPlayer
      film={{ ...film, trailers: [clip, { ...clip, key: "abcdefghijl" }] }}
    />,
  );
  await screen.findByRole("button", { name: "Pause trailer" });
  act(() => players[0].events.onError({ data: 101 }));
  await waitFor(() => expect(players).toHaveLength(2));
  expect(players[0].destroy).toHaveBeenCalled();
  act(() => players[1].events.onError({ data: 100 }));
  await screen.findByRole("img", { name: "First film poster" });
  expect(screen.queryByRole("button", { name: "Unmute trailer" })).toBeNull();
  view.unmount();
  expect(players[1].destroy).toHaveBeenCalled();
});
test("missing trailers never load YouTube and malformed references fail validation", () => {
  install();
  render(<TrailerPlayer film={{ ...film, trailers: [] }} />);
  expect(loadYouTube).not.toHaveBeenCalled();
  expect(screen.getByRole("img", { name: "First film poster" })).toBeTruthy();
  expect(() =>
    readShowcase({
      pending: false,
      films: [{ ...film, trailers: [{ ...clip, key: "https://bad.invalid" }] }],
    }),
  ).toThrow();
  expect(() => readShowcase({ pending: false, films: [film, film] })).toThrow();
});
test("showcase displays all staff choices independently of catalogue filters, keeps public context and stops the previous film on selection", async () => {
  const { players } = install(),
    user = userEvent.setup();
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      response({
        pending: false,
        films: [
          film,
          { ...film, id: 2, title: "Second film" },
          { ...film, id: 3, title: "Unscheduled film" },
        ],
      }),
    ),
  );
  const view = render(
    <MemoryRouter>
      <MovieShowcase query="cityId=1&date=2030-01-01&q=unrelated&token=private" />
    </MemoryRouter>,
  );
  await screen.findByRole("heading", { name: "First film" });
  expect(screen.getByRole("button", { name: /Unscheduled film/ })).toBeTruthy();
  expect(
    screen.getByRole("link", { name: "View showtimes" }).getAttribute("href"),
  ).toBe("/films/1?cityId=1&date=2030-01-01&q=unrelated");
  await screen.findByRole("button", { name: "Pause trailer" });
  await user.click(
    screen.getByRole("button", { name: "Featured film 2: Second film" }),
  );
  await screen.findByRole("heading", { name: "Second film" });
  expect(screen.getByText("Featured film 2 of 3: Second film")).toBeTruthy();
  expect(players[0].destroy).toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: "Next featured film" }));
  await screen.findByRole("heading", { name: "Unscheduled film" });
  await user.click(screen.getByRole("button", { name: "Next featured film" }));
  await screen.findByRole("heading", { name: "First film" });
  await user.click(
    screen.getByRole("button", { name: "Previous featured film" }),
  );
  await screen.findByRole("heading", { name: "Unscheduled film" });
  expect(
    screen.getByText("Featured film 3 of 3: Unscheduled film"),
  ).toBeTruthy();
  view.unmount();
});
