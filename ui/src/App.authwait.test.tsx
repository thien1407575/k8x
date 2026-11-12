/**
 * CS-18b acceptance tests — Connecting sub-state `auth-wait` in App
 * (openspec/changes/cs-18b-auth-wait/design.md §App wiring; ui-shell §4.2,
 * UXR-20).
 *
 * `connect` is a controllable fake (pending promise + captured `onProgress`),
 * `cancelConnect` records its calls, `watchPods` is a silent fake; everything
 * else runs in mock mode. Fake timers are switched on only AFTER the first
 * render has settled (the 800 ms grace and the countdown are timer-driven).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import App from "./App";
import type { ClusterDto, ConnectProgress, IpcError, WatchBatch, WatchPodsArgs } from "./lib/api";

type Pending = {
  context: string | undefined;
  onProgress: ((p: ConnectProgress) => void) | undefined;
  resolve: (dto: ClusterDto) => void;
  reject: (err: IpcError) => void;
};

const fake = vi.hoisted(() => ({
  pending: [] as unknown[],
  cancels: [] as Array<string | undefined>,
}));

vi.mock("./lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./lib/api")>();
  return {
    ...actual,
    connect: (context?: string, onProgress?: (p: ConnectProgress) => void) =>
      new Promise<ClusterDto>((resolve, reject) => {
        fake.pending.push({ context, onProgress, resolve, reject } satisfies Pending);
      }),
    cancelConnect: async (context?: string) => {
      fake.cancels.push(context);
    },
    watchPods: async (args: WatchPodsArgs, onBatch: (b: WatchBatch) => void) => {
      void onBatch;
      return { subscriptionId: `w-${args.clusterId}`, unwatch: async () => undefined };
    },
  };
});

const pendings = () => fake.pending as Pending[];
const lastPending = () => pendings()[pendings().length - 1];
const banner = () => screen.getByTestId("banner-pill");

const WAIT_COPY = "Waiting for browser login… (exec plugin/MFA)";

function dto(name: string, ns = "default"): ClusterDto {
  return { id: name, contextName: name, defaultNamespace: ns };
}

/** Render with real timers, wait for the picker, then switch to fake timers. */
async function renderReady() {
  render(<App />);
  await screen.findByTestId("context-picker");
  vi.useFakeTimers();
}

async function pick(name: string) {
  const before = pendings().length;
  await act(async () => {
    fireEvent.change(screen.getByTestId("context-picker"), { target: { value: name } });
  });
  expect(pendings().length).toBe(before + 1);
  expect(lastPending().context).toBe(name);
}

function progress(context: string | null, timeoutSecs = 120, phase = "awaitingCredentials") {
  act(() => {
    lastPending().onProgress?.({ context, phase, timeoutSecs } as ConnectProgress);
  });
}

function advance(ms: number) {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
}

async function settle(fn: () => void) {
  await act(async () => {
    fn();
  });
}

beforeEach(() => {
  fake.pending.length = 0;
  fake.cancels.length = 0;
});
afterEach(() => {
  vi.useRealTimers();
});

