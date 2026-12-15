import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import { ENV } from '../config/env';
import { persistentStateStorage } from '../services/storage/persistentStorage';

interface SettingsState {
  geminiApiKey: string;
  isAiModalVisible: boolean;
  paymentRemindersEnabled: boolean;
  setGeminiApiKey: (key: string) => void;
  clearGeminiApiKey: () => void;
  setIsAiModalVisible: (visible: boolean) => void;
  setPaymentRemindersEnabled: (enabled: boolean) => void;
}

export const EMBEDDED_GEMINI_KEY = '';

export const useSettingsStore = create<SettingsState>()(
  persist(
    (set) => ({
      geminiApiKey:
        ENV.GEMINI_API_KEY && ENV.GEMINI_API_KEY.trim().length > 0
          ? ENV.GEMINI_API_KEY.trim()
          : '',
      isAiModalVisible: false,
      paymentRemindersEnabled: true,
      setGeminiApiKey: (key: string) => set({ geminiApiKey: key.trim() }),
      clearGeminiApiKey: () => set({ geminiApiKey: '' }),
      setIsAiModalVisible: (visible: boolean) => set({ isAiModalVisible: visible }),
      setPaymentRemindersEnabled: (enabled: boolean) =>
        set({ paymentRemindersEnabled: enabled }),
    }),
    {
      name: 'quota_settings_storage',
      version: 1,
      storage: createJSONStorage(() => persistentStateStorage),
      partialize: (state) =>
        ({
          paymentRemindersEnabled: state.paymentRemindersEnabled,
        }) as unknown as SettingsState,
    }
  )
);
