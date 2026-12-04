import type { FrameReceipt, RenderFrameInput, Renderer } from '@forgeax/engine/render';

export async function drawReadyFrame(
  renderer: Renderer,
  request: RenderFrameInput,
  _observation?: undefined,
  { timeoutMs = 16000 }: { timeoutMs?: number } = {},
): Promise<FrameReceipt> {
  const timeout = AbortSignal.timeout(timeoutMs);
  let lastReceipt: FrameReceipt | undefined;
  let fail: () => void;
  const deadline = new Promise<never>((_, reject) => {
    fail = () => reject(new Error(`Renderer did not present a ready frame: ${
      JSON.stringify(lastReceipt?.presentationPendingReason ?? null)
    }`));
    timeout.addEventListener('abort', fail, { once: true });
  });

  try {
    for (;;) {
      const submitted = renderer.draw(request);
      if (!submitted.ok) throw submitted.error;
      const receipt = submitted.value;
      lastReceipt = receipt;
      const completion = receipt.preparationCompleted && receipt.presentation !== 'ready'
        ? Promise.all([receipt.completed, receipt.preparationCompleted])
        : Promise.all([receipt.completed]);
      for (const result of await Promise.race([completion, deadline])) {
        if (!result.ok) throw result.error;
      }
      if (receipt.presentation === 'ready') return receipt;
    }
  } finally {
    timeout.removeEventListener('abort', fail!);
  }
}
