/**
 * กติกาช่องกรอกและรายการตัวเลือกกลาง (ADR 0004 · เจ้าของอนุมัติ 2 ธ.ค. 2569)
 * ใช้ร่วมทั้งหน้าเว็บ (กันพิมพ์ผิดตั้งแต่ตอนพิมพ์) และ API (กันข้อมูลผิดเข้าฐาน)
 * - เลขบัตรประชาชน: ตัวเลข 13 หลัก + หลักสุดท้ายตามสูตร · ผิด = บันทึกไม่ได้
 * - พาสปอร์ต: A–Z และ 0–9 ยาว 5–20 ตัว (เก็บแบบตัวใหญ่ ไม่มีช่องว่าง/ขีด)
 * - เบอร์: ไทย = มือถือ 10 หลักขึ้นต้น 0 (หรือ +66 ตามด้วย 9 หลัก) · ต่างชาติ = + ตามด้วย 8–15 หลัก
 * - ประเทศ (สัญชาติ) เก็บรหัส ISO 3166 สองตัว · จังหวัดเก็บชื่อทางการ 77 จังหวัด · สีรถเก็บชื่อสีจากรายการ
 */

export type CustomerKindRule = 'thai' | 'foreign';

/** ตัดทุกอย่างที่ไม่ใช่ตัวเลข */
export function onlyDigits(input: string | null | undefined): string {
  return (input ?? '').replace(/\D/g, '');
}

/** ช่องเงิน: ตัวเลข + จุดทศนิยมเดียว ไม่เกิน 2 ตำแหน่ง (กรองตอนพิมพ์) */
export function moneyInput(input: string | null | undefined): string {
  const c = (input ?? '').replace(/[^\d.]/g, '');
  const i = c.indexOf('.');
  return i < 0 ? c : c.slice(0, i + 1) + c.slice(i + 1).replace(/\./g, '').slice(0, 2);
}

export const THAI_ID_LENGTH = 13;

/** หลักสุดท้ายของเลขบัตรประชาชนถูกต้องตามสูตร: ผลรวมหลักที่ 1–12 คูณ 13…2 แล้ว (11 − ผลรวม mod 11) mod 10 */
export function isValidThaiId(input: string | null | undefined): boolean {
  const d = onlyDigits(input);
  if (d.length !== THAI_ID_LENGTH) return false;
  let sum = 0;
  for (let i = 0; i < 12; i++) sum += Number(d[i]) * (13 - i);
  return (11 - (sum % 11)) % 10 === Number(d[12]);
}

/** แสดงเลขบัตรแบบมีขีด 1-2345-67890-12-3 (ใช้ได้ระหว่างพิมพ์ยังไม่ครบ) */
export function formatThaiId(input: string | null | undefined): string {
  const d = onlyDigits(input).slice(0, THAI_ID_LENGTH);
  return [d.slice(0, 1), d.slice(1, 5), d.slice(5, 10), d.slice(10, 12), d.slice(12, 13)].filter(Boolean).join('-');
}

