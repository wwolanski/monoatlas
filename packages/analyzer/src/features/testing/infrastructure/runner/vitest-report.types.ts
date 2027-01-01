export interface VitestAttempt {
  id: string; name: string; fullName?: string; moduleId: string; expectedFailure?: boolean; project?: string | null;
  diagnostic?: { retryCount?: number; duration?: number } | null;
  result: { state: string; errors?: { message?: string; stack?: string }[]; duration?: number };
}
export interface VitestReport {
  testResults?: { name: string; status: string; message: string;
    assertionResults?: { title?: string; fullName?: string; status: string; meta?: { fails?: boolean };
      duration?: number; failureMessages?: string[] }[] }[];
}
