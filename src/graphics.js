import { classifyDevice, supportsCpuRuntime } from './local-ai.js';

// Minimum fallback limits requested by detectGPUDevice in WebLLM 0.2.86.
// The 32-bit model works without shader-f16.
export const graphicsLimits = {
  maxBufferSize: 2 ** 28,
  maxStorageBufferBindingSize: 2 ** 27,
  maxComputeWorkgroupStorageSize: 32768,
  maxStorageBuffersPerShaderStage: 10,
  maxComputeInvocationsPerWorkgroup: 256,
};

export function adapterCapabilities(adapter) {
  if (!adapter) return { adapterAvailable: false };
  const info = adapter.info ?? {};
  const fallbackAdapter = Boolean(info.isFallbackAdapter || adapter.isFallbackAdapter) ||
    /swiftshader|llvmpipe|lavapipe|software rasterizer|microsoft basic render/i.test(
      [info.vendor, info.architecture, info.description].join(' '));
  const missingLimit = Object.entries(graphicsLimits).find(([name, min]) =>
    !(adapter.limits?.[name] >= min))?.[0];
  return {
    adapterAvailable: true, fallbackAdapter, missingLimit,
    shaderF16: adapter.features?.has?.('shader-f16') === true,
    compute: typeof adapter.features?.has === 'function' && typeof adapter.requestDevice === 'function',
  };
}

function bounded(work, ms, onLate) {
  let timer;
  let expired = false;
  return Promise.race([
    work.then(value => {
      if (expired) onLate?.(value);
      return value;
    }),
    new Promise((_, reject) => {
      timer = setTimeout(() => {
        expired = true;
        reject(new Error('Graphics check timed out'));
      }, ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

// Run only in the Standard worker after an explicit load. This inexpensive
// compilation can reject a driver early. It cannot certify all Qwen kernels.
async function checkPipeline(adapter, shaderF16) {
  const requiredFeatures = ['shader-f16', 'subgroups'].filter(feature => adapter.features.has(feature));
  const device = await bounded(adapter.requestDevice({ requiredLimits: graphicsLimits, requiredFeatures }),
    7000, late => late.destroy());
  try {
    device.pushErrorScope('validation');
    const precision = shaderF16 ? 'f16' : 'f32';
    const module = device.createShaderModule({ code:
      (shaderF16 ? 'enable f16;\n' : '') +
      '@group(0) @binding(0) var<storage, read_write> values: array<' + precision + '>;\n' +
      '@compute @workgroup_size(256) fn main(@builtin(local_invocation_index) i: u32) {\n' +
      '  values[i] = values[i] * ' + precision + '(0.5);\n}' });
    const [, validation] = await bounded(Promise.all([
      device.createComputePipelineAsync({ layout: 'auto', compute: { module, entryPoint: 'main' } }),
      device.popErrorScope(),
    ]), 7000);
    if (validation) throw new Error('Unsupported compute pipeline');
  } finally {
    device.destroy();
  }
}

export async function detectDevice({ nav = globalThis.navigator, testPipeline = false, probeGPU = true } = {}) {
  const facts = {
    cores: nav?.hardwareConcurrency, memoryGB: nav?.deviceMemory, saveData: nav?.connection?.saveData,
    webgpu: probeGPU && typeof nav?.gpu?.requestAdapter === 'function',
    wasm: typeof WebAssembly === 'object', simd: supportsCpuRuntime(), workers: typeof Worker === 'function' || testPipeline,
  };
  if (!facts.webgpu) return classifyDevice(facts);
  let adapter;
  try {
    adapter = await bounded(nav.gpu.requestAdapter({ powerPreference: 'high-performance' }), 3500);
    Object.assign(facts, adapterCapabilities(adapter));
  } catch {
    facts.adapterAvailable = false;
  }
  const report = classifyDevice(facts);
  if (testPipeline && report.standard.ok) {
    try { await checkPipeline(adapter, report.shaderF16); }
    catch { return classifyDevice({ ...facts, pipeline: false }); }
  }
  return report;
}
