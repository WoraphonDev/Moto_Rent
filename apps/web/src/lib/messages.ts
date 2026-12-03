import { ApiError, type Role } from './api';
import { MESSAGES_P1 } from './messages-p1';
import { MESSAGES_P2 } from './messages-p2';
import { MESSAGES_P3 } from './messages-p3';
import { MESSAGES_OWNER } from './messages-owner';

const MESSAGES: Record<string, string> = {
  // ops › ตั้งค่า › อีเมลระบบ
  mail_auth_failed: 'เข้าสู่ระบบอีเมลไม่ได้: ชื่อผู้ใช้หรือรหัสผ่านไม่ถูก · Gmail ต้องใช้ App password และเปิดยืนยันตัวตน 2 ขั้นก่อน',
  mail_connect_failed: 'ต่อเซิร์ฟเวอร์อีเมลไม่ได้ · ตรวจชื่อเซิร์ฟเวอร์และพอร์ต (Gmail = smtp.gmail.com พอร์ต 465)',
  mail_timeout: 'เซิร์ฟเวอร์อีเมลไม่ตอบ (เกินเวลา) · ตรวจพอร์ต หรือผู้ให้บริการอาจบล็อกพอร์ตนี้',
  mail_tls_failed: 'เชื่อมต่อแบบเข้ารหัสไม่สำเร็จ · ลองสลับพอร์ต 465 ↔ 587',
  mail_host_not_found: 'ไม่พบเซิร์ฟเวอร์นี้ · ตรวจการสะกดชื่อเซิร์ฟเวอร์',
  mail_host_not_allowed: 'ใช้เซิร์ฟเวอร์หรือพอร์ตนี้ไม่ได้ · ต้องเป็นเซิร์ฟเวอร์อีเมลภายนอก พอร์ต 25 / 465 / 587 / 2465 / 2525 / 2587',
  mail_sender_rejected: 'เซิร์ฟเวอร์ไม่ยอมให้ส่งในนามอีเมลผู้ส่งนี้ · Gmail ต้องใช้อีเมลเดียวกับชื่อผู้ใช้',
  mail_recipient_rejected: 'เซิร์ฟเวอร์ปฏิเสธอีเมลผู้รับนี้ · ตรวจการสะกดอีเมลผู้รับ',
  mail_disabled: 'ปิดการส่งอีเมลทั้งระบบอยู่ · เปิดก่อนแล้วลองใหม่',
  mail_not_configured: 'ยังไม่ได้ตั้งบัญชีส่งอีเมล',
  mail_password_required: 'ใส่รหัสผ่าน · เปลี่ยนเซิร์ฟเวอร์หรือชื่อผู้ใช้ต้องพิมพ์รหัสผ่านใหม่',
  mail_failed: 'ส่งอีเมลไม่สำเร็จ ลองใหม่อีกครั้ง',
  // ADR 0003 · แชตรวม + แปลภาษา
  chat_channel_disconnected: 'ช่องทางนี้เลิกเชื่อมแล้ว ให้เจ้าของเชื่อมใหม่ในตั้งค่า › ช่องทางแชต',
  messenger_window_closed: 'Messenger ตอบได้ภายใน 24 ชม. หลังลูกค้าทักล่าสุด · ติดต่อทางอื่นแทน',
  line_quota_full: 'โควตา LINE เดือนนี้หมด ตอบฟรีในแอป LINE OA แทน',
  channel_token_invalid: 'รหัสที่วางใช้ไม่ได้ ตรวจว่าคัดลอกครบและเป็นของบัญชีนี้',
  provider_unreachable: 'ติดต่อ LINE/Meta ไม่ได้ตอนนี้ ลองใหม่อีกครั้ง',
  line_not_connected: 'ร้านยังไม่เชื่อม LINE OA · เชื่อมที่ ตั้งค่า › ช่องทางแชต ก่อน',
  line_not_linked: 'ลูกค้ายังไม่เชื่อม LINE · กด “เชื่อม LINE” ที่หน้าลูกค้าก่อน',
  email_missing: 'ลูกค้ายังไม่มีอีเมล · เพิ่มที่หน้าลูกค้าก่อน',
  mail_unavailable: 'ส่งอีเมลไม่ได้ตอนนี้ ลองใหม่อีกครั้ง',
  channel_unavailable: 'ข้อความนี้ส่งทางช่องทางนี้ไม่ได้',
  try_again: 'ระบบไม่ว่างชั่วครู่ ลองใหม่อีกครั้ง',
  translate_unconfigured: 'ยังไม่ได้เปิดบริการแปลของระบบ',
  translate_disabled: 'ร้านปิดการแปลไว้',
  translate_quota_full: 'โควตาแปลเดือนนี้หมดแล้ว',
  translate_too_long: 'ข้อความยาวเกินจะแปล (1,000 ตัวอักษร)',
  translate_unavailable: 'ระบบแปลไม่ตอบ ลองใหม่อีกครั้ง',
  translate_not_needed: 'ข้อความนี้เป็นภาษาไทยอยู่แล้ว',
  content_unavailable: 'เปิดรูปนี้ไม่ได้ (ผู้ให้บริการลบไปแล้ว หรือไม่ใช่รูป)',
  destination_mismatch: 'มีข้อความจากบัญชี LINE อื่นส่งมาที่ URL นี้ · ตรวจว่าวาง Webhook URL ถูกบัญชี',
  provider_error: 'ผู้ให้บริการตอบผิดพลาด ลองใหม่อีกครั้ง',
  provider_timeout: 'ผู้ให้บริการตอบช้า ลองใหม่อีกครั้ง',
  // หน้าตาใหม่ ช่วง 2–5 (ที่พัก · เหตุผลจ่ายภายหลัง · ลูกค้าไทย/ต่างชาติ · ค่าร้าน · เกณฑ์ความเสี่ยง)
  stay_frozen: 'ที่พักของสัญญาที่ปล่อยแล้วแก้ไม่ได้ (บันทึกไว้ ณ ตอนปล่อยเช่า)',
  accommodation_inactive: 'ที่พักนี้ปิดใช้แล้ว เลือกที่พักอื่น',
  accommodation_name_taken: 'มีที่พักชื่อนี้แล้ว',
  accommodation_not_found: 'ไม่พบที่พักนี้',
  deposit_method_not_allowed: 'ลูกค้าคนไทยมัดจำด้วยพาสปอร์ตไม่ได้ ใช้เงินสดหรือไม่มัดจำ',
  doc_no_format: 'เลขบัตรประชาชนเป็นตัวเลข 13 หลัก · เลขพาสปอร์ตเป็นตัวอังกฤษและตัวเลข 5–20 ตัว',
  thai_id_invalid: 'เลขบัตรประชาชนไม่ถูกต้อง · เทียบกับบัตรจริงอีกครั้ง',
  color_invalid: 'เลือกสีจากรายการ',
  model_not_found: 'ไม่พบรุ่นนี้ในรายการ (อาจถูกปิดใช้) · เลือกรุ่นอื่นหรือขอเพิ่มรุ่น',
  brand_not_found: 'ไม่พบแบรนด์นี้ในรายการ · เลือก "แบรนด์อื่น" แล้วขอเพิ่ม',
  already_resolved: 'คำขอนี้ถูกตัดสินไปแล้ว',
  brand_required: 'คำขอนี้ไม่รู้แบรนด์ · เลือกแบรนด์ก่อนเพิ่มรุ่น',
  nationality_invalid: 'เลือกสัญชาติจากรายการ',
  province_invalid: 'เลือกจังหวัดจากรายการ',
  handle_format: 'ชื่อบัญชี LINE / Messenger / Instagram ไม่ถูกรูปแบบ',
  hours_pair_required: 'ใส่เวลาเปิดและเวลาปิดให้ครบทั้งคู่ หรือเว้นว่างทั้งคู่',
  hours_same: 'เวลาเปิดกับเวลาปิดต้องไม่เท่ากัน',
  time_format: 'เวลาไม่ถูกรูปแบบ (ชม.:นาที)',
  medium_above_high: 'เกณฑ์ระดับกลางต้องไม่เกินระดับสูง',
  param_out_of_range: 'ตัวเลขเกณฑ์อยู่นอกช่วงที่ตั้งได้',
  unknown_param: 'เกณฑ์นี้ไม่มีช่องนั้น',
  pay_later_reason_ambiguous: 'เลือกเหตุผลจากรายการหรือพิมพ์เอง อย่างใดอย่างหนึ่ง',
  pay_later_reason_hidden: 'เหตุผลนี้ถูกซ่อนแล้ว เลือกเหตุผลอื่น',
  pay_later_reason_not_found: 'ไม่พบเหตุผลนี้',
  pay_later_reason_unexpected: 'จ่ายเลยไม่ต้องใส่เหตุผลจ่ายภายหลัง',
  reason_label_taken: 'มีเหตุผลนี้แล้ว',
  customer_mode: 'เครื่องนี้อยู่ในโหมดลูกค้าเซ็นสัญญา ให้พนักงานใส่รหัสเพื่อออกก่อน',
  asset_not_found: 'ไม่พบรถ/ของนี้',
  variant_not_found: 'ไม่พบไซส์นี้',
  type_has_units: 'ประเภทนี้ยังมีรถ/ของอยู่ ย้ายหรือปลดระวางก่อน',
  rental_exists: 'สัญญานี้ถูกสร้างไปแล้ว',
  duplicate: 'มีรายการนี้อยู่แล้ว',
  account_disabled: 'บัญชีนี้ถูกปิดแล้ว ติดต่อเจ้าของร้าน',
  cannot_disable_self: 'ปิดบัญชีของตัวเองไม่ได้',
  last_admin: 'ต้องมีเจ้าของอย่างน้อย 1 คน',
  confirm_mismatch: 'คำยืนยันไม่ตรง ลองพิมพ์ใหม่',
  device_not_found: 'ไม่พบเครื่องนี้',
  invalid_credentials: 'ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง',
  account_locked: 'ใส่รหัสผิดหลายครั้ง บัญชีถูกล็อกชั่วคราว',
  rate_limited: 'ลองบ่อยเกินไป กรุณารอสักครู่',
  device_revoked: 'เครื่องนี้ถูกตัดสิทธิ์ ติดต่อเจ้าของร้าน',
  no_active_membership: 'บัญชีนี้ไม่ได้อยู่ในร้านใดแล้ว ติดต่อเจ้าของร้าน',
  not_a_member: 'บัญชีนี้ไม่ได้อยู่ในร้านที่เลือก',
  invitation_invalid: 'ลิงก์นี้หมดอายุหรือถูกใช้ไปแล้ว ขอลิงก์ใหม่จากเจ้าของร้าน',
  username_taken: 'ชื่อผู้ใช้นี้มีคนใช้แล้ว',
  phone_taken: 'เบอร์นี้ใช้กับบัญชีอื่นแล้ว',
  slug_taken: 'ชื่อร้านใน URL นี้มีคนใช้แล้ว',
  weak_password: 'รหัสผ่านเดาง่ายเกินไป',
  invalid_input: 'ข้อมูลไม่ครบหรือไม่ถูกรูปแบบ',
  response_incomplete: 'ได้รับคำตอบไม่ครบ ไม่แน่ใจว่ารายการนี้สำเร็จหรือยัง · ตรวจผลก่อนลองใหม่',
  signup_attempt_unrecoverable: 'คำขอก่อนหน้าสร้างร้านไว้แล้ว แต่กู้จากหน้านี้ไม่ได้ · เข้าระบบด้วยชื่อผู้ใช้เดิม',
  signup_attempt_resolved: 'คำขอนี้ถูกตัดสินไปแล้ว กรุณากดสร้างร้านอีกครั้ง',
  approval_code_mismatch: 'รหัสเครื่องไม่ตรงกับที่แสดงบนเครื่องที่ขอ',
  device_not_pending: 'เครื่องนี้ไม่ได้รออนุมัติแล้ว',
  member_not_found: 'ไม่พบพนักงานคนนี้',
  cannot_close_self: 'ปิดบัญชีของตัวเองไม่ได้',
  forbidden: 'บัญชีนี้ไม่มีสิทธิ์ทำรายการนี้',
  unauthenticated: 'กรุณาเข้าสู่ระบบอีกครั้ง',
  network_error: 'เชื่อมต่อไม่ได้ ตรวจอินเทอร์เน็ตแล้วลองใหม่',
  // ยืนยันตัวตน 2 ชั้น
  totp_invalid: 'รหัสไม่ถูกต้อง หรือใช้ไปแล้ว · รอรหัสใหม่ในแอปแล้วลองอีกครั้ง',
  totp_locked: 'ใส่รหัสผิดหลายครั้ง พักไว้ 15 นาที',
  totp_expired: 'หมดเวลาใส่รหัส กรุณาเข้าสู่ระบบอีกครั้ง',
  totp_required: 'ใส่รหัส 6 หลักจากแอปยืนยันตัวตนก่อนทำรายการนี้',
  totp_setup_required: 'เจ้าของร้านต้องเปิดยืนยันตัวตน 2 ชั้นก่อน (ตั้งค่า › พนักงานและเครื่อง) · ถ้าเข้าจากเครื่องใหม่ ให้เข้าจากเครื่องเดิมแล้วเปิดก่อน',
  totp_not_set: 'ยังไม่ได้ตั้งยืนยันตัวตน 2 ชั้น',
  totp_already_enabled: 'เปิดยืนยันตัวตน 2 ชั้นอยู่แล้ว · ถ้าจะเปลี่ยนมือถือ ให้ปิดก่อนแล้วตั้งใหม่',
  totp_code_required: 'ใส่รหัส 6 หลัก',
  // เฟส 1
  not_found: 'ไม่พบรายการนี้',
  asset_unavailable: 'ของชิ้นนี้ไม่ว่าง (ถูกเช่าอยู่หรือส่งซ่อม)',
  type_archived: 'ประเภทนี้ถูกเก็บเข้ากรุแล้ว · เพิ่มหรือปล่อยเช่าไม่ได้ (นำกลับมาใช้ได้ที่ ประเภทของให้เช่า)',
  asset_code_taken: 'รหัสนี้มีอยู่แล้ว',
  variant_label_taken: 'มีไซส์นี้อยู่แล้ว',
  not_enough_stock: 'ของไม่พอ',
  too_many_days: 'เกินจำนวนวันเช่าสูงสุดของร้าน',
  customer_blocked: 'ลูกค้าคนนี้ติดธง “ไม่ให้เช่า”',
  customer_not_found: 'ไม่พบลูกค้า',
  rental_closed: 'สัญญานี้จบไปแล้ว',
  returned_before_start: 'เวลาคืนก่อนเวลาเริ่มเช่า',
  bill_closed: 'บิลนี้ปิดแล้ว แก้ไขไม่ได้',
  overpayment: 'รับเงินเกินยอดค้าง',
  refund_over_due: 'คืนเงินเกินยอดที่ต้องคืน',
  report_pending: 'มีการแจ้งโอนที่รอทีมงานตรวจอยู่แล้ว · แจ้งใหม่ได้หลังมีผลตรวจ',
  push_not_configured: 'ระบบยังไม่ได้เปิดการแจ้งเตือนบนเครื่อง',
  device_used_by_other: 'เครื่องนี้เปิดแจ้งเตือนให้อีกบัญชีในร้านแล้ว · ให้บัญชีนั้นปิดก่อน',
  invoice_not_payable: 'บิลนี้ไม่ต้องชำระแล้ว',
  report_duplicate: 'รหัสการแจ้งนี้ถูกใช้แล้ว · โหลดหน้าใหม่',
  unsupported_file: 'ไฟล์ต้องเป็นรูป JPG/PNG/WEBP',
  refund_owner_or_manager: 'ให้เจ้าของหรือผู้จัดการบันทึกคืนเงินบิลนี้',
  refund_duplicate: 'รหัสคืนเงินนี้ถูกใช้กับรายการอื่นแล้ว · โหลดบิลใหม่',
  request_voided: 'รายการนี้ถูกยกเลิกไปแล้ว (ปิดรหัส) · ระบบไม่บันทึก',
  request_id_reused: 'รหัสคำขอนี้ถูกใช้กับรายการอื่นแล้ว · เริ่มใหม่',
  request_ids_mixed: 'รายการชุดนี้บางรายการถึงระบบแล้ว บางรายการไม่ · โหลดบิลใหม่แล้วตรวจยอด',
  discount_over_limit: 'ส่วนลดเกินเพดานของคุณ ต้องให้เจ้าของร้านทำ',
  owner_only: 'เฉพาะเจ้าของร้าน',
  forbidden_field: 'บัญชีนี้แก้ช่องนี้ไม่ได้',
  reason_required: 'ต้องใส่เหตุผล',
  reason_not_found: 'เหตุผลนี้ถูกซ่อนหรือไม่มีแล้ว · เลือกใหม่',
  reason_too_long: 'เหตุผลรวมรายละเอียดยาวเกิน · ย่อรายละเอียดลง',
  payment_reference_required: 'รับเงินโอน/PromptPay/บัตร ต้องใส่เลขอ้างอิงจากสลิป',
  payment_reference_format: 'เลขอ้างอิงใช้ตัวอังกฤษและตัวเลข 4–40 ตัว',
  payment_reference_unexpected: 'เงินสดไม่ต้องใส่เลขอ้างอิง',
  payment_reference_repeated: 'ใส่เลขอ้างอิงเดียวกันซ้ำในการรับเงินครั้งเดียว',
  payment_reference_used: 'เลขอ้างอิงนี้ใช้รับเงินบิลอื่นไปแล้ว · ตรวจสลิปอีกครั้ง',
  drawer_slot_unknown: 'ไม่มีช่องลิ้นชักนี้ (หรือปิดใช้อยู่) · เลือกจากตาราง',
  slot_in_use: 'ช่องนี้มีพาสปอร์ตอยู่ · ปิดไม่ได้จนกว่าจะคืน',
  code_prefix_required: 'ของรายชิ้นต้องมีรหัสนำหน้า เช่น C-',
  type_not_quantity: 'ประเภทนี้ไม่ได้นับจำนวน',
  type_not_unit: 'ประเภทนี้ไม่ได้เป็นรายชิ้น',
  nothing_to_add: 'ไม่มีคันที่เพิ่มได้ · ทุกทะเบียนซ้ำกับรถในร้านหรือซ้ำกันเอง',
  ...MESSAGES_P1,
  ...MESSAGES_P2,
  ...MESSAGES_P3,
  ...MESSAGES_OWNER,
};

