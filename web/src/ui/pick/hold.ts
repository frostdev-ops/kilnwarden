// "Hold to confirm" as a state machine, apart from the button that draws it. A press starts the hold; held for
// `holdMs` it confirms. A press that is let go early, or an activation that is not a press at all (a screen reader's
// or a switch's click), arms it for five seconds instead: a second press confirms. So nobody has to hold to get
// through, and a double-click does not get through by accident: the second press counts only after `ARM_GAP_MS`.

export type HoldPhase = "idle" | "holding" | "armed";
export type HoldNote = "" | "keep" | "again";

export interface HoldState { phase: HoldPhase; since: number; note: HoldNote }

export type HoldEvent =
  | { type: "down"; at: number }
  | { type: "tick"; at: number; holdMs: number }
  | { type: "up"; at: number; holdMs: number }
  | { type: "click"; at: number }
  | { type: "timeout"; at: number }
  | { type: "cancel" };

export const HOLD_IDLE: HoldState = { phase: "idle", since: 0, note: "" };
/** How long an armed button waits for the second activation. */
export const ARMED_MS = 5000;
/** How soon after arming a second press counts (sooner is the same double-click, or the press's own click). */
export const ARM_GAP_MS = 450;

/** How far a pointer may wander from where it pressed (a finger's tremble) before the press no longer counts. */
export const HOLD_SLOP_PX = 10;

export interface HoldPoint { x: number; y: number }
export interface HoldBox { left: number; top: number; right: number; bottom: number }

/** Whether a press that began at `from` has become a scroll or a drag away: farther than the slop from where it began,
 *  or off the button. Such a press lets go (a hold) or no longer counts (the second press of an armed button). */
export function holdStrayed(from: HoldPoint, at: HoldPoint, box: HoldBox): boolean {
  if (Math.hypot(at.x - from.x, at.y - from.y) > HOLD_SLOP_PX) return true;
  return at.x < box.left || at.x > box.right || at.y < box.top || at.y > box.bottom;
}

/** How far a hold has come, 0 to 1. */
export function holdProgress(state: HoldState, at: number, holdMs: number): number {
  if (state.phase !== "holding") return 0;
  return Math.max(0, Math.min(1, (at - state.since) / Math.max(1, holdMs)));
}

/** The next state, and whether this event confirmed. */
export function holdStep(state: HoldState, event: HoldEvent): { state: HoldState; confirm: boolean } {
  const stay = { state, confirm: false };
  switch (event.type) {
    case "down":
      return state.phase === "idle" ? { state: { phase: "holding", since: event.at, note: "" }, confirm: false } : stay;
    case "tick":
      return state.phase === "holding" && event.at - state.since >= event.holdMs ? { state: HOLD_IDLE, confirm: true } : stay;
    case "up":
      if (state.phase !== "holding") return stay;
      return event.at - state.since >= event.holdMs ? { state: HOLD_IDLE, confirm: true } : { state: { phase: "armed", since: event.at, note: "again" }, confirm: false };
    case "click":
      if (state.phase === "armed") {
        const age = event.at - state.since;
        return age < ARM_GAP_MS ? stay : { state: HOLD_IDLE, confirm: age < ARMED_MS };
      }
      return state.phase === "idle" ? { state: { phase: "armed", since: event.at, note: "again" }, confirm: false } : stay;
    case "timeout":
      return state.phase === "armed" && event.at - state.since >= ARMED_MS ? { state: HOLD_IDLE, confirm: false } : stay;
    case "cancel":
      if (state.phase === "armed") return { state: HOLD_IDLE, confirm: false };
      return state.phase === "holding" ? { state: { phase: "idle", since: state.since, note: "keep" }, confirm: false } : stay;
    default:
      return stay;
  }
}
