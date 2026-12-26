import * as Linking from 'expo-linking';
import { DeepLinkService } from '../deepLink/DeepLinkService';

import { useLanguageStore } from '../../store/useLanguageStore';
import { SupportedLanguage } from '../../i18n/translations';
import { formatCurrency } from '../../utils/formatCurrency';

export interface NudgeParams {
  participantName: string;
  phoneNumber?: string;
  amountDue: number;
  currency?: string;
  restaurantName: string;
  billId: string;
  participantId: string;
}

/**
 * Social Nudge & Notification Service for Quota.
 * Formats courteous reminders and opens WhatsApp, Telegram, or native SMS with prefilled deep links.
 */
export class NudgeService {
  /**
   * Generates a casual dining reminder message in the user's selected language.
   */
  public static generateMessageText(params: NudgeParams, lang?: SupportedLanguage): string {
    const payLink = DeepLinkService.getUniversalLink(params.billId, params.participantId);
    const activeLang = lang || useLanguageStore.getState().language;
    const formattedAmount = formatCurrency(params.amountDue, params.currency || 'EUR');

    switch (activeLang) {
      case 'tr':
        return `Selam ${params.participantName}! ${params.restaurantName} hesabındaki ${formattedAmount} tutarındaki payın ödemeye açık — saniyeler içinde buradan ödeyebilirsin:\n${payLink}`;
      case 'it':
        return `Ciao ${params.participantName}! La tua quota di ${formattedAmount} per ${params.restaurantName} è ancora aperta — salda qui in pochi secondi:\n${payLink}`;
      case 'es':
        return `¡Hola ${params.participantName}! Tu parte de ${formattedAmount} en ${params.restaurantName} sigue pendiente — págala en segundos aquí:\n${payLink}`;
      case 'de':
        return `Hallo ${params.participantName}! Dein Anteil von ${formattedAmount} für ${params.restaurantName} ist noch offen — jetzt in Sekunden begleichen:\n${payLink}`;
      case 'fr':
        return `Salut ${params.participantName} ! Ta part de ${formattedAmount} pour ${params.restaurantName} est encore ouverte — règle-la en quelques secondes ici :\n${payLink}`;
      case 'en':
      default:
        return `Hi ${params.participantName}! Your ${formattedAmount} share for ${params.restaurantName} is still open — tap to pay in seconds:\n${payLink}`;
    }
  }

  /**
   * Opens WhatsApp with the pre-filled reminder.
   */
  public static async sendWhatsAppNudge(params: NudgeParams): Promise<void> {
    const text = encodeURIComponent(this.generateMessageText(params));
    const phone = params.phoneNumber ? params.phoneNumber.replace(/[^0-9]/g, '') : '';
    const url = phone ? `whatsapp://send?phone=${phone}&text=${text}` : `whatsapp://send?text=${text}`;

    try {
      const canOpen = await Linking.canOpenURL(url);
      if (canOpen) {
        await Linking.openURL(url);
      } else {
        await Linking.openURL(`https://api.whatsapp.com/send?text=${text}`);
      }
    } catch {
      await Linking.openURL(`https://api.whatsapp.com/send?text=${text}`);
    }
  }

  /**
   * Opens Telegram with the pre-filled reminder.
   */
  public static async sendTelegramNudge(params: NudgeParams): Promise<void> {
    const text = encodeURIComponent(this.generateMessageText(params));
    const url = `tg://msg?text=${text}`;

    try {
      const canOpen = await Linking.canOpenURL(url);
      if (canOpen) {
        await Linking.openURL(url);
      } else {
        await Linking.openURL(`https://t.me/share/url?url=${encodeURIComponent(DeepLinkService.getUniversalLink(params.billId))}&text=${text}`);
      }
    } catch {
      await Linking.openURL(`https://t.me/share/url?url=${encodeURIComponent(DeepLinkService.getUniversalLink(params.billId))}&text=${text}`);
    }
  }

  /**
   * Opens native SMS messenger.
   */
  public static async sendSmsNudge(params: NudgeParams): Promise<void> {
    const text = encodeURIComponent(this.generateMessageText(params));
    const phone = params.phoneNumber ? params.phoneNumber.replace(/[^0-9]/g, '') : '';
    const url = phone ? `sms:${phone}?body=${text}` : `sms:?body=${text}`;
    await Linking.openURL(url);
  }

  /**
   * Invokes phone's native sharing system for the personalized nudge.
   */
  public static async sendNativeShareNudge(params: NudgeParams): Promise<void> {
    const text = this.generateMessageText(params);
    const payLink = DeepLinkService.getUniversalLink(params.billId, params.participantId);

    if (
      typeof navigator !== 'undefined' &&
      typeof (navigator as any).share === 'function'
    ) {
      try {
        await (navigator as any).share({
          title: `Quota • ${params.restaurantName}`,
          text: text,
          url: payLink,
        });
        return;
      } catch (err: any) {
        if (err?.name === 'AbortError') return;
      }
    }

    try {
      const { Share, Platform } = require('react-native');
      if (Platform.OS !== 'web') {
        await Share.share(
          { message: text, title: `Quota • ${params.restaurantName}` },
          { dialogTitle: `Quota • ${params.participantName}` }
        );
      }
    } catch {}
  }
}
