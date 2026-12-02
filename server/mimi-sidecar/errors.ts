export class PlanningError extends Error {
  constructor(code: string, status: number, message: string) {
    super(message);
    this.code = code;
    this.status = status;
  }

  readonly code: string;
  readonly status: number;
}