/** พาสปอร์ตแบบเก็บ: ตัวใหญ่ ตัดทุกอย่างที่ไม่ใช่ A–Z 0–9 */
export function normalizePassportNo(input: string | null | undefined): string {
  return (input ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

/** พาสปอร์ตถูกรูปแบบ: เว้นวรรค/ขีดได้ (ตัดทิ้ง) แต่อักขระอื่นนอก A–Z 0–9 = ผิด */
export function isValidPassportNo(input: string | null | undefined): boolean {
  const raw = (input ?? '').toUpperCase().replace(/[\s-]/g, '');
  return /^[A-Z0-9]{5,20}$/.test(raw);
}

/** เลขเอกสารตามกลุ่มลูกค้า: ไทย = เลขบัตร 13 หลัก · ต่างชาติ = พาสปอร์ต */
export function docNoError(kind: CustomerKindRule, input: string): 'doc_no_format' | 'thai_id_invalid' | null {
  if (kind === 'thai') {
    const raw = input.replace(/[\s-]/g, '');
    if (!/^\d{13}$/.test(raw)) return 'doc_no_format';
    return isValidThaiId(raw) ? null : 'thai_id_invalid';
  }
  return isValidPassportNo(input) ? null : 'doc_no_format';
}

/** เลขเอกสารแบบเก็บ: ไทย = 13 หลักติดกัน · ต่างชาติ = A–Z 0–9 */
export function canonicalDocNo(kind: CustomerKindRule, input: string): string {
  return kind === 'thai' ? onlyDigits(input) : normalizePassportNo(input);
}

/** เบอร์แบบเก็บ: ตัดช่องว่าง ขีด วงเล็บ · คง + ข้างหน้า */
export function canonicalPhone(input: string): string {
  const t = input.trim();
  const p = (t.startsWith('+') ? '+' : '') + onlyDigits(t);
  // +66 0812345678 → +66812345678 (ตัด 0 ของเบอร์ในประเทศหลังรหัสประเทศไทย · หาลูกค้าซ้ำจากเบอร์ได้ตรง)
  return /^\+660\d{9}$/.test(p) ? `+66${p.slice(4)}` : p;
}

export function phoneError(kind: CustomerKindRule, input: string): 'phone_format' | null {
  if (/[^\d\s()+-]/.test(input)) return 'phone_format';
  const p = canonicalPhone(input);
  if (kind === 'thai') return /^0\d{9}$/.test(p) || /^\+66\d{9}$/.test(p) ? null : 'phone_format';
  return /^\+\d{8,15}$/.test(p) ? null : 'phone_format';
}

/** ความยาวสูงสุดของข้อความยาวที่ใช้ร่วมกันทั้งเว็บและ API */
export const TEXT_MAX = { note: 1000, reason: 300, damageNote: 1000, maintenanceDescription: 1000 } as const;
/** รายละเอียดความเสียหายต้องยาวอย่างน้อยเท่านี้เมื่อมีค่าเสียหาย (คนที่ไม่ได้อยู่ตรงนั้นต้องอ่านเข้าใจ) */
export const DAMAGE_NOTE_MIN = 10;

/** ประเทศ (สัญชาติ): [รหัส ISO 3166, ชื่อไทย, ชื่ออังกฤษ] · 249 รหัสทางการ ตัด 7 ดินแดนที่ไม่มีคนอาศัย (AQ BV GS HM IO TF UM) เพิ่มโคโซโว (XK) · เรียงตามชื่อไทย */
export const COUNTRIES: ReadonlyArray<readonly [code: string, th: string, en: string]> = [
  ['GR', 'กรีซ', 'Greece'],
  ['GL', 'กรีนแลนด์', 'Greenland'],
  ['GU', 'กวม', 'Guam'],
  ['GP', 'กวาเดอลูป', 'Guadeloupe'],
  ['KH', 'กัมพูชา', 'Cambodia'],
  ['GT', 'กัวเตมาลา', 'Guatemala'],
  ['QA', 'กาตาร์', 'Qatar'],
  ['GH', 'กานา', 'Ghana'],
  ['GA', 'กาบอง', 'Gabon'],
  ['GY', 'กายอานา', 'Guyana'],
  ['GN', 'กินี', 'Guinea'],
  ['GW', 'กินี-บิสเซา', 'Guinea-Bissau'],
  ['GD', 'เกรเนดา', 'Grenada'],
  ['KR', 'เกาหลีใต้', 'South Korea'],
  ['KP', 'เกาหลีเหนือ', 'North Korea'],
  ['CX', 'เกาะคริสต์มาส', 'Christmas Island'],
  ['NF', 'เกาะนอร์ฟอล์ก', 'Norfolk Island'],
  ['IM', 'เกาะแมน', 'Isle of Man'],
  ['GG', 'เกิร์นซีย์', 'Guernsey'],
  ['GM', 'แกมเบีย', 'Gambia'],
  ['CI', 'โกตดิวัวร์', 'Côte d’Ivoire'],
  ['MO', 'เขตปกครองพิเศษมาเก๊าแห่งสาธารณรัฐประชาชนจีน', 'Macao SAR China'],
  ['HK', 'เขตปกครองพิเศษฮ่องกงแห่งสาธารณรัฐประชาชนจีน', 'Hong Kong SAR China'],
  ['CD', 'คองโก - กินชาซา', 'Congo - Kinshasa'],
  ['CG', 'คองโก - บราซซาวิล', 'Congo - Brazzaville'],
  ['KM', 'คอโมโรส', 'Comoros'],
  ['CR', 'คอสตาริกา', 'Costa Rica'],
  ['KZ', 'คาซัคสถาน', 'Kazakhstan'],
  ['KI', 'คิริบาส', 'Kiribati'],
  ['CU', 'คิวบา', 'Cuba'],
  ['KG', 'คีร์กีซสถาน', 'Kyrgyzstan'],
  ['CW', 'คูราเซา', 'Curaçao'],
  ['KW', 'คูเวต', 'Kuwait'],
  ['KE', 'เคนยา', 'Kenya'],
  ['CV', 'เคปเวิร์ด', 'Cape Verde'],
  ['CA', 'แคนาดา', 'Canada'],
  ['CM', 'แคเมอรูน', 'Cameroon'],
  ['XK', 'โคโซโว', 'Kosovo'],
  ['HR', 'โครเอเชีย', 'Croatia'],
  ['CO', 'โคลอมเบีย', 'Colombia'],
  ['GE', 'จอร์เจีย', 'Georgia'],
  ['JO', 'จอร์แดน', 'Jordan'],
  ['JM', 'จาเมกา', 'Jamaica'],
  ['DJ', 'จิบูตี', 'Djibouti'],
  ['CN', 'จีน', 'China'],
  ['JE', 'เจอร์ซีย์', 'Jersey'],
  ['TD', 'ชาด', 'Chad'],
  ['CL', 'ชิลี', 'Chile'],
  ['CZ', 'เช็ก', 'Czechia'],
  ['SM', 'ซานมาริโน', 'San Marino'],
  ['WS', 'ซามัว', 'Samoa'],
  ['SA', 'ซาอุดีอาระเบีย', 'Saudi Arabia'],
  ['EH', 'ซาฮาราตะวันตก', 'Western Sahara'],
  ['SX', 'ซินต์มาร์เทน', 'Sint Maarten'],
  ['ZW', 'ซิมบับเว', 'Zimbabwe'],
  ['SY', 'ซีเรีย', 'Syria'],
  ['SD', 'ซูดาน', 'Sudan'],
  ['SS', 'ซูดานใต้', 'South Sudan'],
  ['SR', 'ซูรินาเม', 'Suriname'],
  ['SC', 'เซเชลส์', 'Seychelles'],
  ['KN', 'เซนต์คิตส์และเนวิส', 'St. Kitts & Nevis'],
  ['BL', 'เซนต์บาร์เธเลมี', 'St. Barthélemy'],
  ['MF', 'เซนต์มาร์ติน', 'St. Martin'],
  ['LC', 'เซนต์ลูเซีย', 'St. Lucia'],
  ['VC', 'เซนต์วินเซนต์และเกรนาดีนส์', 'St. Vincent & Grenadines'],
  ['SH', 'เซนต์เฮเลนา', 'St. Helena'],
  ['SN', 'เซเนกัล', 'Senegal'],
  ['RS', 'เซอร์เบีย', 'Serbia'],
  ['ST', 'เซาตูเมและปรินซิปี', 'São Tomé & Príncipe'],
  ['SL', 'เซียร์ราลีโอน', 'Sierra Leone'],
  ['PM', 'แซงปีแยร์และมีเกอลง', 'St. Pierre & Miquelon'],
  ['ZM', 'แซมเบีย', 'Zambia'],
  ['SO', 'โซมาเลีย', 'Somalia'],
  ['CY', 'ไซปรัส', 'Cyprus'],
  ['JP', 'ญี่ปุ่น', 'Japan'],
  ['PS', 'ดินแดนปาเลสไตน์', 'Palestinian Territories'],
  ['DK', 'เดนมาร์ก', 'Denmark'],
  ['DM', 'โดมินิกา', 'Dominica'],
  ['TT', 'ตรินิแดดและโตเบโก', 'Trinidad & Tobago'],
  ['TO', 'ตองกา', 'Tonga'],
  ['TL', 'ติมอร์-เลสเต', 'Timor-Leste'],
  ['TR', 'ตุรกี', 'Türkiye'],
  ['TN', 'ตูนิเซีย', 'Tunisia'],
  ['TV', 'ตูวาลู', 'Tuvalu'],
  ['TM', 'เติร์กเมนิสถาน', 'Turkmenistan'],
  ['TK', 'โตเกเลา', 'Tokelau'],
  ['TG', 'โตโก', 'Togo'],
  ['TW', 'ไต้หวัน', 'Taiwan'],
  ['TJ', 'ทาจิกิสถาน', 'Tajikistan'],
  ['TZ', 'แทนซาเนีย', 'Tanzania'],
  ['TH', 'ไทย', 'Thailand'],
  ['VA', 'นครวาติกัน', 'Vatican City'],
  ['NO', 'นอร์เวย์', 'Norway'],
  ['NA', 'นามิเบีย', 'Namibia'],
  ['NR', 'นาอูรู', 'Nauru'],
  ['NI', 'นิการากัว', 'Nicaragua'],
  ['NC', 'นิวแคลิโดเนีย', 'New Caledonia'],
  ['NZ', 'นิวซีแลนด์', 'New Zealand'],
  ['NU', 'นีอูเอ', 'Niue'],
  ['NL', 'เนเธอร์แลนด์', 'Netherlands'],
  ['BQ', 'เนเธอร์แลนด์แคริบเบียน', 'Caribbean Netherlands'],
  ['NP', 'เนปาล', 'Nepal'],
  ['NG', 'ไนจีเรีย', 'Nigeria'],
  ['NE', 'ไนเจอร์', 'Niger'],
  ['BR', 'บราซิล', 'Brazil'],
  ['BN', 'บรูไน', 'Brunei'],
  ['BW', 'บอตสวานา', 'Botswana'],
  ['BA', 'บอสเนียและเฮอร์เซโกวีนา', 'Bosnia & Herzegovina'],
  ['BD', 'บังกลาเทศ', 'Bangladesh'],
  ['BG', 'บัลแกเรีย', 'Bulgaria'],
  ['BB', 'บาร์เบโดส', 'Barbados'],
  ['BH', 'บาห์เรน', 'Bahrain'],
  ['BS', 'บาฮามาส', 'Bahamas'],
  ['BI', 'บุรุนดี', 'Burundi'],
  ['BF', 'บูร์กินาฟาโซ', 'Burkina Faso'],
  ['BJ', 'เบนิน', 'Benin'],
  ['BE', 'เบลเยียม', 'Belgium'],
  ['BY', 'เบลารุส', 'Belarus'],
  ['BZ', 'เบลีซ', 'Belize'],
  ['BM', 'เบอร์มิวดา', 'Bermuda'],
  ['BO', 'โบลิเวีย', 'Bolivia'],
  ['PK', 'ปากีสถาน', 'Pakistan'],
  ['PA', 'ปานามา', 'Panama'],
  ['PG', 'ปาปัวนิวกินี', 'Papua New Guinea'],
  ['PY', 'ปารากวัย', 'Paraguay'],
  ['PW', 'ปาเลา', 'Palau'],
  ['PE', 'เปรู', 'Peru'],
  ['PR', 'เปอร์โตริโก', 'Puerto Rico'],
  ['PT', 'โปรตุเกส', 'Portugal'],
  ['PL', 'โปแลนด์', 'Poland'],
  ['FR', 'ฝรั่งเศส', 'France'],
  ['FJ', 'ฟิจิ', 'Fiji'],
  ['FI', 'ฟินแลนด์', 'Finland'],
  ['PH', 'ฟิลิปปินส์', 'Philippines'],
  ['GF', 'เฟรนช์เกียนา', 'French Guiana'],
  ['PF', 'เฟรนช์โปลินีเซีย', 'French Polynesia'],
  ['BT', 'ภูฏาน', 'Bhutan'],
  ['MN', 'มองโกเลีย', 'Mongolia'],
  ['MS', 'มอนต์เซอร์รัต', 'Montserrat'],
  ['ME', 'มอนเตเนโกร', 'Montenegro'],
  ['MU', 'มอริเชียส', 'Mauritius'],
  ['MR', 'มอริเตเนีย', 'Mauritania'],
  ['MD', 'มอลโดวา', 'Moldova'],
  ['MT', 'มอลตา', 'Malta'],
  ['MV', 'มัลดีฟส์', 'Maldives'],
  ['MK', 'มาซิโดเนียเหนือ', 'North Macedonia'],
  ['MG', 'มาดากัสการ์', 'Madagascar'],
  ['YT', 'มายอต', 'Mayotte'],
  ['MQ', 'มาร์ตินีก', 'Martinique'],
  ['MW', 'มาลาวี', 'Malawi'],
  ['ML', 'มาลี', 'Mali'],
  ['MY', 'มาเลเซีย', 'Malaysia'],
  ['MX', 'เม็กซิโก', 'Mexico'],
  ['MM', 'เมียนมา (พม่า)', 'Myanmar (Burma)'],
  ['MZ', 'โมซัมบิก', 'Mozambique'],
  ['MC', 'โมนาโก', 'Monaco'],
  ['MA', 'โมร็อกโก', 'Morocco'],
  ['FM', 'ไมโครนีเซีย', 'Micronesia'],
  ['GI', 'ยิบรอลตาร์', 'Gibraltar'],
  ['UG', 'ยูกันดา', 'Uganda'],
  ['UA', 'ยูเครน', 'Ukraine'],
  ['YE', 'เยเมน', 'Yemen'],
  ['DE', 'เยอรมนี', 'Germany'],
  ['RW', 'รวันดา', 'Rwanda'],
  ['RU', 'รัสเซีย', 'Russia'],
  ['RE', 'เรอูนียง', 'Réunion'],
  ['RO', 'โรมาเนีย', 'Romania'],
  ['LU', 'ลักเซมเบิร์ก', 'Luxembourg'],
  ['LV', 'ลัตเวีย', 'Latvia'],
  ['LA', 'ลาว', 'Laos'],
  ['LI', 'ลิกเตนสไตน์', 'Liechtenstein'],
  ['LT', 'ลิทัวเนีย', 'Lithuania'],
  ['LY', 'ลิเบีย', 'Libya'],
  ['LS', 'เลโซโท', 'Lesotho'],
  ['LB', 'เลบานอน', 'Lebanon'],
  ['LR', 'ไลบีเรีย', 'Liberia'],
  ['VU', 'วานูอาตู', 'Vanuatu'],
  ['WF', 'วาลลิสและฟุตูนา', 'Wallis & Futuna'],
  ['VE', 'เวเนซุเอลา', 'Venezuela'],
  ['VN', 'เวียดนาม', 'Vietnam'],
  ['LK', 'ศรีลังกา', 'Sri Lanka'],
  ['ES', 'สเปน', 'Spain'],
  ['SJ', 'สฟาลบาร์และยานไมเอน', 'Svalbard & Jan Mayen'],
  ['SK', 'สโลวะเกีย', 'Slovakia'],
  ['SI', 'สโลวีเนีย', 'Slovenia'],
  ['CH', 'สวิตเซอร์แลนด์', 'Switzerland'],
  ['SE', 'สวีเดน', 'Sweden'],
  ['US', 'สหรัฐอเมริกา', 'United States'],
  ['AE', 'สหรัฐอาหรับเอมิเรตส์', 'United Arab Emirates'],
  ['GB', 'สหราชอาณาจักร', 'United Kingdom'],
  ['DO', 'สาธารณรัฐโดมินิกัน', 'Dominican Republic'],
  ['CF', 'สาธารณรัฐแอฟริกากลาง', 'Central African Republic'],
  ['SG', 'สิงคโปร์', 'Singapore'],
  ['CK', 'หมู่เกาะคุก', 'Cook Islands'],
  ['KY', 'หมู่เกาะเคย์แมน', 'Cayman Islands'],
  ['CC', 'หมู่เกาะโคโคส (คีลิง)', 'Cocos (Keeling) Islands'],
  ['SB', 'หมู่เกาะโซโลมอน', 'Solomon Islands'],
  ['TC', 'หมู่เกาะเติกส์และหมู่เกาะเคคอส', 'Turks & Caicos Islands'],
  ['MP', 'หมู่เกาะนอร์เทิร์นมาเรียนา', 'Northern Mariana Islands'],
  ['VG', 'หมู่เกาะบริติชเวอร์จิน', 'British Virgin Islands'],
  ['PN', 'หมู่เกาะพิตแคร์น', 'Pitcairn Islands'],
  ['FK', 'หมู่เกาะฟอล์กแลนด์', 'Falkland Islands'],
  ['FO', 'หมู่เกาะแฟโร', 'Faroe Islands'],
  ['MH', 'หมู่เกาะมาร์แชลล์', 'Marshall Islands'],
  ['VI', 'หมู่เกาะเวอร์จินของสหรัฐอเมริกา', 'U.S. Virgin Islands'],
  ['AX', 'หมู่เกาะโอลันด์', 'Åland Islands'],
  ['AS', 'อเมริกันซามัว', 'American Samoa'],
  ['AU', 'ออสเตรเลีย', 'Australia'],
  ['AT', 'ออสเตรีย', 'Austria'],
  ['AD', 'อันดอร์รา', 'Andorra'],
  ['AF', 'อัฟกานิสถาน', 'Afghanistan'],
  ['AZ', 'อาเซอร์ไบจาน', 'Azerbaijan'],
  ['AR', 'อาร์เจนตินา', 'Argentina'],
  ['AM', 'อาร์เมเนีย', 'Armenia'],
  ['AW', 'อารูบา', 'Aruba'],
  ['GQ', 'อิเควทอเรียลกินี', 'Equatorial Guinea'],
  ['IT', 'อิตาลี', 'Italy'],
  ['IN', 'อินเดีย', 'India'],
  ['ID', 'อินโดนีเซีย', 'Indonesia'],
  ['IQ', 'อิรัก', 'Iraq'],
  ['IL', 'อิสราเอล', 'Israel'],
  ['IR', 'อิหร่าน', 'Iran'],
  ['EG', 'อียิปต์', 'Egypt'],
  ['UZ', 'อุซเบกิสถาน', 'Uzbekistan'],
  ['UY', 'อุรุกวัย', 'Uruguay'],
  ['EC', 'เอกวาดอร์', 'Ecuador'],
  ['ET', 'เอธิโอเปีย', 'Ethiopia'],
  ['ER', 'เอริเทรีย', 'Eritrea'],
  ['SV', 'เอลซัลวาดอร์', 'El Salvador'],
  ['EE', 'เอสโตเนีย', 'Estonia'],
  ['SZ', 'เอสวาตีนี', 'Eswatini'],
  ['AI', 'แองกวิลลา', 'Anguilla'],
  ['AO', 'แองโกลา', 'Angola'],
  ['AG', 'แอนติกาและบาร์บูดา', 'Antigua & Barbuda'],
  ['ZA', 'แอฟริกาใต้', 'South Africa'],
  ['DZ', 'แอลจีเรีย', 'Algeria'],
  ['AL', 'แอลเบเนีย', 'Albania'],
  ['OM', 'โอมาน', 'Oman'],
  ['IS', 'ไอซ์แลนด์', 'Iceland'],
  ['IE', 'ไอร์แลนด์', 'Ireland'],
  ['HN', 'ฮอนดูรัส', 'Honduras'],
  ['HU', 'ฮังการี', 'Hungary'],
  ['HT', 'เฮติ', 'Haiti'],
];


/** รหัสโทรระหว่างประเทศของแต่ละประเทศใน COUNTRIES (ITU E.164 · ประเทศในแผน NANP ใช้ 1) */
export const DIAL_CODES: Readonly<Record<string, string>> = { AD: '376', AE: '971', AF: '93', AG: '1', AI: '1', AL: '355', AM: '374', AO: '244', AR: '54', AS: '1', AT: '43', AU: '61', AW: '297', AX: '358', AZ: '994', BA: '387', BB: '1', BD: '880', BE: '32', BF: '226', BG: '359', BH: '973', BI: '257', BJ: '229', BL: '590', BM: '1', BN: '673', BO: '591', BQ: '599', BR: '55', BS: '1', BT: '975', BW: '267', BY: '375', BZ: '501', CA: '1', CC: '61', CD: '243', CF: '236', CG: '242', CH: '41', CI: '225', CK: '682', CL: '56', CM: '237', CN: '86', CO: '57', CR: '506', CU: '53', CV: '238', CW: '599', CX: '61', CY: '357', CZ: '420', DE: '49', DJ: '253', DK: '45', DM: '1', DO: '1', DZ: '213', EC: '593', EE: '372', EG: '20', EH: '212', ER: '291', ES: '34', ET: '251', FI: '358', FJ: '679', FK: '500', FM: '691', FO: '298', FR: '33', GA: '241', GB: '44', GD: '1', GE: '995', GF: '594', GG: '44', GH: '233', GI: '350', GL: '299', GM: '220', GN: '224', GP: '590', GQ: '240', GR: '30', GT: '502', GU: '1', GW: '245', GY: '592', HK: '852', HN: '504', HR: '385', HT: '509', HU: '36', ID: '62', IE: '353', IL: '972', IM: '44', IN: '91', IQ: '964', IR: '98', IS: '354', IT: '39', JE: '44', JM: '1', JO: '962', JP: '81', KE: '254', KG: '996', KH: '855', KI: '686', KM: '269', KN: '1', KP: '850', KR: '82', KW: '965', KY: '1', KZ: '7', LA: '856', LB: '961', LC: '1', LI: '423', LK: '94', LR: '231', LS: '266', LT: '370', LU: '352', LV: '371', LY: '218', MA: '212', MC: '377', MD: '373', ME: '382', MF: '590', MG: '261', MH: '692', MK: '389', ML: '223', MM: '95', MN: '976', MO: '853', MP: '1', MQ: '596', MR: '222', MS: '1', MT: '356', MU: '230', MV: '960', MW: '265', MX: '52', MY: '60', MZ: '258', NA: '264', NC: '687', NE: '227', NF: '672', NG: '234', NI: '505', NL: '31', NO: '47', NP: '977', NR: '674', NU: '683', NZ: '64', OM: '968', PA: '507', PE: '51', PF: '689', PG: '675', PH: '63', PK: '92', PL: '48', PM: '508', PN: '64', PR: '1', PS: '970', PT: '351', PW: '680', PY: '595', QA: '974', RE: '262', RO: '40', RS: '381', RU: '7', RW: '250', SA: '966', SB: '677', SC: '248', SD: '249', SE: '46', SG: '65', SH: '290', SI: '386', SJ: '47', SK: '421', SL: '232', SM: '378', SN: '221', SO: '252', SR: '597', SS: '211', ST: '239', SV: '503', SX: '1', SY: '963', SZ: '268', TC: '1', TD: '235', TG: '228', TH: '66', TJ: '992', TK: '690', TL: '670', TM: '993', TN: '216', TO: '676', TR: '90', TT: '1', TV: '688', TW: '886', TZ: '255', UA: '380', UG: '256', US: '1', UY: '598', UZ: '998', VA: '39', VC: '1', VE: '58', VG: '1', VI: '1', VN: '84', VU: '678', WF: '681', WS: '685', XK: '383', YE: '967', YT: '262', ZA: '27', ZM: '260', ZW: '263' };

/** แยกเบอร์สากล (+…) เป็น [รหัสโทร, เลขที่เหลือ] · เลือกรหัสที่ยาวที่สุดที่ตรง · ไม่ตรง = null */
export function splitPhone(e164: string | null | undefined): { dial: string; rest: string } | null {
  const p = canonicalPhone(e164 ?? '');
  if (!p.startsWith('+')) return null;
  const d = p.slice(1);
  for (let n = 3; n >= 1; n--) if (DIAL_SET.has(d.slice(0, n))) return { dial: d.slice(0, n), rest: d.slice(n) };
  return null;
}
const DIAL_SET = new Set(Object.values(DIAL_CODES));

/** รวมรหัสโทร + เลขเบอร์ที่พิมพ์ → รูปแบบสากล · ตัด 0 นำหน้าของเลขในประเทศ (081… → +6681…) · ว่าง = '' */
export function joinPhone(dial: string, number: string): string {
  const n = onlyDigits(number).replace(/^0+/, '');
  return n ? `+${onlyDigits(dial)}${n}` : '';
}

const COUNTRY_BY_CODE = new Map(COUNTRIES.map((c) => [c[0], c] as const));

export function isCountryCode(code: string | null | undefined): boolean {
  return !!code && COUNTRY_BY_CODE.has(code);
}

/** ชื่อไทยของรหัสประเทศ · ค่าเดิมที่ยังไม่ใช่รหัส (พิมพ์เองก่อนมีรายการ) แสดงตามที่บันทึก */
export function countryName(code: string | null | undefined): string | null {
  if (!code) return null;
  return COUNTRY_BY_CODE.get(code)?.[1] ?? code;
}

/** จับคู่ค่าที่พิมพ์ไว้เดิม (รหัส · ชื่อไทย · ชื่ออังกฤษ ไม่สนตัวพิมพ์) เป็นรหัส · จับคู่ไม่ได้ = null */
export function countryCodeFrom(input: string | null | undefined): string | null {
  const t = (input ?? '').trim();
  if (!t) return null;
  const up = t.toUpperCase();
  if (COUNTRY_BY_CODE.has(up)) return up;
  const low = t.toLowerCase();
  return COUNTRIES.find((c) => c[1] === t || c[2].toLowerCase() === low)?.[0] ?? null;
}

/** จังหวัด 77 จังหวัด (ชื่อทางการ) */
export const THAI_PROVINCES: readonly string[] = [
  'กรุงเทพมหานคร',
  'กระบี่',
  'กาญจนบุรี',
  'กาฬสินธุ์',
  'กำแพงเพชร',
  'ขอนแก่น',
  'จันทบุรี',
  'ฉะเชิงเทรา',
  'ชลบุรี',
  'ชัยนาท',
  'ชัยภูมิ',
  'ชุมพร',
  'เชียงราย',
  'เชียงใหม่',
  'ตรัง',
  'ตราด',
  'ตาก',
  'นครนายก',
  'นครปฐม',
  'นครพนม',
  'นครราชสีมา',
  'นครศรีธรรมราช',
  'นครสวรรค์',
  'นนทบุรี',
  'นราธิวาส',
  'น่าน',
  'บึงกาฬ',
  'บุรีรัมย์',
  'ปทุมธานี',
  'ประจวบคีรีขันธ์',
  'ปราจีนบุรี',
  'ปัตตานี',
  'พระนครศรีอยุธยา',
  'พะเยา',
  'พังงา',
  'พัทลุง',
  'พิจิตร',
  'พิษณุโลก',
  'เพชรบุรี',
  'เพชรบูรณ์',
  'แพร่',
  'ภูเก็ต',
  'มหาสารคาม',
  'มุกดาหาร',
  'แม่ฮ่องสอน',
  'ยโสธร',
  'ยะลา',
  'ร้อยเอ็ด',
  'ระนอง',
  'ระยอง',
  'ราชบุรี',
  'ลพบุรี',
  'ลำปาง',
  'ลำพูน',
  'เลย',
  'ศรีสะเกษ',
  'สกลนคร',
  'สงขลา',
  'สตูล',
  'สมุทรปราการ',
  'สมุทรสงคราม',
  'สมุทรสาคร',
  'สระแก้ว',
  'สระบุรี',
  'สิงห์บุรี',
  'สุโขทัย',
  'สุพรรณบุรี',
  'สุราษฎร์ธานี',
  'สุรินทร์',
  'หนองคาย',
  'หนองบัวลำภู',
  'อ่างทอง',
  'อำนาจเจริญ',
  'อุดรธานี',
  'อุตรดิตถ์',
  'อุทัยธานี',
  'อุบลราชธานี',
];

export function isThaiProvince(name: string | null | undefined): boolean {
  return !!name && THAI_PROVINCES.includes(name);
}

/** จับคู่จังหวัดที่พิมพ์ไว้เดิม: ตัด "จ." / "จังหวัด" / ช่องว่าง · กทม./กรุงเทพ = กรุงเทพมหานคร · จับคู่ไม่ได้ = null */
export function provinceFrom(input: string | null | undefined): string | null {
  const t = (input ?? '').replace(/^\s*(จังหวัด|จ\.)\s*/, '').replace(/\s+/g, '').trim();
  if (!t) return null;
  if (['กทม', 'กทม.', 'กรุงเทพ', 'กรุงเทพฯ'].includes(t)) return 'กรุงเทพมหานคร';
  return THAI_PROVINCES.includes(t) ? t : null;
}

/** สีรถ: [ชื่อที่เก็บ, สีของจุด] · "อื่น ๆ" = ไม่แสดงจุดสี */
export const VEHICLE_COLORS: ReadonlyArray<readonly [name: string, hex: string | null]> = [
  ['ดำ', '#2a2a2a'],
  ['ขาว', '#ffffff'],
  ['เทา', '#9a9a9a'],
  ['เงิน', '#c9ced6'],
  ['แดง', '#c8392b'],
  ['น้ำเงิน', '#2a4f8f'],
  ['ฟ้า', '#5aa3d8'],
  ['เขียว', '#2f8a57'],
  ['เหลือง', '#e8c53a'],
  ['ส้ม', '#e2793b'],
  ['ชมพู', '#e87ba4'],
  ['ม่วง', '#7a52b3'],
  ['น้ำตาล', '#7a5236'],
  ['ครีม', '#f3e9d2'],
  ['อื่น ๆ', null],
];

export function isVehicleColor(name: string | null | undefined): boolean {
  return !!name && VEHICLE_COLORS.some((c) => c[0] === name);
}

const COLOR_WORDS: Array<[RegExp, string]> = [
  [/^(ขาว|white)$/i, 'ขาว'],
  [/^(ดำ|black)$/i, 'ดำ'],
  [/^(เทา|grey|gray)$/i, 'เทา'],
  [/^(เงิน|silver)$/i, 'เงิน'],
  [/^(แดง|red)$/i, 'แดง'],
  [/^(น้ำเงิน|กรม|กรมท่า|navy|dark ?blue)$/i, 'น้ำเงิน'],
  [/^(ฟ้า|blue|light ?blue|sky ?blue)$/i, 'ฟ้า'],
  [/^(เขียว|green)$/i, 'เขียว'],
  [/^(เหลือง|yellow)$/i, 'เหลือง'],
  [/^(ส้ม|orange)$/i, 'ส้ม'],
  [/^(ชมพู|pink)$/i, 'ชมพู'],
  [/^(ม่วง|purple|violet)$/i, 'ม่วง'],
  [/^(น้ำตาล|brown)$/i, 'น้ำตาล'],
  [/^(ครีม|cream)$/i, 'ครีม'],
];

/** จับคู่สีที่พิมพ์ไว้เดิม (ไทย/อังกฤษ คำเดียว · ตัดคำว่า "สี") · จับคู่ไม่ได้ = null */
export function vehicleColorFrom(input: string | null | undefined): string | null {
  const t = (input ?? '').trim().replace(/^สี\s*/, '');
  if (!t) return null;
  if (isVehicleColor(t)) return t;
  return COLOR_WORDS.find(([re]) => re.test(t))?.[1] ?? null;
}

/** สีของจุดจากชื่อสีที่เก็บ · ไม่รู้จัก/อื่น ๆ = null */
export function vehicleColorHex(name: string | null | undefined): string | null {
  const c = vehicleColorFrom(name);
  return c ? (VEHICLE_COLORS.find((x) => x[0] === c)?.[1] ?? null) : null;
}

/**
 * เลขอ้างอิงการรับเงิน (ADR 0004 ขั้น 5): โอน/PromptPay = เลขอ้างอิงจากสลิป · บัตร = รหัสอนุมัติจากสลิปเครื่องรูด
 * พิมพ์เว้นวรรค/ขีด/จุดมาได้ ระบบตัดให้ · ตัวพิมพ์เล็กเป็นตัวใหญ่ · ตัวอังกฤษ/ตัวเลข 4–40 ตัว
 */
export function normalizePaymentRef(input: string): string {
  return input.toUpperCase().replace(/[\s\-./]/g, '');
}
export function isValidPaymentRef(ref: string): boolean {
  return /^[A-Z0-9]{4,40}$/.test(ref);
}
