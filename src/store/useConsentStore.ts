import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import { persistentStateStorage } from '../services/storage/persistentStorage';

export const CONSENT_STORAGE_KEY = 'quota_cookie_consent_v1';

interface ConsentState {
  hasDecided: boolean;
  preferencesAllowed: boolean;
  paymentSdksAllowed: boolean;
  isModalOpen: boolean;
  updatedAt: string | null;
  acceptAll: () => void;
  rejectAll: () => void;
  saveCustom: (prefs: { preferencesAllowed: boolean; paymentSdksAllowed: boolean }) => void;
  openPreferences: () => void;
  closePreferences: () => void;
}

/**
 * Stores user privacy and cookie preferences for Quota Pay.
 * Non-essential scripts (such as Stripe.js fraud-prevention cookies) remain
 * blocked on web until the user opts in or explicitly initiates checkout.
 */
export const useConsentStore = create<ConsentState>()(
  persist(
    (set) => ({
      hasDecided: false,
      preferencesAllowed: false,
      paymentSdksAllowed: false,
      isModalOpen: false,
      updatedAt: null,
      acceptAll: () =>
        set({
          hasDecided: true,
          preferencesAllowed: true,
          paymentSdksAllowed: true,
          isModalOpen: false,
          updatedAt: new Date().toISOString(),
        }),
      rejectAll: () =>
        set({
          hasDecided: true,
          preferencesAllowed: false,
          paymentSdksAllowed: false,
          isModalOpen: false,
          updatedAt: new Date().toISOString(),
        }),
      saveCustom: ({ preferencesAllowed, paymentSdksAllowed }) =>
        set({
          hasDecided: true,
          preferencesAllowed,
          paymentSdksAllowed,
          isModalOpen: false,
          updatedAt: new Date().toISOString(),
        }),
      openPreferences: () => set({ isModalOpen: true }),
      closePreferences: () => set({ isModalOpen: false }),
    }),
    {
      name: CONSENT_STORAGE_KEY,
      storage: createJSONStorage(() => persistentStateStorage),
      partialize: (state) => ({
        hasDecided: state.hasDecided,
        preferencesAllowed: state.preferencesAllowed,
        paymentSdksAllowed: state.paymentSdksAllowed,
        updatedAt: state.updatedAt,
      }),
    }
  )
);
