export interface TestRoot {
  path: string;
  ownership: string;
}

export interface TestingPolicy {
  client?: object | null;
  roots: readonly TestRoot[];
}
