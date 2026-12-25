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
import { GeminiReceiptService } from '../services/ai/GeminiReceiptService';
import { normalizeCurrencyCode, detectCurrencyFromText } from '../utils/currencyDetection';
import { ReceiptImageUploadService } from '../services/sync/ReceiptImageUploadService';
import { SoundService } from '../services/audio/SoundService';
import { base64ToBlobUrl, revokeBlobUrl } from '../utils/imageMemoryManager';
import { processReceiptImage } from '../utils/receiptImageProcessor';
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
  const [pendingBillId, setPendingBillId] = useState<string | null>(null);
  const activeBillIdRef = useRef<string>('');
  const activeBlobUrlRef = useRef<string | null>(null);
  const lastCaptureRef = useRef<{ base64: string; uri?: string; width?: number; height?: number; fromCamera?: boolean } | null>(null);
  const cameraContainerSizeRef = useRef<{ width: number; height: number }>({ width: 0, height: 0 });
  const guideRectRef = useRef<CropRect | null>(null);
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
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

    return () => {
      if (activeBlobUrlRef.current) {
        revokeBlobUrl(activeBlobUrlRef.current);
        activeBlobUrlRef.current = null;
      }
    };
  }, []);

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
   * Process a captured or selected base64 receipt photo via Google Gemini AI
   */
  const processImageWithGemini = async (
    base64Image: string,
    photoUri?: string,
    meta?: { width?: number; height?: number; fromCamera?: boolean }
  ) => {
    lastCaptureRef.current = { base64: base64Image, uri: photoUri, ...meta };
    const initialPreviewUri = photoUri || `data:image/jpeg;base64,${base64Image}`;
    let createdBillId: string | null = null;
    try {
      setAnalyzingImageUri(initialPreviewUri);
      setAnalyzingParsedBill(null);
      setAnalyzingError(null);
      setIsAiAnalyzing(true);
      setIsAnalysisComplete(false);

      // Unified preprocessing: bake EXIF upright, apply exact camera cover-crop if from viewfinder,
      // proportionally cap longest edge (1800px), auto-isolate receipt boundaries & polish contrast.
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

      const cleanBase64 = processed.base64 || base64Image;
      const cleanUri = processed.uri || initialPreviewUri;
      setAnalyzingImageUri(cleanUri);

      const parsed = await GeminiReceiptService.parseReceipt(cleanBase64, 'image/jpeg');
      const detectedCurrency =
        normalizeCurrencyCode(parsed.currency) ||
        detectCurrencyFromText(
          [parsed.restaurantName, ...parsed.items.map((it) => it.name)].filter(Boolean).join(' ')
        );
      parsed.currency = detectedCurrency;

      // Convert items to strongly typed Quota LineItems
      const lineItems = GeminiReceiptService.toLineItems(parsed);

      if (!lineItems || lineItems.length === 0) {
        throw new Error(t('noItemsInReceipt'));
      }

      const fallbackVenue =
        parsed.receiptCategory && parsed.receiptCategory !== 'restaurant'
          ? 'Receipt'
          : 'Restaurant';
      const billTitle = parsed.restaurantName
        ? `Bill: ${parsed.restaurantName}`
        : `New ${fallbackVenue} Bill`;

      // Create the bill session only now that we have real, parsed receipt items
      const effectiveBillId = createBill(
        billTitle,
        parsed.restaurantName || fallbackVenue,
        {
          id: user?.id || 'user_me',
          name: user?.fullName || 'You (Organizer)',
          isOrganizer: true,
          status: 'pending',
        },
        {
          currency: detectedCurrency,
          receiptCategory: parsed.receiptCategory,
          initialAmount: parsed.total,
          initialItems: lineItems,
          billDiscounts: parsed.billDiscounts,
          discountTotal: parsed.discountTotal,
          copertoTotal: parsed.copertoTotal,
          grandTotal: parsed.total,
        }
      );
      createdBillId = effectiveBillId;
      activeBillIdRef.current = effectiveBillId;

      setBillId(effectiveBillId);
      setPendingBillId(effectiveBillId);

      // Convert raw image buffer/URI to lightweight Blob Object URL (never store base64 in global state)
      if (activeBlobUrlRef.current) {
        revokeBlobUrl(activeBlobUrlRef.current);
      }
      const managedBlobUrl = base64ToBlobUrl(cleanUri || cleanBase64, 'image/jpeg');
      activeBlobUrlRef.current = managedBlobUrl || null;

      // Populate items and active bill metadata (including normalized dimensions & aspect ratio)
      setItems(effectiveBillId, lineItems, parsed.copertoTotal, parsed.total, {
        receiptCategory: parsed.receiptCategory,
        billDiscounts: parsed.billDiscounts,
        discountTotal: parsed.discountTotal,
      });
      updateBillMetadata(effectiveBillId, {
        restaurantName: parsed.restaurantName,
        title: billTitle,
        receiptCategory: parsed.receiptCategory,
        currency: detectedCurrency,
        receiptImageUrl: managedBlobUrl || undefined,
        receiptImageWidth: processed.width,
        receiptImageHeight: processed.height,
        receiptImageAspectRatio: processed.aspectRatio,
      });

      // Automatically upload clean upright receipt JPEG to Supabase Storage in the background
      // so both organizer (across devices/reloads) and guests can view the receipt itself.
      if (cleanBase64) {
        void ReceiptImageUploadService.uploadReceiptImage({
          billId: effectiveBillId,
          base64: cleanBase64,
          mimeType: 'image/jpeg',
          width: processed.width,
          height: processed.height,
          aspectRatio: processed.aspectRatio,
        }).then((uploaded) => {
          if (!uploaded?.publicUrl) return;
          updateBillMetadata(effectiveBillId, {
            receiptImageUrl: uploaded.publicUrl,
            receiptImageWidth: uploaded.width ?? processed.width,
            receiptImageHeight: uploaded.height ?? processed.height,
            receiptImageAspectRatio: uploaded.aspectRatio ?? processed.aspectRatio,
          });
        });
      }

      // Populate real parsed preview for the Live OCR Split reveal (using normalized store bill)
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
        vatAmount: parsed.vatAmount,
        total: normalizedBill?.taxSummary?.grandTotal ?? parsed.total,
        copertoTotal: normalizedBill?.taxSummary?.copertoTotal ?? parsed.copertoTotal,
        discountTotal: normalizedBill?.discountTotal ?? parsed.discountTotal,
        billDiscounts: normalizedBill?.billDiscounts ?? parsed.billDiscounts,
        items: previewItems,
      });

      // Signal completion to the Live OCR Split visualizer
      setIsAnalysisComplete(true);
    } catch (err: any) {
      setIsAnalysisComplete(false);
      if (createdBillId) {
        deleteBill(createdBillId);
      }
      if (billId) {
        deleteBill(billId);
      }
      setBillId('');
      setPendingBillId(null);
      console.error('Gemini OCR parsing error:', err);
      setAnalyzingError(err?.message || t('aiErrorTitle'));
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
            'Impossibile leggere l\'immagine selezionata in base64.',
            [{ text: 'OK' }],
            'warning'
          );
        }
      }
    } catch (err: any) {
      console.error('Gallery picker error:', err);
      showAppAlert(
        t('aiErrorTitle'),
        err?.message || 'Errore durante la selezione della foto.',
        [{ text: 'OK' }],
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
        onRetry={() => {
          if (lastCaptureRef.current) {
            void processImageWithGemini(
              lastCaptureRef.current.base64,
              lastCaptureRef.current.uri,
              {
                width: lastCaptureRef.current.width,
                height: lastCaptureRef.current.height,
                fromCamera: lastCaptureRef.current.fromCamera,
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
          setIsAiAnalyzing(false);
          setIsAnalysisComplete(false);
          setAnalyzingImageUri(null);
          setAnalyzingParsedBill(null);
          setAnalyzingError(null);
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
