export class PlanningError extends Error {
  constructor(code: string, status: number, message: string) {
    super(message);
    this.code = code;
    this.status = status;
  }

  readonly code: string;
  readonly status: number;
}

export function planCancelled(): PlanningError {
  return new PlanningError('MODEL_PLAN_CANCELLED', 409, '已取消本次模型规划。');
}
