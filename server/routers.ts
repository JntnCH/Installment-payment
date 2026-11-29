import { COOKIE_NAME } from "@shared/const";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import {
  contractInputSchema,
  contractUpdateInputSchema,
  dialogflowServiceSchema,
  ledgerIdInputSchema,
  partyInputSchema,
  partyRoleSchema,
  partyUpdateInputSchema,
  schedulePaymentInputSchema,
  scheduleUpdateInputSchema,
  transactionInputSchema,
  transactionUpdateInputSchema,
  webhookSyncInputSchema,
} from "../shared/ledgerSchemas";
import {
  callDialogflowServiceEndpoint,
  createLedgerContract,
  createLedgerParty,
  createLedgerTransaction,
  deleteLedgerContract,
  deleteLedgerParty,
  deleteLedgerTransaction,
  exportAllData,
  getContractLedger,
  getDashboardStats,
  getPartyLedger,
  listLedgerParties,
  listLedgerPartiesWithContracts,
  markSchedulePaid,
  syncToGoogleSheetsWebhook,
  updateLedgerContract,
  updateLedgerParty,
  updateLedgerSchedule,
  updateLedgerTransaction,
  uploadLedgerReceipt,
} from "./ledger";
import {
  createSheetsTransaction,
  getSheetsBalance,
  listSheetsTransactions,
} from "./sheetsProxy";
import { getSessionCookieOptions } from "./_core/cookies";
import { listAuthIdentities } from "./db";
import { createMonthlyBill, deleteMonthlyBill, listMonthlyBillPayments, listMonthlyBills, recordMonthlyBillPayment, updateMonthlyBill, uploadMonthlyBillReceipt } from "./monthlyBills";
import { configureGoogleSpreadsheet, getGoogleSheetsStatus } from "./googleSheets";
import { systemRouter } from "./_core/systemRouter";
import { adminProcedure, protectedProcedure, publicProcedure, router } from "./_core/trpc";
import { incomeExpensesAdminConfigured, incomeExpensesAdminRequest } from "./incomeExpensesAdmin";
import { deleteFinancialAsset, getFinancialHealth, saveFinancialAsset } from "./wealth";

function isDemoId(id: unknown): boolean {
  return typeof id === "string" && id.startsWith("demo-");
}

function stripDemoExport(data: Awaited<ReturnType<typeof exportAllData>>) {
  return {
    ...data,
    parties: (data.parties || []).filter(p => !isDemoId((p as any).partyId || (p as any).id)),
    contracts: (data.contracts || []).filter(c => !isDemoId((c as any).contractId || (c as any).id)),
    schedules: (data.schedules || []).filter(s => !isDemoId((s as any).scheduleId || (s as any).id)),
    transactions: (data.transactions || []).filter(t => !isDemoId((t as any).transactionId || (t as any).id)),
  };
}

type DashboardStats = Awaited<ReturnType<typeof getDashboardStats>>;

function emptyStats(): DashboardStats {
  return {
    debtorCount: 0,
    creditorCount: 0,
    totalParties: 0,
    totalContracts: 0,
    activeContracts: 0,
    totalPrincipal: 0,
    totalScheduled: 0,
    totalCollected: 0,
    totalOutstanding: 0,
    debtorPrincipal: 0,
    debtorScheduled: 0,
    debtorCollected: 0,
    debtorOutstanding: 0,
    creditorPrincipal: 0,
    creditorScheduled: 0,
    creditorCollected: 0,
    creditorOutstanding: 0,
    totalInflow: 0,
    totalOutflow: 0,
    projectedInterest: 0,
    overdue: { count: 0, amount: 0 },
    today: { count: 0, amount: 0 },
    soon: { count: 0, amount: 0 },
    alerts: [],
    monthlyTimeline: [],
    recentTransactions: [],
  };
}

