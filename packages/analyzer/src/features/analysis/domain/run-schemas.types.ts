export type Fields = Record<string, unknown>;

export interface WireSchema {
  type: "object";
  properties: Fields;
  required: string[];
}
