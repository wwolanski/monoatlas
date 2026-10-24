import { ChevronDownIcon, InfoCircledIcon } from "@radix-ui/react-icons";
import { Button, Dialog, Flex, Popover, RadioGroup } from "@radix-ui/themes";
import { useEffect, useRef, useState, type ReactElement } from "react";

import { SemanticMark } from "@web/shared/ui/architecture/architecture-visuals.js";
import { ChoiceExplanationContent } from "@web/shared/ui/architecture/choice-explanation-dialog.js";
import { BorderBeam } from "@web/shared/ui/border-beam.js";

import type { SemanticIdentity } from "@repoatlas/analyzer/architecture";
import type { ChoiceExplanation } from "@web/shared/ui/architecture/model/choice-explanation.types.js";

interface SelectChoice {
  value: string;
  label: string;
  identity?: SemanticIdentity;
  explain?: () => ChoiceExplanation;
}

/** A dialog popup allows disabled radio choices and independent, keyboard-accessible Info buttons. */
export function ArchitectureChoiceSelect({ label, value, choices, onValueChange, attention }: {
  label: string; value: string; choices: readonly SelectChoice[]; onValueChange: (value: string) => void;
  attention?: { revision: number; onAcknowledge: () => void };
}): ReactElement {
  const [open, setOpen] = useState(false);
  const [explanation, setExplanation] = useState<ChoiceExplanation | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  const openingExplanation = useRef(false);
  const attentionRevision = attention?.revision;
  useEffect(() => {
    if (attentionRevision === undefined) return;
    trigger.current?.focus({ preventScroll: true });
    trigger.current?.scrollIntoView({ block: "center", inline: "nearest" });
  }, [attentionRevision]);
  const selected = choices.find((choice) => choice.value === value);
  const changeOpen = (next: boolean): void => {
    setOpen(next);
    if (next) attention?.onAcknowledge();
  };
  const showExplanation = (choice: SelectChoice): void => {
    if (!choice.explain) return;
    openingExplanation.current = true;
    setExplanation(choice.explain());
    setOpen(false);
  };
  return <div className="field">
    <Popover.Root open={open} onOpenChange={changeOpen}>
      <Popover.Trigger><Button ref={trigger} type="button" role="combobox" aria-label={label} variant="surface" color="gray" className="field-select choice-select-trigger" onKeyDown={(event) => {
        if (["ArrowDown", "ArrowUp"].includes(event.key)) { event.preventDefault(); changeOpen(true); }
      }}><span className="select-option">{selected?.identity && <SemanticMark identity={selected.identity} className="select-identity" />}<span>{selected?.label ?? value}</span></span><ChevronDownIcon />{attention && <BorderBeam key={attention.revision} duration={3.5} />}</Button></Popover.Trigger>
      <Popover.Content ref={popup} size="1" align="start" sideOffset={5} className="architecture-choice-popup" aria-label={`${label} choices`} onCloseAutoFocus={(event) => {
        const focused = document.activeElement;
        // Delayed cleanup must not reclaim focus after another control has opened.
        if (openingExplanation.current || (focused && focused !== document.body && focused !== trigger.current && !popup.current?.contains(focused))) event.preventDefault();
      }}>
        <Flex gap="3">
          <RadioGroup.Root className="architecture-choice-options" aria-label={label} value={value} onValueChange={(next) => { onValueChange(next); setOpen(false); }}>
            {choices.map((choice) => <RadioGroup.Item key={choice.value} value={choice.value} disabled={Boolean(choice.explain)} onClick={() => setOpen(false)} className="architecture-choice-radio"><span className="select-option" data-unavailable={Boolean(choice.explain)}>{choice.identity && <SemanticMark identity={choice.identity} className="select-identity" />}<span>{choice.label}</span></span></RadioGroup.Item>)}
          </RadioGroup.Root>
          {choices.some((choice) => choice.explain) && <Flex direction="column" className="architecture-choice-info">
            {choices.map((choice) => <Flex key={choice.value} align="center" className="architecture-choice-info-cell">
              {choice.explain && <Button type="button" size="1" variant="ghost" className="choice-info" aria-label={`Info: ${choice.label} · ${label}`} onClick={() => showExplanation(choice)}><InfoCircledIcon />Info</Button>}
            </Flex>)}
          </Flex>}
        </Flex>
      </Popover.Content>
    </Popover.Root>
    <Dialog.Root open={explanation !== null} onOpenChange={(next) => { if (!next) setExplanation(null); }}>
      {explanation && <ChoiceExplanationContent explanation={explanation} onCloseAutoFocus={(event) => { event.preventDefault(); openingExplanation.current = false; trigger.current?.focus(); }} />}
    </Dialog.Root>
  </div>;
}
