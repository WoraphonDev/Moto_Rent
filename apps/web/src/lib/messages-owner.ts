/** ข้อความ error ของตาเจ้าของร้าน (ADR 0002) · code จาก API → ข้อความไทย */
export const MESSAGES_OWNER: Record<string, string> = {
  passport_required: 'ใส่เลขพาสปอร์ต ชื่อ และช่องลิ้นชักให้ครบ',
  deposit_amount_required: 'ใส่ยอดมัดจำเงินสด',
  drawer_slot_taken: 'ช่องลิ้นชักนี้มีพาสปอร์ตเล่มอื่นอยู่ เลือกช่องอื่น',
  photos_missing: 'ถ่ายรูปรถยังไม่ครบทุกมุม',
  not_released: 'สัญญานี้ยังไม่ได้กดปล่อยรถ · ถ้ารถไม่ได้ออกไป ให้ยกเลิกสัญญาแทน',
  deposit_return_required: 'ยืนยันว่าคืนพาสปอร์ต/มัดจำให้ลูกค้าแล้วก่อนรับคืน',
  already_released: 'สัญญานี้กดปล่อยรถไปแล้ว',
  deposit_already_returned: 'คืนมัดจำไปแล้ว',
  shift_already_open: 'มีกะเปิดอยู่แล้ว',
  shift_closed: 'กะนี้ปิดยอดแล้ว · ให้เจ้าของเปิดใหม่ถ้าต้องแก้',
  shift_open: 'กะนี้ยังไม่ได้ปิด',
  count_closed: 'รอบนับนี้จบแล้ว',
  count_exists: 'รอบนับนี้เริ่มไปแล้ว',
  usage_reversal_too_late: 'เลย 15 นาทีหลังปล่อยรถแล้ว',
  cancel_line_invalid: 'หักยอดสัญญาที่ยกเลิกไม่ได้',
};
