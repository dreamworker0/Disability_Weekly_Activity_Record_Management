/**
 * 기관 (Organizations) 타입 정의
 */
import { z } from 'zod';
import { organizationSchema, orgStatusSchema } from '../schemas/organization';
import type { AdminMenuKey, EmployeeMenuPermission } from '../config/adminMenuRegistry';

export type OrgStatus = z.infer<typeof orgStatusSchema>;

export type Organization = z.infer<typeof organizationSchema> & {
    employeeMenuPermissions?: Partial<Record<AdminMenuKey, EmployeeMenuPermission>>;
};

/** createOrganization에 전달할 데이터 */
export type CreateOrgData = Omit<Organization, 'id' | 'status' | 'createdAt' | 'approvedAt' | 'rejectedAt' | 'deletedAt' | 'inviteCode'>;

