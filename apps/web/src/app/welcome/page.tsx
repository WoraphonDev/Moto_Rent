'use client';

import Link from 'next/link';
import { useSupportContact } from '@/components/legal-doc';
import styles from './welcome.module.css';

const FEATURES = [
  ['ปล่อยรถพร้อมรูป', 'สแกน QR ที่รถ ถ่ายรูปให้ครบทุกมุมก่อนปล่อย รูปไม่ครบปล่อยไม่ได้ เน็ตหลุดก็บันทึกต่อได้'],
  ['มัดจำและพาสปอร์ต', 'รู้ว่าพาสปอร์ตของใครอยู่ช่องไหน คืนให้ถูกคน มัดจำเงินสดคืนเต็มจำนวนทุกครั้ง'],
  ['ปิดยอดเงินสดรายกะ', 'ระบบคำนวณเงินที่ควรมีให้ ยอดไม่ตรงต้องเขียนเหตุผล ส่งแล้วแก้ไม่ได้'],
  ['นับรถ + หน้าจอเจ้าของ', 'นับรถเช้า–เย็นด้วยการสแกน รถที่ไม่เจอและไม่มีสัญญาขึ้นเตือนทันที ทุกตัวเลขกดดูที่มาได้'],
] as const;

const STEPS = [
  ['สมัครร้าน', 'ใช้เวลาประมาณ 2 นาที เครื่องแรกใช้ได้ทันที'],
  ['ใส่ประเภทรถและราคา', 'แล้วเพิ่มรถทีละคัน'],
  ['พิมพ์สติกเกอร์ QR', 'ติดที่รถทุกคัน'],
  ['เปิดยืนยันตัวตน 2 ชั้น แล้วเชิญพนักงาน', 'ใช้แอปฟรีบนมือถือ · อนุมัติเครื่องของแต่ละคนเอง'],
] as const;

const FAQ = [
  ['ร้านยังยึดพาสปอร์ตได้เหมือนเดิมไหม', 'ได้ ระบบรองรับมัดจำแบบพาสปอร์ต เงินสด หรือไม่มัดจำ และบันทึกว่าพาสปอร์ตอยู่ช่องไหน'],
  ['เน็ตหลุดระหว่างปล่อยรถทำอย่างไร', 'รูปและการปล่อยรถเก็บไว้ในเครื่องก่อน ขึ้นป้าย “รอส่ง” จนกว่าระบบยืนยัน เมื่อเน็ตกลับมาจะส่งเอง'],
  ['ใครเห็นข้อมูลลูกค้าของร้าน', 'เฉพาะคนในร้านตามสิทธิ์ที่เจ้าของกำหนด ทีมผู้ให้บริการไม่เห็นข้อมูลลูกค้าหรือพาสปอร์ต'],
] as const;

