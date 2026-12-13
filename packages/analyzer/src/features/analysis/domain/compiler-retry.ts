interface CompilerRetryRequest {
  providerId: string;
  attempt: number;
  coldFallback: boolean;
}

/** Admit one cold retry only for the first attempt explicitly rejected by the compiler adapter. */
export function shouldRetryCompilerCold({ providerId, attempt, coldFallback }: CompilerRetryRequest): boolean {
  return providerId === "typecheck-project" && attempt === 1 && coldFallback;
}
