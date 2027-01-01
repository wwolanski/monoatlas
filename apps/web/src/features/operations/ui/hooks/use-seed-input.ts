import { useCallback, useMemo, useRef, useState } from "react";

import type { Dispatch, SetStateAction } from "react";

export function useSeedInput(readSeedPreview: () => string, usesStdin: boolean): {
  seedSource: string; seedEditorOpen: boolean; setSeedEditorOpen: Dispatch<SetStateAction<boolean>>; seedLoadError: string;
  seedTooLarge: boolean; seedInput: string | null; importSeed: (file: File) => Promise<void>; resetSeed: () => void; changeSeed: (value: string) => void;
} {
  const [seedSource, setSeedSource] = useState(readSeedPreview);
  const [seedEditorOpen, setSeedEditorOpen] = useState(!seedSource);
  const [seedLoadError, setSeedLoadError] = useState("");
  const seedLoad = useRef(0);
  const seedTooLarge = useMemo(() => new Blob([seedSource]).size > 4 * 1024 * 1024, [seedSource]);
  const seedInput = useMemo((): string | null => {
    if (!usesStdin || seedTooLarge || seedLoadError || !seedSource.trim()) return null;
    try {
      const parsed: unknown = JSON.parse(seedSource);
      return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed) ? JSON.stringify(parsed) : null;
    } catch { return null; }
  }, [usesStdin, seedSource, seedLoadError, seedTooLarge]);
  const importSeed = async (file: File): Promise<void> => {
    const request = ++seedLoad.current;
    setSeedLoadError("");
    if (file.size > 4 * 1024 * 1024) {
      setSeedLoadError("Choose a design smaller than 4 MiB.");
      return;
    }
    try {
      const source = await file.text();
      if (request === seedLoad.current) { setSeedSource(source); setSeedEditorOpen(false); }
    } catch {
      if (request === seedLoad.current) setSeedLoadError(`Could not read ${file.name}. Choose the file again or paste the design.`);
    }
  };

  const resetSeed = useCallback((): void => {
    setSeedSource(readSeedPreview());
    setSeedLoadError("");
    seedLoad.current += 1;
  }, [readSeedPreview]);
  const changeSeed = (value: string): void => {
    seedLoad.current += 1;
    setSeedLoadError("");
    setSeedSource(value);
  };
  return { seedSource, seedEditorOpen, setSeedEditorOpen, seedLoadError, seedTooLarge, seedInput, importSeed, resetSeed, changeSeed };
}
