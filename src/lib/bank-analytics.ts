export type BankBet = {
  id: string;
  event: string;
  stake: number;
  odds: number;
  result: "win" | "loss" | "pending" | "void";
  created_at: string;
  settled_at?: string | null;
  league?: string;
  market?: string;
  pick_ids?: string[];
};
export function betProfit(bet: BankBet) {
  if (bet.result === "win") return Math.round(bet.stake * (bet.odds - 1) * 100) / 100;
  return bet.result === "loss" ? -bet.stake : 0;
}
export function suggestedStake(balance: number, unitPct = 2, units = 1) {
  return Math.max(0, Math.round(balance * unitPct * units) / 100);
}
const dayKey = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
export function bankAnalytics(bets: BankBet[], base: number, now = new Date()) {
  const settled = bets.filter((b) => b.result === "win" || b.result === "loss");
  const dated = bets
    .filter((b) => b.result !== "pending")
    .sort(
      (a, b) =>
        new Date(a.settled_at ?? a.created_at).getTime() -
        new Date(b.settled_at ?? b.created_at).getTime(),
    );
  const daily = new Map<string, number>();
  for (const bet of dated) {
    const date = dayKey(new Date(bet.settled_at ?? bet.created_at));
    daily.set(date, (daily.get(date) ?? 0) + betProfit(bet));
  }
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  start.setDate(start.getDate() - 29);
  const first = dated[0];
  if (first && new Date(first.settled_at ?? first.created_at) < start) {
    start.setTime(new Date(first.settled_at ?? first.created_at).getTime());
    start.setHours(0, 0, 0, 0);
  }
  let balance = base;
  const chart: { name: string; balance: number; label: string }[] = [];
  chart.push({ name: "Inicio", balance: base, label: "Saldo inicial" });
  for (const date = new Date(start); date <= now; date.setDate(date.getDate() + 1)) {
    const key = dayKey(date);
    balance += daily.get(key) ?? 0;
    chart.push({
      name: date.toLocaleDateString("es-MX", { day: "2-digit", month: "short" }),
      balance: Math.round(balance * 100) / 100,
      label: key,
    });
  }
  const ordered = [...settled].sort(
    (a, b) =>
      new Date(b.settled_at ?? b.created_at).getTime() -
      new Date(a.settled_at ?? a.created_at).getTime(),
  );
  const last = ordered[0]?.result;
  let streak = 0;
  for (const b of ordered) {
    if (b.result !== last) break;
    streak++;
  }
  const week = new Date(now);
  week.setHours(0, 0, 0, 0);
  week.setDate(week.getDate() - ((week.getDay() + 6) % 7));
  const month = new Date(now.getFullYear(), now.getMonth(), 1);
  const summarize = (startDate: Date) => {
    const rows = settled.filter(
      (b) =>
        new Date(b.settled_at ?? b.created_at) >= startDate &&
        new Date(b.settled_at ?? b.created_at) <= now,
    );
    const profit = rows.reduce((sum, b) => sum + betProfit(b), 0);
    const stake = rows.reduce((sum, b) => sum + b.stake, 0);
    return {
      profit,
      count: rows.length,
      roi: stake ? (profit / stake) * 100 : 0,
      wins: rows.filter((b) => b.result === "win").length,
    };
  };
  const groups = (field: "league" | "market") => {
    const values = new Map<string, BankBet[]>();
    for (const b of settled) {
      const key = b[field]?.trim() || "Sin clasificar";
      values.set(key, [...(values.get(key) ?? []), b]);
    }
    return [...values]
      .map(([name, rows]) => {
        const wins = rows.filter((b) => b.result === "win").length;
        const profit = rows.reduce((s, b) => s + betProfit(b), 0);
        const stake = rows.reduce((s, b) => s + b.stake, 0);
        return {
          name,
          wins,
          losses: rows.length - wins,
          profit,
          roi: stake ? (profit / stake) * 100 : 0,
        };
      })
      .sort((a, b) => b.profit - a.profit);
  };
  return {
    chart,
    streak,
    streakResult: last,
    week: summarize(week),
    month: summarize(month),
    leagues: groups("league"),
    markets: groups("market"),
  };
}
export const isBankPaused = (until: string | null | undefined, now = new Date()) =>
  Boolean(until && new Date(until).getTime() > now.getTime());
