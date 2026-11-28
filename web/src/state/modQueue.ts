// The Mods page's drop queue (0.1.5): files dropped or chosen with "Add mods" are checked one at a time (read and hashed
// in slices, uploaded in chunks, then the server says what each is). Pure helpers, so the unit tests can run them.
import { isApiError } from "../api/http";
import type { Detected, PackagePlan } from "../api/ops";

export type DropState = "waiting" | "hashing" | "uploading" | "checking" | "checked" | "refused" | "failed" | "proof" | "cancelled";

export interface DropItem {
  key: string;
  name: string;
  size: number;
  state: DropState;
  /** 0..1 while reading or uploading */
  progress: number;
  message?: string;
  /** what the server found, for a refusal (client_only, not_stageable, ...) */
  detected?: Detected | null;
  plan?: PackagePlan;
}

/** A file the browser can refuse before sending a byte (the server checks everything again); null when it may go. */
export function precheck(name: string, size: number, maxBytes: number, folder = false): string | null {
  if (folder) return "A folder can't be added as it is: zip the mod's folder (the one with its kiln.mod.json) and add the zip.";
  if (size <= 0) return "This file is empty.";
  if (maxBytes > 0 && size > maxBytes) return `This file is larger than the server takes (${mib(maxBytes)}; updates.json maxUploadBytes).`;
  const ext = name.toLowerCase().split(".").pop() ?? "";
  if (ext === "7z" || ext === "rar") return `The panel reads zip archives only: unpack this .${ext} and zip the mod's folder.`;
  return null;
}

const mib = (n: number) => `${(n / (1 << 20)).toFixed(0)} MiB`;

/** What a failed check means for its item. */
export function outcome(e: unknown): Pick<DropItem, "state" | "message" | "detected"> {
  if (e instanceof DOMException && e.name === "AbortError") return { state: "cancelled", message: "Cancelled.", detected: null };
  if (isApiError(e) && e.code === "reauth_required")
    return { state: "proof", message: "Confirm it's you in the dialog, then press Retry. Nothing was uploaded.", detected: null };
  if (isApiError(e) && e.detail && typeof e.detail.detected === "object" && e.detail.detected)
    return { state: "refused", message: e.message, detected: e.detail.detected as Detected };
  if (isApiError(e) && (e.code === "archive" || e.code === "checksum" || e.code === "bad_signature" || e.code === "wrong_package"))
    return { state: "refused", message: e.message, detected: null };
  if (isApiError(e) && e.code === "owner_only")
    return { state: "refused", message: "Only an owner account, or a role the owner gave updates.install, may add mods.", detected: null };
  return { state: "failed", message: isApiError(e) || e instanceof Error ? e.message : String(e), detected: null };
}

/** The status line of an item. */
export function statusText(i: DropItem): string {
  const pct = `${Math.floor(i.progress * 100)}%`;
  switch (i.state) {
    case "waiting": return "Waiting";
    case "hashing": return `Reading ${pct}`;
    case "uploading": return `Uploading ${pct}`;
    case "checking": return "Checking";
    case "checked": return "Checked: review it below, then stage it";
    case "refused": return "Not added";
    case "failed": return "Failed";
    case "proof": return "Confirm it's you";
    case "cancelled": return "Cancelled";
  }
}

/** Whether the item is still being worked on (waiting or in flight). */
export const busy = (s: DropState) => s === "waiting" || s === "hashing" || s === "uploading" || s === "checking";

/** The dropped entries: files, and folders marked (a browser can't upload a folder as one file). */
export function dropped(dt: DataTransfer): { file: File | null; name: string; size: number; folder: boolean }[] {
  const out: { file: File | null; name: string; size: number; folder: boolean }[] = [];
  const items = dt.items ? [...dt.items] : [];
  if (items.length) {
    for (const it of items) {
      if (it.kind !== "file") continue;
      const entry = (it as DataTransferItem & { webkitGetAsEntry?: () => { isDirectory: boolean; name: string } | null }).webkitGetAsEntry?.();
      const f = it.getAsFile();
      if (entry?.isDirectory) out.push({ file: null, name: entry.name, size: 0, folder: true });
      else if (f) out.push({ file: f, name: f.name, size: f.size, folder: false });
    }
    return out;
  }
  for (const f of [...(dt.files ?? [])]) out.push({ file: f, name: f.name, size: f.size, folder: false });
  return out;
}
