import { Theme } from "@radix-ui/themes";
import { Monitor } from "lucide-react";
import { useSyncExternalStore, type ReactElement } from "react";

const desktop = window.matchMedia("(min-width: 1024px)");
function subscribe(notify: () => void): () => void {
  desktop.addEventListener("change", notify);
  return () => desktop.removeEventListener("change", notify);
}

export function Application({ children }: { children: ReactElement }): ReactElement {
  const wide = useSyncExternalStore(subscribe, () => desktop.matches);
  if (!wide) return <main className="small-screen"><Monitor /><h1>Open MonoAtlas on desktop</h1>
    <p>The explorer needs a window at least 1024 pixels wide to show all three panels.</p></main>;
  return <Theme appearance="light" accentColor="iris" grayColor="slate" radius="medium" panelBackground="solid">{children}</Theme>;
}
