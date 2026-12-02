export interface WorkerRequest<T = unknown> {
  readonly id: number;
  readonly payload: T;
}

export type WorkerResponse<T = unknown> =
  | { readonly id: number; readonly ok: true; readonly value: T }
  | { readonly id: number; readonly ok: false; readonly message: string };

export interface WorkerJob<T> {
  readonly script: URL;
  readonly payload: T;
  readonly transfer?: readonly Transferable[];
}

export interface WorkerPool {
  readonly queued: number;
  submit<Input, Output>(job: WorkerJob<Input>): Promise<Output>;
}
