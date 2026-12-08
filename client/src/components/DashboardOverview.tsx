import React, { useMemo, useState } from "react";
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import {
  TrendingUp,
  Plus,
  FileSpreadsheet,
  AlertCircle,
  Clock,
  CheckCircle2,
  Calendar,
  ChevronRight,
  ArrowDownRight,
  ArrowUpRight,
  Sparkles,
  Bot,
  Layers,
} from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import {
  PageHeader,
  StatCard,
  Money,
  Button,
  StatusChip,
  StatusDot,
  DebtRow,
  PaySheet,
  EmptyState,
} from "./design-system";

interface DashboardOverviewProps {
  onNavigate: (tab: string) => void;
  onOpenContract?: (partyId: string, contractId: string) => void;
}

function formatOverdueDuration(dueDate: string, totalDays: number): string {
  const [year, month, day] = dueDate.split("-").map(Number);
  const today = new Date();
  const todayDate = new Date(today.getFullYear(), today.getMonth(), today.getDate());

  const anniversary = (monthOffset: number) => {
    const absoluteMonth = month - 1 + monthOffset;
    const targetYear = year + Math.floor(absoluteMonth / 12);
    const targetMonth = ((absoluteMonth % 12) + 12) % 12;
    const lastDay = new Date(targetYear, targetMonth + 1, 0).getDate();
    return new Date(targetYear, targetMonth, Math.min(day, lastDay));
  };

  let months = (todayDate.getFullYear() - year) * 12 + todayDate.getMonth() + 1 - month;
  let anchorDate = anniversary(months);
  if (anchorDate > todayDate) {
    months -= 1;
    anchorDate = anniversary(months);
  }

  if (months <= 0) return `เกิน ${totalDays} วัน`;
  const remainingDays = Math.max(0, Math.round((todayDate.getTime() - anchorDate.getTime()) / 86_400_000));
  return remainingDays > 0
    ? `เกิน ${months} เดือน ${remainingDays} วัน (${totalDays} วัน)`
    : `เกิน ${months} เดือน (${totalDays} วัน)`;
}

function monthKeyOf(value: unknown): string {
  if (!value) return "";
  const raw = String(value).trim();
  const isoMatch = raw.match(/^(\d{4})-(\d{1,2})/);
  if (isoMatch) return isoMatch[1] + "-" + isoMatch[2].padStart(2, "0");
  const date = new Date(raw);
  return Number.isNaN(date.getTime())
    ? ""
    : new Intl.DateTimeFormat("en-CA", {
        timeZone: "Asia/Bangkok",
        year: "numeric",
        month: "2-digit",
      }).format(date);
}

