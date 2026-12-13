export interface OwnerOptions {
  applicationId?: string;
  packageId?: string;
  typescriptProject?: string | null;
  clientRuntime?: boolean;
  packageRuntime?: { files: string[]; capabilities: readonly string[]; nonProduction?: boolean }[] | null;
}

export interface ConfigOptions extends OwnerOptions {
  config?: object;
  extension?: object | null;
}