describe("App — Connecting auth-wait (CS-18b)", () => {
  it("passes an onProgress callback to connect", async () => {
    await renderReady();
    await pick("prod-eu-west");
    expect(typeof lastPending().onProgress).toBe("function");
  });

  it("shows plain Connecting first, then auth-wait with Cancel and countdown after the 800 ms grace", async () => {
    await renderReady();
    await pick("prod-eu-west");
    expect(banner().textContent).toContain("Connecting prod-eu-west…");

    progress("prod-eu-west", 120);
    advance(799);
    expect(banner().textContent).not.toContain(WAIT_COPY);

    advance(1);
    expect(banner().textContent).toContain(WAIT_COPY);
    expect(banner().textContent).toContain("prod-eu-west");
    const countdown = within(banner()).getByTestId("auth-wait-countdown");
    expect(countdown.textContent).toBe("2:00");
    const cancel = within(banner()).getByRole("button", { name: "Cancel" });
    expect(cancel.getAttribute("data-testid")).toBe("connect-cancel");

    advance(1000);
    expect(within(banner()).getByTestId("auth-wait-countdown").textContent).toBe("1:59");
  });

  it("ignores progress for another context and unknown phases", async () => {
    await renderReady();
    await pick("prod-eu-west");
    progress("kind-k8x-test", 120);
    progress("prod-eu-west", 120, "someFuturePhase");
    advance(2000);
    expect(banner().textContent).not.toContain(WAIT_COPY);
    expect(banner().textContent).toContain("Connecting prod-eu-west…");
  });

  it("a connect that finishes inside the grace never flashes auth-wait", async () => {
    await renderReady();
    await pick("prod-eu-west");
    progress("prod-eu-west", 120);
    advance(300);
    await settle(() => lastPending().resolve(dto("prod-eu-west", "checkout")));
    advance(1000);
    expect(banner().textContent).not.toContain(WAIT_COPY);
    expect(banner().textContent).toContain("connected");
  });

  it("Cancel calls cancelConnect(ctx) and returns to No cluster — never Disconnected or an error", async () => {
    await renderReady();
    await pick("prod-eu-west");
    progress("prod-eu-west", 120);
    advance(800);
    await settle(() => {
      fireEvent.click(within(banner()).getByRole("button", { name: "Cancel" }));
    });
    expect(fake.cancels).toEqual(["prod-eu-west"]);
    expect(banner().textContent).toBe("No cluster");
    // Picker back on the placeholder so the same context can be picked again.
    expect((screen.getByTestId("context-picker") as HTMLSelectElement).value).toBe("");

    // Rust then rejects the pending call with `cancelled` — must stay quiet.
    await settle(() =>
      lastPending().reject({ kind: "cancelled", message: "connect to `prod-eu-west` was cancelled" }),
    );
    expect(banner().textContent).toBe("No cluster");
    expect(screen.queryByTestId("reconnect")).toBeNull();
    expect(screen.queryByTestId("error-state")).toBeNull();
  });

  it("a Rust-side timeout (auth error) after auth-wait ends in Disconnected with Reconnect", async () => {
    await renderReady();
    await pick("prod-eu-west");
    progress("prod-eu-west", 120);
    advance(800);
    expect(banner().textContent).toContain(WAIT_COPY);
    await settle(() =>
      lastPending().reject({
        kind: "auth",
        message:
          "timed out after 120s waiting for credentials from exec plugin `kubelogin` — finish the browser/MFA login, then Reconnect",
      }),
    );
    expect(banner().textContent).toContain("Disconnected — prod-eu-west");
    expect(banner().textContent).not.toContain(WAIT_COPY);
    expect(screen.getByTestId("reconnect")).toBeTruthy();
    expect(screen.getByTestId("error-state").textContent).toContain("timed out after 120s");
  });

  it("a cancelled rejection the user did not ask for (superseded / reload) returns to No cluster quietly", async () => {
    await renderReady();
    await pick("prod-eu-west");
    await settle(() =>
      lastPending().reject({ kind: "cancelled", message: "connect to `prod-eu-west` was cancelled" }),
    );
    expect(banner().textContent).toBe("No cluster");
    expect(screen.queryByTestId("reconnect")).toBeNull();
    expect(screen.queryByTestId("error-state")).toBeNull();
    expect((screen.getByTestId("context-picker") as HTMLSelectElement).value).toBe("");
  });

  it("picking another context while waiting cancels the pending connect first", async () => {
    await renderReady();
    await pick("prod-eu-west");
    progress("prod-eu-west", 120);
    advance(800);
    await pick("kind-k8x-test");
    expect(fake.cancels).toEqual(["prod-eu-west"]);
    expect(banner().textContent).toContain("Connecting kind-k8x-test…");
    expect(banner().textContent).not.toContain(WAIT_COPY);

    await settle(() => lastPending().resolve(dto("kind-k8x-test")));
    expect(banner().textContent).toContain("kind-k8x-test");
    expect(banner().textContent).toContain("connected");
  });

  it("a successful login clears auth-wait and shows Connected", async () => {
    await renderReady();
    await pick("prod-eu-west");
    progress("prod-eu-west", 120);
    advance(800);
    expect(banner().textContent).toContain(WAIT_COPY);
    await settle(() => lastPending().resolve(dto("prod-eu-west", "checkout")));
    expect(banner().textContent).not.toContain(WAIT_COPY);
    expect(banner().textContent).toContain("connected");
    expect(fake.cancels).toEqual([]);
  });
});
