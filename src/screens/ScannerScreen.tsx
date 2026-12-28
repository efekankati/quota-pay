import React, { useState, useEffect, useRef } from 'react';
import {
  View,
  StyleSheet,
  Text,
  TouchableOpacity,
  ActivityIndicator,
  Linking,
  Platform,
} from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { pickImageFromGallery } from '../utils/imagePicker';
import {
  Camera,
  Flashlight,
  FlashlightOff,
  Settings,
  ImageIcon,
} from 'lucide-react-native';
import { useThemeStore } from '../store/useThemeStore';
import { useLanguageStore } from '../store/useLanguageStore';
import { Header } from '../components/common/Header';
import { BoundingBoxView } from '../components/scanner/BoundingBoxView';
import { CameraOverlay } from '../components/scanner/CameraOverlay';
import { ScanningOverlayHUD } from '../components/scanner/ScanningOverlayHUD';
import { ParsedOcrBillSummary } from '../components/scanner/ReceiptOcrSplitVisualizer';
import { useReceiptScanner } from '../hooks/useReceiptScanner';
import { useBillStore } from '../store/useBillStore';
import { useAuthStore } from '../store/useAuthStore';
import { showAppAlert } from '../store/useAlertStore';
import { useHaptics } from '../hooks/useHaptics';
import { GeminiReceiptService, type GeminiReceiptResult } from '../services/ai/GeminiReceiptService';
import { normalizeCurrencyCode, detectCurrencyFromText } from '../utils/currencyDetection';
import { SoundService } from '../services/audio/SoundService';
import { base64ToBlobUrl } from '../utils/imageMemoryManager';
import {
  cleanupEphemeralReceiptUri,
  processReceiptImage,
  type ProcessedReceiptImage,
} from '../utils/receiptImageProcessor';
import {
  ScanSessionCoordinator,
  type ScanPipelineStage,
  computeImageFingerprint,
  getLocalizedScanErrorMessage,
  isScanCancelledError,
} from '../utils/scanLifecycle';
import type { CropRect } from '../utils/receiptBoundaryDetector';
import { RADIUS, SPACING, TYPOGRAPHY } from '../config/theme';

interface ScannerScreenProps {
  onBack: () => void;
  onProceedToItemizer?: (billId: string) => void;
  onProceedToVerification?: (billId: string) => void;
}

