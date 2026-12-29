export interface ConfigurationMount {
  readonly file: string;
  readonly keys: readonly (string | number)[];
}

export interface ConfigurationSource {
  readonly file: string | null;
  readonly keys: readonly (string | number)[];
}
