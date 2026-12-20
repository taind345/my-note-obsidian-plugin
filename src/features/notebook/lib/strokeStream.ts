import type { Point } from '@/shared/types/notebook'
import { STROKE_SIMPLIFY_EPSILON } from './simplifyStroke'

/**
 * Luồng điểm nét vẽ tay — thiết kế để preview == nét đã lưu (kiểu Excalidraw:
 * phần tử đang vẽ CHÍNH LÀ phần tử sẽ commit, chỉ append điểm, không sửa lại
 * quá khứ).
 *
 * Trước đây: RDP chạy lại trên cửa sổ điểm mỗi frame → các đỉnh ở đuôi bị chọn
 * lại liên tục, đường cong ở đoạn vừa viết "rung nhẹ" rồi mới đứng yên khi bị
 * đóng băng. Giờ: lọc NHÂN QUẢ (sleeve / Reumann–Witkam):
 *
 * - `out`: các đỉnh ĐÃ CHỐT. Chỉ append, không bao giờ sửa/xóa → mọi frame
 *   preview, commit, lần mở lại file đều vẽ cùng đường đó (đồng bộ tuyệt đối).
 * - `run`: các điểm raw từ đỉnh chốt cuối tới điểm mới nhất (tip). Điểm raw mới
 *   được gộp vào `run` miễn là mọi điểm trong `run` còn nằm trong `epsilon` của
 *   dây (anchor → điểm mới); vượt ngưỡng thì chốt điểm liền trước làm đỉnh mới.
 * - `snapshot()` = out + tip (đầu bút thật). Chỉ đoạn nối tip là thay đổi giữa
 *   các frame — đúng chỗ bút đang chạy, không thể thấy được.
 *
 * Mỗi điểm O(|run|) với |run| ≤ MAX_RUN → không còn công việc theo độ dài nét.
 */
export interface StrokeStreamOptions {
  /** Lưu lực nhấn bút (stylus XP-Pen / Windows Ink) hoặc tổng hợp từ tốc độ vẩy. */
  trackPressure?: boolean
  /** Phân biệt bút vẽ (stylus) với chuột để nhận diện lực nhấn phần cứng thật. */
  isPen?: boolean
  /** Bật bộ lọc ổn định nét (Streamline / adaptive One-Euro-like) kiểu Microsoft Journal. */
  stabilize?: boolean
  /** Ghi thẳng từng đỉnh đã lọc vào `out` (không giản lược trễ qua `run`) để preview == commit 0.000px. */
  directAppend?: boolean
}

export class StrokeStream {
  /** Bỏ điểm trùng/nhiễu số hóa mặc định (< 0.7px sau làm tròn 0.1). */
  private static readonly MIN_GAP = 0.7
  /** Khoảng cách gọn hơn khi bật directAppend (mỗi đỉnh live đều giữ nguyên khi commit). */
  private static readonly DIRECT_MIN_GAP = 1.1
  /** Chặn đường thẳng dài vô hạn trong 1 đoạn gộp (giữ preview bám tay). */
  private static readonly MAX_RUN = 24
  /** Ngưỡng lệch lực nhấn tối đa khi gộp điểm (giữ trọn chuyển thanh/đậm sắc nét). */
  private static readonly PRESSURE_EPSILON = 0.08

  private out: Point[] = []
  private run: Point[] = []
  private readonly epsilon: number
  private readonly trackPressure: boolean
  private readonly isPen: boolean
  private readonly stabilize: boolean
  private readonly directAppend: boolean
  private readonly minGap: number
  private hasRealPressure = false
  private lastPressure: number | null = null
  private lastRawX: number | null = null
  private lastRawY: number | null = null
  private lastRawTime: number | null = null
  private smoothVelocity = 0.35
  private smoothX: number | null = null
  private smoothY: number | null = null

  constructor(epsilon: number = STROKE_SIMPLIFY_EPSILON, options?: StrokeStreamOptions) {
    this.epsilon = epsilon
    this.trackPressure = Boolean(options?.trackPressure)
    this.isPen = Boolean(options?.isPen)
    this.stabilize = options?.stabilize ?? true
    this.directAppend = Boolean(options?.directAppend)
    this.minGap = this.directAppend ? StrokeStream.DIRECT_MIN_GAP : StrokeStream.MIN_GAP
  }

  private static round1(v: number): number {
    return Math.round(v * 10) / 10
  }

