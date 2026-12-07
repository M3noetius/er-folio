// Settings storage: the Even app's SDK local storage (what the widget's config reads), or the
// browser's localStorage when the page runs outside the Even app (development only).
import { waitForEvenAppBridge, type EvenAppBridge } from '@evenrealities/even_hub_sdk';

export interface Store {
  kind: 'even' | 'browser';
  get(key: string): Promise<string>;
  set(key: string, value: string): Promise<boolean>;
}

const within = <T>(p: Promise<T>, ms: number): Promise<T | null> =>
  Promise.race([p, new Promise<null>((r) => setTimeout(() => r(null), ms))]);

export async function openStore(): Promise<{ store: Store; bridge: EvenAppBridge | null }> {
  const bridge = await within(waitForEvenAppBridge(), 2500).catch(() => null);
  // Outside the Even app the SDK can still return a bridge with no host behind it: probe one write.
  const hosted = bridge ? (await within(bridge.setLocalStorage('folio.probe', '1'), 1500).catch(() => null)) === true : false;
  if (bridge && hosted) {
    return {
      bridge,
      store: {
        kind: 'even',
        get: async (k) => (await bridge.getLocalStorage(k)) ?? '',
        set: (k, v) => bridge.setLocalStorage(k, v),
      },
    };
  }
  return {
    bridge: null,
    store: {
      kind: 'browser',
      get: async (k) => {
        try {
          return window.localStorage.getItem(k) ?? '';
        } catch {
          return '';
        }
      },
      set: async (k, v) => {
        try {
          window.localStorage.setItem(k, v);
          return true;
        } catch {
          return false;
        }
      },
    },
  };
}
