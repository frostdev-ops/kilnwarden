// Saving an existing schedule through its editor preserves the exact instant and countdown.
import { expect, spyOn, test } from "bun:test";
import type { Schedule, ScheduleInput } from "../src/api/ops";
import { install } from "./minidom";

test.each([
  { name: "saving an existing restart preserves the later DST occurrence and countdown seconds", at: "2030-11-03T06:30:45.000Z", skipHour: false },
  { name: "a skipped local hour cannot be saved", at: "2030-03-10T06:30:00.000Z", skipHour: true },
])("$name", async ({ at, skipHour }) => {
  const doc = install();
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
  const { MemoryRouter } = await import("react-router-dom");
  const { session } = await import("../src/app/context");
  const { ops } = await import("../src/app/ops");
  const { SchedulesPage } = await import("../src/pages/Schedules");
  const oldZone = process.env.TZ;
  const previousMe = session.getState().me;
  const s: Schedule = {
    id: "a", name: "Nightly restart", enabled: true, kind: "restart", when: { type: "once", at }, timeZone: "UTC",
    skipWhenEmpty: false, missed: "skip", catchUpMinutes: 60, params: { countdownSeconds: 15 },
    actor: { id: "u", name: "Owner" }, created: at, updated: at, updatedBy: null,
    lastSlot: null, skipSlot: null, lastRun: null, nextRun: at, nextFire: at,
  };
  const data = { schedules: [s], restart: null, now: at, timeZones: ["UTC", "local"], localZone: "UTC" };
  const list = spyOn(ops, "schedules").mockResolvedValue(data);
  let submitted: ScheduleInput | undefined;
  const save = spyOn(ops, "updateSchedule").mockImplementation(async (_id, input) => { submitted = input; return s; });
  const qc = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: false } } });
  qc.setQueryData(["schedules"], data);
  const host = doc.createElement("div");
  doc.body.appendChild(host);
  const root = createRoot(host as unknown as HTMLElement);
  try {
    process.env.TZ = "America/New_York";
    session.setState({ me: { id: "u", name: "Owner", owner: true, roles: [], permissions: [], commandLevel: "admin", twoFactor: false,
      recoveryCodesLeft: 0, restriction: null, session: { handle: "s", via: "password", expires: at } } });
    act(() => root.render(<QueryClientProvider client={qc}><MemoryRouter><SchedulesPage /></MemoryRouter></QueryClientProvider>));
    act(() => host.querySelector('[aria-label="Edit Nightly restart"]')!.click());
    const modal = doc.querySelector(".wa-modal")!;
    const saveButton = modal.querySelectorAll("button").find((b) => b.textContent === "Save")!;
    if (skipHour) {
      act(() => modal.querySelector(".kw-dt")!.click());
      const hours = modal.querySelector('[aria-label="Hour"]')!;
      act(() => hours.querySelectorAll("button")[2].click());
      expect(saveButton.disabled).toBe(true);
      act(() => hours.querySelectorAll("button")[3].click());
      expect(saveButton.disabled).toBe(false);
    }
    await act(async () => { saveButton.click(); });
    expect({ when: submitted?.when, countdown: submitted?.params.countdownSeconds }).toEqual({
      when: skipHour ? { type: "once", at: "2030-03-10T07:30:00.000Z" } : s.when, countdown: 15,
    });
  } finally {
    act(() => root.unmount());
    qc.clear();
    session.setState({ me: previousMe });
    save.mockRestore();
    list.mockRestore();
    if (oldZone === undefined) delete process.env.TZ; else process.env.TZ = oldZone;
  }
});
