/** A statically recognized local binding that forwards an imported export. */
interface LocalExportForward<Node> {
  node: Node;
  source: string;
  imported: string;
  exported: string;
  indirect: boolean;
}

/** An imported/exported symbol pair found at one import or re-export site. */
interface ObservedExportBinding {
  imported: string;
  exported: string;
  line?: number;
  column?: number;
  except?: readonly string[];
}

/** The module export facts consumed by architecture lint rules. */
export interface ModuleExportObservation<File, Node> {
  file: File;
  explicit: Set<string>;
  localForwards: readonly LocalExportForward<Node>[];
  forNode(this: void, node: Node): readonly ObservedExportBinding[] | undefined;
}
