import { Theme } from "@radix-ui/themes";
import { Monitor } from "lucide-react";
import { useEffect, useLayoutEffect, useState, useSyncExternalStore, type ReactElement } from "react";

import { NavigationFrame } from "@web/shared/ui/components/navigation.js";
import { SearchShortcut } from "@web/shared/ui/components/search-shortcut.js";
import { WorkspaceLoading } from "@web/shared/ui/components/workspace-loading.js";
import { currentPage } from "@web/shared/ui/navigation.js";

import type { Page } from "@web/shared/ui/navigation.types.js";

const loadProject = () => import("@web/app/routes/project-page.js");
const loadOperations = () => import("@web/app/routes/operations-page.js");

function WorkspaceContent({ page }: { page: Page }): ReactElement {
  // Keep the project store and pending saves alive, without initializing a project for Operations alone.
  const [Project, setProject] = useState<Awaited<ReturnType<typeof loadProject>>["default"]>();
  const [Operations, setOperations] = useState<Awaited<ReturnType<typeof loadOperations>>["default"]>();
  const [failed, setFailed] = useState<Page>();
  const operations = page === "operations";
  useEffect(() => {
    let active = true;
    async function load() {
      if (operations && !Operations) {
        const module = await loadOperations();
        if (active) setOperations(() => module.default);
      } else if (!operations && !Project) {
        const module = await loadProject();
        if (active) setProject(() => module.default);
      }
    }
    void load().catch(() => { if (active) setFailed(page); });
    return () => { active = false; };
  }, [page, operations, Project, Operations]);

  return <>
    {Project && <Project page={page} />}
    {operations && Operations && <Operations />}
    {!(operations ? Operations : Project) && (failed === page
      ? <p role="alert">Could not load this page. <button type="button" onClick={() => location.reload()}>Reload</button></p>
      : <WorkspaceLoading page={page} />)}
  </>;
}

const desktop = window.matchMedia("(min-width: 1024px)");
function subscribe(notify: () => void): () => void {
  desktop.addEventListener("change", notify);
  return () => desktop.removeEventListener("change", notify);
}

function subscribePage(notify: () => void): () => void {
  window.addEventListener("popstate", notify);
  window.addEventListener("workspace-navigation", notify);
  return () => {
    window.removeEventListener("popstate", notify);
    window.removeEventListener("workspace-navigation", notify);
  };
}

export function Application(): ReactElement {
  const page = useSyncExternalStore(subscribePage, currentPage);
  useLayoutEffect(() => { document.body.dataset.screen = page; }, [page]);
  const wide = useSyncExternalStore(subscribe, () => desktop.matches);
  if (!wide) return <main className="small-screen"><Monitor /><h1>Open MonoAtlas on desktop</h1>
    <p>The explorer needs a window at least 1024 pixels wide to show all three panels.</p></main>;
  return <Theme appearance="light" accentColor="iris" grayColor="slate" radius="medium" panelBackground="solid">
    <NavigationFrame page={page}>
      <SearchShortcut page={page}><WorkspaceContent page={page} /></SearchShortcut>
    </NavigationFrame>
  </Theme>;
}