  private static round2(v: number): number {
    return Math.round(v * 100) / 100
  }

  private computePressure(
    rawX: number,
    rawY: number,
    rawPressure?: number,
    rawTime?: number,
    isRelease = false
  ): number | undefined {
    if (!this.trackPressure) return undefined
    if (isRelease) {
      // Vuốt thon mượt điểm nhấc bút kiểu Microsoft Journal
      const base = this.lastPressure ?? 0.45
      return StrokeStream.round2(Math.max(0.06, Math.min(base, base * 0.35)))
    }

    if (this.lastRawX !== null && this.lastRawY !== null) {
      const dist = Math.hypot(rawX - this.lastRawX, rawY - this.lastRawY)
      const rawDt =
        typeof rawTime === 'number' && this.lastRawTime !== null ? rawTime - this.lastRawTime : 8
      const dt = Math.max(4, Math.min(60, rawDt > 0 ? rawDt : 8))
      const instV = dist / dt
      this.smoothVelocity = this.smoothVelocity * 0.62 + instV * 0.38
    }
    this.lastRawX = rawX
    this.lastRawY = rawY
    if (typeof rawTime === 'number') this.lastRawTime = rawTime

    const validRaw =
      typeof rawPressure === 'number' && Number.isFinite(rawPressure) && rawPressure > 0
        ? Math.max(0.04, Math.min(1, rawPressure))
        : null
    if (this.isPen && validRaw !== null && Math.abs(validRaw - 0.5) > 0.02) {
      this.hasRealPressure = true
    }

    const vNorm = Math.max(0, Math.min(1, (this.smoothVelocity - 0.12) / 1.4))
    let smoothed: number
    if (this.hasRealPressure && validRaw !== null) {
      // Lực nhấn thật làm chính + mảnh nhẹ khi vẩy nhanh (độ nhạy cao, không làm phẳng)
      const target = Math.max(
        0.04,
        Math.min(1, validRaw * (1 - 0.18 * vNorm) + 0.05 * (1 - vNorm))
      )
      smoothed = this.lastPressure === null ? target : this.lastPressure * 0.32 + target * 0.68
    } else {
      // Tổng hợp thanh/đậm tự nhiên từ tốc độ khi không có lực nhấn phần cứng (chuột / tắt Windows Ink)
      const synth =
        this.lastPressure === null
          ? 0.44
          : Math.max(0.16, Math.min(0.72, 0.66 - 0.46 * Math.pow(vNorm, 0.85)))
      smoothed = this.lastPressure === null ? synth : this.lastPressure * 0.45 + synth * 0.55
    }
    this.lastPressure = smoothed
    return StrokeStream.round2(smoothed)
  }

  /**
   * Bộ lọc ổn định tọa độ thích ứng theo khoảng cách trễ (tự thích nghi với mọi
   * tần số 60Hz chuột / 125Hz touchpad / 266Hz XP-Pen):
   * - Viết chậm / rung tay nhẹ (< 1.5px): lọc mạnh (alpha ≈ 0.22) → nét thẳng/cong mượt như lụa
   * - Viết tốc độ thường (~4px): cân bằng mượt
   * - Vẩy nhanh (>= 9.5px): bám sát ngòi (alpha ≈ 0.88) → góc nhọn/đuôi nét sắc
   * Hoàn toàn nhân quả → 0.000px dịch đuôi khi nhấc bút.
   */
  private filterPosition(rawX: number, rawY: number): { x: number; y: number } {
    if (!this.stabilize || this.smoothX === null || this.smoothY === null) {
      this.smoothX = rawX
      this.smoothY = rawY
      return { x: rawX, y: rawY }
    }
    const d = Math.hypot(rawX - this.smoothX, rawY - this.smoothY)
    const u = Math.max(0, Math.min(1, (d - 0.8) / 3.7))
    const alpha = 0.28 + 0.68 * (u * u * (3 - 2 * u))
    this.smoothX += alpha * (rawX - this.smoothX)
    this.smoothY += alpha * (rawY - this.smoothY)
    return { x: this.smoothX, y: this.smoothY }
  }

  private tip(): Point | null {
    if (this.run.length > 0) return this.run[this.run.length - 1]
    if (this.out.length > 0) return this.out[this.out.length - 1]
    return null
  }

