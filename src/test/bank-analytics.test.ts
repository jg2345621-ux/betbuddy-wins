import { describe, expect, it } from "vitest";
import {
  bankAnalytics,
  betProfit,
  suggestedStake,
  isBankPaused,
  type BankBet,
} from "../lib/bank-analytics";
const bet = (
  id: string,
  result: BankBet["result"],
  stake = 10,
  odds = 2,
  date = "2026-12-08T12:00:00",
): BankBet => ({
  id,
  event: id,
  stake,
  odds,
  result,
  created_at: date,
  settled_at: result === "pending" ? null : date,
  league: "NBA",
  market: "Total",
});
describe("bank rules", () => {
  it("suggests 2% of current balance without a minimum 50", () => {
    expect(suggestedStake(500, 2)).toBe(10);
    expect(suggestedStake(600, 2, 2)).toBe(24);
  });
  it("pending and void bets do not change profit", () => {
    expect(betProfit(bet("p", "pending", 50))).toBe(0);
    expect(betProfit(bet("v", "void", 50))).toBe(0);
  });
  it("keeps fractional net winnings", () => {
    expect(betProfit(bet("a", "win", 10, 1.95))).toBe(9.5);
  });
  it("groups balance by settlement day and includes flat days", () => {
    const a = bankAnalytics(
      [
        bet("1", "win", 20, 2, "2026-12-06T12:00:00"),
        bet("2", "loss", 5, 2, "2026-12-06T15:00:00"),
        bet("p", "pending", 90),
      ],
      500,
      new Date("2026-12-08T18:00:00"),
    );
    expect(a.chart.filter((p) => p.label === "2026-12-06").map((p) => p.balance)).toEqual([515]);
    expect(a.chart.at(-1)?.balance).toBe(515);
  });
  it("ignores pending and void bets when counting consecutive wins", () => {
    const a = bankAnalytics(
      [bet("1", "win"), bet("2", "win"), bet("3", "pending"), bet("4", "void")],
      500,
      new Date("2026-12-08T18:00:00"),
    );
    expect(a.streak).toBe(2);
    expect(a.streakResult).toBe("win");
  });
  it("weekly and monthly summaries use settlement dates and exclude pending", () => {
    const a = bankAnalytics(
      [
        bet("1", "win", 10, 2, "2026-12-07T12:00:00"),
        bet("2", "loss", 5, 2, "2026-12-01T12:00:00"),
        bet("p", "pending", 50),
      ],
      500,
      new Date("2026-12-08T18:00:00"),
    );
    expect(a.week.profit).toBe(10);
    expect(a.week.count).toBe(1);
    expect(a.month.profit).toBe(5);
    expect(a.month.count).toBe(2);
  });
  it("reports wins losses profit and ROI for each league and market", () => {
    const a = bankAnalytics(
      [bet("1", "win", 20), { ...bet("2", "loss", 10), league: "NFL", market: "Moneyline" }],
      500,
      new Date("2026-12-08T18:00:00"),
    );
    expect(a.leagues.find((g) => g.name === "NBA")).toMatchObject({
      wins: 1,
      losses: 0,
      profit: 20,
      roi: 100,
    });
    expect(a.markets.find((g) => g.name === "Moneyline")).toMatchObject({ profit: -10, roi: -100 });
  });
  it("pause lasts 24 hours and expires exactly at the deadline", () => {
    const until = "2026-12-09T12:00:00Z";
    expect(isBankPaused(until, new Date("2026-12-08T12:00:00Z"))).toBe(true);
    expect(isBankPaused(until, new Date("2026-12-09T11:59:59Z"))).toBe(true);
    expect(isBankPaused(until, new Date(until))).toBe(false);
  });
});
