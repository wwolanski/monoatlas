export interface DeclarationSchema {
  type?: string | readonly string[];
  const?: unknown;
  enum?: readonly unknown[];
  not?: DeclarationSchema;
  anyOf?: readonly DeclarationSchema[];
  oneOf?: readonly DeclarationSchema[];
  allOf?: readonly DeclarationSchema[];
  if?: DeclarationSchema;
  then?: DeclarationSchema;
  else?: DeclarationSchema;
  minimum?: number;
  maximum?: number;
  minLength?: number;
  pattern?: string;
  format?: string;
  minItems?: number;
  uniqueItems?: boolean;
  items?: DeclarationSchema;
  minProperties?: number;
  maxProperties?: number;
  required?: readonly string[];
  propertyNames?: DeclarationSchema;
  properties?: Record<string, DeclarationSchema>;
  patternProperties?: Record<string, DeclarationSchema>;
  additionalProperties?: boolean | DeclarationSchema;
}