export const ScannerScreen: React.FC<ScannerScreenProps> = ({
  onBack,
  onProceedToItemizer,
  onProceedToVerification,
}) => {
  const { colors } = useThemeStore();
  const { t } = useLanguageStore();
  const { createBill, setItems, addItemToBill, updateBillMetadata, deleteBill } = useBillStore();
  const { user } = useAuthStore();
  const { lightImpact } = useHaptics();

  // Camera reference & permissions
  const cameraRef = useRef<CameraView>(null);
  const [permission, requestPermission] = useCameraPermissions();

  // State: bill is only instantiated if an image is actually taken and parsed
  const [billId, setBillId] = useState<string>('');
  const [isAiAnalyzing, setIsAiAnalyzing] = useState(false);
  const [isAnalysisComplete, setIsAnalysisComplete] = useState(false);
  const [analyzingImageUri, setAnalyzingImageUri] = useState<string | null>(null);
  const [analyzingParsedBill, setAnalyzingParsedBill] = useState<ParsedOcrBillSummary | null>(null);
  const [analyzingError, setAnalyzingError] = useState<string | null>(null);
  const [scanStage, setScanStage] = useState<ScanPipelineStage>('idle');
  const [isRetrying, setIsRetrying] = useState(false);
  const [correctionDraft, setCorrectionDraft] = useState<GeminiReceiptResult | null>(null);
  const [pendingBillId, setPendingBillId] = useState<string | null>(null);
  const activeBillIdRef = useRef<string>('');
  const lastCaptureRef = useRef<{ base64: string; uri?: string; width?: number; height?: number; fromCamera?: boolean } | null>(null);
  const processedCaptureRef = useRef<{
    processed: ProcessedReceiptImage;
    fallbackBase64: string;
    fingerprint?: string;
    runId: number;
  } | null>(null);
  const committedBillRef = useRef(false);
  const scanCoordinatorRef = useRef(new ScanSessionCoordinator());
  const cameraContainerSizeRef = useRef<{ width: number; height: number }>({ width: 0, height: 0 });
  const guideRectRef = useRef<CropRect | null>(null);
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      scanCoordinatorRef.current.cancelActive();
      if (!committedBillRef.current && processedCaptureRef.current?.processed.uri) {
        void cleanupEphemeralReceiptUri(processedCaptureRef.current.processed.uri);
      }
    };
  }, []);

  useEffect(() => {
    if (Platform.OS === 'web' && typeof window !== 'undefined' && 'caches' in window) {
      const params = new URLSearchParams(window.location.search || '');
      if (params.get('shared') === '1') {
        void (async () => {
          try {
            const cache = await window.caches.open('quota-share-target-v1');
            const cachedRes = await cache.match('/__shared-receipt__');
            if (cachedRes) {
              const blob = await cachedRes.blob();
              await cache.delete('/__shared-receipt__');
              try {
                window.history.replaceState({}, '', '/scan');
              } catch {}
              const base64 = await new Promise<string>((resolve, reject) => {
                const reader = new FileReader();
                reader.onloadend = () => {
                  const res = typeof reader.result === 'string' ? reader.result : '';
                  const commaIdx = res.indexOf(',');
                  resolve(commaIdx !== -1 ? res.slice(commaIdx + 1) : res);
                };
                reader.onerror = () => reject(new Error('Failed to read shared receipt'));
                reader.readAsDataURL(blob);
              });
              if (base64) {
                const blobUrl = URL.createObjectURL(blob);
                await processImageWithGemini(base64, blobUrl);
              }
            }
          } catch (err) {
            console.warn('[ScannerScreen] Shared receipt load error:', err);
          }
        })();
      }
    }
  }, []);

  const resetTransientScanState = (cleanupPreview: boolean) => {
    scanCoordinatorRef.current.cancelActive();
    if (cleanupPreview && !committedBillRef.current && processedCaptureRef.current?.processed.uri) {
      void cleanupEphemeralReceiptUri(processedCaptureRef.current.processed.uri);
    }
    processedCaptureRef.current = null;
    committedBillRef.current = false;
    setScanStage('idle');
    setIsRetrying(false);
    setCorrectionDraft(null);
    setIsAiAnalyzing(false);
    setIsAnalysisComplete(false);
    setAnalyzingImageUri(null);
    setAnalyzingParsedBill(null);
    setAnalyzingError(null);
  };

  const handleBack = () => {
    lightImpact();
    // Guarantee no empty draft bill is left behind if user leaves camera screen
    if (pendingBillId) {
      deleteBill(pendingBillId);
      setPendingBillId(null);
    }
    if (billId) {
      deleteBill(billId);
      setBillId('');
    }
    activeBillIdRef.current = '';
    resetTransientScanState(true);
    onBack();
  };

  const {
    isScanning,
    flashMode,
    toggleFlash,
  } = useReceiptScanner(billId || 'temp_bill');

  const handleRequestPermission = async () => {
    lightImpact();
    try {
      const res = await requestPermission();
      if (!res?.granted && res?.canAskAgain === false) {
        showAppAlert(
          t('cameraPermDeniedTitle'),
          t('cameraPermDeniedDesc'),
          [
            { text: t('cancel'), style: 'cancel' },
            {
              text: t('openSettings'),
              onPress: () => {
                Linking.openSettings();
              },
            },
          ],
          'warning'
        );
      }
    } catch (err) {
      console.warn('Camera permission request error:', err);
    }
  };

  /**
   * Commits a verified (or user-corrected) scan result into the bill store.
   */
  const commitVerifiedScan = (
    parsed: GeminiReceiptResult,
    processed: ProcessedReceiptImage,
    fallbackBase64: string,
    opts?: { runId?: number; fingerprint?: string }
  ): string => {
    const detectedCurrency =
      normalizeCurrencyCode(parsed.currency) ||
      detectCurrencyFromText(
        [parsed.restaurantName, ...parsed.items.map((it) => it.name)].filter(Boolean).join(' ')
      );
    parsed.currency = detectedCurrency;

    const lineItems = GeminiReceiptService.toLineItems(parsed);
    if (!lineItems || lineItems.length === 0) {
      throw new Error(t('noItemsInReceipt'));
    }

    const fallbackVenue = t('ocrReceiptFallbackMerchant');
    const billTitle = parsed.restaurantName
      ? t('expenseAtName', { name: parsed.restaurantName })
      : t('newExpenseTitle');

    const effectiveBillId = createBill(
      billTitle,
      parsed.restaurantName || fallbackVenue,
      {
        id: user?.id || 'user_me',
        name: user?.fullName || t('selfOrganizerName'),
        isOrganizer: true,
        status: 'pending',
      },
      {
        currency: detectedCurrency,
        receiptCategory: parsed.receiptCategory,
        receiptDate: parsed.receiptDate,
        taxPrinted: parsed.taxPrinted,
        vatBreakdown: parsed.vatBreakdown,
        initialAmount: parsed.total,
        initialItems: lineItems,
        billDiscounts: parsed.billDiscounts,
        discountTotal: parsed.discountTotal,
        scan: parsed.reconciliation,
        copertoTotal: parsed.copertoTotal,
        grandTotal: parsed.total,
      }
    );
    activeBillIdRef.current = effectiveBillId;
    committedBillRef.current = true;
    if (opts?.runId !== undefined) {
      scanCoordinatorRef.current.recordCommittedBill(opts.runId, opts.fingerprint, effectiveBillId);
    }

    setBillId(effectiveBillId);
    setPendingBillId(effectiveBillId);

    const cleanBase64 = processed.base64 || fallbackBase64;
    const cleanUri = processed.uri;
    const managedBlobUrl = base64ToBlobUrl(cleanUri || cleanBase64, 'image/jpeg');

    setItems(effectiveBillId, lineItems, parsed.copertoTotal, parsed.total, {
      receiptCategory: parsed.receiptCategory,
      receiptDate: parsed.receiptDate,
      taxPrinted: parsed.taxPrinted,
      vatBreakdown: parsed.vatBreakdown,
      billDiscounts: parsed.billDiscounts,
      discountTotal: parsed.discountTotal,
      scan: parsed.reconciliation,
    });
    updateBillMetadata(
      effectiveBillId,
      {
        restaurantName: parsed.restaurantName,
        title: billTitle,
        receiptCategory: parsed.receiptCategory,
        receiptDate: parsed.receiptDate,
        currency: detectedCurrency,
        receiptImageUrl: managedBlobUrl || undefined,
        receiptImageWidth: processed.width,
        receiptImageHeight: processed.height,
        receiptImageAspectRatio: processed.aspectRatio,
      },
      cleanBase64
    );

    const normalizedBill = useBillStore.getState().bills.find((b) => b.id === effectiveBillId);
    const previewItems = (normalizedBill?.items || lineItems).map((item) => ({
      id: item.id,
      name: item.name,
      quantity: item.quantity,
      totalPrice: item.totalPrice,
      originalPrice: item.originalPrice,
      discountAmount: item.discountAmount,
      discountLabel: item.discountLabel,
      isCoperto: item.isCoperto,
    }));
    setAnalyzingParsedBill({
      restaurantName: parsed.restaurantName,
      receiptCategory: normalizedBill?.receiptCategory || parsed.receiptCategory,
      currency: detectedCurrency,
      subtotal: parsed.subtotal,
      vatAmount: normalizedBill?.taxSummary.totalVat ?? parsed.vatAmount,
      total: normalizedBill?.taxSummary?.grandTotal ?? parsed.total,
      copertoTotal: normalizedBill?.taxSummary?.copertoTotal ?? parsed.copertoTotal,
      discountTotal: normalizedBill?.discountTotal ?? parsed.discountTotal,
      billDiscounts: normalizedBill?.billDiscounts ?? parsed.billDiscounts,
      items: previewItems,
    });

    setCorrectionDraft(null);
    setScanStage('ready');
    setIsRetrying(false);
    setIsAnalysisComplete(true);
    return effectiveBillId;
  };

  /**
   * Process a captured or selected base64 receipt photo via Google Gemini AI
   * with single-flight locking, duplicate detection, abort safety, and guided correction.
   */
  const processImageWithGemini = async (
    base64Image: string,
    photoUri?: string,
    meta?: { width?: number; height?: number; fromCamera?: boolean; allowDuplicate?: boolean }
  ) => {
    const fingerprint = computeImageFingerprint(base64Image, meta?.width, meta?.height);
    const started = scanCoordinatorRef.current.beginRun({
      fingerprint,
      allowDuplicate: meta?.allowDuplicate,
    });
    if (!started.started) {
      if (started.reason === 'duplicate_recent') {
        showAppAlert(
          t('appName'),
          t('scanErrorDuplicateRecent', 'This receipt was just added moments ago.'),
          [{ text: t('acknowledge') }],
          'info'
        );
      }
      return;
    }

    const { runId, signal } = started;
    lastCaptureRef.current = { base64: base64Image, uri: photoUri, width: meta?.width, height: meta?.height, fromCamera: meta?.fromCamera };
    committedBillRef.current = false;
    processedCaptureRef.current = null;
    const initialPreviewUri = photoUri || `data:image/jpeg;base64,${base64Image}`;
    let createdBillId: string | null = null;
    let processedUriToClean: string | null = null;

    try {
      setAnalyzingImageUri(initialPreviewUri);
      setAnalyzingParsedBill(null);
      setAnalyzingError(null);
      setCorrectionDraft(null);
      setScanStage('preparing');
      setIsRetrying(false);
      setIsAiAnalyzing(true);
      setIsAnalysisComplete(false);

      const processed = await processReceiptImage(
        {
          uri: photoUri,
          base64: base64Image,
          width: meta?.width,
          height: meta?.height,
        },
        {
          autoIsolate: true,
          autoPolish: true,
          maxLongestEdge: 1800,
          quality: 0.88,
          signal,
          cameraGuideCrop:
            meta?.fromCamera &&
            guideRectRef.current &&
            cameraContainerSizeRef.current.width > 0 &&
            cameraContainerSizeRef.current.height > 0
              ? {
                  viewWidth: cameraContainerSizeRef.current.width,
                  viewHeight: cameraContainerSizeRef.current.height,
                  guideRect: guideRectRef.current,
                  paddingRatio: 0.04,
                }
              : undefined,
        }
      );

      if (!scanCoordinatorRef.current.isCurrent(runId) || !isMountedRef.current) {
        if (processed.uri && processed.uri !== photoUri) {
          void cleanupEphemeralReceiptUri(processed.uri);
        }
        return;
      }

      if (processed.uri && processed.uri !== photoUri) {
        processedUriToClean = processed.uri;
      }

      const cleanBase64 = processed.base64 || base64Image;
      const cleanUri = processed.uri || initialPreviewUri;
      setAnalyzingImageUri(cleanUri);
      processedCaptureRef.current = {
        processed,
        fallbackBase64: base64Image,
        fingerprint,
        runId,
      };

      const parsed = await GeminiReceiptService.parseReceipt(cleanBase64, 'image/jpeg', {
        signal,
        onStageChange: (stage, stageMeta) => {
          if (!scanCoordinatorRef.current.isCurrent(runId) || !isMountedRef.current) return;
          setScanStage(stage);
          setIsRetrying(Boolean(stageMeta?.retrying));
        },
      });

      if (!scanCoordinatorRef.current.isCurrent(runId) || !isMountedRef.current) {
        return;
      }

      // Route flagged scans with items into Guided Correction Mode (no bill created yet).
      if (!parsed.reconciliation || parsed.reconciliation.issues.length > 0) {
        if (parsed.items && parsed.items.length > 0) {
          setIsRetrying(false);
          setScanStage('needs_correction');
          setCorrectionDraft(parsed);
          return;
        }
        throw new Error(t('receiptNeedsReview'));
      }

      createdBillId = commitVerifiedScan(parsed, processed, base64Image, {
        runId,
        fingerprint,
      });

      if (parsed.printedTotalPresent === undefined) {
        showAppAlert(t('receiptNeedsReview'), t('checkPrintedTotal'), [{ text: t('acknowledge') }], 'info');
      }
    } catch (err: any) {
      if (isScanCancelledError(err) || !scanCoordinatorRef.current.isCurrent(runId) || !isMountedRef.current) {
        if (!committedBillRef.current && processedUriToClean) {
          void cleanupEphemeralReceiptUri(processedUriToClean);
        }
        return;
      }
      setIsAnalysisComplete(false);
      setIsRetrying(false);
      setScanStage('error');
      setCorrectionDraft(null);
      if (createdBillId) {
        deleteBill(createdBillId);
      }
      if (billId) {
        deleteBill(billId);
      }
      setBillId('');
      setPendingBillId(null);
      console.error('Gemini OCR parsing error:', err);
      setAnalyzingError(getLocalizedScanErrorMessage(err, t));
    } finally {
      scanCoordinatorRef.current.finishRun(runId);
    }
  };

  /**
   * Snaps a photo from the live camera and analyzes it with Gemini AI
   */
  const handleCapture = async () => {
    lightImpact();
    SoundService.playSoftShutterSound();

    try {
      setIsAiAnalyzing(true);
      let capturedBase64 = '';
      let capturedUri = '';
      let capturedWidth: number | undefined;
      let capturedHeight: number | undefined;

      if (cameraRef.current) {
        const photo = await cameraRef.current.takePictureAsync({
          base64: true,
          quality: 0.9,
          exif: true,
          shutterSound: false,
        });

        if (photo?.base64) {
          capturedBase64 = photo.base64;
          capturedUri = photo.uri;
          capturedWidth = photo.width;
          capturedHeight = photo.height;
        }
      }

      if (!capturedBase64) {
        setIsAiAnalyzing(false);
        showAppAlert(
          t('captureFailedTitle'),
          t('captureFailedDesc'),
          [
            { text: t('cancel'), style: 'cancel' },
            {
              text: t('pickFromGallery'),
              onPress: handlePickFromGallery,
            },
          ],
          'warning'
        );
        return;
      }

      await processImageWithGemini(capturedBase64, capturedUri, {
        width: capturedWidth,
        height: capturedHeight,
        fromCamera: true,
      });
    } catch (err: any) {
      setIsAiAnalyzing(false);
      console.warn('Take picture error:', err);
      showAppAlert(
        t('captureFailedTitle'),
        err?.message || t('captureFailedDesc'),
        [
          { text: t('cancel'), style: 'cancel' },
          { text: t('pickFromGallery'), onPress: handlePickFromGallery },
        ],
        'warning'
      );
    }
  };

  /**
   * Pick photo from device gallery and parse via Gemini AI
   */
  const handlePickFromGallery = async () => {
    lightImpact();

    try {
      const result = await pickImageFromGallery({
        allowsEditing: false,
        base64: true,
        quality: 0.85,
      });

      if (!result.canceled && result.asset) {
        const asset = result.asset;
        if (asset.base64) {
          await processImageWithGemini(asset.base64, asset.uri, {
            width: asset.width,
            height: asset.height,
            fromCamera: false,
          });
        } else {
          showAppAlert(
            t('aiErrorTitle'),
            t('captureFailedDesc'),
            [{ text: t('acknowledge') }],
            'warning'
          );
        }
      }
    } catch (err: any) {
      console.error('Gallery picker error:', err);
      showAppAlert(
        t('aiErrorTitle'),
        err?.message || 'Errore durante la selezione della foto.',
        [{ text: t('acknowledge') }],
        'warning'
      );
    }
  };

  const handleProceedFromHud = (resolvedBillId?: string) => {
    const targetBillId = resolvedBillId || activeBillIdRef.current || pendingBillId || billId;
    if (targetBillId) {
      // Navigate straight to ItemizerScreen BEFORE clearing the scanning overlay state
      // so the opaque HUD covers the live CameraView until ItemizerScreen mounts.
      if (onProceedToItemizer) {
        onProceedToItemizer(targetBillId);
      } else if (onProceedToVerification) {
        onProceedToVerification(targetBillId);
      }
      // Fallback cleanup only if the host kept ScannerScreen mounted.
      if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(() => {
          if (!isMountedRef.current) return;
          setIsAiAnalyzing(false);
          setIsAnalysisComplete(false);
          setAnalyzingImageUri(null);
          setAnalyzingParsedBill(null);
          setAnalyzingError(null);
          setPendingBillId(null);
        });
      }
      return;
    }
    setIsAiAnalyzing(false);
    setIsAnalysisComplete(false);
    setAnalyzingImageUri(null);
    setAnalyzingParsedBill(null);
    setAnalyzingError(null);
    setPendingBillId(null);
  };

  const isPermissionGranted = !!permission?.granted;

  return (
    <View style={styles.container}>
      {/* Real Live Camera View or Permission Prompt */}
      {!permission ? (
        <View style={[styles.loadingContainer, { backgroundColor: colors.background }]}>
          <ActivityIndicator size="large" color={colors.accent} />
        </View>
      ) : !isPermissionGranted ? (
        <View style={[styles.permissionContainer, { backgroundColor: colors.darkBand }]}>
          <View style={[styles.permCard, { backgroundColor: colors.surface, borderColor: colors.darkBandBorder }]}>
            <View style={[styles.permIconCircle, { backgroundColor: colors.accentLight }]}>
              <Camera size={38} color={colors.accent} />
            </View>
            <Text style={[styles.permTitle, { color: colors.textPrimary }]}>
              {t('scanReceiptTitle')}
            </Text>
            <Text style={[styles.permSubtitle, { color: colors.textTertiary }]}>
              {t('cameraPermissionDesc')}
            </Text>

            <TouchableOpacity
              activeOpacity={0.85}
              onPress={handleRequestPermission}
              style={[styles.grantBtn, { backgroundColor: colors.accent }]}
            >
              <Text numberOfLines={1} style={styles.grantBtnText}>{t('enableCameraBtn')}</Text>
            </TouchableOpacity>

            {permission.canAskAgain === false && (
              <TouchableOpacity
                activeOpacity={0.85}
                onPress={() => Linking.openSettings()}
                style={[styles.settingsBtn, { borderColor: colors.darkBandBorder }]}
              >
                <Settings size={16} color={colors.onAccent} />
                <Text numberOfLines={1} style={styles.settingsBtnText}>
                  {t('openSettings')}
                </Text>
              </TouchableOpacity>
            )}

            <TouchableOpacity
              testID="scanner-gallery-fallback-btn"
              activeOpacity={0.8}
              onPress={handlePickFromGallery}
              style={styles.galleryFallbackBtn}
            >
              <ImageIcon size={16} color={colors.onAccent} />
              <Text numberOfLines={1} style={styles.galleryFallbackText}>
                {t('pickFromGallery')}
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      ) : (
        <>
          <CameraView
            ref={cameraRef}
            style={StyleSheet.absoluteFill}
            facing="back"
            enableTorch={flashMode === 'on'}
          />

          {/* Viewfinder Bounding Box */}
          <View
            style={styles.viewfinderArea}
            pointerEvents="box-none"
            onLayout={(e) => {
              const { width: cw, height: ch } = e.nativeEvent.layout;
              if (cw > 0 && ch > 0) {
                cameraContainerSizeRef.current = { width: cw, height: ch };
              }
            }}
          >
            <BoundingBoxView
              isScanning={isAiAnalyzing || isScanning}
              onGuideLayout={(rect) => {
                guideRectRef.current = rect;
              }}
            />
          </View>

          {/* Bottom Camera Interactive Controls (Gallery, Shutter, Flash) */}
          <CameraOverlay
            flashMode={flashMode}
            onToggleFlash={toggleFlash}
            onCapture={handleCapture}
            onPickImage={handlePickFromGallery}
            isScanning={isAiAnalyzing || isScanning}
          />
        </>
      )}

      {/* Header with back button, language selector, and top controls */}
      <View style={styles.headerAbsoluteWrapper} pointerEvents="box-none">
        <Header
          title={t('scanReceiptTitle')}
          showBack
          onBack={handleBack}
          hideThemeToggle
          rightAction={
            <View style={styles.headerRightActions}>
              {/* Flash Toggle */}
              {isPermissionGranted && (
                <TouchableOpacity
                  testID="scanner-torch-toggle-btn"
                  onPress={() => {
                    lightImpact();
                    toggleFlash();
                  }}
                  style={[
                    styles.headerActionBtn,
                    {
                      backgroundColor: flashMode === 'on' ? colors.accent : colors.overlay,
                      borderColor: flashMode === 'on' ? colors.accent : colors.darkBandBorder,
                    },
                  ]}
                  accessibilityLabel="Toggle Torch"
                  accessibilityState={{ checked: flashMode === 'on' }}
                >
                  {flashMode === 'on' ? (
                    <Flashlight size={18} color="#FFFFFF" />
                  ) : (
                    <FlashlightOff size={18} color="#FFFFFF" />
                  )}
                </TouchableOpacity>
              )}
            </View>
          }
        />
      </View>

      {/* Neo-Fintech Receipt Processing & Inline Confirmation Card HUD */}
      <ScanningOverlayHUD
        isScanning={isAiAnalyzing}
        isComplete={isAnalysisComplete}
        billId={activeBillIdRef.current || pendingBillId || billId || null}
        receiptImageUri={analyzingImageUri}
        parsedBill={analyzingParsedBill}
        errorMessage={analyzingError}
        scanStage={scanStage}
        isRetrying={isRetrying}
        correctionDraft={correctionDraft}
        onConfirmCorrection={(corrected) => {
          const cap = processedCaptureRef.current;
          if (!cap) return;
          try {
            const newId = commitVerifiedScan(corrected, cap.processed, cap.fallbackBase64, {
              runId: cap.runId,
              fingerprint: cap.fingerprint,
            });
            handleProceedFromHud(newId);
          } catch (err: any) {
            setCorrectionDraft(null);
            setScanStage('error');
            setAnalyzingError(getLocalizedScanErrorMessage(err, t));
          }
        }}
        onRetry={() => {
          if (lastCaptureRef.current) {
            void processImageWithGemini(
              lastCaptureRef.current.base64,
              lastCaptureRef.current.uri,
              {
                width: lastCaptureRef.current.width,
                height: lastCaptureRef.current.height,
                fromCamera: lastCaptureRef.current.fromCamera,
                allowDuplicate: true,
              }
            );
          }
        }}
        onAddItem={(item) => {
          const targetBillId = activeBillIdRef.current || pendingBillId || billId;
          if (targetBillId) {
            addItemToBill(targetBillId, item);
          }
        }}
        onSplit={handleProceedFromHud}
        onFinishedAnimation={() => handleProceedFromHud()}
        onCancel={() => {
          if (pendingBillId) {
            deleteBill(pendingBillId);
            setPendingBillId(null);
          }
          if (billId) {
            deleteBill(billId);
            setBillId('');
          }
          activeBillIdRef.current = '';
          resetTransientScanState(true);
        }}
      />
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#140C08',
  },
  headerAbsoluteWrapper: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    zIndex: 10,
  },
  loadingContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  viewfinderArea: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerRightActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  headerActionBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
  },
  headerKeyPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    minHeight: 38,
    paddingVertical: 6,
    paddingHorizontal: SPACING.sm + 2,
    borderRadius: RADIUS.full,
    borderWidth: 1,
  },
  headerKeyText: {
    fontSize: 11,
    fontWeight: '800',
    flexShrink: 1,
  },
  permissionContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: SPACING.xl,
    paddingTop: 100,
  },
  permCard: {
    width: '100%',
    maxWidth: 360,
    borderRadius: RADIUS.xl,
    borderWidth: 1,
    padding: SPACING.xl,
    alignItems: 'center',
  },
  permIconCircle: {
    width: 76,
    height: 76,
    borderRadius: 38,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: SPACING.lg,
  },
  permTitle: {
    ...TYPOGRAPHY.titleLarge,
    fontWeight: '800',
    marginBottom: SPACING.xs,
    textAlign: 'center',
  },
  permSubtitle: {
    ...TYPOGRAPHY.bodyMedium,
    textAlign: 'center',
    marginBottom: SPACING.xl,
    lineHeight: 22,
    paddingHorizontal: SPACING.sm,
  },
  grantBtn: {
    width: '100%',
    paddingVertical: SPACING.md + 2,
    borderRadius: RADIUS.full,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: SPACING.md,
  },
  grantBtnText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '600',
  },
  settingsBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    width: '100%',
    paddingVertical: SPACING.md,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    backgroundColor: 'rgba(255,255,255,0.06)',
    marginBottom: SPACING.md,
  },
  settingsBtnText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '700',
  },
  galleryFallbackBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: SPACING.sm + 2,
    paddingHorizontal: SPACING.md,
    borderRadius: RADIUS.md,
    backgroundColor: 'rgba(255,255,255,0.08)',
    marginBottom: SPACING.xs,
  },
  galleryFallbackText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '600',
  },
});
