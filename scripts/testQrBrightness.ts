import assert from 'node:assert/strict';
import test from 'node:test';
import Module from 'node:module';

let windowLevel: number | null;
let globalWrites: number;
let awake: boolean;
let failBoost: boolean;
let waitForRead: Promise<void> | undefined;
const listeners = new Set<(state: string) => void>();
const native = {
  Platform: { OS: 'android' },
  AppState: {
    currentState: 'active',
    addEventListener: (_: string, listener: (state: string) => void) => {
      listeners.add(listener);
      return { remove: () => listeners.delete(listener) };
    },
  },
};
const original = (Module as any)._load;
(Module as any)._load = function (name: string, ...args: unknown[]) {
  if (name === 'react-native') return native;
  if (name === 'expo-keep-awake') return {
    activateKeepAwakeAsync: async () => { awake = true; },
    deactivateKeepAwake: async () => { awake = false; },
  };
  if (name === 'expo-brightness') return {
    isUsingSystemBrightnessAsync: async () => windowLevel === null,
    getBrightnessAsync: async () => { await waitForRead; return windowLevel; },
    setBrightnessAsync: async (level: number) => {
      windowLevel = level;
      if (failBoost && level === 1) throw new Error('partial native failure');
    },
    restoreSystemBrightnessAsync: async () => { windowLevel = null; },
    getPermissionsAsync: async () => ({ granted: true }),
    setSystemBrightnessAsync: async () => { globalWrites++; },
  };
  return original.call(this, name, ...args);
};
const { BrightnessService } = require('../src/services/brightness/BrightnessService') as typeof import('../src/services/brightness/BrightnessService');
(Module as any)._load = original;
const drain = () => new Promise(resolve => setImmediate(resolve));
async function change(state: string) {
  native.AppState.currentState = state;
  listeners.forEach(listener => listener(state));
  await drain();
}
test.beforeEach(() => {
  native.Platform.OS = 'android';
  native.AppState.currentState = 'active';
  globalWrites = 0;
  windowLevel = null;
  failBoost = awake = false;
  waitForRead = undefined;
});

test('QR never changes system settings and dismissal cancels delayed boosts', async () => {
  const close = await BrightnessService.setBrightnessToMax();
  await drain();
  assert.equal(windowLevel, 1);
  await close();
  await new Promise(resolve => setTimeout(resolve, 300));
  assert.equal(windowLevel, null);
  assert.equal(globalWrites, 0);
  assert.equal(awake, false);
});

test('background and dismissal restore prior override, foreground resumes only while visible', async () => {
  windowLevel = 0.31;
  const close = await BrightnessService.setBrightnessToMax();
  await drain();
  await change('background');
  assert.equal(windowLevel, 0.31);
  assert.equal(awake, false);
  await change('active');
  assert.equal(windowLevel, 1);
  await close();
  await close();
  await change('active');
  assert.equal(windowLevel, 0.31);
  assert.equal(listeners.size, 0);
});

test('window restoration also runs after a failed boost', async () => {
  windowLevel = 0.42;
  failBoost = true;
  const close = await BrightnessService.setBrightnessToMax();
  await drain();
  assert.equal(windowLevel, 0.42);
  assert.equal(awake, false);
  await close();
});

test('dismiss while reading the window and overlap two QR views', async () => {
  windowLevel = 0.18;
  let resume!: () => void;
  waitForRead = new Promise<void>(resolve => { resume = resolve; });
  const cancel = BrightnessService.setBrightnessToMax();
  await drain();
  const finished = cancel();
  resume();
  await finished;
  assert.equal(windowLevel, 0.18);
  assert.equal(awake, false);
  const closeFirst = BrightnessService.setBrightnessToMax();
  const closeSecond = BrightnessService.setBrightnessToMax();
  await drain();
  await closeFirst();
  assert.equal(windowLevel, 1);
  await closeSecond();
  assert.equal(windowLevel, 0.18);
  assert.equal(globalWrites, 0);
});

test('Web releases the wake lock on hide and reacquires on return', async () => {
  native.Platform.OS = 'web';
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  let locks = 0;
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: {
    wakeLock: { request: async () => { locks++; return { release: async () => { locks--; } }; } },
  } });
  try {
    const close = BrightnessService.setBrightnessToMax();
    await drain();
    assert.equal(locks, 1);
    await change('background');
    assert.equal(locks, 0);
    await change('active');
    assert.equal(locks, 1);
    await close();
    assert.equal(locks, 0);
    assert.equal(windowLevel, null);
  } finally {
    if (descriptor) Object.defineProperty(globalThis, 'navigator', descriptor);
    else Reflect.deleteProperty(globalThis, 'navigator');
  }
});