export function messageFor(e: unknown): string {
  if (e instanceof ApiError) {
    if (e.code === 'account_locked' && typeof e.data.lockedUntil === 'string') {
      return `${MESSAGES.account_locked} ถึง ${timeOf(e.data.lockedUntil)} และแจ้งเจ้าของร้านแล้ว`;
    }
    if (e.code === 'not_enough_stock' && typeof e.data.available === 'number') {
      return `${String(e.data.label ?? 'ของ')} เหลือ ${e.data.available} ชิ้น`;
    }
    if (e.code === 'too_many_days' && typeof e.data.maxDays === 'number') return `เช่าได้นานสุด ${e.data.maxDays} วัน`;
    if (e.code === 'customer_blocked') return `${MESSAGES.customer_blocked}${e.data.reason ? `: ${String(e.data.reason)}` : ''}`;
    if (e.code === 'rate_limited' && typeof e.data.retryAfterSeconds === 'number') {
      return `${MESSAGES.rate_limited} (${Math.ceil(e.data.retryAfterSeconds / 60)} นาที)`;
    }
    if (MESSAGES[e.code]) return MESSAGES[e.code]!;
    // รหัสดิบจากเซิร์ฟเวอร์/พร็อกซี (http_500, http_502 …) ไม่ใช่ภาษาคน (QA U13)
    if (/^http_5\d\d$/.test(e.code)) return 'ระบบขัดข้องชั่วคราว ลองใหม่อีกครั้งในอีกสักครู่';
    if (/^http_\d+$/.test(e.code)) return 'ทำรายการไม่สำเร็จ ลองใหม่อีกครั้ง';
    return `เกิดข้อผิดพลาด (${e.code})`;
  }
  return 'เกิดข้อผิดพลาด ลองใหม่อีกครั้ง';
}