/** PUB-01 · Landing (mock V1PUB01Web/Mobile) · แสดงที่ `/` เมื่อยังไม่เข้าระบบ (proxy.ts) · ราคาอยู่ที่หน้านี้ ไม่อยู่หน้าสมัคร */
export default function WelcomePage() {
  const contact = useSupportContact();
  return (
    <main className={styles.page}>
      <div className={styles.inner}>
        <header className={styles.top}>
          <span className={styles.brand}>
            <span className="sun" aria-hidden="true" /> ระบบหลังร้านเช่ารถ
          </span>
          <nav className={styles.topNav} aria-label="เมนู">
            <a href="#price" className={styles.hideMobile}>
              ราคา
            </a>
            <a href="#start" className={styles.hideMobile}>
              เริ่มใช้งาน
            </a>
            <a href="#faq" className={styles.hideMobile}>
              คำถาม
            </a>
            <Link href="/login">เข้าสู่ระบบ</Link>
            <Link href="/signup" className={`btn btn-primary btn-sm ${styles.hideMobile}`}>
              สมัครร้านใหม่
            </Link>
          </nav>
        </header>

        <section className={styles.hero}>
          <div>
            <p className={styles.kicker}>สำหรับร้านเช่ารถที่มีพนักงาน</p>
            <h1 className={styles.h1}>รู้ทุกคัน ทุกบาท ทุกพาสปอร์ต แม้คุณไม่อยู่ร้าน</h1>
            <p className={styles.lead}>พนักงานปล่อยรถด้วยมือถือภายในไม่กี่นาที พร้อมรูปสภาพรถและมัดจำ เจ้าของเห็นรถที่ออก เงินสดที่ควรมี และพาสปอร์ตในลิ้นชักได้ทันทีจากที่ไหนก็ได้</p>
            <div className={styles.ctas}>
              <Link href="/signup" className="btn btn-primary">
                สมัครร้านใหม่
              </Link>
              <a href="#price" className="btn">
                ดูราคา
              </a>
            </div>
            <p className={styles.small}>ใช้บนมือถือ แท็บเล็ต และคอมที่เคาน์เตอร์ · ไม่ต้องติดตั้งแอป</p>
          </div>
          <div className={`card ${styles.sample}`} aria-label="ตัวอย่างหน้าจอเจ้าของร้าน (ข้อมูลตัวอย่าง)">
            <span className={styles.sampleLabel}>ตัวอย่างหน้าจอเจ้าของร้าน · ข้อมูลตัวอย่าง</span>
            <div className={styles.tile}>
              <div className={styles.tileLabel}>ตอนนี้</div>
              <div className={styles.tileValue}>9 คัน</div>
              <div className={styles.tileLabel}>อยู่กับลูกค้า · พาสปอร์ตในลิ้นชัก 6 เล่ม</div>
            </div>
            <div className={styles.tile}>
              <div className={styles.tileLabel}>เงินสดที่ควรมี · กะของนิด</div>
              <div className={styles.tileValue}>4,750</div>
            </div>
            <div className={styles.tile}>
              <div className={styles.tileLabel}>ยอดไม่ตรง</div>
              <div className={`${styles.tileValue} ${styles.tileWarn}`}>−100</div>
              <div className={styles.tileLabel}>มีเหตุผลแนบ</div>
            </div>
          </div>
        </section>

        <section className={styles.section} aria-labelledby="w-features">
          <h2 id="w-features">สิ่งที่ระบบช่วยร้าน</h2>
          <p className={styles.sub}>ทุกเรื่องที่เจ้าของเสียเงินเมื่อไม่อยู่ร้าน</p>
          <div className={styles.grid4}>
            {FEATURES.map(([t, d], i) => (
              <div key={t} className={`card ${styles.feature}`}>
                <span className={styles.num}>{i + 1}</span>
                <h3>{t}</h3>
                <p>{d}</p>
              </div>
            ))}
          </div>
        </section>

        <section id="price" className={styles.section} aria-labelledby="w-price">
          <h2 id="w-price">ค่าบริการ</h2>
          <div className={`card ${styles.price}`}>
            <div>
              <div className={styles.priceBig}>6 บาท</div>
              <div className={styles.priceUnit}>ต่อรถ 1 คันที่ปล่อยออกจริง</div>
            </div>
            <ul className={styles.list}>
              <li>ไม่มีค่ารายเดือน ไม่มีค่าแรกเข้า</li>
              <li>ต่อเวลาไม่คิดเพิ่ม</li>
              <li>ยกเลิกก่อนรถออก หรือภายใน 15 นาทีหลังปล่อย ไม่คิด</li>
              <li>เดือนไหนไม่มีการเช่า ไม่มีบิล</li>
              <li>สิ้นเดือนรวมเป็นบิลเดียว จ่ายด้วย PromptPay</li>
            </ul>
          </div>
          <p className={styles.small}>ตัวอย่าง: เดือนที่ปล่อยรถ 142 คัน = 852 บาท (ข้อมูลตัวอย่าง)</p>
        </section>

        <section id="start" className={styles.section} aria-labelledby="w-start">
          <h2 id="w-start">เริ่มใช้งานใน 1 วัน</h2>
          <ol className={styles.steps}>
            {STEPS.map(([t, d], i) => (
              <li key={t} className="card">
                <span className={styles.num}>{i + 1}</span>
                <b>{t}</b>
                <span className={styles.priceUnit}>{d}</span>
              </li>
            ))}
          </ol>
        </section>

        <section id="faq" className={`${styles.section} ${styles.faq}`} aria-labelledby="w-faq">
          <h2 id="w-faq">คำถามที่พบบ่อย</h2>
          {FAQ.map(([q, a]) => (
            <details key={q} className="card">
              <summary>{q}</summary>
              <p>{a}</p>
            </details>
          ))}
        </section>

        <section className={`${styles.section} ${styles.final}`}>
          <h2>พร้อมลองกับร้านของคุณ</h2>
          <div className={styles.ctas} style={{ justifyContent: 'center', marginTop: 12 }}>
            <Link href="/signup" className="btn btn-primary">
              สมัครร้านใหม่
            </Link>
          </div>
          <p className={styles.small}>
            มีบัญชีแล้ว? <Link href="/login">เข้าสู่ระบบ</Link>
          </p>
        </section>

        <footer className={styles.foot}>
          <span>© 2569 ระบบหลังร้านเช่ารถ</span>
          <span>
            <Link href="/terms">ข้อกำหนดการใช้งาน</Link> · <Link href="/privacy">ความเป็นส่วนตัว</Link>
          </span>
          <span>
            ติดต่อ: LINE {contact?.line ?? '(ยังไม่ได้ตั้ง)'} · {contact?.hours ?? '08:30–20:00'} น.
          </span>
        </footer>
      </div>
    </main>
  );
}
