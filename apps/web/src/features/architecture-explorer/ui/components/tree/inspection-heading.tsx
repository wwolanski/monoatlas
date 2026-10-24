import { Cross2Icon } from "@radix-ui/react-icons";
import { Tooltip } from "@radix-ui/themes";
import { ArrowUpRight, ScanEye } from "lucide-react";

import type { ReactElement } from "react";

interface InspectionHeadingProps { label: string; owner?: string; imports?: boolean; onClear: () => void; }

export function InspectionHeading({ label, owner, imports = false, onClear }: InspectionHeadingProps): ReactElement {
  const Icon = imports ? ArrowUpRight : ScanEye;
  return <div className="inspection-heading" role="status">
    <div className="inspection-mode-pill"><Icon size={15} className="inspection-mode-icon" aria-hidden="true" /><span>Inspecting:</span><strong title={label}>{label}</strong>{owner && <span className="inspection-owner">{owner}</span>}
      <Tooltip content="Exit inspection and restore the full tree"><button type="button" className="import-projection-clear" aria-label={imports ? "Clear import direction highlights" : "Clear policy projection"} onClick={onClear}><Cross2Icon /></button></Tooltip>
    </div>
  </div>;
}