export function timeOf(iso: string): string {
  return new Date(iso).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' });
}

export function dateTimeOf(iso: string): string {
  return new Date(iso).toLocaleString('th-TH', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

export const ROLE_LABEL: Record<Role, string> = { owner: 'เจ้าของ', manager: 'ผู้จัดการ', staff: 'พนักงาน' };

/** ตรวจรหัสผ่านฝั่งหน้าเว็บให้เห็นทันที (API ตรวจซ้ำเสมอ) */
export function passwordChecks(
  password: string,
  confirm: string,
  identity: Array<string | null | undefined>,
  identityLabel = 'ไม่มีชื่อผู้ใช้หรือเบอร์โทรอยู่ในรหัส',
) {
  // กฎเดียวกับ passwordProblems ใน apps/api/src/auth/password-policy.ts: ตัดเหลือ a-z0-9 ทั้งรหัสและชื่อ
  // (ton.sairee99 มี ton.sairee) · ชื่อที่ตัดแล้วสั้นกว่า 3 ตัวไม่นับ (รวมชื่อย่อร้านพิมพ์ไทยที่ตัดแล้วว่าง)
  const bare = (v: string) => v.toLowerCase().replace(/[^a-z0-9]/g, '');
  const p = bare(password);
  const containsIdentity = identity.some((i) => {
    const n = bare(i ?? '');
    return n.length >= 3 && p.includes(n);
  });
  return [
    { label: 'อย่างน้อย 8 ตัว', ok: password.length >= 8 },
    { label: identityLabel, ok: password.length > 0 && !containsIdentity },
    { label: 'ใส่ 2 ช่องตรงกัน', ok: password.length > 0 && password === confirm },
  ];
}

/** เก็บรายการค้างในเครื่องไม่ได้ → ไม่ส่งรับเงิน/ต่อเวลา (ถ้าคำตอบหายจะไม่มีทางรู้ผล · B1 Codex รอบ 2 ข้อ 2) */
export const UNRESOLVED_STORAGE_BLOCKED =
  'บันทึกรายการค้างในเครื่องนี้ไม่ได้ (ที่เก็บข้อมูลของเบราว์เซอร์ถูกปิดหรือเต็ม) · ยังไม่ได้ส่งให้ระบบ · ใช้เครื่องอื่น หรือเปิดการเก็บข้อมูลของเว็บนี้แล้วลองใหม่';

/** อ่านกล่องรอส่งในเครื่องไม่ได้ → ไม่รู้ว่ามีรับเงินรอส่งของบิลนี้ไหม จึงไม่รับเงินใหม่ (B1 Codex รอบ 4 ข้อ 2) */
export const OUTBOX_UNREADABLE_BLOCKED = 'อ่านกล่องรอส่งในเครื่องนี้ไม่ได้ · ยังไม่ได้รับเงิน · รีเฟรชหน้าแล้วลองใหม่ หรือใช้เครื่องอื่น';
