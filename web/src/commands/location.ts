// The palette opens /commands?command=... even when the console is already on screen.
import { useSearchParams } from "react-router-dom";

export function useCommandLocation() {
  const [params, setParams] = useSearchParams();
  const set = (name: string, value: string | null) => setParams((previous) => {
    const next = new URLSearchParams(previous);
    if (value === null) next.delete(name);
    else next.set(name, value);
    return next;
  }, { replace: true });
  const tab: "forms" | "console" = params.get("tab") === "console" ? "console" : "forms";
  return {
    tab,
    setTab: (tab: "forms" | "console") => set("tab", tab === "console" ? "console" : null),
    picked: params.get("command"),
    setPicked: (command: string) => set("command", command),
  };
}