export const appRouter = router({
  systemSettings: router({
    configured: adminProcedure.query(() => ({ configured: incomeExpensesAdminConfigured() })),
    dialogflowStatus: adminProcedure.query(() =>
      incomeExpensesAdminRequest("GET", "/dialogflow/status"),
    ),
    categories: adminProcedure.query(() =>
      incomeExpensesAdminRequest("GET", "/"),
    ),
    saveCategory: adminProcedure
      .input(z.object({
        type: z.enum(["income", "expense"]),
        name: z.string().trim().min(1).max(120),
        synonyms: z.array(z.string().trim().min(1).max(120)).default([]),
      }))
      .mutation(({ input }) => incomeExpensesAdminRequest("POST", "/", input)),
    deleteCategory: adminProcedure
      .input(z.object({ type: z.enum(["income", "expense"]), name: z.string().min(1) }))
      .mutation(({ input }) => incomeExpensesAdminRequest("DELETE", `/${input.type}/${encodeURIComponent(input.name)}`)),
    intents: adminProcedure.query(() =>
      incomeExpensesAdminRequest("GET", "/dialogflow/intents"),
    ),
    intent: adminProcedure
      .input(z.object({ name: z.string().min(1) }))
      .query(({ input }) => incomeExpensesAdminRequest("GET", `/dialogflow/intents/${encodeURIComponent(input.name)}`)),
    createIntent: adminProcedure
      .input(z.object({
        displayName: z.string().trim().min(1).max(200),
        trainingPhrases: z.array(z.string().trim().min(1)).default([]),
        messages: z.array(z.string()).default([]),
        webhookEnabled: z.boolean().default(true),
      }))
      .mutation(({ input }) => incomeExpensesAdminRequest("POST", "/dialogflow/intents", input)),
    updateIntent: adminProcedure
      .input(z.object({
        name: z.string().min(1),
        updates: z.object({
          displayName: z.string().optional(),
          trainingPhrases: z.array(z.string()).optional(),
          messages: z.array(z.string()).optional(),
          webhookEnabled: z.boolean().optional(),
        }),
      }))
      .mutation(({ input }) => incomeExpensesAdminRequest("PATCH", `/dialogflow/intents/${encodeURIComponent(input.name)}`, input.updates)),
    deleteIntent: adminProcedure
      .input(z.object({ name: z.string().min(1) }))
      .mutation(({ input }) => incomeExpensesAdminRequest("DELETE", `/dialogflow/intents/${encodeURIComponent(input.name)}`)),
    entityTypes: adminProcedure.query(() =>
      incomeExpensesAdminRequest("GET", "/dialogflow/entity-types"),
    ),
    entityType: adminProcedure
      .input(z.object({ name: z.string().min(1) }))
      .query(({ input }) => incomeExpensesAdminRequest("GET", `/dialogflow/entity-types/${encodeURIComponent(input.name)}`)),
    createEntityType: adminProcedure
      .input(z.object({
        displayName: z.string().trim().min(1).max(200),
        entities: z.array(z.object({
          value: z.string().trim().min(1),
          synonyms: z.array(z.string().trim().min(1)).default([]),
        })).default([]),
      }))
      .mutation(({ input }) => incomeExpensesAdminRequest("POST", "/dialogflow/entity-types", input)),
    deleteEntityType: adminProcedure
      .input(z.object({ name: z.string().min(1) }))
      .mutation(({ input }) => incomeExpensesAdminRequest("DELETE", `/dialogflow/entity-types/${encodeURIComponent(input.name)}`)),
    updateEntityEntry: adminProcedure
      .input(z.object({
        entityType: z.string().min(1),
        oldValue: z.string().min(1),
        newValue: z.string().trim().min(1).optional(),
        synonyms: z.array(z.string().trim().min(1)).default([]),
      }))
      .mutation(({ input }) => incomeExpensesAdminRequest("PATCH", `/dialogflow/entity-types/${encodeURIComponent(input.entityType)}/entries/${encodeURIComponent(input.oldValue)}`, { newValue: input.newValue, synonyms: input.synonyms })),
    saveEntityEntry: adminProcedure
      .input(z.object({
        entityType: z.string().min(1),
        value: z.string().trim().min(1).max(200),
        synonyms: z.array(z.string().trim().min(1).max(200)).default([]),
      }))
      .mutation(({ input }) => incomeExpensesAdminRequest("POST", `/dialogflow/entity-types/${encodeURIComponent(input.entityType)}/entries`, { value: input.value, synonyms: input.synonyms })),
    deleteEntityEntry: adminProcedure
      .input(z.object({ entityType: z.string().min(1), value: z.string().min(1) }))
      .mutation(({ input }) => incomeExpensesAdminRequest("DELETE", `/dialogflow/entity-types/${encodeURIComponent(input.entityType)}/entries/${encodeURIComponent(input.value)}`)),
  }),
  system: systemRouter,
  auth: router({
    me: publicProcedure.query(opts => opts.ctx.user),
    identities: protectedProcedure.query(({ ctx }) => listAuthIdentities(ctx.user.id)),
    logout: publicProcedure.mutation(({ ctx }) => {
      const cookieOptions = getSessionCookieOptions(ctx.req);
      ctx.res.clearCookie(COOKIE_NAME, { ...cookieOptions, maxAge: -1 });
      return { success: true } as const;
    }),
  }),
  sheets: router({
    configured: protectedProcedure.query(({ ctx }) => getGoogleSheetsStatus(ctx.user.id)),
    getBalance: protectedProcedure.query(async ({ ctx }) => {
      try {
        return await getSheetsBalance(ctx.user.id);
      } catch (err) {
        throw new TRPCError({
          code: "BAD_GATEWAY",
          message: err instanceof Error ? err.message : "อ่านยอดจาก Google Sheets ไม่สำเร็จ",
        });
      }
    }),
    listTransactions: protectedProcedure
      .input(z.object({ limit: z.number().min(1).max(5000).optional() }).optional())
      .query(async ({ ctx, input }) => {
        try {
          return await listSheetsTransactions(ctx.user.id, input?.limit ?? 100);
        } catch (err) {
          throw new TRPCError({
            code: "BAD_GATEWAY",
            message: err instanceof Error ? err.message : "อ่านรายการจาก Google Sheets ไม่สำเร็จ",
          });
        }
      }),
    createTransaction: protectedProcedure
      .input(
        z.object({
          transactionId: z.string().trim().min(1).max(128).optional(),
          type: z.string().optional(),
          item: z.string().optional(),
          amount: z.number().positive(),
          category: z.string().optional(),
          account: z.string().optional(),
          recorderName: z.string().optional(),
          channel: z.string().optional(),
          note: z.string().optional(),
          date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
          fileName: z.string().max(180).optional(),
          mimeType: z.enum(["image/jpeg", "image/png", "image/webp", "application/pdf"]).optional(),
          base64: z.string().max(11_184_812).optional(),
        }),
      )
      .mutation(async ({ ctx, input }) => {
        try {
          return await createSheetsTransaction(ctx.user.id, input);
        } catch (err) {
          throw new TRPCError({
            code: "BAD_GATEWAY",
            message: err instanceof Error ? err.message : "บันทึกลง Google Sheets ไม่สำเร็จ",
          });
        }
      }),
  }),
  monthlyBills: router({
    googleStatus: protectedProcedure.query(({ ctx }) => getGoogleSheetsStatus(ctx.user.id)),
    configureGoogleSpreadsheet: protectedProcedure
      .input(z.object({ spreadsheetId: z.string().trim().min(10).max(255) }))
      .mutation(({ ctx, input }) => configureGoogleSpreadsheet(ctx.user.id, input.spreadsheetId)),
    list: protectedProcedure.query(({ ctx }) => listMonthlyBills(ctx.user.id)),
    paymentHistory: protectedProcedure.query(({ ctx }) => listMonthlyBillPayments(ctx.user.id)),
    create: protectedProcedure.input(z.object({ billName: z.string().trim().min(1).max(160), amount: z.number().positive(), dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), status: z.enum(["pending", "paid"]).optional(), note: z.string().max(2000).optional() })).mutation(({ ctx, input }) => createMonthlyBill(ctx.user.id, input)),
    update: protectedProcedure.input(z.object({ id: z.string().min(1), billName: z.string().trim().min(1).max(160), amount: z.number().positive(), dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), status: z.enum(["pending", "paid"]).optional(), note: z.string().max(2000).optional() })).mutation(({ ctx, input }) => updateMonthlyBill(ctx.user.id, input.id, input)),
    uploadReceipt: protectedProcedure.input(z.object({
      billId: z.string().min(1), paidDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), fileName: z.string().min(1).max(180),
      mimeType: z.enum(["image/jpeg", "image/png", "image/webp", "application/pdf"]),
      base64: z.string().min(1).max(11_184_812),
    })).mutation(({ ctx, input }) => uploadMonthlyBillReceipt(ctx.user.id, input.billId, input.paidDate, input.fileName, input.mimeType, input.base64)),
    recordPayment: protectedProcedure.input(z.object({
      id: z.string().min(1), paymentId: z.string().uuid(), paidAmount: z.number().positive(), paidAt: z.string().datetime(), account: z.string().trim().min(1).max(160), receiptKey: z.string().max(512).optional(),
    })).mutation(({ ctx, input }) => recordMonthlyBillPayment(ctx.user.id, input)),
    delete: protectedProcedure.input(z.object({ id: z.string().min(1) })).mutation(({ ctx, input }) => deleteMonthlyBill(ctx.user.id, input.id)),
  }),
  wealth: router({
    getHealth: protectedProcedure.query(({ ctx }) => getFinancialHealth(ctx.user.id)),
    saveAsset: protectedProcedure.input(z.object({
      id: z.string().min(1).max(64).optional(),
      category: z.enum(["cash", "bank", "vehicle", "property", "gold", "investment", "other"]),
      name: z.string().trim().min(1).max(160),
      amount: z.number().positive().max(9999999999999),
      note: z.string().max(1000).optional(),
    })).mutation(({ ctx, input }) => saveFinancialAsset(ctx.user.id, input)),
    deleteAsset: protectedProcedure.input(z.object({ id: z.string().min(1).max(64) }))
      .mutation(({ ctx, input }) => deleteFinancialAsset(ctx.user.id, input.id)),
  }),
  ledger: router({
    getStats: protectedProcedure.query(async ({ ctx }) => {
      const stats = await getDashboardStats(ctx.user.id);
      const alerts = (stats.alerts || []).filter(a => !isDemoId((a as any).partyId) && !isDemoId((a as any).contractId) && !isDemoId((a as any).scheduleId));
      // If only demo data existed, return empty operational stats
      if ((stats.totalParties || 0) > 0 && alerts.length === 0 && (stats.totalContracts || 0) > 0) {
        const parties = await listLedgerParties(ctx.user.id);
        const realParties = (parties || []).filter(p => !isDemoId((p as any).partyId || (p as any).id));
        if (realParties.length === 0) return { ...emptyStats(), source: "real-only" };
      }
      return { ...stats, alerts };
    }),
    exportData: protectedProcedure.query(async ({ ctx }) => {
      const data = await exportAllData(ctx.user.id);
      return stripDemoExport(data);
    }),
    // Arbitrary user-supplied webhook URLs can exfiltrate private ledger data.
    // Keep the route typed for the current UI, but block it until per-user OAuth
    // and explicit spreadsheet ownership are implemented.
    syncGoogleSheets: protectedProcedure
      .input(webhookSyncInputSchema)
      .mutation(() => {
        throw new TRPCError({
          code: "FORBIDDEN",
          message: "ปิดการซิงค์ผ่าน Webhook ชั่วคราว เพื่อป้องกันข้อมูลบัญชีรั่วไหล",
        });
      }),
    callDialogflowService: publicProcedure
      .input(dialogflowServiceSchema)
      .mutation(async ({ input }) => callDialogflowServiceEndpoint(input)),
    listProductInstallmentParties: protectedProcedure.query(async ({ ctx }) => {
      const entries = await listLedgerPartiesWithContracts(ctx.user.id, "creditor");
      return entries
        .filter(({ party, contractTitles }) => !isDemoId(party.partyId) && contractTitles.some(title => title.trim().startsWith("ผ่อน ")))
        .map(({ party, contractTitles }) => ({
          ...party,
          productContractCount: contractTitles.filter(title => title.trim().startsWith("ผ่อน ")).length,
        }));
    }),
    listDebtContractParties: protectedProcedure
      .input(partyRoleSchema.optional())
      .query(async ({ ctx, input }) => {
        const entries = await listLedgerPartiesWithContracts(ctx.user.id, input);
        return entries
          .filter(({ party, contractTitles }) =>
            !isDemoId(party.partyId) &&
            (contractTitles.length === 0 || contractTitles.some(title => !title.trim().startsWith("ผ่อน ")))
          )
          .map(({ party }) => party);
      }),
    listParties: protectedProcedure
      .input(partyRoleSchema.optional())
      .query(async ({ ctx, input }) => {
        const parties = await listLedgerParties(ctx.user.id, input);
        return (parties || []).filter(p => !isDemoId((p as any).partyId || (p as any).id));
      }),
    getParty: protectedProcedure.input(ledgerIdInputSchema).query(async ({ ctx, input }) => {
      if (isDemoId(input.id)) throw new TRPCError({ code: "NOT_FOUND", message: "ไม่พบบัญชีคู่สัญญา" });
      const result = await getPartyLedger(ctx.user.id, input.id);
      if (!result) throw new TRPCError({ code: "NOT_FOUND", message: "ไม่พบบัญชีคู่สัญญา" });
      return result;
    }),
    getContract: protectedProcedure.input(ledgerIdInputSchema).query(async ({ ctx, input }) => {
      if (isDemoId(input.id)) throw new TRPCError({ code: "NOT_FOUND", message: "ไม่พบสัญญา" });
      const result = await getContractLedger(ctx.user.id, input.id);
      if (!result) throw new TRPCError({ code: "NOT_FOUND", message: "ไม่พบสัญญา" });
      return result;
    }),
    createParty: protectedProcedure
      .input(partyInputSchema)
      .mutation(({ ctx, input }) => createLedgerParty(ctx.user.id, input)),
    createContract: protectedProcedure
      .input(contractInputSchema)
      .mutation(({ ctx, input }) => createLedgerContract(ctx.user.id, input)),
    createTransaction: protectedProcedure
      .input(transactionInputSchema)
      .mutation(({ ctx, input }) =>
        createLedgerTransaction(ctx.user.id, input),
      ),
    uploadReceipt: protectedProcedure
      .input(z.object({
        scheduleId: z.string().min(1).max(64),
        paidDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        fileName: z.string().min(1).max(180),
        mimeType: z.enum(["image/jpeg", "image/png", "image/webp", "application/pdf"]),
        base64: z.string().min(1).max(11_184_812),
      }))
      .mutation(({ ctx, input }) => uploadLedgerReceipt(
        ctx.user.id, input.scheduleId, input.paidDate, input.fileName, input.mimeType, input.base64,
      )),
    markSchedulePaid: protectedProcedure
      .input(schedulePaymentInputSchema)
      .mutation(({ ctx, input }) => markSchedulePaid(ctx.user.id, input)),
    updateParty: protectedProcedure
      .input(partyUpdateInputSchema)
      .mutation(({ ctx, input }) => updateLedgerParty(ctx.user.id, input)),
    updateContract: protectedProcedure
      .input(contractUpdateInputSchema)
      .mutation(({ ctx, input }) => updateLedgerContract(ctx.user.id, input)),
    updateSchedule: protectedProcedure
      .input(scheduleUpdateInputSchema)
      .mutation(({ ctx, input }) => updateLedgerSchedule(ctx.user.id, input)),
    updateTransaction: protectedProcedure
      .input(transactionUpdateInputSchema)
      .mutation(({ ctx, input }) => updateLedgerTransaction(ctx.user.id, input)),
    deleteParty: protectedProcedure
      .input(ledgerIdInputSchema)
      .mutation(({ ctx, input }) => deleteLedgerParty(ctx.user.id, input.id)),
    deleteContract: protectedProcedure
      .input(ledgerIdInputSchema)
      .mutation(({ ctx, input }) => deleteLedgerContract(ctx.user.id, input.id)),
    deleteTransaction: protectedProcedure
      .input(ledgerIdInputSchema)
      .mutation(({ ctx, input }) => deleteLedgerTransaction(ctx.user.id, input.id)),
  }),
});

export type AppRouter = typeof appRouter;
