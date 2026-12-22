import {
  QRCodeReader,
  ResultMetadataType,
  RGBLuminanceSource,
  HybridBinarizer,
  BinaryBitmap,
  DecodeHintType
} from '@zxing/library'

export function decodeQr(pixels, size) {
  const source = new RGBLuminanceSource(pixels, size, size)
  const result = new QRCodeReader().decode(
    new BinaryBitmap(new HybridBinarizer(source)),
    new Map([[DecodeHintType.PURE_BARCODE, true]])
  )
  return {
    text: result.getText(),
    level: result.getResultMetadata().get(ResultMetadataType.ERROR_CORRECTION_LEVEL)
  }
}
