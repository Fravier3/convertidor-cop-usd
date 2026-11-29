// Pinned PaddleOCR.js worker transport, matching the official 0.4.2 browser SDK.
export function createPriceEngine() {
  const worker = new Worker(new URL('./price-engine-worker.js?v=1', import.meta.url), { type: 'module' });
  const pending = new Map();
  let nextId = 0;
  let stopped = false;
  let inference = Promise.resolve();

  function failAll(error) {
    for (const request of pending.values()) {
      clearTimeout(request.timeout);
      request.reject(error);
    }
    pending.clear();
  }

  function dispose() {
    if (stopped) return;
    stopped = true;
    failAll(new Error('El lector se cerró'));
    worker.terminate();
  }

  worker.onmessage = event => {
    const message = event.data;
    if (message?.kind !== 'worker-transport-response') return;
    const request = pending.get(message.requestId);
    if (!request) return;
    pending.delete(message.requestId);
    clearTimeout(request.timeout);
    if (message.status === 'success') request.resolve(message.payload);
    else request.reject(new Error(message.error?.message || 'No se pudo leer el precio'));
  };
  worker.onerror = event => failAll(new Error(event.message || 'No se pudo cargar el lector'));

  function call(type, payload, transfer = []) {
    if (stopped) return Promise.reject(new Error('El lector se cerró'));
    const requestId = ++nextId;
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => dispose(), type === 'init' ? 120000 : 20000);
      pending.set(requestId, { resolve, reject, timeout });
      try {
        worker.postMessage({ kind: 'worker-transport-request', type, payload, requestId }, transfer);
      } catch (error) {
        pending.delete(requestId);
        clearTimeout(timeout);
        reject(error);
      }
    });
  }

  const models = new URL('./models/', import.meta.url).href;
  const ready = call('init', {
    options: {
      pipelineConfig: {
        modelSelection: {
          textDetectionModelName: 'PP-OCRv6_tiny_det',
          textRecognitionModelName: 'PP-OCRv6_tiny_rec'
        },
        assets: {
          det: { url: models + 'PP-OCRv6_tiny_det_onnx_infer.tar' },
          rec: { url: models + 'PP-OCRv6_tiny_rec_onnx_infer.tar' }
        },
        runtimeDefaults: {},
        pipelineBatchSize: 1,
        textDetectionBatchSize: 1,
        textRecognitionBatchSize: 8,
        warnings: []
      },
      ortOptions: {
        backend: 'wasm',
        numThreads: 1,
        simd: true,
        disableWasmProxy: true,
        wasmPaths: 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.24.3/dist/'
      }
    }
  });

  return {
    ready,
    dispose,
    recognize(canvas) {
      const result = inference.then(async () => {
        await ready;
        const imageBitmap = await createImageBitmap(canvas);
        const [result] = await call('predict', {
          sources: [{ kind: 'imageBitmap', imageBitmap }],
          params: {
            textDetLimitSideLen: 640,
            textRecScoreThresh: 0.45,
            textDetBoxThresh: 0.4
          }
        }, [imageBitmap]);
        return result.items;
      });
      inference = result.catch(() => {});
      return result;
    }
  };
}
