import { toLocaleLower } from '../utils/localeText';
import React, { useState, useMemo, useEffect, useRef, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TextInput,
  TouchableOpacity,
  Modal,
  Platform,
  Image,
  KeyboardAvoidingView,
  AppState,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as ImagePicker from 'expo-image-picker';
import { captureImageFromCamera, pickImageFromGallery } from '../utils/imagePicker';
import {
  Users,
  Receipt,
  Plus,
  Trash2,
  Edit2,
  Check,
  ArrowRight,
  Zap,
  X,
  UserPlus,
  Crown,
  ChevronDown,
  QrCode,
  Camera,
  Image as ImageIcon,
  RotateCw,
} from 'lucide-react-native';
import * as Clipboard from 'expo-clipboard';
import { useThemeStore } from '../store/useThemeStore';
import { useBillStore } from '../store/useBillStore';
import { useAuthStore } from '../store/useAuthStore';
import { useLanguageStore } from '../store/useLanguageStore';
import {
  isBillHost,
  isOrganizerParticipant,
  isParticipantEffectivelySettled,
  shouldTriggerPaidParticipantWarning,
  calculateBillAllocation,
} from '../utils/settlementIntegrity';
import { BillSession } from '../types/bill';
import { formatAmount, formatCurrency, getCurrencyDecimals, getCurrencySymbol, toScaledMinorUnits, parseMonetaryInput, roundToCurrency } from '../utils/formatCurrency';
import { Header } from '../components/common/Header';
import { Avatar } from '../components/common/Avatar';
import { Button } from '../components/common/Button';
import { QrShareModal } from '../components/common/QrShareModal';
import { CurrencySwitcherModal } from '../components/common/CurrencySwitcherModal';
import { CurrencyConversionBanner } from '../components/common/CurrencyConversionBanner';
import { SUPPORTED_CURRENCIES } from '../utils/currencyDetection';
import { BillSyncService } from '../services/sync/BillSyncService';
import { ReceiptImageUploadService } from '../services/sync/ReceiptImageUploadService';
import { DeepLinkService } from '../services/deepLink/DeepLinkService';
import { showAppAlert } from '../store/useAlertStore';
import { RADIUS, SPACING, TYPOGRAPHY, SHADOWS } from '../config/theme';
import { useHaptics } from '../hooks/useHaptics';
import { useResponsiveLayout } from '../hooks/useResponsiveLayout';
import {
  base64ToBlobUrl,
  revokeBlobUrl,
  useReceiptBlobUrl,
} from '../utils/imageMemoryManager';
import { processReceiptImage, rotateReceiptImage } from '../utils/receiptImageProcessor';
import {
  clearManualBillDraft,
  createManualBillDraftDebouncer,
  loadManualBillDraft,
} from '../services/storage/manualBillDraft';

interface ManualBillBuilderScreenProps {
  billId: string;
  onBack: () => void;
  onProceedToSummary: (billId: string) => void;
}

const CURRENCIES = SUPPORTED_CURRENCIES;

const SUGGESTED_GUEST_NAMES = ['Marco', 'Sara', 'Elena', 'Davide', 'Giulia', 'Matteo', 'Luca', 'Chiara'];

export const ManualBillBuilderScreen: React.FC<ManualBillBuilderScreenProps> = ({
  billId,
  onBack,
  onProceedToSummary,
}) => {
  const { colors, shadows } = useThemeStore();
  const { t, language } = useLanguageStore();
  const { user } = useAuthStore();
  const { lightImpact, mediumImpact, successNotification } = useHaptics();
  const { isWideWeb, workspaceGutter } = useResponsiveLayout();
  const insets = useSafeAreaInsets();
  const nativeBottomInset = Platform.OS === 'web' ? 0 : insets.bottom;

  const {
    bills,
    ownerUserId,
    updateBillMetadata,
    setSplitMode,
    setManualTotalAmount,
    regenerateManualBill,
    deleteBill,
    toggleIncludedParticipant,
    selectAllParticipantsForSplit,
    addParticipant,
    removeParticipant,
    renameParticipant,
    setBillCurrency,
    convertBillCurrency,
    addItemToBill,
    updateLineItem,
    deleteLineItem,
    toggleItemAssignment,
    assignAllParticipantsToItem,
  } = useBillStore();

  const bill = bills.find((b) => b.id === billId);

  // Attempt synchronous restoration of any crash-safe atomic draft for this bill
  const initialDraftRef = useRef(
    bill ? loadManualBillDraft(bill.id, ownerUserId) : null
  );
  const draftDebouncerRef = useRef(createManualBillDraftDebouncer(250));
  const draftClearedRef = useRef(false);
  const didHydrateDraftRef = useRef(false);

  // Quota Title State
  const [quotaTitle, setQuotaTitle] = useState(
    initialDraftRef.current?.title ?? (bill?.title || bill?.restaurantName || '')
  );
  const [isEditingTitle, setIsEditingTitle] = useState(false);
  const [isCurrencyModalOpen, setIsCurrencyModalOpen] = useState(false);
  const [isQrModalOpen, setIsQrModalOpen] = useState(false);
  const [isPhotoPreviewOpen, setIsPhotoPreviewOpen] = useState(false);

  // Equal Split Amount State
  const [manualAmountInput, setManualAmountInput] = useState(
    initialDraftRef.current?.manualAmountInput ??
      (bill?.manualTotalAmount ? bill.manualTotalAmount.toString() : '')
  );

  // Itemized Form State
  const [newItemName, setNewItemName] = useState('');
  const [newItemPrice, setNewItemPrice] = useState('');
  const [newItemQty, setNewItemQty] = useState(1);
  const [isAddItemModalOpen, setIsAddItemModalOpen] = useState(false);
  const [copertoPerPersonInput, setCopertoPerPersonInput] = useState(
    initialDraftRef.current?.copertoPerPersonInput ??
      (bill?.copertoPerPerson && bill.copertoPerPerson > 0
        ? bill.copertoPerPerson.toFixed(getCurrencyDecimals(bill.currency))
        : (2.5).toFixed(getCurrencyDecimals(bill?.currency)))
  );

  // Guest Management State
  const [guestNameInput, setGuestNameInput] = useState('');
  const [editingGuest, setEditingGuest] = useState<{ id: string; name: string } | null>(null);
  const receiptBlobUrl = useReceiptBlobUrl(bill?.receiptImageUrl);

  // Apply restored draft fields into bill store once on mount so store & UI match atomically
  useEffect(() => {
    const draft = initialDraftRef.current;
    if (!draft || !bill || didHydrateDraftRef.current) return;
    didHydrateDraftRef.current = true;
    const parsedAmt = parseMonetaryInput(draft.manualAmountInput, { currency: draft.currency || bill.currency, allowZero: true }) ?? 0;
    regenerateManualBill(bill.id, {
      title: draft.title || bill.title,
      restaurantName: draft.title || bill.restaurantName,
      currency: draft.currency || bill.currency || 'EUR',
      splitMode: draft.splitMode,
      ...(draft.splitMode === 'even'
        ? { manualTotalAmount: !isNaN(parsedAmt) && parsedAmt >= 0 ? parsedAmt : 0 }
        : {}),
      items: draft.items,
      participants: draft.participants.length > 0 ? draft.participants : bill.participants,
      includedParticipantIds: draft.includedParticipantIds,
      tipPercentage: draft.tipPercentage,
      tipCustomAmount: draft.tipCustomAmount,
    });
  }, []);

  // Debounced atomic auto-save covering ALL manual builder fields
  useEffect(() => {
    if (!bill || draftClearedRef.current) return;
    const copertoEnabled = Boolean(bill.items?.some((it) => it.isCoperto));
    draftDebouncerRef.current.schedule(
      {
        billId: bill.id,
        title: quotaTitle,
        currency: bill.currency || 'EUR',
        splitMode: bill.splitMode || 'even',
        manualAmountInput,
        items: bill.items || [],
        copertoEnabled,
        copertoPerPersonInput,
        tipPercentage: bill.tipPercentage || 0,
        tipCustomAmount: bill.tipCustomAmount,
        participants: bill.participants || [],
        includedParticipantIds:
          bill.includedParticipantIds || (bill.participants || []).map((p) => p.id),
      },
      ownerUserId
    );
  }, [
    bill?.id,
    bill?.currency,
    bill?.splitMode,
    bill?.items,
    bill?.tipPercentage,
    bill?.tipCustomAmount,
    bill?.participants,
    bill?.includedParticipantIds,
    quotaTitle,
    manualAmountInput,
    copertoPerPersonInput,
    ownerUserId,
  ]);

  // Crash-safe flush on backgrounding, pagehide, beforeunload, visibilitychange, and unmount
  useEffect(() => {
    const appStateSub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'background' || nextState === 'inactive') {
        if (!draftClearedRef.current) {
          draftDebouncerRef.current.flush();
        }
      }
    });

    const handleWebPersist = () => {
      if (!draftClearedRef.current) {
        draftDebouncerRef.current.flush();
      }
    };

    const handleVisibilityChange = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        handleWebPersist();
      }
    };

    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      window.addEventListener('pagehide', handleWebPersist);
      window.addEventListener('beforeunload', handleWebPersist);
      document?.addEventListener('visibilitychange', handleVisibilityChange);
    }

    return () => {
      appStateSub.remove();
      if (Platform.OS === 'web' && typeof window !== 'undefined') {
        window.removeEventListener('pagehide', handleWebPersist);
        window.removeEventListener('beforeunload', handleWebPersist);
        document?.removeEventListener('visibilitychange', handleVisibilityChange);
      }
      if (!draftClearedRef.current) {
        draftDebouncerRef.current.flush();
      }
    };
  }, []);

  const handleBack = useCallback(() => {
    if (!draftClearedRef.current) {
      draftDebouncerRef.current.flush();
    }
    onBack();
  }, [onBack]);

  const handleDiscardDraft = useCallback(() => {
    lightImpact();
    showAppAlert(
      t('discardDraftTitle'),
      t('discardDraftDesc'),
      [
        { text: t('cancel'), style: 'cancel' },
        {
          text: t('discardBtn'),
          style: 'destructive',
          onPress: () => {
            draftClearedRef.current = true;
            draftDebouncerRef.current.cancel();
            clearManualBillDraft(ownerUserId);
            if (bill && bill.status === 'draft') {
              deleteBill(bill.id);
            }
            onBack();
          },
        },
      ],
      'warning'
    );
  }, [bill, deleteBill, lightImpact, onBack, ownerUserId, t]);

  // Sync state if bill changes from store (when no draft edit is overriding)
  useEffect(() => {
    if (bill && !initialDraftRef.current) {
      const activeTitle = bill.title || bill.restaurantName || '';
      if (activeTitle && quotaTitle !== activeTitle && !isEditingTitle) {
        setQuotaTitle(activeTitle);
      }
      if (bill.manualTotalAmount && manualAmountInput === '') {
        setManualAmountInput(bill.manualTotalAmount.toString());
      }
    }
  }, [bill?.title, bill?.restaurantName, bill?.manualTotalAmount]);

  if (!bill) {
    return (
      <View style={[styles.container, { backgroundColor: colors.background }]}>
        <Header title={t('editExpenseTitle')} showBack onBack={onBack} />
        <View style={styles.emptyContainer}>
          <Text style={{ color: colors.textPrimary }}>{t('expenseMissingBody')}</Text>
        </View>
      </View>
    );
  }

  const currentCurrency = CURRENCIES.find((c) => c.code === (bill.currency || 'EUR')) || { code: bill.currency, symbol: getCurrencySymbol(bill.currency), label: bill.currency };
  const splitMode = bill.splitMode || 'even';
  const includedParticipants =
    bill.includedParticipantIds !== undefined
      ? bill.includedParticipantIds
      : bill.participants.map((p) => p.id);
  const isHost = isBillHost(bill, user, false);
  const hasSettledParticipants = bill.participants.some(
    (p) =>
      !isOrganizerParticipant(bill, p) &&
      (isParticipantEffectivelySettled(p) || p.status === 'pending_confirmation')
  );

  const confirmLiveBillEdit = (
    draftBill: BillSession,
    applyMutation: () => void,
    removedIds?: string[]
  ) => {
    const { shouldWarn, affectedParticipants: affected } = shouldTriggerPaidParticipantWarning(
      bill,
      draftBill,
      { removedParticipantIds: removedIds }
    );
    if (!shouldWarn) {
      applyMutation();
      return;
    }
    const summaryNames = affected
      .map((a) => {
        const prevCur = a.previousPaidCurrency || bill.currency || 'EUR';
        return `${a.name} (${formatCurrency(a.previousPaidAmount, prevCur)} → ${formatCurrency(a.newTotalDue, draftBill.currency || bill.currency || 'EUR')})`;
      })
      .join(', ');
    showAppAlert(
      t('recalcConfirmTitle'),
      t('recalcConfirmDesc', { names: summaryNames }),
      [
        { text: t('cancel'), style: 'cancel' },
        {
          text: t('recalcConfirmAction'),
          style: 'destructive',
          onPress: () => {
            applyMutation();
            successNotification();
          },
        },
      ],
      'warning'
    );
  };

  if (!isHost) {
    return (
      <View style={[styles.container, { backgroundColor: colors.background }]}>
        <Header
          title={bill.title || bill.restaurantName || 'Quota'}
          subtitle={t('quotaBuilderSubtitle')}
          showBack
          onBack={onBack}
          onNavigateToHome={onBack}
        />
        <View
          testID="manual-non-host-restricted"
          style={[styles.emptyContainer, { padding: SPACING.xl, gap: SPACING.md }]}
        >
          <Text
            style={{
              color: colors.textPrimary,
              fontSize: 16,
              fontWeight: '700',
              textAlign: 'center',
            }}
          >
            {t('hostOnlyEditNotice')}
          </Text>
          <TouchableOpacity
            onPress={() => onProceedToSummary(bill.id)}
            style={{
              backgroundColor: colors.accent,
              paddingHorizontal: 20,
              paddingVertical: 12,
              borderRadius: RADIUS.lg,
            }}
          >
            <Text style={{ color: '#FFFFFF', fontWeight: '700' }}>
              {t('viewTableSummaryCta')}
            </Text>
          </TouchableOpacity>
        </View>
      </View>
    );
  }

  // Compute live breakdown for all participants
  const allocation = useMemo(() => calculateBillAllocation(bill), [bill]);
  const participantsBreakdown = useMemo(() => {
    return bill.participants.map((p) => {
      const breakdown = allocation.byParticipantId[p.id];
      return {
        ...p,
        share: breakdown.totalDue,
        itemsShare: breakdown.itemsShare,
        isIncluded: includedParticipants.includes(p.id),
      };
    });
  }, [bill, includedParticipants, allocation]);

  // Total amount calculation
  const totalAmount = useMemo(() => {
    if (splitMode === 'even') {
      const parsed = parseMonetaryInput(manualAmountInput, { currency: bill.currency, allowZero: true }) ?? 0;
      return isNaN(parsed) ? 0 : Math.max(0, parsed);
    } else {
      return allocation.receiptTotal;
    }
  }, [splitMode, manualAmountInput, allocation, bill.currency]);

  // Total share for friends
  const organizerBreakdown = participantsBreakdown.find((p) => p.isOrganizer || p.id === 'user_me');
  const organizerShare = organizerBreakdown?.share || 0;
  const friendsShare = roundToCurrency(
    participantsBreakdown
      .filter((p) => !p.isOrganizer && p.id !== 'user_me' && p.id !== bill.organizerId)
      .reduce((sum, p) => sum + p.share, 0), bill.currency
  );

  // Save title details
  const handleSaveTitle = () => {
    lightImpact();
    const cleanTitle = quotaTitle.trim() || 'Quota';
    updateBillMetadata(bill.id, {
      restaurantName: cleanTitle,
      title: cleanTitle,
    });
    setIsEditingTitle(false);
  };

  // Switch Split Mode
  const handleSelectSplitMode = (mode: 'even' | 'by_item') => {
    if (mode === splitMode) return;
    mediumImpact();
    const currentItemsTotal = allocation.receiptTotal;
    const parsedInput = parseMonetaryInput(manualAmountInput, { currency: bill.currency, allowZero: true }) ?? 0;
    const nextManual =
      mode === 'even' && currentItemsTotal > 0
        ? currentItemsTotal
        : !isNaN(parsedInput) && parsedInput > 0
        ? parsedInput
        : bill.manualTotalAmount;
    const draftBill: BillSession = {
      ...bill,
      splitMode: mode,
      manualTotalAmount: nextManual,
      taxSummary: {
        ...bill.taxSummary,
        grandTotal: mode === 'by_item' ? currentItemsTotal : nextManual || bill.taxSummary.grandTotal,
      },
    };
    confirmLiveBillEdit(draftBill, () => {
      if (mode === 'even' && splitMode === 'by_item' && currentItemsTotal > 0) {
        setManualAmountInput(currentItemsTotal.toFixed(getCurrencyDecimals(bill.currency)));
        setManualTotalAmount(bill.id, currentItemsTotal);
      } else if (mode === 'by_item' && splitMode === 'even' && !isNaN(parsedInput) && parsedInput > 0) {
        setManualTotalAmount(bill.id, parsedInput);
      }
      setSplitMode(bill.id, mode);
    });
  };

  // Change Equal Total Amount (buffer on live bills with settled participants so alerts don't fire per keystroke)
  const handleAmountChange = (text: string) => {
    setManualAmountInput(text);
    if (hasSettledParticipants) return;
    if (text.trim() === '') {
      setManualTotalAmount(bill.id, 0);
      return;
    }
    const parsed = parseMonetaryInput(text, { currency: bill.currency || 'EUR', allowZero: true });
    if (parsed !== null && parsed >= 0) {
      setManualTotalAmount(bill.id, parsed);
    }
  };

  const handleApplyBufferedAmount = () => {
    const trimmed = manualAmountInput.trim();
    const parsed = trimmed === '' ? 0 : parseMonetaryInput(trimmed, { currency: bill.currency || 'EUR', allowZero: true });
    if (parsed === null || parsed < 0) {
      showAppAlert(
        t('appName'),
        t('enterValidAmountError', 'Please enter a valid monetary amount.'),
        [{ text: t('acknowledge') }],
        'warning'
      );
      return;
    }
    const valid = roundToCurrency(parsed, bill.currency || 'EUR');
    const draftBill: BillSession = {
      ...bill,
      manualTotalAmount: valid,
      taxSummary: { ...bill.taxSummary, grandTotal: valid },
    };
    confirmLiveBillEdit(draftBill, () => {
      setManualTotalAmount(bill.id, valid);
    });
  };

  // Quick Amount Increment
  const handleAddQuickAmount = (increment: number) => {
    lightImpact();
    const billCur = bill.currency || 'EUR';
    const dec = getCurrencyDecimals(billCur);
    const current = parseMonetaryInput(manualAmountInput, { currency: billCur, allowZero: true }) ?? 0;
    const next = roundToCurrency(Math.max(0, current + increment), billCur);
    const draftBill: BillSession = {
      ...bill,
      manualTotalAmount: next,
      taxSummary: { ...bill.taxSummary, grandTotal: next },
    };
    confirmLiveBillEdit(draftBill, () => {
      setManualAmountInput(next.toFixed(dec));
      setManualTotalAmount(bill.id, next);
    });
  };

  // Add Custom Guest Name
  const handleAddGuest = (nameToAdd?: string) => {
    const targetName = (nameToAdd || guestNameInput).trim();
    if (!targetName) return;

    const exists = bill.participants.some(
      (p) => toLocaleLower(p.name, language) === toLocaleLower(targetName, language)
    );
    if (exists) {
      showAppAlert(t('participantExistsTitle'), t('participantExistsBody', { name: targetName }), [{ text: t('acknowledge') }], 'info');
      return;
    }

    lightImpact();
    const tempId = `draft_part_${Date.now()}`;
    const draftParticipants = [
      ...bill.participants,
      { id: tempId, name: targetName, isOrganizer: false, status: 'pending' as const },
    ];
    const draftBill: BillSession = {
      ...bill,
      participants: draftParticipants,
      includedParticipantIds: [...includedParticipants, tempId],
      items: bill.items.map((it) =>
        it.isCoperto && bill.isManual
          ? {
              ...it,
              quantity: draftParticipants.length,
              totalPrice: roundToCurrency(draftParticipants.length * it.unitPrice, bill.currency),
              assignedParticipantIds: draftParticipants.map((p) => p.id),
            }
          : bill.isManual && it.assignedParticipantIds.length === bill.participants.length
          ? { ...it, assignedParticipantIds: draftParticipants.map((p) => p.id) }
          : it
      ),
    };
    confirmLiveBillEdit(draftBill, () => {
      addParticipant(bill.id, {
        name: targetName,
        isOrganizer: false,
      });
      setGuestNameInput('');
      successNotification();
    });
  };

  // Add Item in By-Item Mode
  const handleAddItem = () => {
    const trimmedName = newItemName.trim();
    const billCur = bill.currency || 'EUR';
    const priceNum = parseMonetaryInput(newItemPrice, { currency: billCur, allowZero: false });
    if (!trimmedName || priceNum === null || priceNum <= 0) {
      showAppAlert(t('appName'), t('enterValidItemError'), [{ text: t('acknowledge') }], 'warning');
      return;
    }

    lightImpact();
    const qty = Math.max(1, Math.floor(newItemQty));
    const total = roundToCurrency(qty * priceNum, billCur);
    const draftBill: BillSession = {
      ...bill,
      items: [
        ...bill.items,
        {
          id: `draft_item_${Date.now()}`,
          name: trimmedName,
          rawText: trimmedName,
          quantity: qty,
          unitPrice: priceNum,
          totalPrice: total,
          vatRate: 10,
          isCoperto: false,
          assignedParticipantIds: bill.participants.map((p) => p.id),
        },
      ],
      taxSummary: {
        ...bill.taxSummary,
        grandTotal: roundToCurrency((bill.taxSummary.grandTotal + total), bill.currency),
      },
    };
    confirmLiveBillEdit(draftBill, () => {
      addItemToBill(bill.id, {
        name: trimmedName,
        quantity: qty,
        unitPrice: priceNum,
        assignedParticipantIds: bill.participants.map((p) => p.id),
      });

      setNewItemName('');
      setNewItemPrice('');
      setNewItemQty(1);
      setIsAddItemModalOpen(false);
      successNotification();
    });
  };

  // Save Renamed Guest
  const handleSaveRename = () => {
    if (!editingGuest || !editingGuest.name.trim()) return;
    lightImpact();
    renameParticipant(bill.id, editingGuest.id, editingGuest.name.trim());
    setEditingGuest(null);
    successNotification();
  };

  // Pick a photo of the bill from gallery (normalized upright + auto-isolated + Blob Object URL)
  const handlePickBillPhoto = async () => {
    lightImpact();
    try {
      const result = await pickImageFromGallery({
        allowsEditing: false,
        base64: true,
        quality: 0.9,
      });
      if (!result.canceled && result.asset) {
        const asset = result.asset;
        const processed = await processReceiptImage(
          {
            uri: asset.uri,
            base64: asset.base64,
            file: asset.file,
            width: asset.width,
            height: asset.height,
            mimeType: asset.mimeType,
          },
          { autoIsolate: true, autoPolish: true, maxLongestEdge: 1800, quality: 0.88 }
        );
        const blobUrl = base64ToBlobUrl(processed.uri || processed.base64, 'image/jpeg');
        updateBillMetadata(bill.id, {
          receiptImageUrl: blobUrl,
          receiptImageWidth: processed.width,
          receiptImageHeight: processed.height,
          receiptImageAspectRatio: processed.aspectRatio,
        });
        if (processed.base64) {
          void ReceiptImageUploadService.uploadReceiptImage({
            billId: bill.id,
            base64: processed.base64,
            mimeType: 'image/jpeg',
            width: processed.width,
            height: processed.height,
            aspectRatio: processed.aspectRatio,
          }).then((uploaded) => {
            if (!uploaded?.publicUrl) return;
            updateBillMetadata(bill.id, {
              receiptImageUrl: uploaded.publicUrl,
              receiptImageWidth: uploaded.width ?? processed.width,
              receiptImageHeight: uploaded.height ?? processed.height,
              receiptImageAspectRatio: uploaded.aspectRatio ?? processed.aspectRatio,
            });
          });
        }
        successNotification();
      }
    } catch (err: any) {
      showAppAlert(t('appName'), t('selectImageFailed'), [{ text: t('acknowledge') }], 'warning');
    }
  };

  // Take a photo of the bill with camera (normalized upright + auto-isolated + Blob Object URL)
  const handleTakeBillPhoto = async () => {
    lightImpact();
    try {
      if (Platform.OS !== 'web') {
        const perm = await ImagePicker.requestCameraPermissionsAsync();
        if (!perm.granted) {
          handlePickBillPhoto();
          return;
        }
      }
      const result = await captureImageFromCamera({
        allowsEditing: false,
        base64: true,
        quality: 0.9,
      });
      if (!result.canceled && result.asset) {
        const asset = result.asset;
        const processed = await processReceiptImage(
          {
            uri: asset.uri,
            base64: asset.base64,
            file: asset.file,
            width: asset.width,
            height: asset.height,
            mimeType: asset.mimeType,
          },
          { autoIsolate: true, autoPolish: true, maxLongestEdge: 1800, quality: 0.88 }
        );
        const blobUrl = base64ToBlobUrl(processed.uri || processed.base64, 'image/jpeg');
        updateBillMetadata(bill.id, {
          receiptImageUrl: blobUrl,
          receiptImageWidth: processed.width,
          receiptImageHeight: processed.height,
          receiptImageAspectRatio: processed.aspectRatio,
        });
        if (processed.base64) {
          void ReceiptImageUploadService.uploadReceiptImage({
            billId: bill.id,
            base64: processed.base64,
            mimeType: 'image/jpeg',
            width: processed.width,
            height: processed.height,
            aspectRatio: processed.aspectRatio,
          }).then((uploaded) => {
            if (!uploaded?.publicUrl) return;
            updateBillMetadata(bill.id, {
              receiptImageUrl: uploaded.publicUrl,
              receiptImageWidth: uploaded.width ?? processed.width,
              receiptImageHeight: uploaded.height ?? processed.height,
              receiptImageAspectRatio: uploaded.aspectRatio ?? processed.aspectRatio,
            });
          });
        }
        successNotification();
      }
    } catch {
      handlePickBillPhoto();
    }
  };

  // Optional manual 90° rotate tweak in preview modal
  const handleRotateBillPhoto = async () => {
    const currentUri = receiptBlobUrl || bill.receiptImageUrl;
    if (!currentUri) return;
    lightImpact();
    try {
      const rotated = await rotateReceiptImage(currentUri, 90, {
        width: bill.receiptImageWidth,
        height: bill.receiptImageHeight,
      });
      if (bill.receiptImageUrl && bill.receiptImageUrl.startsWith('blob:') && bill.receiptImageUrl !== rotated.uri) {
        revokeBlobUrl(bill.receiptImageUrl);
      }
      updateBillMetadata(bill.id, {
        receiptImageUrl: rotated.uri,
        receiptImageWidth: rotated.width,
        receiptImageHeight: rotated.height,
        receiptImageAspectRatio: rotated.aspectRatio,
      });
      if (rotated.base64) {
        void ReceiptImageUploadService.uploadReceiptImage({
          billId: bill.id,
          base64: rotated.base64,
          mimeType: 'image/jpeg',
          width: rotated.width,
          height: rotated.height,
          aspectRatio: rotated.aspectRatio,
        }).then((uploaded) => {
          if (!uploaded?.publicUrl) return;
          updateBillMetadata(bill.id, {
            receiptImageUrl: uploaded.publicUrl,
            receiptImageWidth: uploaded.width ?? rotated.width,
            receiptImageHeight: uploaded.height ?? rotated.height,
            receiptImageAspectRatio: uploaded.aspectRatio ?? rotated.aspectRatio,
          });
        });
      }
    } catch (err: any) {
      console.warn('[ManualBillBuilder] Rotate photo error:', err);
    }
  };

  // Remove attached bill photo and immediately revoke its Blob Object URL
  const handleRemoveBillPhoto = () => {
    lightImpact();
    if (bill.receiptImageUrl) {
      revokeBlobUrl(bill.receiptImageUrl);
      void ReceiptImageUploadService.deleteReceiptImageByUrl(bill.receiptImageUrl);
    }
    updateBillMetadata(bill.id, { receiptImageUrl: '' });
  };

  // Final Action: Save, Sync to Supabase & Generate Split Share
  const handleGenerateAndShare = async () => {
    if (totalAmount <= 0) {
      showAppAlert(
        t('appName'),
        splitMode === 'even'
          ? t('enterTotalAmountError')
          : t('addAtLeastOneItemOrEvenError'),
        [{ text: t('acknowledge') }],
        'warning'
      );
      return;
    }

    const commitAndProceed = async () => {
      mediumImpact();

      // 1. Atomically recompute and overwrite all derived items, participant shares, totals, and metadata
      const cleanTitle = quotaTitle.trim() || bill.title || 'Quota';
      const freshBill =
        regenerateManualBill(bill.id, {
          restaurantName: cleanTitle,
          title: cleanTitle,
          manualTotalAmount: splitMode === 'even' ? totalAmount : undefined,
          currency: bill.currency || 'EUR',
          splitMode,
        }) ||
        useBillStore.getState().bills.find((b) => b.id === bill.id) ||
        bill;

      // Apply any buffered coperto per-person edit
      const copertoItem = freshBill.items.find((it) => it.isCoperto);
      if (splitMode === 'by_item' && copertoItem) {
        const parsedCoperto = parseMonetaryInput(copertoPerPersonInput, { currency: bill.currency }) ?? 0;
        if (!isNaN(parsedCoperto) && parsedCoperto > 0) {
          const unitPrice = roundToCurrency(parsedCoperto, bill.currency);
          if (toScaledMinorUnits(unitPrice, bill.currency) !== toScaledMinorUnits(copertoItem.unitPrice, bill.currency)) {
            const dinerCount = Math.max(freshBill.participants.length, 1);
            updateLineItem(freshBill.id, copertoItem.id, {
              quantity: dinerCount,
              unitPrice,
              totalPrice: roundToCurrency(dinerCount * unitPrice, bill.currency),
            });
          }
        }
      }

      // 2. Clear atomic draft immediately so leftover values never bleed into the next receipt
      draftClearedRef.current = true;
      draftDebouncerRef.current.cancel();
      clearManualBillDraft(ownerUserId);

      // 3. Persist recomputed bill to Supabase with bill_splits and bill_items
      const latestBill = useBillStore.getState().bills.find((b) => b.id === bill.id) || freshBill;
      try {
        await BillSyncService.saveBillToCloud(latestBill);
      } catch (err) {
        console.warn('[ManualBuilder] Sync notice:', err);
      }

      // 4. Generate Public Link & Clipboard
      const publicUrl = DeepLinkService.getUniversalLink(latestBill);
      try {
        await Clipboard.setStringAsync(publicUrl);
      } catch {}

      successNotification();

      // 5. Transition to SessionSummaryScreen
      onProceedToSummary(bill.id);
    };

    // Require explicit confirmation if uncommitted amount or coperto changes affect settled participants
    let draftBill: BillSession = bill;
    if (splitMode === 'even') {
      draftBill = {
        ...bill,
        manualTotalAmount: totalAmount,
        taxSummary: { ...bill.taxSummary, grandTotal: totalAmount },
      };
    } else {
      const copertoItem = bill.items.find((it) => it.isCoperto);
      const parsedCoperto = parseMonetaryInput(copertoPerPersonInput, { currency: bill.currency }) ?? 0;
      if (copertoItem && !isNaN(parsedCoperto) && parsedCoperto > 0) {
        const unitPrice = roundToCurrency(parsedCoperto, bill.currency);
        if (toScaledMinorUnits(unitPrice, bill.currency) !== toScaledMinorUnits(copertoItem.unitPrice, bill.currency)) {
          const dinerCount = Math.max(bill.participants.length, 1);
          draftBill = {
            ...bill,
            items: bill.items.map((it) =>
              it.id === copertoItem.id
                ? { ...it, quantity: dinerCount, unitPrice, totalPrice: roundToCurrency(dinerCount * unitPrice, bill.currency) }
                : it
            ),
          };
        }
      }
    }

    const { shouldWarn } = shouldTriggerPaidParticipantWarning(bill, draftBill);
    if (shouldWarn) {
      confirmLiveBillEdit(draftBill, () => {
        void commitAndProceed();
      });
      return;
    }

    await commitAndProceed();
  };

  return (
    <KeyboardAvoidingView
      style={[styles.container, { backgroundColor: colors.background }]}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
    >
      <Header
        title={quotaTitle || 'Quota'}
        subtitle={t('quotaBuilderSubtitle')}
        showBack
        onBack={handleBack}
        onNavigateToHome={handleBack}
      />

      <ScrollView
        style={{ flex: 1, minHeight: 0 }}
        contentContainerStyle={[
          styles.scrollContent,
          isWideWeb && { paddingHorizontal: workspaceGutter, paddingTop: SPACING.xl },
          nativeBottomInset > 0 ? { paddingBottom: SPACING.xxxl * 2 + 60 + nativeBottomInset } : undefined,
        ]}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        <View
          style={[
            isWideWeb && {
              maxWidth: 860,
              width: '100%',
              alignSelf: 'center',
            },
          ]}
        >
        {/* --- SECTION 1: Quota Title & Currency Card --- */}
        {/* Venue & Currency Banner Card */}
        <CurrencyConversionBanner
          originalCurrency={bill.originalCurrency}
          currency={bill.currency}
          exchangeRate={bill.exchangeRate}
          convertedAt={bill.convertedAt}
        />
        <View
          style={[
            styles.venueCard,
            SHADOWS.card,
            {
              backgroundColor: colors.surface,
              borderColor: colors.border,
              zIndex: isCurrencyModalOpen ? 100 : 1,
            },
          ]}
        >
          <View style={[styles.venueHeaderRow, { zIndex: isCurrencyModalOpen ? 100 : 1 }]}>
            <View style={{ flex: 1 }}>
              <Text style={[styles.sectionSubtitle, { color: colors.textSecondary }]}>
                {t('quotaTitleAndCurrency')}
              </Text>
              <Text style={[styles.venueTitleText, { color: colors.textPrimary }]}>
                {quotaTitle || t('untitledQuota')}
              </Text>
            </View>

            <View style={[styles.venueActionsRow, { zIndex: isCurrencyModalOpen ? 100 : 1 }]}>
              {/* Currency Selector Pill & Dropdown */}
              <View style={styles.currencyDropdownWrapper}>
                <TouchableOpacity
                  testID="manual-currency-btn"
                  activeOpacity={0.8}
                  onPress={() => {
                    lightImpact();
                    setIsCurrencyModalOpen(true);
                  }}
                  style={[
                    styles.currencyPill,
                    {
                      backgroundColor: colors.surfaceElevated,
                      borderColor: isCurrencyModalOpen ? colors.accent : colors.border,
                    },
                  ]}
                >
                  <Text style={[styles.currencyPillText, { color: colors.accent }]}>
                    {currentCurrency.label}
                  </Text>
                  <ChevronDown
                    size={14}
                    color={colors.accent}
                  />
                </TouchableOpacity>
              </View>

              {/* QR Code Quick View Button */}
              <TouchableOpacity
                testID="manual-qr-btn"
                activeOpacity={0.75}
                onPress={() => {
                  lightImpact();
                  setIsQrModalOpen(true);
                }}
                style={[
                  styles.iconButton,
                  { backgroundColor: colors.surfaceElevated, borderColor: colors.border },
                ]}
                accessibilityLabel={t('tooltipQrCode')}
              >
                <QrCode size={16} color={colors.accent} strokeWidth={2.4} />
              </TouchableOpacity>

              {/* Edit Title Button */}
              <TouchableOpacity
                onPress={() => setIsEditingTitle(!isEditingTitle)}
                style={[
                  styles.iconButton,
                  { backgroundColor: colors.surfaceElevated, borderColor: colors.border },
                ]}
              >
                <Edit2 size={16} color={colors.textPrimary} />
              </TouchableOpacity>

              {/* Discard Draft Button */}
              <TouchableOpacity
                testID="manual-discard-draft-btn"
                onPress={handleDiscardDraft}
                accessibilityLabel={t('discardBtn')}
                style={[
                  styles.iconButton,
                  { backgroundColor: colors.surfaceElevated, borderColor: colors.border },
                ]}
              >
                <Trash2 size={15} color={colors.crimson} />
              </TouchableOpacity>
            </View>
          </View>

          {/* Editable Title Input Panel */}
          {isEditingTitle && (
            <View style={styles.venueEditForm}>
              <View style={styles.inputGroup}>
                <Text style={[styles.inputLabel, { color: colors.textSecondary }]}>
                  {t('restaurantNameLabel')}
                </Text>
                <TextInput
                  value={quotaTitle}
                  onChangeText={setQuotaTitle}
                  placeholder={t('restaurantPlaceholder')}
                  placeholderTextColor={colors.textTertiary}
                  style={[
                    styles.textInput,
                    {
                      backgroundColor: colors.surfaceElevated,
                      borderColor: colors.border,
                      color: colors.textPrimary,
                    },
                  ]}
                />
              </View>

              <TouchableOpacity
                onPress={handleSaveTitle}
                style={[
                  styles.saveVenueBtn,
                  isWideWeb && { alignSelf: 'flex-start', paddingHorizontal: SPACING.xl },
                  { backgroundColor: colors.accent },
                ]}
              >
                <Check size={16} color="#FFFFFF" strokeWidth={3} />
                <Text numberOfLines={1} style={styles.saveVenueBtnText}>{t('saveTitleBtn')}</Text>
              </TouchableOpacity>
            </View>
          )}

          {/* Bill Photo Attachment Bar */}
          <View
            style={[
              styles.billPhotoContainer,
              { borderTopColor: colors.borderSubtle },
            ]}
          >
            {bill.receiptImageUrl ? (
              <View
                style={[
                  styles.billPhotoAttachedRow,
                  { backgroundColor: colors.surfaceElevated, borderColor: colors.border },
                ]}
              >
                <TouchableOpacity
                  activeOpacity={0.85}
                  onPress={() => setIsPhotoPreviewOpen(true)}
                  style={styles.billPhotoPreviewTouch}
                >
                  <Image
                    source={{ uri: receiptBlobUrl || bill.receiptImageUrl }}
                    style={styles.billPhotoThumb}
                  />
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.billPhotoTitle, { color: colors.textPrimary }]}>
                      {t('billPhotoAttached')}
                    </Text>
                    <Text style={[styles.billPhotoSubtitle, { color: colors.accent }]}>
                      {t('tapToViewFullPhoto')}
                    </Text>
                  </View>
                </TouchableOpacity>

                <View style={styles.billPhotoActions}>
                  <TouchableOpacity
                    onPress={handlePickBillPhoto}
                    style={[
                      styles.billPhotoActionBtn,
                      { backgroundColor: colors.surface, borderColor: colors.border },
                    ]}
                    accessibilityLabel={t('changeReceiptImage')}
                  >
                    <ImageIcon size={15} color={colors.textPrimary} />
                  </TouchableOpacity>
                  <TouchableOpacity
                    onPress={handleRemoveBillPhoto}
                    style={[
                      styles.billPhotoActionBtn,
                      { backgroundColor: colors.surface, borderColor: colors.border },
                    ]}
                    accessibilityLabel={t('removeReceiptImage')}
                  >
                    <Trash2 size={15} color={colors.crimson} />
                  </TouchableOpacity>
                </View>
              </View>
            ) : (
              <View style={[styles.billPhotoEmptyRow, isWideWeb && { justifyContent: 'flex-start' }]}>
                <TouchableOpacity
                  activeOpacity={0.8}
                  onPress={handlePickBillPhoto}
                  style={[
                    styles.addBillPhotoBtn,
                    isWideWeb && { flexGrow: 0, flexShrink: 0, flexBasis: 'auto', paddingHorizontal: SPACING.lg },
                    { backgroundColor: colors.surfaceElevated, borderColor: colors.border },
                  ]}
                >
                  <ImageIcon size={16} color={colors.accent} />
                  <Text style={[styles.addBillPhotoText, { color: colors.textPrimary }]}>
                    {t('addBillPhotoBtn')}
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  activeOpacity={0.8}
                  onPress={handleTakeBillPhoto}
                  style={[
                    styles.cameraQuickBtn,
                    { backgroundColor: colors.surfaceElevated, borderColor: colors.border },
                  ]}
                  accessibilityLabel={t('takeReceiptImage')}
                >
                  <Camera size={16} color={colors.accent} />
                </TouchableOpacity>
              </View>
            )}
          </View>
        </View>

        {/* --- SECTION 2: Split Mode Segmented Control --- */}
        <View style={styles.segmentedControlWrapper}>
          <View
            style={[
              styles.segmentedControl,
              isWideWeb && { maxWidth: 440 },
              { backgroundColor: colors.surfaceElevated, borderColor: colors.border },
            ]}
          >
            {/* Option A: Split Evenly */}
            <TouchableOpacity
              testID="manual-mode-even"
              activeOpacity={0.85}
              onPress={() => handleSelectSplitMode('even')}
              style={[
                styles.segmentTab,
                splitMode === 'even' && [
                  styles.activeSegmentTab,
                  { backgroundColor: colors.surface, borderColor: colors.accent },
                  shadows.glowAccent,
                ],
              ]}
            >
              <Users
                size={18}
                color={splitMode === 'even' ? colors.accent : colors.textSecondary}
                strokeWidth={2.4}
              />
              <Text
                numberOfLines={2}
                adjustsFontSizeToFit
                minimumFontScale={0.8}
                style={[
                  styles.segmentTabText,
                  { color: splitMode === 'even' ? colors.textPrimary : colors.textSecondary },
                ]}
              >
                {t('splitEvenlyTab')}
              </Text>
            </TouchableOpacity>

            {/* Option B: By Item */}
            <TouchableOpacity
              testID="manual-mode-by-item"
              activeOpacity={0.85}
              onPress={() => handleSelectSplitMode('by_item')}
              style={[
                styles.segmentTab,
                splitMode === 'by_item' && [
                  styles.activeSegmentTab,
                  { backgroundColor: colors.surface, borderColor: colors.accent },
                  shadows.glowAccent,
                ],
              ]}
            >
              <Receipt
                size={18}
                color={splitMode === 'by_item' ? colors.accent : colors.textSecondary}
                strokeWidth={2.4}
              />
              <Text
                numberOfLines={2}
                adjustsFontSizeToFit
                minimumFontScale={0.8}
                style={[
                  styles.segmentTabText,
                  { color: splitMode === 'by_item' ? colors.textPrimary : colors.textSecondary },
                ]}
              >
                {t('splitByItemTab')}
              </Text>
            </TouchableOpacity>
          </View>
        </View>

        {/* --- SECTION 3A: EQUAL SPLIT MODE VIEW --- */}
        {splitMode === 'even' && (
          <View style={styles.splitSection}>
            {/* Total Amount Input Card */}
            <View
              style={[
                styles.amountCard,
                { backgroundColor: colors.surface, borderColor: colors.border },
              ]}
            >
              <Text style={[styles.sectionSubtitle, { color: colors.textSecondary }]}>
                {t('totalBillAmountLabel')}
              </Text>
              <View style={styles.amountInputRow}>
                <Text style={[styles.currencyPrefix, { color: colors.accent }]}>
                  {currentCurrency.symbol}
                </Text>
                <TextInput
                  value={manualAmountInput}
                  onChangeText={handleAmountChange}
                  placeholder="0.00"
                  placeholderTextColor={colors.textTertiary}
                  keyboardType="decimal-pad"
                  style={[styles.bigAmountInput, { color: colors.textPrimary }]}
                  returnKeyType="done"
                />
              </View>

              {/* Apply button when editing amount on a live bill with settled participants */}
                  {hasSettledParticipants &&
                toScaledMinorUnits((parseMonetaryInput(manualAmountInput, { currency: bill.currency || 'EUR', allowZero: true }) ?? 0), bill.currency) !== toScaledMinorUnits((bill.manualTotalAmount || 0), bill.currency) && (
                  <TouchableOpacity
                    testID="manual-apply-amount-btn"
                    onPress={handleApplyBufferedAmount}
                    style={[
                      styles.saveVenueBtn,
                      { backgroundColor: colors.accent, marginTop: SPACING.sm, alignSelf: 'flex-start', paddingHorizontal: SPACING.lg },
                    ]}
                  >
                    <Check size={15} color="#FFFFFF" strokeWidth={3} />
                    <Text numberOfLines={1} style={styles.saveVenueBtnText}>
                      {t('applyChangesBtn')}
                    </Text>
                  </TouchableOpacity>
                )}

              {/* Quick increment pills */}
              <View style={styles.quickPillsRow}>
                <TouchableOpacity
                  onPress={() => handleAddQuickAmount(10)}
                  style={[styles.quickAmountPill, { backgroundColor: colors.surfaceElevated }]}
                >
                  <Text style={[styles.quickAmountText, { color: colors.accent }]}>
                    +{currentCurrency.symbol}10
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  onPress={() => handleAddQuickAmount(20)}
                  style={[styles.quickAmountPill, { backgroundColor: colors.surfaceElevated }]}
                >
                  <Text style={[styles.quickAmountText, { color: colors.accent }]}>
                    +{currentCurrency.symbol}20
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  onPress={() => handleAddQuickAmount(50)}
                  style={[styles.quickAmountPill, { backgroundColor: colors.surfaceElevated }]}
                >
                  <Text style={[styles.quickAmountText, { color: colors.accent }]}>
                    +{currentCurrency.symbol}50
                  </Text>
                </TouchableOpacity>
              </View>
            </View>

            {/* Diners Participation Selector */}
            <View style={styles.subSectionHeader}>
              <Text style={[styles.subSectionTitle, { color: colors.textPrimary }]}>
                {t('dinersInEqualSplit', {
                  included: includedParticipants.length,
                  total: bill.participants.length,
                })}
              </Text>
              <TouchableOpacity
                onPress={() => {
                  lightImpact();
                  const allIds = bill.participants.map((p) => p.id);
                  const nextIds = includedParticipants.length === allIds.length ? [] : allIds;
                  confirmLiveBillEdit({ ...bill, includedParticipantIds: nextIds }, () => {
                    selectAllParticipantsForSplit(bill.id);
                  });
                }}
                style={[styles.toggleAllBtn, { borderColor: colors.border }]}
              >
                <Text style={[styles.toggleAllText, { color: colors.accent }]}>
                  {includedParticipants.length === bill.participants.length
                    ? t('deselectAllBtn')
                    : t('selectAllBtn')}
                </Text>
              </TouchableOpacity>
            </View>

            <View style={styles.dinersList}>
              {participantsBreakdown.map((participant) => (
                <TouchableOpacity
                  key={participant.id}
                  activeOpacity={0.8}
                  onPress={() => {
                    lightImpact();
                    const exists = includedParticipants.includes(participant.id);
                    const nextIncluded = exists
                      ? includedParticipants.filter((id) => id !== participant.id)
                      : [...includedParticipants, participant.id];
                    confirmLiveBillEdit({ ...bill, includedParticipantIds: nextIncluded }, () => {
                      toggleIncludedParticipant(bill.id, participant.id);
                    });
                  }}
                  style={[
                    styles.participantEqualRow,
                    {
                      backgroundColor: participant.isIncluded ? colors.surface : colors.surfaceElevated,
                      borderColor: participant.isIncluded ? colors.accent : colors.border,
                      opacity: participant.isIncluded ? 1 : 0.6,
                    },
                  ]}
                >
                  <View style={styles.participantLeftCol}>
                    <View
                      style={[
                        styles.checkboxBox,
                        {
                          backgroundColor: participant.isIncluded ? colors.accent : 'transparent',
                          borderColor: participant.isIncluded ? colors.accent : colors.border,
                        },
                      ]}
                    >
                      {participant.isIncluded && <Check size={14} color="#FFFFFF" strokeWidth={3} />}
                    </View>
                    <Avatar name={participant.name} size={36} />
                    <View style={{ marginLeft: 8 }}>
                      <View style={styles.nameRow}>
                        <Text style={[styles.participantName, { color: colors.textPrimary }]}>
                          {participant.name}
                        </Text>
                        {participant.isOrganizer && (
                          <View style={[styles.crownBadge, { backgroundColor: colors.accentLight }]}>
                            <Crown size={11} color={colors.accent} />
                            <Text style={[styles.crownText, { color: colors.accent }]}>
                              {t('meBadge').replace(/[()]/g, '')}
                            </Text>
                          </View>
                        )}
                      </View>
                      <Text style={[styles.participantStatusSub, { color: colors.textTertiary }]}>
                        {participant.isIncluded ? t('includedInSplit') : t('excludedFromSplit')}
                      </Text>
                    </View>
                  </View>

                  <View style={styles.shareBadgeCol}>
                    <Text
                      style={[
                        styles.shareBadgeAmount,
                        { color: participant.isIncluded ? colors.accent : colors.textTertiary },
                      ]}
                    >
                      {currentCurrency.symbol}
                      {formatAmount(participant.share, getCurrencyDecimals(bill.currency))}
                    </Text>
                    <Text style={[styles.shareBadgeLabel, { color: colors.textTertiary }]}>
                      {t('perPersonLabel')}
                    </Text>
                  </View>
                </TouchableOpacity>
              ))}
            </View>
          </View>
        )}

        {/* --- SECTION 3B: ITEMIZED MODE VIEW --- */}
        {splitMode === 'by_item' && (() => {
          const copertoItem = bill.items.find((it) => it.isCoperto);
          const nonCopertoItems = bill.items.filter((it) => !it.isCoperto);
          const copertoEnabled = Boolean(copertoItem);
          const dinerCount = Math.max(bill.participants.length, 1);

          return (
          <View style={styles.splitSection}>
            {/* Italian Coperto / Service Charge Toggle Card */}
            <View
              style={[
                styles.itemCard,
                {
                  backgroundColor: colors.surface,
                  borderColor: copertoEnabled ? colors.accent : colors.border,
                  marginHorizontal: SPACING.lg,
                  marginBottom: SPACING.md,
                },
              ]}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                <View style={{ flex: 1, paddingRight: SPACING.sm }}>
                  <Text style={[styles.itemName, { color: colors.textPrimary }]}>
                    {t('copertoToggleLabel')}
                  </Text>
                  <Text style={[styles.itemPriceDetail, { color: colors.textSecondary }]}>
                    {copertoEnabled && copertoItem
                      ? `${dinerCount}x ${currentCurrency.symbol}${formatAmount(copertoItem.unitPrice, getCurrencyDecimals(bill.currency))} = ${currentCurrency.symbol}${formatAmount(copertoItem.totalPrice, getCurrencyDecimals(bill.currency))}`
                      : t('seatedCount', { count: dinerCount })}
                  </Text>
                </View>

                <TouchableOpacity
                  testID="manual-coperto-toggle"
                  activeOpacity={0.8}
                  onPress={() => {
                    lightImpact();
                    if (copertoItem) {
                      const draftItems = bill.items.filter((it) => it.id !== copertoItem.id);
                      confirmLiveBillEdit({ ...bill, items: draftItems, copertoPerPerson: 0 }, () => {
                        deleteLineItem(bill.id, copertoItem.id);
                      });
                    } else {
                      const parsed = parseMonetaryInput(copertoPerPersonInput, { currency: bill.currency }) ?? 0;
                      const unitPrice = !isNaN(parsed) && parsed > 0 ? roundToCurrency(parsed, bill.currency) : 2.5;
                      const draftItem = {
                        id: `draft_coperto_${Date.now()}`,
                        name: 'Coperto',
                        rawText: 'Coperto',
                        quantity: dinerCount,
                        unitPrice,
                        totalPrice: roundToCurrency(dinerCount * unitPrice, bill.currency),
                        vatRate: 10,
                        isCoperto: true,
                        assignedParticipantIds: bill.participants.map((p) => p.id),
                      };
                      confirmLiveBillEdit({ ...bill, items: [...bill.items, draftItem] }, () => {
                        addItemToBill(bill.id, {
                          name: 'Coperto',
                          quantity: dinerCount,
                          unitPrice,
                          isCoperto: true,
                          assignedParticipantIds: bill.participants.map((p) => p.id),
                        });
                      });
                    }
                  }}
                  style={[
                    styles.allAssignPill,
                    {
                      backgroundColor: copertoEnabled ? colors.accentLight : colors.surfaceElevated,
                      borderColor: copertoEnabled ? colors.accent : colors.border,
                      paddingHorizontal: 12,
                      paddingVertical: 6,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.allAssignText,
                      {
                        fontSize: 12,
                        color: copertoEnabled ? colors.accent : colors.textSecondary,
                      },
                    ]}
                  >
                    {copertoEnabled ? t('included') : t('addBtn')}
                  </Text>
                </TouchableOpacity>
              </View>

              {copertoEnabled && copertoItem && (
                <View style={styles.copertoControlRow}>
                  <Text
                    numberOfLines={1}
                    ellipsizeMode="tail"
                    style={[styles.copertoUnitLabel, { color: colors.textSecondary }]}
                  >
                    {currentCurrency.symbol} / {t('perPersonLabel')}
                  </Text>
                  <TextInput
                    testID="manual-coperto-amount-input"
                    value={copertoPerPersonInput}
                    onChangeText={(txt) => {
                      setCopertoPerPersonInput(txt);
                      if (hasSettledParticipants) return;
                      const billCur = bill.currency || 'EUR';
                      const parsed = parseMonetaryInput(txt, { currency: billCur, allowZero: false });
                      if (parsed !== null && parsed > 0) {
                        const unitPrice = roundToCurrency(parsed, billCur);
                        updateLineItem(bill.id, copertoItem.id, {
                          quantity: dinerCount,
                          unitPrice,
                          totalPrice: roundToCurrency(dinerCount * unitPrice, billCur),
                        });
                      }
                    }}
                    keyboardType="decimal-pad"
                    placeholder="2.50"
                    placeholderTextColor={colors.textTertiary}
                    style={[
                      styles.copertoAmountInput,
                      {
                        backgroundColor: colors.surfaceElevated,
                        borderColor: colors.border,
                        color: colors.textPrimary,
                      },
                    ]}
                  />
                  {hasSettledParticipants &&
                  toScaledMinorUnits((parseMonetaryInput(copertoPerPersonInput, { currency: bill.currency || 'EUR', allowZero: true }) ?? 0), bill.currency) !== toScaledMinorUnits(copertoItem.unitPrice, bill.currency) ? (
                    <TouchableOpacity
                      testID="manual-apply-coperto-btn"
                      onPress={() => {
                        const billCur = bill.currency || 'EUR';
                        const parsed = parseMonetaryInput(copertoPerPersonInput, { currency: billCur, allowZero: false });
                        if (parsed === null || parsed <= 0) return;
                        const unitPrice = roundToCurrency(parsed, billCur);
                        const nextTotal = roundToCurrency(dinerCount * unitPrice, billCur);
                        const draftItems = bill.items.map((it) =>
                          it.id === copertoItem.id
                            ? { ...it, quantity: dinerCount, unitPrice, totalPrice: nextTotal }
                            : it
                        );
                        confirmLiveBillEdit({ ...bill, items: draftItems }, () => {
                          updateLineItem(bill.id, copertoItem.id, {
                            quantity: dinerCount,
                            unitPrice,
                            totalPrice: nextTotal,
                          });
                        });
                      }}
                      style={{
                        paddingHorizontal: 10,
                        paddingVertical: 6,
                        borderRadius: RADIUS.md,
                        backgroundColor: colors.accent,
                      }}
                    >
                      <Text style={{ color: '#FFFFFF', fontSize: 11, fontWeight: '700' }}>
                        {t('applyChangesBtn')}
                      </Text>
                    </TouchableOpacity>
                  ) : (
                    <Text
                      testID="manual-coperto-total-text"
                      numberOfLines={1}
                      adjustsFontSizeToFit
                      minimumFontScale={0.75}
                      style={[styles.copertoTotalText, { color: colors.accent }]}
                    >
                      {currentCurrency.symbol}{formatAmount(copertoItem.totalPrice, getCurrencyDecimals(bill.currency))}
                    </Text>
                  )}
                </View>
              )}
            </View>

            <View style={styles.subSectionHeader}>
              <View>
                <Text style={[styles.subSectionTitle, { color: colors.textPrimary }]}>
                  {t('lineItemsHeader', { count: nonCopertoItems.length })}
                </Text>
                <Text style={[styles.subSectionSubtitle, { color: colors.textSecondary }]}>
                  {t('totalLabel')}: {currentCurrency.symbol}{formatAmount(totalAmount, getCurrencyDecimals(bill.currency))}
                </Text>
              </View>

              <TouchableOpacity
                testID="manual-add-item-btn"
                onPress={() => setIsAddItemModalOpen(true)}
                style={[styles.addItemHeaderBtn, { backgroundColor: colors.accent }]}
              >
                <Plus size={16} color="#FFFFFF" strokeWidth={3} />
                <Text style={styles.addItemHeaderBtnText}>{t('addItemShortBtn')}</Text>
              </TouchableOpacity>
            </View>

            {nonCopertoItems.length === 0 ? (
              <View
                style={[
                  styles.emptyItemsCard,
                  { backgroundColor: colors.surface, borderColor: colors.border },
                ]}
              >
                <Receipt size={32} color={colors.accent} style={{ marginBottom: 8 }} />
                <Text style={[styles.emptyItemsTitle, { color: colors.textPrimary }]}>
                  {t('noLineItemsTitle')}
                </Text>
                <Text style={[styles.emptyItemsDesc, { color: colors.textSecondary }]}>
                  {t('noLineItemsDesc')}
                </Text>
                <TouchableOpacity
                  testID="manual-add-first-item-btn"
                  onPress={() => setIsAddItemModalOpen(true)}
                  style={[styles.emptyAddBtn, { backgroundColor: colors.accentLight }]}
                >
                  <Plus size={16} color={colors.accent} strokeWidth={2.5} />
                  <Text style={[styles.emptyAddBtnText, { color: colors.accent }]}>
                    {t('addFirstItemBtn')}
                  </Text>
                </TouchableOpacity>
              </View>
            ) : (
              <View style={styles.itemsList}>
                {nonCopertoItems.map((item, itemIdx) => {
                  const assignedCount = item.assignedParticipantIds?.length || 0;
                  const itemSharePerPerson =
                    assignedCount > 0 ? formatAmount(item.totalPrice / assignedCount, getCurrencyDecimals(bill.currency)) : '0.00';

                  return (
                    <View
                      key={item.id}
                      testID={`manual-item-card-${itemIdx}`}
                      style={[
                        styles.itemCard,
                        { backgroundColor: colors.surface, borderColor: colors.border },
                      ]}
                    >
                      <View style={styles.itemHeaderRow}>
                        <View style={{ flex: 1 }}>
                          <Text style={[styles.itemName, { color: colors.textPrimary }]}>
                            {item.name}
                          </Text>
                          <Text style={[styles.itemPriceDetail, { color: colors.textSecondary }]}>
                            {item.quantity}x {currentCurrency.symbol}{formatAmount(item.unitPrice, getCurrencyDecimals(bill.currency))} ={' '}
                            <Text style={{ color: colors.accent, fontWeight: '700' }}>
                              {currentCurrency.symbol}{formatAmount(item.totalPrice, getCurrencyDecimals(bill.currency))}
                            </Text>
                          </Text>
                        </View>

                        <View style={styles.itemActionsRow}>
                          <TouchableOpacity
                            testID={`manual-item-toggle-all-${itemIdx}`}
                            onPress={() => {
                              lightImpact();
                              const allIds = bill.participants.map((p) => p.id);
                              const nextAssigned =
                                item.assignedParticipantIds.length === allIds.length ? [] : allIds;
                              const draftItems = bill.items.map((it) =>
                                it.id === item.id
                                  ? { ...it, assignedParticipantIds: nextAssigned, claimedQuantities: {} }
                                  : it
                              );
                              confirmLiveBillEdit({ ...bill, items: draftItems }, () => {
                                assignAllParticipantsToItem(bill.id, item.id);
                              });
                            }}
                            style={[
                              styles.allAssignPill,
                              {
                                backgroundColor:
                                  assignedCount === bill.participants.length
                                    ? colors.accentLight
                                    : colors.surfaceElevated,
                                borderColor:
                                  assignedCount === bill.participants.length
                                    ? colors.accent
                                    : colors.border,
                              },
                            ]}
                          >
                            <Text
                              style={[
                                styles.allAssignText,
                                {
                                  color:
                                    assignedCount === bill.participants.length
                                      ? colors.accent
                                      : colors.textSecondary,
                                },
                              ]}
                            >
                              {t('allDinersChip', { count: bill.participants.length })}
                            </Text>
                          </TouchableOpacity>

                          <TouchableOpacity
                            testID={`manual-item-delete-${itemIdx}`}
                            onPress={() => {
                              lightImpact();
                              const draftItems = bill.items.filter((it) => it.id !== item.id);
                              confirmLiveBillEdit({ ...bill, items: draftItems }, () => {
                                deleteLineItem(bill.id, item.id);
                              });
                            }}
                            style={[styles.deleteItemBtn, { backgroundColor: colors.surfaceElevated }]}
                          >
                            <Trash2 size={15} color={colors.crimson} />
                          </TouchableOpacity>
                        </View>
                      </View>

                      {/* Participant Assignment Chips */}
                      <View style={styles.chipsRow}>
                        {bill.participants.map((participant, pIdx) => {
                          const isAssigned = item.assignedParticipantIds?.includes(participant.id);
                          return (
                            <TouchableOpacity
                              key={participant.id}
                              testID={`manual-item-chip-${itemIdx}-${pIdx}`}
                              onPress={() => {
                                lightImpact();
                                const draftItems = bill.items.map((it) => {
                                  if (it.id !== item.id) return it;
                                  const exists = it.assignedParticipantIds.includes(participant.id);
                                  const claimed = { ...(it.claimedQuantities || {}) };
                                  const nextAssigned = exists
                                    ? it.assignedParticipantIds.filter((id) => id !== participant.id)
                                    : [...it.assignedParticipantIds, participant.id];
                                  if (exists) delete claimed[participant.id];
                                  return { ...it, assignedParticipantIds: nextAssigned, claimedQuantities: claimed };
                                });
                                confirmLiveBillEdit({ ...bill, items: draftItems }, () => {
                                  toggleItemAssignment(bill.id, item.id, participant.id);
                                });
                              }}
                              style={[
                                styles.participantChip,
                                {
                                  backgroundColor: isAssigned ? colors.accentLight : colors.surfaceElevated,
                                  borderColor: isAssigned ? colors.accent : colors.border,
                                },
                              ]}
                            >
                              <Avatar name={participant.name} size={20} />
                              <Text
                                style={[
                                  styles.chipName,
                                  { color: isAssigned ? colors.accent : colors.textSecondary },
                                ]}
                              >
                                {participant.name.split(' ')[0]}
                              </Text>
                              {isAssigned && (
                                <Check size={12} color={colors.accent} strokeWidth={3} />
                              )}
                            </TouchableOpacity>
                          );
                        })}
                      </View>

                      {/* Split cost breakdown preview per item */}
                      {assignedCount > 0 && (
                        <View style={styles.itemSplitInfoRow}>
                          <Text style={[styles.itemSplitInfoText, { color: colors.textTertiary }]}>
                            {t('splitBetweenDinersNote', {
                              count: assignedCount,
                              amount: `${currentCurrency.symbol}${itemSharePerPerson}`,
                            })}
                          </Text>
                        </View>
                      )}
                    </View>
                  );
                })}
              </View>
            )}
          </View>
          );
        })()}

        {/* --- SECTION 4: Participant & Guest Management --- */}
        <View style={styles.participantsSection}>
          <View style={styles.subSectionHeader}>
            <Text style={[styles.subSectionTitle, { color: colors.textPrimary }]}>
              {t('participantsAndGuestsHeader', { count: bill.participants.length })}
            </Text>
          </View>

          {/* Inline Add Guest Input */}
          <View
            style={[
              styles.addGuestCard,
              { backgroundColor: colors.surface, borderColor: colors.border },
            ]}
          >
            <View style={styles.addGuestInputRow}>
              <UserPlus size={18} color={colors.textTertiary} />
              <TextInput
                testID="manual-guest-name-input"
                value={guestNameInput}
                onChangeText={setGuestNameInput}
                placeholder={t('enterGuestNamePlaceholder')}
                placeholderTextColor={colors.textTertiary}
                style={[styles.addGuestInput, { color: colors.textPrimary }]}
                returnKeyType="done"
                onSubmitEditing={() => handleAddGuest()}
              />
              <TouchableOpacity
                testID="manual-guest-add-btn"
                onPress={() => handleAddGuest()}
                disabled={!guestNameInput.trim()}
                style={[
                  styles.addGuestActionBtn,
                  {
                    backgroundColor: guestNameInput.trim() ? colors.accent : colors.surfaceElevated,
                    opacity: guestNameInput.trim() ? 1 : 0.5,
                  },
                ]}
              >
                <Plus size={16} color={guestNameInput.trim() ? '#FFFFFF' : colors.textTertiary} strokeWidth={3} />
                <Text
                  style={[
                    styles.addGuestActionBtnText,
                    { color: guestNameInput.trim() ? '#FFFFFF' : colors.textTertiary },
                  ]}
                >
                  {t('addBtn')}
                </Text>
              </TouchableOpacity>
            </View>

            {/* Quick Suggestions Chips */}
            <View style={styles.suggestionsRow}>
              <Text style={[styles.suggestionsLabel, { color: colors.textTertiary }]}>
                {t('quickAddLabel')}
              </Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                {SUGGESTED_GUEST_NAMES.map((name) => {
                  const alreadyAdded = bill.participants.some(
                    (p) => toLocaleLower(p.name, language) === toLocaleLower(name, language)
                  );
                  if (alreadyAdded) return null;

                  return (
                    <TouchableOpacity
                      key={name}
                      testID={`manual-guest-quick-${name.toLowerCase()}`}
                      onPress={() => handleAddGuest(name)}
                      style={[
                        styles.suggestionPill,
                        { backgroundColor: colors.surfaceElevated, borderColor: colors.border },
                      ]}
                    >
                      <Plus size={11} color={colors.accent} strokeWidth={2.5} />
                      <Text style={[styles.suggestionPillText, { color: colors.textPrimary }]}>
                        {name}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </ScrollView>
            </View>
          </View>

          {/* Participants Cards List */}
          <View style={styles.participantsRoster}>
            {participantsBreakdown.map((participant) => (
              <View
                key={participant.id}
                style={[
                  styles.rosterCard,
                  { backgroundColor: colors.surface, borderColor: colors.border },
                ]}
              >
                <View style={styles.rosterLeft}>
                  <Avatar name={participant.name} size={40} />
                  <View style={{ marginLeft: 10 }}>
                    <View style={styles.nameRow}>
                      <Text style={[styles.rosterName, { color: colors.textPrimary }]}>
                        {participant.name}
                      </Text>
                      {participant.isOrganizer && (
                        <View style={[styles.crownBadge, { backgroundColor: colors.accentLight }]}>
                          <Crown size={11} color={colors.accent} />
                          <Text style={[styles.crownText, { color: colors.accent }]}>{t('organizerBadge')}</Text>
                        </View>
                      )}
                    </View>
                    <Text style={[styles.rosterSub, { color: colors.textTertiary }]}>
                      {t('shareDueAmount', { amount: `${currentCurrency.symbol}${formatAmount(participant.share, getCurrencyDecimals(bill.currency))}` })}
                    </Text>
                  </View>
                </View>

                <View style={styles.rosterRight}>
                  {/* Rename Guest Button */}
                  <TouchableOpacity
                    onPress={() => setEditingGuest({ id: participant.id, name: participant.name })}
                    style={[styles.smallIconBtn, { backgroundColor: colors.surfaceElevated }]}
                  >
                    <Edit2 size={14} color={colors.textSecondary} />
                  </TouchableOpacity>

                  {/* Remove Guest Button (Cannot remove the organizer) */}
                  {!isOrganizerParticipant(bill, participant) && (
                    <TouchableOpacity
                      testID={`manual-remove-participant-${participant.id}`}
                      onPress={() => {
                        lightImpact();
                        const isSettledOrPending =
                          isParticipantEffectivelySettled(participant) ||
                          participant.status === 'pending_confirmation';
                        const settledAmt =
                          participant.paidAmount && participant.paidAmount > 0
                            ? participant.paidAmount
                            : participant.share;
                        showAppAlert(
                          t('removeParticipantConfirmTitle', { name: participant.name }),
                          isSettledOrPending
                            ? t('removeParticipantSettledWarning', {
                                name: participant.name,
                                amount: formatCurrency(settledAmt, participant.paidCurrency || bill.currency || 'EUR'),
                              })
                            : t('removeParticipantConfirmDesc', { name: participant.name }),
                          [
                            { text: t('cancel'), style: 'cancel' },
                            {
                              text: t('confirmDelete'),
                              style: 'destructive',
                              onPress: () => {
                                removeParticipant(bill.id, participant.id);
                                successNotification();
                              },
                            },
                          ],
                          'warning'
                        );
                      }}
                      style={[styles.smallIconBtn, { backgroundColor: colors.surfaceElevated }]}
                    >
                      <Trash2 size={14} color={colors.crimson} />
                    </TouchableOpacity>
                  )}
                </View>
              </View>
            ))}
          </View>
        </View>
        </View>
      </ScrollView>

      {/* --- SECTION 5: Sticky Summary & Action Footer --- */}
      <View
        style={[
          styles.footerBar,
          { backgroundColor: colors.surface, borderColor: colors.border },
          SHADOWS.card,
        ]}
      >
        <View style={[isWideWeb && styles.footerInnerDesktop]}>
        <View style={[styles.footerSummaryRow, isWideWeb && styles.footerSummaryRowDesktop]}>
          <View style={styles.footerSummaryCol}>
            <Text
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.78}
              style={[styles.footerLabel, { color: colors.textSecondary }]}
            >
              {t('totalBillFooterLabel')}
            </Text>
            <Text
              testID="manual-footer-total"
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.8}
              style={[styles.footerGrandTotal, { color: colors.textPrimary }]}
            >
              {currentCurrency.symbol}{formatAmount(totalAmount, getCurrencyDecimals(bill.currency))}
            </Text>
          </View>

          <View style={[styles.footerDivider, { backgroundColor: colors.border }]} />

          <View style={styles.footerSummaryCol}>
            <Text
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.78}
              style={[styles.footerLabel, { color: colors.accent }]}
            >
              {t('yourShareFooterLabel')}
            </Text>
            <Text
              testID="manual-footer-organizer-share"
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.8}
              style={[styles.footerShareVal, { color: colors.accent }]}
            >
              {currentCurrency.symbol}{formatAmount(organizerShare, getCurrencyDecimals(bill.currency))}
            </Text>
          </View>

          <View style={[styles.footerDivider, { backgroundColor: colors.border }]} />

          <View style={styles.footerSummaryCol}>
            <Text
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.78}
              style={[styles.footerLabel, { color: colors.textSecondary }]}
            >
              {t('friendsCountFooterLabel', { count: Math.max(0, bill.participants.length - 1) })}
            </Text>
            <Text
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.8}
              style={[styles.footerShareVal, { color: colors.textPrimary }]}
            >
              {currentCurrency.symbol}{formatAmount(friendsShare, getCurrencyDecimals(bill.currency))}
            </Text>
          </View>
        </View>

        <TouchableOpacity
          testID="manual-generate-share-btn"
          activeOpacity={0.85}
          onPress={handleGenerateAndShare}
          style={[
            styles.generateBtn,
            isWideWeb && styles.generateBtnDesktop,
            { backgroundColor: colors.accent },
            shadows.glowAccent,
          ]}
        >
          <Zap size={18} color="#FFFFFF" strokeWidth={3} style={{ flexShrink: 0 }} />
          <Text  adjustsFontSizeToFit minimumFontScale={0.8} style={styles.generateBtnText}>
            {t('generateSplitAndShareCta')}
          </Text>
          <ArrowRight size={18} color="#FFFFFF" strokeWidth={2.5} style={{ flexShrink: 0 }} />
        </TouchableOpacity>
        </View>
      </View>

      {/* --- Add Line Item Modal (By-Item Mode) --- */}
      <Modal visible={isAddItemModalOpen} transparent animationType="slide">
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
          style={styles.modalOverlay}
        >
          <View
            style={[
              styles.modalDialog,
              { backgroundColor: colors.surface, borderColor: colors.border },
            ]}
          >
            <View style={styles.modalDialogHeader}>
              <Text style={[styles.modalDialogTitle, { color: colors.textPrimary }]}>
                {t('addItemModalTitle')}
              </Text>
              <TouchableOpacity onPress={() => setIsAddItemModalOpen(false)}>
                <X size={20} color={colors.textPrimary} />
              </TouchableOpacity>
            </View>

            <View style={styles.inputGroup}>
              <Text style={[styles.inputLabel, { color: colors.textSecondary }]}>{t('itemNameLabel')}</Text>
              <TextInput
                testID="manual-item-name-input"
                value={newItemName}
                onChangeText={setNewItemName}
                placeholder={t('itemNamePlaceholder')}
                placeholderTextColor={colors.textTertiary}
                style={[
                  styles.textInput,
                  { backgroundColor: colors.surfaceElevated, borderColor: colors.border, color: colors.textPrimary },
                ]}
                autoFocus
              />
            </View>

            <View style={styles.inputRow}>
              <View style={[styles.inputGroup, { flex: 1 }]}>
                <Text style={[styles.inputLabel, { color: colors.textSecondary }]}>
                  {t('priceSymbolLabel', { symbol: currentCurrency.symbol })}
                </Text>
                <TextInput
                  testID="manual-item-price-input"
                  value={newItemPrice}
                  onChangeText={setNewItemPrice}
                  placeholder="8.50"
                  placeholderTextColor={colors.textTertiary}
                  keyboardType="decimal-pad"
                  style={[
                    styles.textInput,
                    { backgroundColor: colors.surfaceElevated, borderColor: colors.border, color: colors.textPrimary },
                  ]}
                />
              </View>

              <View style={[styles.inputGroup, { width: 110 }]}>
                <Text style={[styles.inputLabel, { color: colors.textSecondary }]}>{t('qtyShortLabel')}</Text>
                <View
                  style={[
                    styles.stepperRow,
                    { backgroundColor: colors.surfaceElevated, borderColor: colors.border },
                  ]}
                >
                  <TouchableOpacity
                    testID="manual-item-qty-minus"
                    onPress={() => setNewItemQty(Math.max(1, newItemQty - 1))}
                    style={styles.stepperBtn}
                  >
                    <Text style={{ color: colors.textPrimary, fontWeight: '700' }}>-</Text>
                  </TouchableOpacity>
                  <Text testID="manual-item-qty-value" style={[styles.stepperVal, { color: colors.textPrimary }]}>{newItemQty}</Text>
                  <TouchableOpacity
                    testID="manual-item-qty-plus"
                    onPress={() => setNewItemQty(newItemQty + 1)}
                    style={styles.stepperBtn}
                  >
                    <Text style={{ color: colors.textPrimary, fontWeight: '700' }}>+</Text>
                  </TouchableOpacity>
                </View>
              </View>
            </View>

            <Button
              testID="manual-item-submit-btn"
              title={t('addItemBtn')}
              onPress={handleAddItem}
              style={{ marginTop: SPACING.md }}
            />
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* --- Rename Guest Modal --- */}
      <Modal visible={Boolean(editingGuest)} transparent animationType="fade">
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
          style={styles.modalOverlay}
        >
          <View
            style={[
              styles.modalDialog,
              { backgroundColor: colors.surface, borderColor: colors.border },
            ]}
          >
            <View style={styles.modalDialogHeader}>
              <Text style={[styles.modalDialogTitle, { color: colors.textPrimary }]}>
                {t('renameParticipantTitle')}
              </Text>
              <TouchableOpacity onPress={() => setEditingGuest(null)}>
                <X size={20} color={colors.textPrimary} />
              </TouchableOpacity>
            </View>

            <View style={styles.inputGroup}>
              <Text style={[styles.inputLabel, { color: colors.textSecondary }]}>{t('newNameLabel')}</Text>
              <TextInput
                value={editingGuest?.name || ''}
                onChangeText={(text) =>
                  setEditingGuest((prev) => (prev ? { ...prev, name: text } : null))
                }
                placeholder={t('participantNamePlaceholder')}
                placeholderTextColor={colors.textTertiary}
                style={[
                  styles.textInput,
                  { backgroundColor: colors.surfaceElevated, borderColor: colors.border, color: colors.textPrimary },
                ]}
                autoFocus
              />
            </View>

            <Button
              title={t('saveNameBtn')}
              onPress={handleSaveRename}
              style={{ marginTop: SPACING.md }}
            />
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* Screen-Centered Max-Brightness QR Code Share Modal */}
      <QrShareModal
        visible={isQrModalOpen}
        bill={bill}
        onClose={() => setIsQrModalOpen(false)}
      />

      {/* Currency Switcher with Live FX Conversion */}
      <CurrencySwitcherModal
        billId={billId}
        visible={isCurrencyModalOpen && bill.id === billId}
        currentCurrency={bill.currency || 'EUR'}
        previewTotal={totalAmount}
        onClose={() => setIsCurrencyModalOpen(false)}
        onChangeCurrencyOnly={(target) => {
          confirmLiveBillEdit({ ...bill, currency: target }, () => {
            setBillCurrency(billId, target);
          });
        }}
        onConvertCurrency={(target, rate, from) => {
          if (!convertBillCurrency(billId, target, rate, from)) return false;
          if (splitMode === 'even') {
            const dec = getCurrencyDecimals(target);
            const convertedTotal = roundToCurrency(totalAmount * rate, target);
            setManualAmountInput(convertedTotal > 0 ? convertedTotal.toFixed(dec) : '');
          }
          return true;
        }}
      />

      {/* Full Bill Photo Preview Modal */}
      <Modal
        visible={isPhotoPreviewOpen && Boolean(bill.receiptImageUrl)}
        transparent
        animationType="fade"
        onRequestClose={() => setIsPhotoPreviewOpen(false)}
      >
        <View style={styles.modalOverlay}>
          <View
            style={[
              styles.modalDialog,
              { backgroundColor: colors.surface, borderColor: colors.border },
            ]}
          >
            <View style={styles.modalDialogHeader}>
              <Text style={[styles.modalDialogTitle, { color: colors.textPrimary }]}>
                {t('billPhotoTitle')}
              </Text>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                <TouchableOpacity
                  onPress={handleRotateBillPhoto}
                  accessibilityLabel={t('rotateReceiptImage')}
                  style={{
                    padding: 6,
                    borderRadius: RADIUS.sm,
                    backgroundColor: colors.surfaceElevated,
                    borderWidth: 1,
                    borderColor: colors.border,
                  }}
                >
                  <RotateCw size={16} color={colors.textPrimary} />
                </TouchableOpacity>
                <TouchableOpacity onPress={() => setIsPhotoPreviewOpen(false)}>
                  <X size={20} color={colors.textPrimary} />
                </TouchableOpacity>
              </View>
            </View>
            {bill.receiptImageUrl ? (
              <Image
                source={{ uri: receiptBlobUrl || bill.receiptImageUrl }}
                style={[
                  styles.fullBillPhotoImage,
                  bill.receiptImageAspectRatio
                    ? { aspectRatio: bill.receiptImageAspectRatio, height: undefined, maxHeight: 460 }
                    : null,
                ]}
                resizeMode="contain"
              />
            ) : null}
          </View>
        </View>
      </Modal>
    </KeyboardAvoidingView>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  scrollContent: {
    paddingTop: SPACING.md,
    paddingBottom: SPACING.xxxl * 2 + 60,
  },
  emptyContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  venueCard: {
    marginHorizontal: SPACING.lg,
    padding: SPACING.lg,
    borderRadius: RADIUS.xl,
    borderWidth: 1,
    marginBottom: SPACING.lg,
  },
  venueHeaderRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
  },
  sectionSubtitle: {
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.8,
    marginBottom: 4,
  },
  venueTitleText: {
    ...TYPOGRAPHY.titleMedium,
    fontWeight: '800',
  },
  venueNoteText: {
    fontSize: 13,
    marginTop: 2,
  },
  venueActionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  currencyDropdownWrapper: {
    width: 108,
    position: 'relative',
    zIndex: 100,
  },
  currencyPill: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    gap: 4,
  },
  currencyPillText: {
    fontSize: 12,
    fontWeight: '800',
  },
  currencyDropdownMenu: {
    position: 'absolute',
    top: 38,
    left: 0,
    right: 0,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    overflow: 'hidden',
    zIndex: 100,
    ...SHADOWS.floating,
  },
  currencyDropdownItem: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  currencyDropdownItemText: {
    fontSize: 11,
  },
  iconButton: {
    width: 34,
    height: 34,
    borderRadius: 17,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  venueEditForm: {
    marginTop: SPACING.md,
    paddingTop: SPACING.md,
    borderTopWidth: 1,
    borderTopColor: 'rgba(255, 255, 255, 0.08)',
  },
  billPhotoContainer: {
    marginTop: SPACING.md,
    paddingTop: SPACING.md,
    borderTopWidth: 1,
  },
  billPhotoEmptyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  addBillPhotoBtn: {
    flex: 1,
    minHeight: 40,
    paddingVertical: 8,
    paddingHorizontal: SPACING.sm,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  addBillPhotoText: {
    fontSize: 13,
    fontWeight: '700',
    flexShrink: 1,
  },
  cameraQuickBtn: {
    width: 40,
    height: 40,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  billPhotoAttachedRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: 8,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    gap: 8,
  },
  billPhotoPreviewTouch: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  billPhotoThumb: {
    width: 42,
    height: 42,
    borderRadius: RADIUS.sm,
    backgroundColor: '#000',
  },
  billPhotoTitle: {
    fontSize: 13,
    fontWeight: '700',
  },
  billPhotoSubtitle: {
    fontSize: 11,
    fontWeight: '600',
    marginTop: 1,
  },
  billPhotoActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  billPhotoActionBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  fullBillPhotoImage: {
    width: '100%',
    height: 380,
    borderRadius: RADIUS.md,
    backgroundColor: '#000000',
  },
  inputGroup: {
    marginBottom: SPACING.sm,
  },
  inputLabel: {
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.6,
    marginBottom: 6,
  },
  textInput: {
    height: 44,
    maxWidth: 480,
    width: '100%',
    borderRadius: RADIUS.md,
    borderWidth: 1,
    paddingHorizontal: SPACING.md,
    fontSize: 14,
  },
  saveVenueBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 40,
    paddingVertical: 8,
    paddingHorizontal: SPACING.md,
    borderRadius: RADIUS.full,
    gap: 6,
    marginTop: 6,
  },
  saveVenueBtnText: {
    color: '#FFFFFF',
    fontWeight: '600',
    fontSize: 13,
    flexShrink: 1,
  },
  segmentedControlWrapper: {
    marginHorizontal: SPACING.lg,
    marginBottom: SPACING.lg,
  },
  segmentedControl: {
    flexDirection: 'row',
    borderRadius: RADIUS.lg,
    padding: 4,
    borderWidth: 1,
    gap: 4,
  },
  segmentTab: {
    minWidth: 0,
    flex: 1,
    minHeight: 44,
    paddingVertical: 8,
    paddingHorizontal: 8,
    borderRadius: RADIUS.md,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  activeSegmentTab: {
    borderWidth: 1,
  },
  segmentTabText: {
    fontSize: 12.5,
    fontWeight: '800',
    flexShrink: 1,
    textAlign: 'center',
  },
  splitSection: {
    marginBottom: SPACING.xl,
  },
  amountCard: {
    marginHorizontal: SPACING.lg,
    padding: SPACING.lg,
    borderRadius: RADIUS.xl,
    borderWidth: 1,
    marginBottom: SPACING.lg,
  },
  amountInputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 4,
  },
  currencyPrefix: {
    fontSize: 32,
    fontWeight: '900',
    marginRight: 6,
  },
  bigAmountInput: {
    flex: 1,
    minWidth: 0,
    fontSize: 36,
    lineHeight: 44,
    fontWeight: '900',
    paddingVertical: 6,
    paddingHorizontal: 0,
    minHeight: 56,
    fontVariant: ['tabular-nums'],
    ...(Platform.OS === 'android'
      ? { includeFontPadding: false, textAlignVertical: 'center' as const }
      : {}),
  },
  copertoControlRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 12,
    gap: 10,
  },
  copertoUnitLabel: {
    flex: 1,
    minWidth: 0,
    fontSize: 12,
    lineHeight: 16,
    ...(Platform.OS === 'android' ? { includeFontPadding: false } : {}),
  },
  copertoAmountInput: {
    width: 116,
    minWidth: 116,
    flexShrink: 0,
    minHeight: 44,
    paddingHorizontal: 10,
    paddingVertical: Platform.OS === 'android' ? 8 : 10,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    fontSize: 15,
    lineHeight: 20,
    fontWeight: '700',
    textAlign: 'right',
    fontVariant: ['tabular-nums'],
    ...(Platform.OS === 'android'
      ? { includeFontPadding: false, textAlignVertical: 'center' as const }
      : {}),
  },
  copertoTotalText: {
    minWidth: 92,
    flexShrink: 0,
    textAlign: 'right',
    fontSize: 14,
    lineHeight: 20,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
    ...(Platform.OS === 'android' ? { includeFontPadding: false } : {}),
  },
  quickPillsRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: SPACING.md,
  },
  quickAmountPill: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: RADIUS.full,
  },
  quickAmountText: {
    fontSize: 12,
    fontWeight: '800',
  },
  infoBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: 10,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    marginTop: SPACING.md,
  },
  infoBadgeText: {
    fontSize: 11,
    fontWeight: '600',
    flex: 1,
  },
  subSectionHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: SPACING.sm,
    marginHorizontal: SPACING.lg,
    marginBottom: SPACING.sm + 2,
  },
  subSectionTitle: {
    ...TYPOGRAPHY.titleMedium,
    fontWeight: '800',
    flexShrink: 1,
  },
  subSectionSubtitle: {
    fontSize: 12,
    marginTop: 1,
  },
  toggleAllBtn: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: RADIUS.full,
    borderWidth: 1,
  },
  toggleAllText: {
    fontSize: 11,
    fontWeight: '700',
  },
  dinersList: {
    marginHorizontal: SPACING.lg,
    gap: 8,
  },
  participantEqualRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: SPACING.md,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
  },
  participantLeftCol: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
  },
  checkboxBox: {
    width: 22,
    height: 22,
    borderRadius: 6,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 10,
  },
  nameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  participantName: {
    fontSize: 14,
    fontWeight: '700',
  },
  crownBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: RADIUS.full,
  },
  crownText: {
    fontSize: 10,
    fontWeight: '800',
  },
  participantStatusSub: {
    fontSize: 11,
    marginTop: 1,
  },
  shareBadgeCol: {
    alignItems: 'flex-end',
  },
  shareBadgeAmount: {
    fontSize: 16,
    fontWeight: '800',
  },
  shareBadgeLabel: {
    fontSize: 10,
  },
  addItemHeaderBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: RADIUS.full,
  },
  addItemHeaderBtnText: {
    color: '#FFFFFF',
    fontWeight: '600',
    fontSize: 12,
  },
  emptyItemsCard: {
    marginHorizontal: SPACING.lg,
    padding: SPACING.xl,
    borderRadius: RADIUS.xl,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyItemsTitle: {
    fontSize: 15,
    fontWeight: '800',
    marginBottom: 4,
  },
  emptyItemsDesc: {
    fontSize: 12,
    textAlign: 'center',
    marginBottom: SPACING.md,
    lineHeight: 16,
  },
  emptyAddBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: RADIUS.full,
  },
  emptyAddBtnText: {
    fontWeight: '800',
    fontSize: 13,
  },
  itemsList: {
    marginHorizontal: SPACING.lg,
    gap: 10,
  },
  itemCard: {
    padding: SPACING.md,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
  },
  itemHeaderRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  itemName: {
    fontSize: 14,
    fontWeight: '800',
  },
  itemPriceDetail: {
    fontSize: 12,
    marginTop: 2,
  },
  itemActionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  allAssignPill: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: RADIUS.full,
    borderWidth: 1,
  },
  allAssignText: {
    fontSize: 10,
    fontWeight: '700',
  },
  deleteItemBtn: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chipsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 4,
  },
  participantChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: RADIUS.full,
    borderWidth: 1,
  },
  chipName: {
    fontSize: 11,
    fontWeight: '700',
  },
  itemSplitInfoRow: {
    marginTop: 8,
    paddingTop: 6,
    borderTopWidth: 1,
    borderTopColor: 'rgba(255, 255, 255, 0.05)',
  },
  itemSplitInfoText: {
    fontSize: 11,
  },
  participantsSection: {
    marginHorizontal: SPACING.lg,
    marginBottom: SPACING.xl,
  },
  addGuestCard: {
    padding: SPACING.md,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    marginBottom: SPACING.md,
  },
  addGuestInputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  addGuestInput: {
    flex: 1,
    height: 40,
    fontSize: 14,
    padding: 0,
  },
  addGuestActionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 12,
    paddingVertical: 7,
    minHeight: 34,
    borderRadius: RADIUS.md,
  },
  addGuestActionBtnText: {
    fontWeight: '800',
    fontSize: 12,
    flexShrink: 1,
  },
  suggestionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: SPACING.sm,
    paddingTop: SPACING.sm,
    borderTopWidth: 1,
    borderTopColor: 'rgba(255, 255, 255, 0.06)',
  },
  suggestionsLabel: {
    fontSize: 11,
    fontWeight: '600',
  },
  suggestionPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: RADIUS.full,
    borderWidth: 1,
    marginRight: 6,
  },
  suggestionPillText: {
    fontSize: 11,
    fontWeight: '600',
  },
  participantsRoster: {
    gap: 8,
  },
  rosterCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: SPACING.md,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
  },
  rosterLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
  },
  rosterName: {
    fontSize: 14,
    fontWeight: '700',
  },
  rosterSub: {
    fontSize: 11,
    marginTop: 1,
  },
  rosterRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  smallIconBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  footerBar: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    padding: SPACING.md,
    paddingBottom: Platform.OS === 'ios' ? SPACING.xl : SPACING.md,
    borderTopWidth: 1,
    ...(Platform.OS === 'web'
      ? ({
          paddingBottom: 'max(14px, env(safe-area-inset-bottom))',
        } as any)
      : {}),
  },
  footerInnerDesktop: {
    maxWidth: 860,
    width: '100%',
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.xl,
  },
  footerSummaryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
    gap: SPACING.xs,
    marginBottom: SPACING.md,
  },
  footerSummaryRowDesktop: {
    flex: 1,
    maxWidth: 480,
    marginBottom: 0,
  },
  footerSummaryCol: {
    flex: 1,
    minWidth: 0,
    alignItems: 'center',
  },
  footerLabel: {
    fontSize: 9.5,
    fontWeight: '800',
    letterSpacing: 0.4,
    textAlign: 'center',
    flexShrink: 1,
  },
  footerGrandTotal: {
    fontSize: 16,
    fontWeight: '900',
  },
  footerShareVal: {
    fontSize: 15,
    fontWeight: '800',
  },
  footerDivider: {
    width: 1,
    height: 24,
  },
  generateBtn: {
    minHeight: 50,
    paddingVertical: 12,
    paddingHorizontal: SPACING.md,
    borderRadius: RADIUS.full,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  generateBtnDesktop: {
    flexGrow: 0,
    flexShrink: 0,
    flexBasis: 'auto',
    paddingHorizontal: SPACING.xxl,
  },
  generateBtnText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '600',
    letterSpacing: -0.2,
    flexShrink: 1,
    textAlign: 'center',
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(20, 12, 8, 0.75)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: SPACING.lg,
  },
  modalDialog: {
    maxWidth: 460,
    width: '100%',
    borderRadius: RADIUS.xl,
    borderWidth: 1,
    padding: SPACING.lg,
    ...SHADOWS.modal,
  },
  modalDialogHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: SPACING.md,
  },
  modalDialogTitle: {
    ...TYPOGRAPHY.titleMedium,
    fontWeight: '800',
  },
  currencyList: {
    gap: 8,
  },
  currencyRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: SPACING.md,
    borderRadius: RADIUS.md,
    borderWidth: 1,
  },
  currencyRowText: {
    fontSize: 14,
    fontWeight: '700',
  },
  inputRow: {
    flexDirection: 'row',
    gap: SPACING.md,
  },
  stepperRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    height: 44,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    paddingHorizontal: 8,
  },
  stepperBtn: {
    padding: 6,
  },
  stepperVal: {
    fontSize: 14,
    fontWeight: '800',
  },
});
