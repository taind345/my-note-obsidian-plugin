/**
 * Ngưỡng đơn giản hóa nét vẽ (px) cho StrokeStream (lọc nhân quả ngay trong
 * lúc vẽ): 0.45px giúp cung Bezier trơn mịn như Microsoft Journal mà vẫn giữ
 * trọn vẹn dấu tiếng Việt và các góc chữ nhỏ.
 */
export const STROKE_SIMPLIFY_EPSILON = 0.45
