import { type ArgumentsHost, Catch, HttpException, Logger } from '@nestjs/common';
import { BaseExceptionFilter } from '@nestjs/core';
import type { Response } from 'express';

/**
 * error ที่ไม่ได้ตั้งใจ (500) ห้ามพาข้อมูลลูกค้าลง log
 * Drizzle ห่อ error ของ Postgres เป็น "Failed query: <sql>\nparams: <ค่าทุกตัว>" → ตัวจัดการเดิมของ Nest log ทั้งข้อความ
 * (ข้อความแชตลูกค้า · reply token · เลขพาสปอร์ต · เบอร์) จึง log แค่ชนิด error + รหัส Postgres + บรรทัดโค้ด
 * error ที่ตั้งใจ (HttpException / AppError) ทำงานเหมือนเดิม
 */
@Catch()
export class SafeErrorFilter extends BaseExceptionFilter {
  private readonly log = new Logger('Unhandled');

  override catch(exception: unknown, host: ArgumentsHost) {
    // error 4xx จาก middleware (http-errors เช่น body ใหญ่เกิน 413 · JSON เสีย 400) ข้อความปลอดภัย ให้ Nest ตอบตามเดิม
    if (exception instanceof HttpException || isClientHttpError(exception) || host.getType() !== 'http') return super.catch(exception, host);
    this.log.error(describeError(exception));
    const res = host.switchToHttp().getResponse<Response>();
    if (!res.headersSent) res.status(500).json({ statusCode: 500, message: 'Internal server error' });
  }
}

function isClientHttpError(e: unknown): boolean {
  const s = (e as { statusCode?: unknown; status?: unknown } | null)?.statusCode ?? (e as { status?: unknown } | null)?.status;
  return typeof s === 'number' && s >= 400 && s < 500;
}

/** ชนิด + รหัส Postgres + constraint + stack (ไม่มีข้อความ error ซึ่งอาจมี params) */
export function describeError(e: unknown): string {
  const err = e as { name?: string; code?: string; constraint?: string; stack?: string; cause?: { code?: string; constraint?: string; name?: string } };
  const name = err?.name ?? typeof e;
  const code = err?.cause?.code ?? err?.code;
  const constraint = err?.cause?.constraint ?? err?.constraint;
  const frames = (err?.stack ?? '')
    .split('\n')
    .filter((l) => l.trimStart().startsWith('at '))
    .slice(0, 8)
    .join('\n');
  return `${name}${code ? ` pg=${code}` : ''}${constraint ? ` constraint=${constraint}` : ''}${frames ? `\n${frames}` : ''}`;
}
