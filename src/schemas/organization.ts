import { z } from 'zod';
import { timestampSchema } from './common';

export const orgStatusSchema = z.enum(['pending', 'approved', 'rejected', 'deleted', 'withdrawn']);

export const dailyPlanTemplateItemSchema = z.object({
    id: z.string().catch(''),
    name: z.string().catch(''),
    startTime: z.string().catch(''),
    endTime: z.string().catch(''),
});

export const organizationSchema = z.object({
    id: z.string().catch(''),
    name: z.string().catch(''),
    address: z.string().optional().catch(undefined),
    phone: z.string().optional().catch(undefined),
    representativeName: z.string().optional().catch(undefined),
    adminEmail: z.string().optional().catch(undefined),
    applicantUid: z.string().catch(''),
    applicantEmail: z.string().optional().catch(undefined),
    applicantName: z.string().optional().catch(undefined),
    applicantPhone: z.string().optional().catch(undefined),
    message: z.string().optional().catch(undefined),
    approvalLine: z.array(z.object({ title: z.string().catch('') })).optional().catch(undefined),
    hideApprovalLine: z.boolean().optional().catch(undefined),
    status: orgStatusSchema.catch('pending'),
    inviteCode: z.string().optional().catch(undefined),
    uniqueNumber: z.string().optional().catch(undefined),
    uniqueNumberImageUrl: z.string().optional().catch(undefined),
    aiVerified: z.boolean().optional().catch(undefined),
    aiVerifyDetail: z.object({
        documentType: z.string().optional().catch(undefined),
        uniqueNumber: z.string().optional().catch(undefined),
        extractedName: z.string().optional().catch(undefined),
        nameMatch: z.boolean().optional().catch(undefined),
        address: z.string().optional().catch(undefined),
        rejected: z.boolean().optional().catch(undefined),
        reason: z.string().optional().catch(undefined),
    }).optional().catch(undefined),
    createdAt: timestampSchema.optional().catch(undefined),
    approvedAt: timestampSchema.optional().catch(undefined),
    rejectedAt: timestampSchema.optional().catch(undefined),
    deletedAt: timestampSchema.nullable().optional().catch(null),
    withdrawnAt: timestampSchema.nullable().optional().catch(null),
    withdrawalReason: z.string().optional().catch(undefined),
    withdrawalReasonDetail: z.string().optional().catch(undefined),
    withdrawnBy: z.string().optional().catch(undefined),
    firstEmployeeRegisteredAt: timestampSchema.optional().catch(undefined),
    timeToFirstEmployeeDays: z.number().optional().catch(undefined),
    beneficiaryGroups: z.array(z.string()).optional().catch(undefined),
    groupHistory: z.array(z.object({
        yearMonth: z.string().catch(''),
        groups: z.array(z.string()).catch([]),
    })).optional().catch(undefined),
    departments: z.array(z.string()).optional().catch(undefined),
    excludeWeekends: z.boolean().optional().catch(undefined),
    excludeHolidays: z.boolean().optional().catch(undefined),
    dailyPlanTemplate: z.array(dailyPlanTemplateItemSchema).optional().catch(undefined),
    cityHoursDefault: z.coerce.number().optional().catch(undefined),
    employeeMenuPermissions: z.record(z.string(), z.enum(['read', 'write'])).optional().catch(undefined),
});

export type OrganizationSchemaType = z.infer<typeof organizationSchema>;
