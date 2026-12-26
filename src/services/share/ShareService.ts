import { Share, Platform } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { BillSession, UserShareBreakdown } from '../../types/bill';
import { BillSyncService } from '../sync/BillSyncService';
import { useLanguageStore } from '../../store/useLanguageStore';
import { formatCurrency } from '../../utils/formatCurrency';
import { calculateBillAllocation, calculateParticipantShare, isParticipantSettledInCurrency } from '../../utils/settlementIntegrity';

export class ShareService {
  /**
   * Builds a clean, WhatsApp/Telegram-ready text breakdown of the bill,
   * each participant's share & status, and the direct settlement link.
   */
  public static formatBillChatSummary(
    bill: BillSession,
    shareUrl: string,
    language = 'en',
    breakdowns?: Record<string, UserShareBreakdown>
  ): string {
    const billCurrency = bill.currency || 'EUR';
    const allocation = calculateBillAllocation(bill);
    const grandTotal = allocation.payableTotal;
    const localeMap: Record<string, string> = {
      it: 'it-IT',
      tr: 'tr-TR',
      es: 'es-ES',
      de: 'de-DE',
      fr: 'fr-FR',
      en: 'en-GB',
    };
    const dateStr = (() => {
      try {
        return new Date(bill.createdAt).toLocaleDateString(
          localeMap[language] || 'en-GB',
          { day: '2-digit', month: 'short', year: 'numeric' }
        );
      } catch {
        return bill.createdAt.slice(0, 10);
      }
    })();

    const formattedTotal = formatCurrency(grandTotal, billCurrency);
    const headerLabel = `🧾 *${bill.restaurantName}* — ${formattedTotal} (${dateStr})`;

    const lines: string[] = [headerLabel, ''];

    bill.participants.forEach((p) => {
      const bd = breakdowns?.[p.id] || calculateParticipantShare(bill, p.id);
      const isSettled = !p.needsAdjustment && isParticipantSettledInCurrency(p, billCurrency);
      const amount =
        isSettled && p.paidAmount !== undefined && p.paidAmount > 0
          ? p.paidAmount
          : bd.totalDue;

      const statusIcon = isSettled
        ? '✅'
        : !p.needsAdjustment && p.status === 'pending_confirmation'
        ? '🕒'
        : '⏳';

      const notes: string[] = [];
      if (bd && bd.copertoShare > 0) {
        notes.push(
          language === 'it'
            ? 'incl. coperto'
            : language === 'tr'
            ? 'kuver dahil'
            : language === 'es'
            ? 'incl. cubierto'
            : language === 'de'
            ? 'inkl. Gedeck'
            : language === 'fr'
            ? 'couvert inclus'
            : 'incl. coperto'
        );
      }
      const noteSuffix = notes.length > 0 ? ` (${notes.join(', ')})` : '';
      lines.push(`${statusIcon} ${p.name}: ${formatCurrency(amount, billCurrency)}${noteSuffix}`);
    });

    const ctaLabel =
      language === 'it'
        ? 'Salda la tua quota qui:'
        : language === 'tr'
        ? 'Payını buradan öde:'
        : 'Claim & settle here:';

    lines.push('', `${ctaLabel} ${shareUrl.trim()}`);
    return lines.join('\n');
  }

  /**
   * Copies the formatted chat summary to clipboard and opens the native Share Sheet on mobile.
   */
  public static async copyOrShareChatSummary(
    bill: BillSession,
    shareUrl: string,
    language?: string,
    breakdowns?: Record<string, UserShareBreakdown>
  ): Promise<'shared' | 'copied'> {
    const lang = language || useLanguageStore.getState().language;
    const summary = this.formatBillChatSummary(bill, shareUrl, lang, breakdowns);

    try {
      await Clipboard.setStringAsync(summary);
    } catch {}

    if (Platform.OS !== 'web') {
      try {
        const result = await Share.share({
          message: summary,
          title: `Quota • ${bill.restaurantName}`,
        });
        if (result.action === Share.sharedAction) {
          return 'shared';
        }
      } catch {
        // Fallback to clipboard confirmation
      }
    }

    return 'copied';
  }
  /**
   * Invokes the phone's native sharing system (iOS UIActivityViewController, Android ShareSheet, or Web Share API)
   * Formats the URL cleanly so pasting it into any app or browser always recognizes it as a valid clickable link.
   */
  public static async shareTableLink(
    bill: BillSession,
    url: string,
    customMessage?: string
  ): Promise<void> {
    // Ensure the cloud snapshot is fresh when sharing
    BillSyncService.saveBillToCloud(bill).catch(() => {});

    const cleanUrl = url.trim();
    const lang = useLanguageStore.getState().language;

    const defaultIntro =
      lang === 'it'
        ? `Unisciti al conto di ${bill.restaurantName} su Quota:`
        : lang === 'tr'
        ? `Quota'da ${bill.restaurantName} hesabına katıl:`
        : lang === 'es'
        ? `Únete a la cuenta de ${bill.restaurantName} en Quota:`
        : lang === 'de'
        ? `Tritt der Rechnung von ${bill.restaurantName} auf Quota bei:`
        : lang === 'fr'
        ? `Rejoins l’addition de ${bill.restaurantName} sur Quota :`
        : `Join the ${bill.restaurantName} bill on Quota:`;

    const messageWithLink = customMessage || `${defaultIntro}\n${cleanUrl}`;

    // Also copy the standalone URL to clipboard so direct pasting anywhere pastes a pure URL
    try {
      await Clipboard.setStringAsync(cleanUrl);
    } catch {}

    // 1. Native mobile (iOS UIActivityViewController & Android ShareSheet)
    if (Platform.OS !== 'web') {
      try {
        // Pass message containing the URL on its own line so copying or sharing to WhatsApp/Telegram/SMS
        // never concatenates text onto the URL without whitespace
        const content = {
          message: messageWithLink,
          title: `Quota • ${bill.restaurantName}`,
        };

        const result = await Share.share(content, {
          dialogTitle: `Quota • ${bill.restaurantName}`,
          subject: `Quota • ${bill.restaurantName}`,
        });

        if (
          result.action === Share.sharedAction ||
          result.action === Share.dismissedAction
        ) {
          return;
        }
      } catch {
        // Fallback to clipboard if native share throws
      }
    }

    // 2. Web Share API (Safari iOS/macOS, Chrome Android, Edge)
    if (
      typeof navigator !== 'undefined' &&
      typeof (navigator as any).share === 'function'
    ) {
      try {
        const shareData = {
          title: `Quota • ${bill.restaurantName}`,
          text: `${defaultIntro}\n`,
          url: cleanUrl,
        };

        if (
          typeof (navigator as any).canShare === 'function' &&
          !(navigator as any).canShare(shareData)
        ) {
          await (navigator as any).share({ url: cleanUrl });
          return;
        }

        await (navigator as any).share(shareData);
        return;
      } catch (err: any) {
        if (err?.name === 'AbortError' || err?.name === 'NotAllowedError') {
          return;
        }
      }
    }
  }
}
