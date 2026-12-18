// machine.js — the graphics card's temperature and memory, for the status line.
//
// createMachineInfo({ execFile }) returns a function that asks nvidia-smi and
// answers { ok, temperature, memoryUsed, memoryTotal, slowed } (°C and MB).
// An answer is kept for 5 seconds and one question runs at a time, so asking
// often costs nothing. No NVIDIA card or no answer: { ok: false }.

const KEEP_MS = 5000;
const TIMEOUT_MS = 4000;
const QUERY = [
  '--query-gpu=temperature.gpu,memory.used,memory.total,clocks_event_reasons.hw_thermal_slowdown,clocks_event_reasons.sw_thermal_slowdown',
  '--format=csv,noheader,nounits',
];

export function parseMachineInfo(text) {
  const parts = String(text).split('\n')[0].split(',').map((p) => p.trim());
  const [temperature, memoryUsed, memoryTotal] = parts.slice(0, 3).map(Number);
  if (parts.length < 3 || ![temperature, memoryUsed, memoryTotal].every((n) => Number.isFinite(n) && n > 0)) {
    return { ok: false, reason: 'The graphics card did not answer.' };
  }
  return { ok: true, temperature, memoryUsed, memoryTotal, slowed: parts.slice(3).includes('Active') };
}

export function createMachineInfo({ execFile, now = () => Date.now() }) {
  let last = null;
  let lastAt = 0;
  let asking = null;

  return function machineInfo() {
    if (last !== null && now() - lastAt < KEEP_MS) return Promise.resolve(last);
    if (asking !== null) return asking;
    asking = new Promise((resolve) => {
      const done = (result) => {
        last = result;
        lastAt = now();
        asking = null;
        resolve(result);
      };
      try {
        execFile('nvidia-smi.exe', QUERY, { windowsHide: true, timeout: TIMEOUT_MS }, (err, stdout) => {
          done(err ? { ok: false, reason: 'The graphics card did not answer.' } : parseMachineInfo(stdout));
        });
      } catch {
        done({ ok: false, reason: 'The graphics card did not answer.' });
      }
    });
    return asking;
  };
}
