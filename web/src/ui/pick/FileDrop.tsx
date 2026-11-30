// A file, dropped or chosen: a zone with a real file input over it (named by the label, so the keyboard and screen
// readers use it as any file input), and once a file is there its name and size with a way to take it out again.
import { FileCheck2, Upload } from "lucide-react";
import { useEffect, useRef, useState, type DragEvent, type ReactNode } from "react";
import { PickField, cx, useFieldIds, type FieldText } from "./field";

export interface FileDropProps extends Omit<FieldText, "hideLabel"> {
  /** as a file input's accept: ".zip,application/zip" */
  accept?: string;
  file: File | null;
  onChange: (f: File | null) => void;
  disabled?: boolean;
  /** more about the chosen file, under its name */
  describe?: (f: File) => ReactNode;
}

/** A size in bytes, short: "812 B", "14.2 KB", "3.4 MB". */
export function fileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let n = bytes / 1024;
  let i = 0;
  while (n >= 1024 && i < units.length - 1) { n /= 1024; i++; }
  return `${n >= 100 ? n.toFixed(0) : n.toFixed(1)} ${units[i]}`;
}

/** Whether a file's name or type is one of `accept`'s (an empty accept takes anything). */
export function accepts(accept: string | undefined, name: string, type: string): boolean {
  const list = (accept ?? "").split(",").map((x) => x.trim().toLowerCase()).filter(Boolean);
  if (!list.length) return true;
  const n = name.toLowerCase();
  const t = type.toLowerCase();
  return list.some((a) => (a.startsWith(".") ? n.endsWith(a) : a.endsWith("/*") ? t.startsWith(a.slice(0, -1)) : t === a));
}

export function FileDrop({ label, accept, file, onChange, hint, error, disabled, describe }: FileDropProps) {
  const f = useFieldIds(hint, error);
  const inputId = `${f.id}-input`;
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  // a file taken out by the page (after an upload) also leaves the input, so the same file can be chosen again
  useEffect(() => { if (!file && input.current) input.current.value = ""; }, [file]);
  const take = (next: File | null) => {
    if (next && !accepts(accept, next.name, next.type)) { setRefused(`${next.name} is not a file this takes (${accept}).`); return; }
    setRefused(null);
    onChange(next);
  };
  const onDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setOver(false);
    if (!disabled) take(e.dataTransfer.files?.[0] ?? null);
  };
  const shownError = error ?? refused ?? undefined;
  return (
    <PickField label={label} hint={hint} error={shownError} labelId={f.labelId} htmlFor={inputId} hintId={f.hintId}>
      <div className={cx("kw-drop", over && "over", file && "has", !!shownError && "invalid", disabled && "disabled")}
        onDragOver={(e) => { if (!disabled) { e.preventDefault(); setOver(true); } }} onDragLeave={() => setOver(false)} onDrop={onDrop}>
        <input ref={input} id={inputId} className="kw-drop-input" type="file" accept={accept} disabled={disabled} aria-describedby={shownError || hint ? f.hintId : undefined}
          onChange={(e) => take(e.target.files?.[0] ?? null)} />
        {file ? (
          <div className="kw-drop-file">
            <FileCheck2 className="kw-drop-icon" size={20} aria-hidden />
            <div className="kw-drop-text">
              <span className="kw-drop-name">{file.name}</span>
              <span className="kw-drop-meta">{fileSize(file.size)}</span>
              {describe && <span className="kw-drop-more">{describe(file)}</span>}
            </div>
            <button type="button" className="k-btn k-btn-s k-btn-ghost kw-drop-remove" disabled={disabled} onClick={() => { take(null); input.current?.focus(); }}>Remove</button>
          </div>
        ) : (
          <div className="kw-drop-empty" aria-hidden>
            <Upload className="kw-drop-icon" size={20} />
            <span>{over ? "Drop it here" : <>Drop a file here or <span className="kw-drop-choose">choose one</span></>}</span>
          </div>
        )}
      </div>
    </PickField>
  );
}
