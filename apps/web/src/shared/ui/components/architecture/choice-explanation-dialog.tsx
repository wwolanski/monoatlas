import { ArrowRightIcon, CheckCircledIcon, Cross2Icon, InfoCircledIcon, LockClosedIcon } from "@radix-ui/react-icons";
import { Badge, Box, Button, Card, Dialog, Flex, IconButton, Tabs, Text } from "@radix-ui/themes";
import { useState, type ReactElement } from "react";

import { SemanticMark } from "@web/shared/ui/components/architecture/architecture-visuals.js";
import styles from "@web/shared/ui/components/architecture/choice-explanation-dialog.module.css";

import type { ArchitectureChoiceExplanation, ArchitectureExplanationNode } from "@monoatlas/analyzer/architecture";

function DependencyNode({ node }: { node: ArchitectureExplanationNode }): ReactElement {
  return <Box className={styles.dependencyNode}>
    <Flex align="center" gap="2">{node.identity && <SemanticMark identity={node.identity} />}<Text size="2" weight="medium">{node.label}</Text></Flex>
    <Flex gap="1" wrap="wrap" mt="2">{node.values.map((value, index) => <span className={styles.dependencyValue} key={`${value}:${node.values.slice(0, index).filter((candidate) => candidate === value).length}`}>{index > 0 && <Text size="1" color="gray">or</Text>}<Badge size="2" color="gray" variant="soft">{value}</Badge></span>)}</Flex>
    <Text as="p" size="1" color="gray" mt="2">{node.location}{node.state && ` · ${node.state}`}</Text>
  </Box>;
}

export function ChoiceExplanationContent({ explanation, onCloseAutoFocus }: { explanation: ArchitectureChoiceExplanation;
  onCloseAutoFocus?: (event: Event) => void }): ReactElement {
  const blocked = explanation.relationships.filter((edge) => !edge.satisfied);
  const actions = [...new Set(blocked.map((edge) => edge.action))];
  return <Dialog.Content maxWidth="820px" className={styles.choiceExplanationDialog} onCloseAutoFocus={onCloseAutoFocus}>
    <Flex align="start" justify="between" gap="4" mb="3">
      <Box><Badge color="amber" mb="2"><LockClosedIcon /> Choice unavailable</Badge><Dialog.Title mb="1">Why is this choice unavailable?</Dialog.Title>
        <Dialog.Description size="2" color="gray">{explanation.subject.values.join(" or ")} · {explanation.subject.label}</Dialog.Description></Box>
      <Dialog.Close><IconButton variant="ghost" color="gray" aria-label="Close explanation"><Cross2Icon /></IconButton></Dialog.Close>
    </Flex>
    <Tabs.Root defaultValue="dependencies">
      <Tabs.List aria-label="Choice explanation"><Tabs.Trigger value="dependencies">Dependencies</Tabs.Trigger><Tabs.Trigger value="technical">Technical details</Tabs.Trigger></Tabs.List>
      <Tabs.Content value="dependencies" className={styles.dependencyTab}>
        <Text as="p" size="2" color="gray">{explanation.relationships.length ? "These connections show which settings depend on each other, the required values, and what is selected now." : "This choice is restricted by the current architecture settings."}</Text>
        <Flex gap="2" align="center" mb="3"><Badge variant="outline" color="gray">{explanation.subject.location}</Badge><Text size="1" color="gray">Arrows point from a choice to what it requires.</Text></Flex>
        {explanation.notes.map((note) => <Card className={styles.dependencyRestriction} key={note} mb="3"><Flex gap="2" align="start"><InfoCircledIcon /><Text as="p" size="2">{note}</Text></Flex></Card>)}
        <Box className={styles.dependencyRelationships} role="list" aria-label="Choice dependencies">
          {[...explanation.relationships].sort((left, right) => Number(left.satisfied) - Number(right.satisfied)).map((edge) => <Card key={JSON.stringify([edge.source, edge.target, edge.conditions])} className={styles.dependencyRelationship} data-testid="dependency-relationship" data-satisfied={edge.satisfied} role="listitem">
            <Flex align="center" gap="2" mb="3"><Badge color={edge.satisfied ? "green" : "amber"}>{edge.satisfied ? <CheckCircledIcon /> : <LockClosedIcon />}{edge.satisfied ? "Requirement met" : "Blocking requirement"}</Badge></Flex>
            <div className={styles.dependencyRoute}><DependencyNode node={edge.source} /><Flex direction="column" align="center" gap="1" className={styles.dependencyArrow}><Text size="1">requires</Text><ArrowRightIcon width="26" height="26" /></Flex><DependencyNode node={edge.target} /></div>
            {edge.conditions && <Box className={styles.dependencyConditions} mt="3"><Text as="p" size="1" color="gray">This dependency applies when all these conditions are also selected:</Text><Flex gap="2" wrap="wrap">{edge.conditions.map((condition) => <Badge key={`${condition.location}:${condition.label}:${condition.values.join("|")}`} color="gray" variant="outline">{condition.label}: {condition.values.join(" or ")} · {condition.location}</Badge>)}</Flex></Box>}
            <Text as="p" size="2" className={styles.dependencyCurrent}>{edge.actualLabel ?? "Currently"}: <strong>{edge.actual}</strong></Text>
          </Card>)}
        </Box>
        {actions.length > 0 && <Box className={styles.dependencyNextSteps} mt="4"><Text as="p" weight="medium" size="2">{explanation.guidanceTitle ?? "How to make this choice available"}</Text><ul>{actions.map((action) => <li key={action}><Text size="2">{action}</Text></li>)}</ul></Box>}
      </Tabs.Content>
      <Tabs.Content value="technical" className={styles.dependencyTab}><Text as="p" size="2" color="gray">{explanation.description}</Text><Text as="p" size="2" color="gray">Original diagnostics from the architecture resolver.</Text>{explanation.technical.map((reason) => <Box key={`${reason.code}:${reason.message}`} className={styles.dependencyDiagnostic}><Badge color="gray">{reason.code}</Badge><pre>{reason.message}</pre></Box>)}</Tabs.Content>
    </Tabs.Root>
    <Flex justify="end" mt="4"><Dialog.Close><Button variant="soft" color="gray">Close</Button></Dialog.Close></Flex>
  </Dialog.Content>;
}

export function ChoiceInfo({ label, explain }: { label: string; explain: () => ArchitectureChoiceExplanation }): ReactElement {
  const [explanation, setExplanation] = useState<ArchitectureChoiceExplanation | null>(null);
  return <Dialog.Root><Dialog.Trigger><Button type="button" variant="ghost" size="1" className={styles.choiceInfo} aria-label={`Info: ${label}`} onClick={() => setExplanation(explain())}><InfoCircledIcon />Info</Button></Dialog.Trigger>{explanation && <ChoiceExplanationContent explanation={explanation} />}</Dialog.Root>;
}