  /** Đẩy 1 điểm raw. Trả về true nếu được nhận (qua lọc ổn định & khoảng cách). */
  push(raw: Point): boolean {
    const filtered = this.filterPosition(raw.x, raw.y)
    const x = StrokeStream.round1(filtered.x)
    const y = StrokeStream.round1(filtered.y)
    const last = this.tip()
    if (last && Math.hypot(x - last.x, y - last.y) < this.minGap) {
      return false
    }
    // Làm tròn NGAY khi nhận: mảng preview và mảng lưu là cùng số.
    const pressure = this.computePressure(raw.x, raw.y, raw.pressure, raw.time, false)
    const p: Point = pressure !== undefined ? { x, y, pressure } : { x, y }
    if (this.directAppend) {
      this.out.push(p)
      return true
    }
    if (this.out.length === 0) {
      this.out.push(p)
      return true
    }
    if (this.run.length === 0) {
      this.run.push(p)
      return true
    }

    const anchor = this.out[this.out.length - 1]
    if (this.run.length < StrokeStream.MAX_RUN && this.fits(anchor, p)) {
      this.run.push(p)
      return true
    }
    // Dây (anchor → p) làm lệch điểm giữa quá ngưỡng: chốt điểm liền trước p
    this.out.push(this.run[this.run.length - 1])
    this.run = [p]
    return true
  }

  /** Mọi điểm đang chờ trong run còn nằm trong epsilon của dây a→b (cả tọa độ & lực nhấn)? */
  private fits(a: Point, b: Point): boolean {
    const dx = b.x - a.x
    const dy = b.y - a.y
    const lenSq = dx * dx + dy * dy
    const checkP = this.trackPressure && a.pressure !== undefined && b.pressure !== undefined
    for (const q of this.run) {
      let d: number
      let t = 0
      if (lenSq === 0) {
        d = Math.hypot(q.x - a.x, q.y - a.y)
      } else {
        // khoảng cách tới ĐOẠN (không phải đường thẳng): quay đầu 180° không bị
        // gộp nhầm thành nét thẳng
        t = Math.max(0, Math.min(1, ((q.x - a.x) * dx + (q.y - a.y) * dy) / lenSq))
        d = Math.hypot(q.x - (a.x + t * dx), q.y - (a.y + t * dy))
      }
      if (d > this.epsilon) return false
      if (checkP && q.pressure !== undefined) {
        const expectedP = a.pressure! + t * (b.pressure! - a.pressure!)
        if (Math.abs(q.pressure - expectedP) > StrokeStream.PRESSURE_EPSILON) return false
      }
    }
    return true
  }

  /** Điểm đã nhận cuối cùng (để kẹp release teleport). */
  lastAcceptedPoint(): Point | null {
    return this.tip()
  }

  /**
   * CỬA DUY NHẤT ra dữ liệu vẽ: preview, commit, test đều qua đây. Mảng trả về
   * = các đỉnh đã chốt (bất biến) + đầu bút hiện tại.
   */
  snapshot(): Point[] {
    const t = this.run.length > 0 ? this.run[this.run.length - 1] : null
    return t ? [...this.out, t] : this.out.slice()
  }

  /**
   * Chốt nét = snapshot cuối + điểm thả bút (nếu khác biệt). Chạm không di
   * chuyển (chấm chữ i, dấu chấm câu...) trả về 2 điểm trùng nhau → vẽ thành
   * chấm tròn; không có điểm nào thì [].
   */
  finish(release?: Point): Point[] {
    const pts = this.snapshot()
    if (release) {
      const last = pts.length > 0 ? pts[pts.length - 1] : null
      // Kéo nhẹ điểm cuối về vị trí nhấc bút thật (tránh giật đột ngột)
      const endX =
        this.smoothX !== null && this.stabilize ? this.smoothX * 0.35 + release.x * 0.65 : release.x
      const endY =
        this.smoothY !== null && this.stabilize ? this.smoothY * 0.35 + release.y * 0.65 : release.y
      const rx = StrokeStream.round1(endX)
      const ry = StrokeStream.round1(endY)
      if (!last || Math.hypot(rx - last.x, ry - last.y) >= 0.4) {
        const rp = this.computePressure(release.x, release.y, release.pressure, release.time, true)
        pts.push(rp !== undefined ? { x: rx, y: ry, pressure: rp } : { x: rx, y: ry })
      }
    }
    if (pts.length === 0) return []
    if (pts.length === 1) return [pts[0], { ...pts[0] }]
    return pts
  }
}
