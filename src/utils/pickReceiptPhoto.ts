import { pickImageFromGallery } from './imagePicker';
import { base64ToBlobUrl } from './imageMemoryManager';
import { processReceiptImage } from './receiptImageProcessor';

export async function pickReceiptPhoto() {
  const result = await pickImageFromGallery({ allowsEditing: false, base64: true, quality: 0.9 });
  if (result.canceled || !result.asset) return;
  const image = await processReceiptImage(result.asset, {
    autoIsolate: true, autoPolish: true, maxLongestEdge: 1800, quality: 0.88,
  });
  const receiptImageUrl = base64ToBlobUrl(image.uri || image.base64, 'image/jpeg');
  if (!receiptImageUrl || !image.base64) throw new Error('Missing receipt image');
  return {
    metadata: {
      receiptImageUrl,
      receiptImageWidth: image.width,
      receiptImageHeight: image.height,
      receiptImageAspectRatio: image.aspectRatio,
    },
    base64: image.base64,
  };
}
