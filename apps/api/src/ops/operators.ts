import { OPERATOR_ROLES, operators, type Db, type OperatorRole } from '@rental/db';
import { z } from 'zod';
import { hashPassword } from '../auth/crypto.js';
import { passwordProblems, passwordSchema } from '../auth/password-policy.js';

export const usernameSchema = z
  .string()
  .trim()
  .regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]{2,31}$/, 'username_format');
export const displayNameSchema = z.string().trim().min(1).max(60);
export const rolesSchema = z
  .array(z.enum(OPERATOR_ROLES))
  .min(1)
  .max(OPERATOR_ROLES.length)
  .transform((r) => OPERATOR_ROLES.filter((x) => r.includes(x)));

export interface NewOperator {
  username: string;
  displayName: string;
  password: string;
  roles: OperatorRole[];
  createdBy?: string | null;
}

/**
 * สร้างบัญชีทีมงาน · ใช้โดยสคริปต์สร้างผู้ดูแลคนแรก (ไม่มีหน้าสมัครทีมงาน) และเทสต์
 * บัญชีใหม่ยังไม่มี 2 ชั้น → เข้าระบบครั้งแรกต้องตั้งก่อนใช้งาน
 */
export async function createOperator(db: Db, input: NewOperator): Promise<string> {
  const username = usernameSchema.parse(input.username);
  const displayName = displayNameSchema.parse(input.displayName);
  const roles = rolesSchema.parse(input.roles);
  passwordSchema().parse(input.password);
  const problems = passwordProblems(input.password, [username, displayName]);
  if (problems.length) throw new Error(problems[0]);
  const [row] = await db
    .insert(operators)
    .values({ username, displayName, roles, passwordHash: await hashPassword(input.password), createdBy: input.createdBy ?? null })
    .returning({ id: operators.id });
  return row!.id;
}
