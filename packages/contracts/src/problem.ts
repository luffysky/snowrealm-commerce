/** RFC 9457 problem details (SPEC §19). Never include stack traces or secrets. */
export type ProblemCode =
  | 'bad_request' | 'unauthenticated' | 'forbidden' | 'not_found'
  | 'conflict' | 'rule_violation' | 'rate_limited' | 'unavailable';

const STATUS: Record<ProblemCode, number> = {
  bad_request: 400, unauthenticated: 401, forbidden: 403, not_found: 404,
  conflict: 409, rule_violation: 422, rate_limited: 429, unavailable: 503,
};

export interface ProblemFieldError { path: string; message: string }

export interface Problem {
  type: string;
  title: string;
  status: number;
  code: ProblemCode;
  detail?: string;
  request_id: string;
  errors?: ProblemFieldError[];
}

export class ProblemError extends Error {
  constructor(
    public readonly code: ProblemCode,
    message: string,
    public readonly errors?: ProblemFieldError[],
  ) {
    super(message);
  }
  get status(): number { return STATUS[this.code]; }
}

export function toProblem(err: unknown, requestId: string): Problem {
  if (err instanceof ProblemError) {
    return {
      type: `https://api.commerce.snowrealm.pet/problems/${err.code}`,
      title: err.code, status: err.status, code: err.code, detail: err.message,
      request_id: requestId, ...(err.errors ? { errors: err.errors } : {}),
    };
  }
  return {
    type: 'https://api.commerce.snowrealm.pet/problems/unavailable',
    title: 'unavailable', status: 503, code: 'unavailable',
    detail: 'Service temporarily unavailable.', request_id: requestId,
  };
}