export default function DashboardOverview({
  onNavigate,
  onOpenContract,
}: DashboardOverviewProps) {
  const statsQuery = trpc.ledger.getStats.useQuery();
  const sheetsTransactionsQuery = trpc.sheets.listTransactions.useQuery({ limit: 5000 }, { retry: 1 });
  const sheetsBalanceQuery = trpc.sheets.getBalance.useQuery(undefined, { retry: 1, refetchOnWindowFocus: true });
  const markPaidMutation = trpc.ledger.markSchedulePaid.useMutation();
  const uploadReceiptMutation = trpc.ledger.uploadReceipt.useMutation();
  const utils = trpc.useUtils();

  const now = new Date();
  const [selectedMonth, setSelectedMonth] = useState(String(now.getMonth() + 1).padStart(2, "0"));
  const [selectedYear, setSelectedYear] = useState(String(now.getFullYear()));
  const [cashflowView, setCashflowView] = useState<"monthly" | "yearly">("monthly");

  const [activePayItem, setActivePayItem] = useState<{
    scheduleId: string;
    title: string;
    subtitle: string;
    amount: number;
  } | null>(null);

  const stats = statsQuery.data;

  const transactionTotals = useMemo(() => {
    let inflow = 0;
    let outflow = 0;
    let netAfterSelectedMonth = 0;
    const selectedMonthKey = `${selectedYear}-${selectedMonth}`;
    const todayMonthKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
    const todayKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;

    for (const tx of sheetsTransactionsQuery.data?.data ?? []) {
      const type = String(tx.type || "").trim().toLowerCase();
      const amount = Number(tx.amount || 0);
      if (!Number.isFinite(amount)) continue;
      const month = monthKeyOf(tx.date);
      if (!/^\d{4}-\d{2}$/.test(month)) continue;

      const isIncome = type === "income" || type === "payment" || type.includes("รายรับ") || type.includes("รับ");
      const isExpense = type === "expense" || type.includes("รายจ่าย") || type.includes("จ่าย");
      if (!isIncome && !isExpense) continue;

      if (month === selectedMonthKey) {
        if (isIncome) inflow += amount;
        if (isExpense) outflow += amount;
      }

      const rawDate = String(tx.date || "").slice(0, 10);
      if (month > selectedMonthKey && month <= todayMonthKey && rawDate <= todayKey) {
        netAfterSelectedMonth += isIncome ? amount : -amount;
      }
    }

    const currentBalance = sheetsBalanceQuery.data?.balance;
    const isPastMonth = selectedMonthKey < todayMonthKey;
    return {
      inflow,
      outflow,
      currentBalance,
      closingBalance: typeof currentBalance === "number"
        ? (isPastMonth ? currentBalance - netAfterSelectedMonth : currentBalance)
        : null,
      isPastMonth,
    };
  }, [sheetsTransactionsQuery.data?.data, sheetsBalanceQuery.data?.balance, selectedMonth, selectedYear]);

  const yearlyCashflow = useMemo(() => {
    const monthNames = Array.from({ length: 12 }, (_, index) =>
      new Date(Number(selectedYear), index, 1).toLocaleDateString("th-TH", { month: "short" })
    );
    const months = monthNames.map((month, index) => ({
      month,
      monthKey: `${selectedYear}-${String(index + 1).padStart(2, "0")}`,
      income: 0,
      expense: 0,
      balance: null as number | null,
      balanceChart: null as number | null,
    }));
    const netByMonth = new Map<string, number>();

    for (const tx of sheetsTransactionsQuery.data?.data ?? []) {
      const monthKey = monthKeyOf(tx.date);
      if (!/^\d{4}-\d{2}$/.test(monthKey)) continue;
      const type = String(tx.type || "").trim().toLowerCase();
      const amount = Number(tx.amount || 0);
      if (!Number.isFinite(amount)) continue;
      const isIncome = type === "income" || type === "payment" || type.includes("รายรับ") || type.includes("รับ");
      const isExpense = type === "expense" || type.includes("รายจ่าย") || type.includes("จ่าย");
      if (!isIncome && !isExpense) continue;

      const net = isIncome ? amount : -amount;
      netByMonth.set(monthKey, (netByMonth.get(monthKey) ?? 0) + net);
      if (monthKey.startsWith(`${selectedYear}-`)) {
        const monthIndex = Number(monthKey.slice(5, 7)) - 1;
        if (monthIndex >= 0 && monthIndex < 12) {
          if (isIncome) months[monthIndex].income += amount;
          if (isExpense) months[monthIndex].expense += amount;
        }
      }
    }

    const currentMonthKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
    const currentBalance = sheetsBalanceQuery.data?.balance;
    for (const month of months) {
      if (month.monthKey > currentMonthKey || typeof currentBalance !== "number") continue;
      let netAfterMonth = 0;
      for (const [key, net] of netByMonth) {
        if (key > month.monthKey && key <= currentMonthKey) netAfterMonth += net;
      }
      month.balance = currentBalance - netAfterMonth;
      // Keep every grouped bar rising from the same zero baseline; Tooltip retains the signed balance.
      month.balanceChart = Math.abs(month.balance);
    }
    return months;
  }, [sheetsTransactionsQuery.data?.data, sheetsBalanceQuery.data?.balance, selectedYear]);

  const availableYears = useMemo(() => {
    const years = new Set<string>([String(now.getFullYear())]);
    for (const tx of sheetsTransactionsQuery.data?.data ?? []) {
      const month = monthKeyOf(tx.date);
      if (/^\d{4}-\d{2}$/.test(month)) years.add(month.slice(0, 4));
    }
    return Array.from(years).sort((a, b) => Number(b) - Number(a));
  }, [sheetsTransactionsQuery.data?.data]);

  const selectedMonthLabel = new Date(Number(selectedYear), Number(selectedMonth) - 1, 1)
    .toLocaleDateString("th-TH", { month: "long", year: "numeric" });
  const chartMaxAmount = Math.max(
    1,
    transactionTotals.inflow,
    transactionTotals.outflow,
    Math.abs(transactionTotals.closingBalance ?? 0),
  );
  const yearlyChartMaxAmount = Math.max(
    1,
    ...yearlyCashflow.flatMap((month) => [
      month.income,
      month.expense,
      Math.abs(month.balance ?? 0),
    ]),
  );
  const money = (value: number) => "฿" + value.toLocaleString("th-TH", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

  const handleConfirmPay = async (data: {
    paymentId: string;
    amount: number;
    date: string;
    note: string;
    account: string;
    receipt?: { fileName: string; mimeType: "image/jpeg" | "image/png" | "image/webp" | "application/pdf"; base64: string };
  }) => {
    if (!activePayItem) return;
    try {
      const uploaded = data.receipt ? await uploadReceiptMutation.mutateAsync({
        scheduleId: activePayItem.scheduleId, paidDate: data.date,
        fileName: data.receipt.fileName, mimeType: data.receipt.mimeType, base64: data.receipt.base64,
      }) : null;
      await markPaidMutation.mutateAsync({
        paymentId: data.paymentId,
        scheduleId: activePayItem.scheduleId,
        paidAmount: data.amount,
        paidAt: new Date(data.date),
        account: data.account,
        receiptKey: uploaded?.receiptKey,
        source: "command_center",
        note: data.note || `รับชำระจากหน้าแรก: ${activePayItem.title}`,
      });
      void utils.ledger.getStats.invalidate();
      void utils.sheets.getBalance.invalidate();
      void utils.sheets.listTransactions.invalidate();
      toast.success("บันทึกการรับชำระเงินเรียบร้อยแล้ว");
    } catch (err: any) {
      throw new Error(`เกิดข้อผิดพลาด: ${err.message}`);
    }
  };

  const currentMonthThai = new Date().toLocaleDateString("th-TH", {
    month: "long",
    year: "numeric",
  });

  // Calculate 30-day horizon
  const today = new Date();
  const next30Days = Array.from({ length: 30 }, (_, i) => {
    const d = new Date(today);
    d.setDate(today.getDate() + i);
    const dateStr = d.toISOString().slice(0, 10);
    const dayOfMonth = d.getDate();
    const dayOfWeek = d.toLocaleDateString("th-TH", { weekday: "short" });
    const hasAlert = stats?.alerts?.some((a) => a.dueDate === dateStr);
    const isToday = i === 0;
    return {
      dateStr,
      dayOfMonth,
      dayOfWeek,
      hasAlert,
      isToday,
    };
  });

  return (
    <div className="space-y-8">
      {/* 1. Page Header */}
      <PageHeader
        kicker="COMMAND CENTER"
        title="ภาพรวมพอร์ตการเงิน"
        description={`สรุปสถานะพอร์ตสินเชื่อ สัญญาลูกหนี้-เจ้าหนี้ และงวดชำระประจำเดือน ${currentMonthThai}`}
        action={
          <div className="flex items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              icon={<Bot className="w-4 h-4 text-[#1C1917]" />}
              onClick={() => onNavigate("dialogflow")}
            >
              Dialogflow ชีต
            </Button>
            <Button
              variant="secondary"
              size="sm"
              icon={<FileSpreadsheet className="w-4 h-4 text-[#3F6B4B]" />}
              onClick={() => onNavigate("sheets")}
            >
              ซิงก์ชีต
            </Button>
            <Button
              variant="primary"
              size="sm"
              icon={<Plus className="w-4 h-4" />}
              onClick={() => onNavigate("calculator")}
            >
              สร้างสัญญา
            </Button>
          </div>
        }
      />

      {/* 2. Hero Financial & Balance Breakdown Grid */}
      <div className="grid grid-cols-2 gap-3 sm:gap-4">
        <StatCard
          label="ลูกหนี้ค้างชำระ (ฉันเป็นเจ้าหนี้)"
          amount={stats?.debtorOutstanding ?? stats?.totalOutstanding ?? 0}
          subtitle={`เงินต้นให้ยืม ฿${Number(stats?.debtorPrincipal ?? 0).toLocaleString("th-TH", { minimumFractionDigits: 2 })} (${stats?.debtorCount ?? 0} ราย)`}
          accentBar="income"
          onClick={() => onNavigate("debt_hub")}
        />
        <StatCard
          label="เจ้าหนี้ & บิลที่ต้องจ่าย (ฉันเป็นลูกหนี้)"
          amount={stats?.creditorOutstanding ?? 0}
          subtitle={`ยอดกู้ยืมรวม ฿${Number(stats?.creditorPrincipal ?? 0).toLocaleString("th-TH", { minimumFractionDigits: 2 })} (${stats?.creditorCount ?? 0} ราย)`}
          accentBar="expense"
          onClick={() => onNavigate("debt_hub")}
        />
        <StatCard
          label="เงินรับเข้าสะสม (Inflow)"
          amount={stats?.totalInflow ?? stats?.totalCollected ?? 0}
          subtitle="รวมยอดรับชำระคืน + เงินกู้ที่ได้รับ"
          accentBar="income"
          sentiment="income"
        />
        <StatCard
          label="เงินจ่ายออกสะสม (Outflow)"
          amount={stats?.totalOutflow ?? 0}
          subtitle="รวมยอดชำระหนี้สิน + ค่างวดผ่อนสินค้า"
          accentBar="expense"
          sentiment="expense"
        />
      </div>

      {/* 3. Hero Ledger Overview Box */}
      <div className="bg-[#FFFCF8] rounded-[20px] border border-[#1C1917]/10 p-6 sm:p-8 space-y-6 shadow-[0_4px_20px_rgba(0,0,0,0.06)]">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <div className="text-xs font-mono text-[#78716C] uppercase tracking-wider mb-1">
              ยอดหนี้สินคงเหลือที่ต้องชำระ (Outstanding Liabilities)
            </div>
            <div className="flex flex-col sm:flex-row sm:items-baseline gap-2 sm:gap-4">
              <Money
                amount={stats?.creditorOutstanding ?? 0}
                size="hero"
                sentiment="default"
              />
              <span className="text-xs text-[#78716C]">
                หนี้สินจากเจ้าหนี้ {stats?.creditorCount ?? 0} ราย
              </span>
            </div>
          </div>

          <Button
            variant="primary"
            size="md"
            icon={<Layers className="w-4 h-4" />}
            onClick={() => onNavigate("debt_hub")}
          >
            เปิดหน้าจัดการหนี้ & สัญญา
          </Button>
        </div>

        {/* 3 Secondary Metric Badges */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-6 border-t border-[#1C1917]/10">
          <div className="space-y-1">
            <div className="text-xs text-[#78716C]">ยอดเงินต้นรวมทุกสัญญา</div>
            <Money amount={stats?.totalPrincipal ?? 0} size="lg" />
            <div className="text-[11px] text-[#78716C]">
              กำไรดอกเบี้ยคาดหวัง{" "}
              <span className="text-[#16A34A] font-mono tabular-nums font-semibold">
                +฿{Number(stats?.projectedInterest ?? 0).toLocaleString("th-TH", { minimumFractionDigits: 2 })}
              </span>
            </div>
          </div>

          <div className="space-y-1">
            <div className="text-xs text-[#78716C]">ยอดที่เก็บได้แล้ว (Collected)</div>
            <Money
              amount={stats?.totalCollected ?? 0}
              size="lg"
              sentiment="income"
            />
            <div className="text-[11px] text-[#78716C]">
              ความคืบหน้า{" "}
              <span className="font-mono tabular-nums font-semibold text-[#16A34A]">
                {stats?.totalScheduled
                  ? Math.round(((stats.totalCollected ?? 0) / stats.totalScheduled) * 100)
                  : 0}
                %
              </span>
            </div>
          </div>

          <div className="space-y-1">
            <div className="text-xs text-[#78716C]">งวดเกินกำหนด / วันนี้ (Alerts)</div>
            <Money
              amount={(stats?.overdue?.amount ?? 0) + (stats?.today?.amount ?? 0)}
              size="lg"
              sentiment="expense"
            />
            <div className="text-[11px] text-[#DC2626] font-semibold">
              {(stats?.overdue?.count ?? 0) + (stats?.today?.count ?? 0)} รายการที่ต้องติดตาม
            </div>
          </div>
        </div>
      </div>

      {/* 3. Urgent Action Horizon (Alerts) */}
      {stats?.alerts && stats.alerts.length > 0 ? (
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-[#1C1917] flex items-center gap-2">
              <span className="w-2 h-2 rounded-full bg-[#A33B2B]" />
              ต้องดำเนินการวันนี้ / เกินกำหนด ({stats.alerts.length})
            </h2>
            <span className="text-xs text-[#78716C]">
              แตะเพื่อบันทึกการรับชำระด่วน
            </span>
          </div>

          <div className="space-y-2.5">
            {stats.alerts.slice(0, 5).map((item) => (
              <DebtRow
                key={item.id}
                title={item.partyName}
                subtitle={`${item.contractTitle} · งวดที่ ${item.installmentNo} · กำหนด ${item.dueDate}`}
                amount={item.amount}
                status={item.status}
                statusLabel={
                  item.status === "overdue"
                    ? formatOverdueDuration(item.dueDate, Math.abs(item.daysDiff))
                    : item.status === "today"
                    ? "ครบกำหนดวันนี้"
                    : `อีก ${item.daysDiff} วัน`
                }
                actionLabel="รับชำระ"
                onAction={() =>
                  setActivePayItem({
                    scheduleId: item.scheduleId,
                    title: item.partyName,
                    subtitle: `${item.contractTitle} (งวดที่ ${item.installmentNo})`,
                    amount: item.amount,
                  })
                }
              />
            ))}
          </div>
        </div>
      ) : null}

      {/* 4. 30-Day Due Calendar Strip */}
      <div className="bg-[#FFFCF8] rounded-[20px] border border-[#1C1917]/10 p-5 space-y-3">
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold text-[#1C1917] flex items-center gap-1.5">
            <Calendar className="w-4 h-4 text-[#78716C]" />
            ปฏิทินภาระงวดชำระ 30 วันข้างหน้า
          </span>
          <span className="text-[11px] text-[#78716C]">จุดสีแสดงวันที่มีงวดชำระ</span>
        </div>

        <div className="flex items-center gap-1.5 overflow-x-auto pb-2 scrollbar-thin">
          {next30Days.map((day) => (
            <div
              key={day.dateStr}
              className={`shrink-0 w-11 py-2 rounded-[10px] text-center border transition-all ${
                day.isToday
                  ? "bg-[#1C1917] text-white border-[#1C1917]"
                  : "bg-white border-[#1C1917]/10 text-[#1C1917]"
              }`}
            >
              <div
                className={`text-[9px] uppercase font-mono ${
                  day.isToday ? "text-stone-300" : "text-[#78716C]"
                }`}
              >
                {day.dayOfWeek}
              </div>
              <div className="text-xs font-bold font-mono my-0.5">{day.dayOfMonth}</div>
              <div className="h-1.5 flex items-center justify-center">
                {day.hasAlert && (
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${
                      day.isToday ? "bg-amber-400" : "bg-[#A33B2B]"
                    }`}
                  />
                )}
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* 5. Monthly / Yearly Cashflow */}
      <div className="bg-[#FFFCF8] rounded-[20px] border border-[#1C1917]/10 p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-[#1C1917]">กระแสเงินสด</h3>
            <p className="text-xs text-[#78716C]">
              {cashflowView === "yearly" ? "เปรียบเทียบรายรับ รายจ่าย และยอดคงเหลือครบ 12 เดือน" : "เลือกเดือนและปีเพื่อดูยอดรับ–จ่ายของช่วงเวลานั้น"}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex rounded-lg border border-[#1C1917]/15 bg-white p-1">
              <button
                type="button"
                onClick={() => setCashflowView("monthly")}
                aria-pressed={cashflowView === "monthly"}
                className={`rounded-md px-3 py-1.5 text-xs font-medium ${cashflowView === "monthly" ? "bg-[#1C1917] text-white" : "text-[#78716C]"}`}
              >
                รายเดือน
              </button>
              <button
                type="button"
                onClick={() => setCashflowView("yearly")}
                aria-pressed={cashflowView === "yearly"}
                className={`rounded-md px-3 py-1.5 text-xs font-medium ${cashflowView === "yearly" ? "bg-[#1C1917] text-white" : "text-[#78716C]"}`}
              >
                รายปี (12 เดือน)
              </button>
            </div>
            <select
              aria-label="เลือกปี"
              value={selectedYear}
              onChange={(event) => setSelectedYear(event.target.value)}
              className="min-w-0 rounded-lg border border-[#1C1917]/15 bg-white px-3 py-2 text-sm text-[#1C1917]"
            >
              {availableYears.map((year) => <option key={year} value={year}>{Number(year) + 543}</option>)}
            </select>
            {cashflowView === "monthly" && (
              <>
                <select
                  aria-label="เลือกเดือน"
                  value={selectedMonth}
                  onChange={(event) => setSelectedMonth(event.target.value)}
                  className="min-w-0 rounded-lg border border-[#1C1917]/15 bg-white px-3 py-2 text-sm text-[#1C1917]"
                >
                  {Array.from({ length: 12 }, (_, index) => {
                    const value = String(index + 1).padStart(2, "0");
                    return <option key={value} value={value}>{new Date(2026, index, 1).toLocaleDateString("th-TH", { month: "long" })}</option>;
                  })}
                </select>
                <button
                  type="button"
                  onClick={() => {
                    const current = new Date();
                    setSelectedMonth(String(current.getMonth() + 1).padStart(2, "0"));
                    setSelectedYear(String(current.getFullYear()));
                  }}
                  className="rounded-lg border border-[#1C1917]/15 bg-white px-3 py-2 text-xs font-medium text-[#1C1917]"
                >
                  เดือนนี้
                </button>
              </>
            )}
          </div>
        </div>

        <div className="rounded-xl bg-white border border-[#1C1917]/10 p-4 space-y-1">
          <div className="text-xs text-[#78716C]">ยอดคงเหลือจริงปัจจุบันจากบัญชี</div>
          {sheetsBalanceQuery.isLoading ? (
            <div className="text-lg font-semibold text-[#78716C]">กำลังโหลด...</div>
          ) : sheetsBalanceQuery.isError ? (
            <div className="text-sm text-[#A33B2B]">อ่านยอดคงเหลือจริงไม่สำเร็จ</div>
          ) : (
            <div className="text-2xl font-bold font-mono tabular-nums text-[#2563EB]">
              {money(sheetsBalanceQuery.data?.balance ?? 0)}
            </div>
          )}
        </div>

        <div className="flex flex-wrap gap-x-4 gap-y-2 text-[11px] text-[#78716C]">
          <span className="flex items-center gap-1.5"><span className="w-2 h-2 rounded-sm bg-[#3F6B4B]" />รายรับ</span>
          <span className="flex items-center gap-1.5"><span className="w-2 h-2 rounded-sm bg-[#A33B2B]" />รายจ่าย</span>
          <span className="flex items-center gap-1.5"><span className="w-2 h-2 rounded-sm bg-[#2563EB]" />คงเหลือ</span>
        </div>

        {cashflowView === "yearly" ? (
          <div className="space-y-4">
            <div className="text-xs font-semibold text-[#1C1917]">ภาพรวมปี {Number(selectedYear) + 543} (ครบ 12 เดือน)</div>
            <div className="space-y-4">
              {yearlyCashflow.map((month) => {
                const balance = month.balance;
                const rows = [
                  { label: "รายรับ", amount: month.income, color: "bg-[#3F6B4B]" },
                  { label: "รายจ่าย", amount: month.expense, color: "bg-[#A33B2B]" },
                  {
                    label: "คงเหลือ",
                    amount: balance,
                    color: balance !== null && balance < 0 ? "bg-[#A33B2B]" : "bg-[#2563EB]",
                  },
                ];
                return (
                  <section key={month.monthKey} className="rounded-xl border border-[#1C1917]/10 bg-white p-3 space-y-3">
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedMonth(month.monthKey.slice(5, 7));
                        setCashflowView("monthly");
                      }}
                      className="flex w-full items-center justify-between text-left"
                      aria-label={`ดูรายละเอียดรายเดือน ${month.month}`}
                    >
                      <span className="text-sm font-semibold text-[#1C1917]">{month.month}</span>
                      <span className="text-[11px] text-[#78716C]">ดูรายละเอียดรายเดือน →</span>
                    </button>
                    <div className="space-y-3">
                      {rows.map((row) => (
                        <div key={row.label} className="flex items-center gap-2">
                          <span className="w-16 shrink-0 text-xs text-[#78716C]">{row.label}</span>
                          <div className="h-3 flex-1 rounded-full bg-[#1C1917]/5 overflow-hidden">
                            <div
                              className={`h-full rounded-full ${row.color}`}
                              style={{ width: row.amount === null ? "0%" : `${Math.min(100, Math.abs(row.amount) / yearlyChartMaxAmount * 100)}%` }}
                            />
                          </div>
                          <span className="w-28 shrink-0 text-right text-xs font-mono tabular-nums">
                            {row.amount === null ? "—" : money(row.amount)}
                          </span>
                        </div>
                      ))}
                    </div>
                  </section>
                );
              })}
            </div>
            <p className="text-[11px] text-[#78716C]">ใช้สเกลเดียวกันทั้ง 12 เดือนเพื่อเปรียบเทียบได้ · แตะชื่อเดือนเพื่อเปิดรายละเอียดรายเดือน · เดือนอนาคตจะแสดงยอดคงเหลือเป็นค่าว่าง</p>
          </div>
        ) : (
          <>
            <div className="text-xs font-semibold text-[#1C1917]">{selectedMonthLabel}</div>
            <div className="space-y-3">
              <div className="flex items-center gap-2">
                <span className="w-16 shrink-0 text-xs text-[#78716C]">รายรับ</span>
                <div className="h-3 flex-1 rounded-full bg-[#1C1917]/5 overflow-hidden">
                  <div className="h-full rounded-full bg-[#3F6B4B]" style={{ width: `${Math.min(100, transactionTotals.inflow / chartMaxAmount * 100)}%` }} />
                </div>
                <span className="w-28 shrink-0 text-right text-xs font-mono tabular-nums">{money(transactionTotals.inflow)}</span>
              </div>
              <div className="flex items-center gap-2">
                <span className="w-16 shrink-0 text-xs text-[#78716C]">รายจ่าย</span>
                <div className="h-3 flex-1 rounded-full bg-[#1C1917]/5 overflow-hidden">
                  <div className="h-full rounded-full bg-[#A33B2B]" style={{ width: `${Math.min(100, transactionTotals.outflow / chartMaxAmount * 100)}%` }} />
                </div>
                <span className="w-28 shrink-0 text-right text-xs font-mono tabular-nums">{money(transactionTotals.outflow)}</span>
              </div>
              <div className="flex items-center gap-2">
                <span className="w-16 shrink-0 text-xs text-[#78716C]">คงเหลือ</span>
                <div className="h-3 flex-1 rounded-full bg-[#1C1917]/5 overflow-hidden">
                  <div className={`h-full rounded-full ${(transactionTotals.closingBalance ?? 0) >= 0 ? "bg-[#2563EB]" : "bg-[#A33B2B]"}`} style={{ width: `${Math.min(100, Math.abs(transactionTotals.closingBalance ?? 0) / chartMaxAmount * 100)}%` }} />
                </div>
                <span className="w-28 shrink-0 text-right text-xs font-mono tabular-nums">
                  {transactionTotals.closingBalance === null ? "—" : money(transactionTotals.closingBalance)}
                </span>
              </div>
            </div>
            <p className="text-[11px] text-[#78716C]">
              {transactionTotals.isPastMonth
                ? "ยอดคงเหลือสิ้นเดือนคำนวณย้อนจากยอดจริงปัจจุบันและรายการหลังเดือนที่เลือก"
                : "ยอดคงเหลือแสดงยอดจริงปัจจุบัน ไม่รวมรายการในอนาคต"}
            </p>
          </>
        )}
        {sheetsTransactionsQuery.isLoading && <p className="text-xs text-[#78716C]">กำลังโหลดรายการธุรกรรม...</p>}
        {sheetsTransactionsQuery.isError && <p className="text-xs text-[#A33B2B]">โหลดรายการธุรกรรมไม่สำเร็จ จึงไม่สามารถคำนวณกราฟได้</p>}
        {(sheetsTransactionsQuery.data?.count ?? 0) >= 5000 && (
          <p className="text-[11px] text-[#A33B2B]">รายการถึงขีดจำกัด 5,000 รายการ อาจมีประวัติเก่ากว่านี้ที่ยังไม่ถูกรวมในกราฟ</p>
        )}
      </div>

      {/* 6. Existing Repayment Projection Chart (preserved) */}
      {stats?.monthlyTimeline && stats.monthlyTimeline.length > 0 && (
        <div className="bg-[#FFFCF8] rounded-[20px] border border-[#1C1917]/10 p-6 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-sm font-semibold text-[#1C1917]">
                ประมาณการยอดเรียกเก็บรายเดือน (Repayment Projection)
              </h3>
              <p className="text-xs text-[#78716C]">
                เปรียบเทียบยอดที่กำหนดเรียกเก็บ กับยอดที่เก็บได้แล้วจริง
              </p>
            </div>
          </div>

          <div className="space-y-3 pt-2">
            {stats.monthlyTimeline.map((item) => {
              const total = item.scheduled || 1;
              const collectedRatio = Math.min(100, (item.collected / total) * 100);
              return (
                <div key={item.month} className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-mono font-medium text-[#1C1917]">
                      {item.month}
                    </span>
                    <div className="flex items-center gap-3">
                      <span className="text-[#3F6B4B] font-mono tabular-nums">
                        เก็บแล้ว ฿{item.collected.toLocaleString("th-TH", { minimumFractionDigits: 2 })}
                      </span>
                      <span className="text-[#78716C] font-mono tabular-nums">
                        / ฿{item.scheduled.toLocaleString("th-TH", { minimumFractionDigits: 2 })}
                      </span>
                    </div>
                  </div>

                  <div className="w-full h-2 bg-[#1C1917]/10 rounded-full overflow-hidden flex">
                    <div
                      className="bg-[#3F6B4B] h-full transition-all duration-300"
                      style={{ width: `${collectedRatio}%` }}
                    />
                    <div
                      className="bg-[#1C1917]/30 h-full transition-all duration-300"
                      style={{ width: `${100 - collectedRatio}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Unified PaySheet Modal */}
      {activePayItem && (
        <PaySheet
          open={!!activePayItem}
          onClose={() => setActivePayItem(null)}
          title={activePayItem.title}
          subtitle={activePayItem.subtitle}
          defaultAmount={activePayItem.amount}
          type="receive"
          onConfirm={handleConfirmPay}
        />
      )}
    </div>
  );
}
