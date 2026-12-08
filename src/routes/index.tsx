import { useCallback, useEffect, useMemo, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import {
  Activity,
  BarChart3,
  Bot,
  Check,
  Crown,
  DollarSign,
  Flame,
  Layers,
  LogIn,
  MessageCircle,
  Pencil,
  Plus,
  Shield,
  Target,
  Timer,
  Trash2,
  TrendingUp,
  X,
  Zap,
} from "lucide-react";
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { toast } from "sonner";
import { supabase } from "@/lib/supabase";
import {
  bankAnalytics,
  betProfit,
  suggestedStake,
  isBankPaused,
  type BankBet,
} from "@/lib/bank-analytics";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "XSAAC BANKROLL — Picks verificados y gestión de banca" },
      {
        name: "description",
        content:
          "Comunidad oficial de xsaac: todos los picks, bankroll con ROI real, gráfica de profit y asistente de gestión de banca.",
      },
      { property: "og:title", content: "XSAAC BANKROLL — Picks verificados" },
      {
        property: "og:description",
        content:
          "Picks oficiales de xsaac, bankroll automatizado con ROI y gráfica de profit en tiempo real.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: Dashboard,
});

type PickType = "free";
type ResultType = "win" | "loss" | "pending" | "void";

type Pick = {
  id: string;
  type: PickType;
  league: string;
  match: string;
  market: string;
  odds: number;
  stake: string;
  confidence: number;
  roi: number;
  analysis: string;
  event_time: string;
  verified: boolean;
  is_active: boolean;
  result?: ResultType;
};

type BetRow = BankBet;
type BankControl = {
  base_bankroll: number;
  stop_loss_pct: number;
  unit_pct: number;
  cycle_bankroll: number;
  cycle_started_at: string;
  paused_until: string | null;
};

const BASE_BANKROLL = 500;

const bankrollKey = (userEmail: string | null) => `bankroll_${userEmail ?? "anon"}`;

function readLocalBankroll(userEmail: string | null): number {
  try {
    const raw = localStorage.getItem(bankrollKey(userEmail));
    const n = Number(raw);
    return raw !== null && Number.isFinite(n) && n >= 0 ? n : BASE_BANKROLL;
  } catch {
    return BASE_BANKROLL;
  }
}

function writeLocalBankroll(userEmail: string | null, value: number) {
  try {
    localStorage.setItem(bankrollKey(userEmail), String(value));
  } catch {
    /* almacenamiento no disponible */
  }
}

const emptyPick = (): Omit<Pick, "id"> => ({
  type: "free",
  league: "",
  match: "",
  market: "",
  odds: 1.9,
  stake: "2% bankroll",
  confidence: 7,
  roi: 0,
  analysis: "",
  event_time: "",
  verified: false,
  is_active: true,
});

const profitOf = betProfit;

function Dashboard() {
  const [tab, setTab] = useState<"picks" | "bankroll" | "chat">("picks");
  const [userId, setUserId] = useState<string | null>(null);
  const [email, setEmail] = useState<string | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [picks, setPicks] = useState<Pick[]>([]);
  const [bets, setBets] = useState<BetRow[]>([]);
  const [editing, setEditing] = useState<(Omit<Pick, "id"> & { id?: string }) | null>(null);

  const [baseBankroll, setBaseBankroll] = useState(BASE_BANKROLL);
  const [bankrollModal, setBankrollModal] = useState(false);
  const [bankrollInput, setBankrollInput] = useState("");
  const [parlayMode, setParlayMode] = useState(false);
  const [parlayIds, setParlayIds] = useState<string[]>([]);
  const [parlayStake, setParlayStake] = useState("50");

  const [control, setControl] = useState<BankControl | null>(null);
  const [following, setFollowing] = useState(false);
  const [riskInput, setRiskInput] = useState("10");
  const [unitInput, setUnitInput] = useState("2");
  const paused = isBankPaused(control?.paused_until);
  const signedIn = Boolean(userId);
  const loadControl = useCallback(async (uid: string) => {
    const { data, error } = await supabase
      .from("bank_controls")
      .select("*")
      .eq("user_id", uid)
      .maybeSingle();
    if (error) {
      toast.error("No se pudo cargar la protección de banca");
      return;
    }
    if (data) {
      setControl(data);
      setBaseBankroll(Number(data.base_bankroll));
      setRiskInput(String(data.stop_loss_pct));
      setUnitInput(String(data.unit_pct));
    }
  }, []);

  /* ---------- sesión + perfil ---------- */
  const syncProfile = useCallback(
    async (uid: string, userEmail: string | null) => {
      const { data } = await supabase
        .from("profiles")
        .select("bankroll_total")
        .eq("user_id", uid)
        .maybeSingle();

      if (!data) {
        await supabase.from("profiles").upsert(
          {
            user_id: uid,
            email: userEmail,
            bankroll_total: 500,
          },
          { onConflict: "user_id" },
        );
      } else {
        if (userEmail) {
          await supabase.from("profiles").update({ email: userEmail }).eq("user_id", uid);
        }
      }
      const { data: existingControl } = await supabase
        .from("bank_controls")
        .select("*")
        .eq("user_id", uid)
        .maybeSingle();
      if (!existingControl) {
        const { error } = await supabase.rpc("save_bank_preferences", {
          p_base: readLocalBankroll(userEmail),
          p_stop: 10,
          p_unit: 2,
        });
        if (error) toast.error("No se pudo preparar tu banca");
      }
      await loadControl(uid);

      const { data: roles } = await supabase.from("user_roles").select("role").eq("user_id", uid);
      setIsAdmin(Boolean(roles?.some((r) => r.role === "admin")));
    },
    [loadControl],
  );

  useEffect(() => {
    const apply = (session: { user: { id: string; email?: string | null } } | null) => {
      const uid = session?.user.id ?? null;
      setUserId(uid);
      setEmail(session?.user.email ?? null);
      if (uid) void syncProfile(uid, session?.user.email ?? null);
      else {
        setIsAdmin(false);
        setBets([]);
        setControl(null);
        setBaseBankroll(readLocalBankroll(null));
      }
    };

    void supabase.auth.getSession().then(({ data }) => apply(data.session));
    const { data: sub } = supabase.auth.onAuthStateChange((_e, session) => apply(session));
    return () => sub.subscription.unsubscribe();
  }, [syncProfile]);

  /* ---------- picks ---------- */
  const loadPicks = useCallback(async () => {
    const { data, error } = await supabase
      .from("picks")
      .select("*")
      .order("created_at", { ascending: false });
    if (error) {
      toast.error("No se pudieron cargar los picks");
      return;
    }
    setPicks((data ?? []) as unknown as Pick[]);
  }, []);

  useEffect(() => {
    void loadPicks();
  }, [loadPicks, isAdmin]);

  /* ---------- bankroll ---------- */
  const loadBets = useCallback(async (uid: string) => {
    const { data } = await supabase
      .from("bets")
      .select("id,event,odds,stake,result,created_at,pick_ids,league,market,settled_at")
      .eq("user_id", uid)
      .order("created_at", { ascending: true });
    setBets(
      (data ?? []).map((b) => ({
        id: b.id,
        event: b.event,
        odds: Number(b.odds),
        stake: Number(b.stake),
        result: (b.result === "won"
          ? "win"
          : b.result === "lost"
            ? "loss"
            : b.result) as ResultType,
        pick_ids: b.pick_ids,
        league: b.league,
        market: b.market,
        settled_at: b.settled_at,
        created_at: b.created_at,
      })),
    );
  }, []);

  useEffect(() => {
    if (!userId) return;
    void loadBets(userId);
    const refresh = () => {
      void loadBets(userId);
      void loadControl(userId);
      void loadPicks();
    };
    window.addEventListener("focus", refresh);
    const timer = window.setInterval(refresh, 30000);
    return () => {
      window.removeEventListener("focus", refresh);
      window.clearInterval(timer);
    };
  }, [userId, loadBets, loadControl, loadPicks]);

  const stats = useMemo(() => {
    const settled = bets.filter((b) => b.result === "win" || b.result === "loss");
    const wins = settled.filter((b) => b.result === "win").length;
    const totalProfit = bets.reduce((acc, b) => acc + profitOf(b), 0);
    const winRate = settled.length ? Math.round((wins / settled.length) * 100) : 0;
    const totalStaked = settled.reduce((acc, b) => acc + b.stake, 0);
    const roi = totalStaked ? Number(((totalProfit / totalStaked) * 100).toFixed(1)) : 0;
    return {
      bankrollTotal: baseBankroll + totalProfit,
      totalProfit,
      winRate,
      roi,
      count: bets.length,
      totalStaked,
    };
  }, [bets, baseBankroll]);

  const analytics = useMemo(() => bankAnalytics(bets, baseBankroll), [bets, baseBankroll]);
  const chartData = analytics.chart;
  const stakeSuggestion = suggestedStake(stats.bankrollTotal, Number(control?.unit_pct ?? 2));
  const cycleProfit = bets
    .filter(
      (b) => b.settled_at && new Date(b.settled_at) >= new Date(control?.cycle_started_at ?? 0),
    )
    .reduce((sum, b) => sum + profitOf(b), 0);
  const lossLimit =
    (Number(control?.cycle_bankroll ?? baseBankroll) * Number(control?.stop_loss_pct ?? 10)) / 100;

  /* ---------- acciones ---------- */
  const addToBankroll = async (pick: Pick) => {
    if (!userId) {
      toast.info("Inicia sesión para guardar tus apuestas");
      return;
    }
    if (following || !control) return;
    if (paused) {
      toast.error("Pausa de 24 horas activa");
      return;
    }
    if (pick.result && pick.result !== "pending") {
      toast.info("Este pick ya está cerrado");
      return;
    }
    const stakeValue = stakeSuggestion;
    if (stakeValue <= 0) {
      toast.error("Tu banca disponible debe ser mayor a cero");
      return;
    }
    setFollowing(true);
    try {
      const { data, error } = await supabase
        .from("bets")
        .insert({
          user_id: userId ?? null,
          event: `${pick.match} · ${pick.market}`,
          odds: pick.odds,
          stake: stakeValue,
          result: "pending",
          pick_ids: [pick.id],
        })
        .select("id")
        .maybeSingle();

      if (error || !data) {
        toast.error("No se pudo agregar al bankroll", {
          description: error?.message ?? "La base de datos no devolvió la apuesta.",
        });
        return;
      }

      await loadBets(userId);
      await loadControl(userId);
      setTab("bankroll");
      toast.success("Pick seguido: apuesta pendiente guardada");
    } catch {
      toast.error("No se pudo seguir el pick");
    } finally {
      setFollowing(false);
    }
  };

  const updateResult = async (id: string, result: ResultType) => {
    if (!userId || !id || !bets.some((b) => b.id === id)) return;
    if (bets.find((b) => b.id === id)?.pick_ids?.length) {
      toast.info("El resultado se actualiza con el pick oficial");
      return;
    }
    try {
      const { error } = await supabase
        .from("bets")
        .update({ result })
        .eq("id", id)
        .eq("user_id", userId);
      if (error) {
        toast.error("No se pudo actualizar el resultado");
        return;
      }
      await loadBets(userId);
      await loadControl(userId);
    } catch {
      toast.error("No se pudo actualizar el resultado");
    }
  };

  const updateStake = async (id: string, value: string) => {
    const stake = Number(value);
    if (!userId || !Number.isFinite(stake) || stake < 0) return;
    try {
      const { error } = await supabase
        .from("bets")
        .update({ stake })
        .eq("id", id)
        .eq("user_id", userId);
      if (error) {
        toast.error("No se pudo cambiar el stake");
        return;
      }
      await loadBets(userId);
      await loadControl(userId);
    } catch {
      toast.error("No se pudo cambiar el stake");
    }
  };

  /* ---------- parlay ---------- */
  const parlayPicks = useMemo(
    () => picks.filter((p) => parlayIds.includes(p.id)),
    [picks, parlayIds],
  );
  const parlayOdds = useMemo(
    () => Number(parlayPicks.reduce((acc, p) => acc * p.odds, 1).toFixed(2)),
    [parlayPicks],
  );

  const toggleParlayPick = (pick: Pick) => {
    setParlayIds((prev) =>
      prev.includes(pick.id) ? prev.filter((id) => id !== pick.id) : [...prev, pick.id],
    );
  };

  const addParlay = async () => {
    if (parlayPicks.length < 2) {
      toast.info("Selecciona al menos 2 picks para armar tu parlay");
      return;
    }
    if (!userId) {
      toast.info("Inicia sesión para guardar tus apuestas");
      return;
    }
    if (following || !control) return;
    if (paused) {
      toast.error("Pausa de 24 horas activa");
      return;
    }
    if (parlayPicks.some((p) => p.result && p.result !== "pending")) {
      toast.error("Selecciona solo picks pendientes");
      return;
    }
    const stakeValue = Number(parlayStake);
    if (!Number.isFinite(stakeValue) || stakeValue <= 0) {
      toast.error("Ingresa un stake válido");
      return;
    }
    const event = parlayPicks.map((p) => `${p.match} · ${p.market}`).join(" + ");
    const label = `PARLAY x${parlayPicks.length}: ${event}`;
    setFollowing(true);
    try {
      const { data, error } = await supabase
        .from("bets")
        .insert({
          user_id: userId,
          event: label,
          odds: parlayOdds,
          stake: stakeValue,
          result: "pending",
          pick_ids: parlayIds,
        })
        .select("id")
        .maybeSingle();

      if (error || !data) {
        toast.error("No se pudo agregar el parlay", {
          description: error?.message ?? "La base de datos no devolvió la apuesta.",
        });
        return;
      }

      await loadBets(userId);
      await loadControl(userId);
      setParlayIds([]);
      setParlayMode(false);
      setTab("bankroll");
      toast.success(`Parlay x${parlayPicks.length} agregado a tu bankroll`);
    } catch {
      toast.error("No se pudo agregar el parlay");
    } finally {
      setFollowing(false);
    }
  };

  const deleteBet = async (id: string) => {
    if (!userId) return;
    if (!window.confirm("¿Eliminar este pick de tu historial?")) return;
    const prev = bets;
    setBets((p) => p.filter((b) => b.id !== id));
    const { error } = await supabase.from("bets").delete().eq("id", id).eq("user_id", userId);
    if (error) {
      setBets(prev);
      toast.error("No se pudo eliminar el pick");
      return;
    }
    toast.success("Pick eliminado");
  };

  const openBankrollEditor = () => {
    if (!userId) return;
    setBankrollInput(String(baseBankroll));
    setBankrollModal(true);
  };

  const saveBankroll = async () => {
    const value = Number(bankrollInput);
    if (!Number.isFinite(value) || value < 0) {
      toast.error("Ingresa una cantidad válida");
      return;
    }
    if (!userId) return;
    const { error } = await supabase.rpc("save_bank_preferences", {
      p_base: value,
      p_stop: Number(riskInput),
      p_unit: Number(unitInput),
    });
    if (error) {
      toast.error(paused ? "Pausa de 24 horas activa" : "No se pudo guardar la banca");
      return;
    }
    await loadControl(userId);
    writeLocalBankroll(email, value);
    setBaseBankroll(value);
    setBankrollModal(false);
    toast.success("Bankroll actualizado");
  };

  const savePick = async () => {
    if (!editing) return;
    const { id, ...payload } = editing;
    const cleanPayload = { ...payload, type: "free" as const };
    const res = id
      ? await supabase.from("picks").update(cleanPayload).eq("id", id)
      : await supabase.from("picks").insert(cleanPayload);
    if (res.error) {
      toast.error("No se pudo guardar el pick");
      return;
    }
    setEditing(null);
    await loadPicks();
    toast.success(id ? "Pick actualizado" : "Pick publicado");
  };

  const deletePick = async (id: string) => {
    const { error } = await supabase.from("picks").delete().eq("id", id);
    if (error) {
      toast.error("No se pudo eliminar el pick");
      return;
    }
    setPicks((prev) => prev.filter((p) => p.id !== id));
  };

  const money = (n: number) => `$${n.toLocaleString("es-MX")}`;

  return (
    <div className="min-h-screen">
      {/* HEADER */}
      <header className="sticky top-0 z-40 border-b border-border bg-background/80 backdrop-blur-xl">
        <div className="mx-auto flex h-16 max-w-[1280px] items-center justify-between px-4 sm:px-6">
          <div className="flex items-center gap-3">
            <div className="gold-btn grid size-9 place-items-center text-lg font-extrabold">X</div>
            <div className="leading-none">
              <div className="flex items-center gap-2">
                <span className="text-[17px] font-extrabold tracking-tight">XSAAC BANKROLL</span>
                <span className="gold-btn hidden items-center gap-1 rounded-full px-2 py-[2px] text-[10px] font-bold sm:flex">
                  <Crown className="size-3" /> OFICIAL
                </span>
              </div>
              <div className="mt-1 flex items-center gap-2">
                <span className="text-[11px] text-muted-foreground">
                  Comunidad Oficial de xsaac
                </span>
                <span className="hidden items-center gap-1 text-[11px] text-success sm:flex">
                  <span className="size-2 animate-pulse rounded-full bg-success" /> live
                </span>
              </div>
            </div>
          </div>

          <div className="mx-4 hidden flex-1 flex-col items-end leading-none md:flex">
            <span className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
              Bankroll total
            </span>
            <div className="flex items-center gap-2">
              <span className="text-[26px] font-extrabold tracking-tight text-[#FFD60A]">
                {money(stats.bankrollTotal)} MXN
              </span>
              {signedIn && (
                <button
                  aria-label="Editar bankroll"
                  onClick={openBankrollEditor}
                  className="grid size-7 place-items-center rounded-full border border-border bg-secondary text-muted-foreground hover:bg-accent"
                >
                  <Pencil className="size-3.5" />
                </button>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2">
            <Link
              to="/chat"
              className="hidden h-9 items-center gap-1.5 rounded-full border border-border bg-secondary px-3 text-[12px] font-medium sm:flex"
            >
              <Bot className="size-4" /> Asistente
            </Link>
            {!signedIn ? (
              <Link
                to="/auth"
                className="gold-btn flex h-9 items-center gap-1.5 rounded-full px-4 text-[13px] font-semibold"
              >
                <LogIn className="size-4" /> Entrar
              </Link>
            ) : (
              <div className="flex items-center gap-2">
                <div className="flex h-9 items-center gap-2 rounded-full border border-border bg-card px-3 text-[12px]">
                  <span className="max-w-[10ch] truncate font-medium">
                    {email?.split("@")[0] ?? "usuario"}
                  </span>
                </div>
                <button
                  aria-label="Cerrar sesión"
                  onClick={() => supabase.auth.signOut()}
                  className="grid size-9 place-items-center rounded-full border border-border bg-secondary hover:bg-accent"
                >
                  <X className="size-4" />
                </button>
              </div>
            )}
          </div>
        </div>
        <div className="flex items-baseline justify-between border-t border-border px-4 py-2 md:hidden">
          <span className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
            Bankroll total
          </span>
          <div className="flex items-center gap-2">
            <span className="text-[22px] font-extrabold tracking-tight text-[#FFD60A]">
              {money(stats.bankrollTotal)} MXN
            </span>
            {signedIn && (
              <button
                aria-label="Editar bankroll"
                onClick={openBankrollEditor}
                className="grid size-7 place-items-center rounded-full border border-border bg-secondary text-muted-foreground"
              >
                <Pencil className="size-3.5" />
              </button>
            )}
          </div>
        </div>
      </header>

      {/* STATS */}
      <div className="mx-auto max-w-[1280px] px-4 pt-6 sm:px-6">
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <div className="surface relative overflow-hidden p-4 sm:p-5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                Bankroll Total
              </span>
              <DollarSign className="size-4 text-muted-foreground" />
            </div>
            <div className="mt-2 text-[22px] font-bold tracking-tight">
              {money(stats.bankrollTotal)} MXN
            </div>
            <div className="mt-1 flex items-center gap-1 text-[12px] text-success">
              <TrendingUp className="size-3.5" /> {stats.totalProfit >= 0 ? "+" : ""}
              {money(stats.totalProfit)}
            </div>
          </div>
          <div className="surface p-4 sm:p-5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                Profit Neto
              </span>
              <Activity className="size-4 text-muted-foreground" />
            </div>
            <div
              className={`mt-2 text-[22px] font-bold tracking-tight ${stats.totalProfit >= 0 ? "text-success" : "text-destructive"}`}
            >
              {stats.totalProfit >= 0 ? "+" : ""}
              {money(stats.totalProfit)}
            </div>
            <div className="mt-1 text-[12px] text-muted-foreground">
              ROI {stats.roi > 0 ? "+" : ""}
              {stats.roi}%
            </div>
          </div>
          <div className="surface p-4 sm:p-5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                Win Rate
              </span>
              <Target className="size-4 text-muted-foreground" />
            </div>
            <div className="mt-2 text-[22px] font-bold tracking-tight">{stats.winRate}%</div>
            <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-secondary">
              <div className="h-full bg-success" style={{ width: `${stats.winRate}%` }} />
            </div>
          </div>
          <div className="surface p-4 sm:p-5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                ROI Verificado
              </span>
              <BarChart3 className="size-4 text-muted-foreground" />
            </div>
            <div className="mt-2 text-[22px] font-bold tracking-tight text-primary">
              {stats.roi > 0 ? "+" : ""}
              {stats.roi}%
            </div>
            <div className="mt-1 text-[11px] text-muted-foreground">
              {stats.count} apuestas registradas
            </div>
          </div>
        </div>

        {signedIn && (
          <div className={`surface mt-4 p-4 ${paused ? "border-destructive" : ""}`} role="status">
            {paused ? (
              <>
                <div className="font-bold text-destructive">Pausa obligatoria de 24 horas</div>
                <p className="mt-1 text-sm">
                  No puedes registrar apuestas nuevas hasta{" "}
                  {new Date(control!.paused_until!).toLocaleString("es-MX")}. Puedes consultar tu
                  historial; los resultados oficiales siguen actualizándose.
                </p>
              </>
            ) : (
              <>
                <div className="font-bold">
                  Protección de banca · stop loss {control?.stop_loss_pct ?? 10}%
                </div>
                <p className="mt-1 text-sm text-muted-foreground">
                  Pérdida del ciclo: {money(Math.max(0, -cycleProfit))} / {money(lossLimit)}. Al
                  llegar al límite, pausa de 24 h. 1 unidad = {control?.unit_pct ?? 2}% del saldo
                  actual.
                </p>
              </>
            )}
            <div className="mt-3 flex flex-wrap gap-3">
              <label className="text-xs">
                Stop loss %{" "}
                <input
                  aria-label="Stop loss %"
                  type="number"
                  min="0.1"
                  max="100"
                  step="0.1"
                  disabled={paused}
                  value={riskInput}
                  onChange={(e) => setRiskInput(e.target.value)}
                  className="ml-1 w-16 rounded border border-border bg-secondary p-1"
                />
              </label>
              <label className="text-xs">
                1 unidad %{" "}
                <input
                  aria-label="1 unidad %"
                  type="number"
                  min="0.1"
                  max="100"
                  step="0.1"
                  disabled={paused}
                  value={unitInput}
                  onChange={(e) => setUnitInput(e.target.value)}
                  className="ml-1 w-16 rounded border border-border bg-secondary p-1"
                />
              </label>
              <button
                disabled={paused || !control}
                className="text-xs font-bold text-primary"
                onClick={async () => {
                  if (!userId) return;
                  const { error } = await supabase.rpc("save_bank_preferences", {
                    p_base: baseBankroll,
                    p_stop: Number(riskInput),
                    p_unit: Number(unitInput),
                  });
                  if (error) toast.error("Revisa los porcentajes o la pausa activa");
                  else {
                    await loadControl(userId);
                    toast.success("Protección actualizada");
                  }
                }}
              >
                Guardar protección
              </button>
              <button
                className="text-xs font-bold text-primary"
                onClick={() => {
                  if (userId) {
                    void loadBets(userId);
                    void loadControl(userId);
                    void loadPicks();
                  }
                }}
              >
                Actualizar resultados
              </button>
            </div>
          </div>
        )}

        {/* TABS */}
        <div className="mt-6 flex items-center gap-2">
          {(
            [
              { k: "picks", label: "Picks", icon: Zap },
              { k: "bankroll", label: "Mi Bankroll", icon: BarChart3, count: stats.count },
              { k: "chat", label: "Asistente IA", icon: MessageCircle },
            ] as const
          ).map((t) => (
            <button
              key={t.k}
              onClick={() => setTab(t.k)}
              className={`flex h-10 items-center gap-2 rounded-full border px-4 text-[13px] font-semibold transition ${
                tab === t.k
                  ? "gold-btn border-transparent"
                  : "border-border bg-card text-muted-foreground hover:bg-accent hover:text-foreground"
              }`}
            >
              <t.icon className="size-4" />
              {t.label}
              {"count" in t && t.count !== undefined && (
                <span className="ml-1 rounded-full bg-black/20 px-1.5 py-0.5 text-[10px] font-bold">
                  {t.count}
                </span>
              )}
            </button>
          ))}
          <div className="ml-auto hidden items-center gap-2 text-[11px] text-muted-foreground sm:flex">
            <Timer className="size-3.5" /> Datos en vivo
          </div>
        </div>
      </div>

      <main className="mx-auto max-w-[1280px] px-4 py-6 pb-24 sm:px-6">
        {/* PICKS */}
        {tab === "picks" && (
          <>
            {isAdmin && (
              <div className="surface mb-4 flex items-center justify-between p-4">
                <div>
                  <div className="font-bold">Panel de administración</div>
                  <div className="text-[12px] text-muted-foreground">
                    Publica, edita o elimina los picks de la comunidad.
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <Link
                    to="/admin"
                    className="flex h-10 items-center gap-2 rounded-xl border border-border px-4 text-[13px] font-semibold text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                  >
                    <Shield className="size-4" /> Panel completo
                  </Link>
                  <button
                    onClick={() => setEditing(emptyPick())}
                    className="gold-btn flex h-10 items-center gap-2 px-4 text-[13px]"
                  >
                    <Plus className="size-4" /> Nuevo pick
                  </button>
                </div>
              </div>
            )}

            <div className="mb-4 flex items-center justify-between">
              <button
                onClick={() => {
                  setParlayMode((v) => !v);
                  if (parlayMode) setParlayIds([]);
                }}
                className={`flex h-10 items-center gap-2 rounded-full border px-4 text-[13px] font-semibold transition ${
                  parlayMode
                    ? "gold-btn border-transparent"
                    : "border-border bg-card text-muted-foreground hover:bg-accent hover:text-foreground"
                }`}
              >
                <Layers className="size-4" />
                {parlayMode ? "Cancelar parlay" : "Armar Parlay"}
              </button>
              {parlayMode && (
                <span className="text-[12px] text-muted-foreground">
                  Toca los picks para combinarlos (mínimo 2)
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
              {picks.map((pick) => {
                return (
                  <div key={pick.id} className="surface group relative overflow-hidden">
                    <div className="flex items-center justify-between p-4">
                      <div className="flex items-center gap-2">
                        <span className="rounded-full border border-border bg-secondary px-2.5 py-1 text-[10px] font-extrabold tracking-wide text-muted-foreground">
                          {pick.league}
                        </span>
                        <span className="flex items-center gap-1 text-[10px] font-bold text-primary">
                          <Crown className="size-3" /> PICK OFICIAL DE XSAAC
                        </span>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="text-[11px] text-muted-foreground">{pick.event_time}</span>
                        {pick.verified && <Shield className="size-3.5 text-success" />}
                      </div>
                    </div>

                    <div className="px-4 pb-4">
                      <div className="text-[16px] font-bold leading-tight tracking-tight">
                        {pick.match}
                      </div>
                      <div className="mt-2 flex flex-wrap items-center gap-2">
                        <div className="flex items-center gap-2 rounded-full bg-secondary px-3 py-1.5 text-[13px] font-bold">
                          {pick.market}
                          <span className="rounded-full bg-background px-1.5 py-0.5 text-[11px]">
                            @{pick.odds}
                          </span>
                        </div>
                        <div
                          className={`rounded-full border px-2.5 py-1 text-[11px] font-bold ${
                            pick.confidence >= 9
                              ? "border-border bg-secondary text-success"
                              : "border-border bg-secondary text-muted-foreground"
                          }`}
                        >
                          Confianza {pick.confidence}/10
                        </div>
                      </div>

                      <div className="mt-3 rounded-xl border border-border bg-secondary p-3 text-[12.5px] leading-relaxed text-muted-foreground">
                        <div className="mb-1 flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide">
                          <Flame className="size-3.5 text-warning" /> Análisis exclusivo
                        </div>
                        {pick.analysis}
                      </div>

                      <div className="mt-3 grid grid-cols-2 gap-2">
                        <div className="rounded-xl border border-border bg-secondary p-2.5">
                          <div className="text-[10px] font-semibold uppercase text-muted-foreground">
                            Stake sugerido
                          </div>
                          <div className="mt-1 text-[13px] font-bold">{pick.stake}</div>
                        </div>
                        <div className="rounded-xl border border-border bg-secondary p-2.5">
                          <div className="text-[10px] font-semibold uppercase text-muted-foreground">
                            ROI histórico
                          </div>
                          <div className="mt-1 text-[13px] font-bold text-success">
                            +{pick.roi}%
                          </div>
                        </div>
                      </div>

                      {parlayMode ? (
                        <button
                          onClick={() => toggleParlayPick(pick)}
                          disabled={paused || Boolean(pick.result && pick.result !== "pending")}
                          className={`mt-4 flex h-11 w-full items-center justify-center gap-2 rounded-xl border text-[13px] font-semibold transition ${
                            parlayIds.includes(pick.id)
                              ? "gold-btn border-transparent"
                              : "border-border bg-card text-muted-foreground hover:bg-accent hover:text-foreground"
                          }`}
                        >
                          {parlayIds.includes(pick.id) ? (
                            <>
                              <Check className="size-4" /> En el parlay
                            </>
                          ) : (
                            <>
                              <Plus className="size-4" /> Agregar al parlay
                            </>
                          )}
                        </button>
                      ) : (
                        <button
                          onClick={() => void addToBankroll(pick)}
                          disabled={
                            following ||
                            paused ||
                            (signedIn && !control) ||
                            Boolean(pick.result && pick.result !== "pending")
                          }
                          className="gold-btn mt-4 flex h-11 w-full items-center justify-center gap-2 text-[13px] disabled:opacity-50 disabled:cursor-not-allowed"
                        >
                          <Plus className="size-4" />{" "}
                          {pick.result && pick.result !== "pending"
                            ? "Pick cerrado"
                            : `Seguir pick · ${money(stakeSuggestion)} (1u)`}
                        </button>
                      )}

                      {isAdmin && (
                        <div className="mt-2 flex gap-2">
                          <button
                            onClick={() => setEditing({ ...pick })}
                            className="flex h-9 flex-1 items-center justify-center gap-1.5 rounded-lg border border-border bg-secondary text-[12px] font-semibold hover:bg-accent"
                          >
                            <Pencil className="size-3.5" /> Editar
                          </button>
                          <button
                            onClick={() => deletePick(pick.id)}
                            className="flex h-9 flex-1 items-center justify-center gap-1.5 rounded-lg border border-border bg-secondary text-[12px] font-semibold text-destructive hover:bg-accent"
                          >
                            <Trash2 className="size-3.5" /> Borrar
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
              {picks.length === 0 && (
                <div className="surface p-6 text-center text-sm text-muted-foreground">
                  Todavía no hay picks publicados.
                </div>
              )}
            </div>

            {/* BARRA PARLAY */}
            {parlayMode && parlayIds.length > 0 && (
              <div className="surface sticky bottom-4 z-20 mt-6 flex flex-col gap-3 border-primary/40 p-4 shadow-2xl sm:flex-row sm:items-center">
                <div className="flex items-center gap-2">
                  <Layers className="size-4 text-primary" />
                  <span className="text-[13px] font-bold">Parlay x{parlayIds.length}</span>
                  <span className="rounded-full bg-secondary px-2.5 py-1 text-[12px] font-bold text-primary">
                    Cuota @{parlayOdds}
                  </span>
                </div>
                <div className="flex flex-1 items-center gap-2 sm:justify-end">
                  <div className="flex items-center gap-1 rounded-xl border border-border bg-secondary px-3 py-2">
                    <span className="text-[12px] text-muted-foreground">$</span>
                    <input
                      type="number"
                      min={1}
                      value={parlayStake}
                      onChange={(e) => setParlayStake(e.target.value)}
                      className="w-20 bg-transparent text-[13px] font-bold outline-none"
                      aria-label="Monto del parlay"
                    />
                  </div>
                  <div className="text-[12px] text-muted-foreground">
                    Ganas{" "}
                    <span className="font-bold text-success">
                      ${Math.round((Number(parlayStake) || 0) * (parlayOdds - 1))}
                    </span>
                  </div>
                  <button
                    onClick={addParlay}
                    disabled={parlayIds.length < 2 || paused || following || (signedIn && !control)}
                    className="gold-btn flex h-10 items-center gap-2 px-4 text-[13px] disabled:opacity-50"
                  >
                    <Plus className="size-4" /> Agregar parlay
                  </button>
                </div>
              </div>
            )}
          </>
        )}

        {/* BANKROLL */}
        {tab === "bankroll" && (
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-[1.2fr_0.8fr]">
            <div className="surface overflow-hidden">
              <div className="flex items-center justify-between border-b border-border p-5">
                <div>
                  <div className="font-bold tracking-tight">Historial verificado</div>
                  <div className="text-[11px] text-muted-foreground">
                    Resultados oficiales se actualizan cada 30 s; apuestas antiguas se liquidan
                    manualmente
                  </div>
                </div>
                <span className="rounded-full border border-border bg-secondary px-2.5 py-1 text-[11px] font-bold text-success">
                  {stats.roi > 0 ? "+" : ""}
                  {stats.roi}% ROI
                </span>
              </div>

              {!signedIn && (
                <div className="m-4 flex items-center justify-between rounded-xl border border-border bg-secondary p-3">
                  <div className="text-[13px]">
                    <span className="font-bold">Inicia sesión para guardar tu historial</span>
                    <span className="text-muted-foreground"> — se guarda en tu cuenta.</span>
                  </div>
                  <Link to="/auth" className="gold-btn flex h-8 items-center px-3 text-[12px]">
                    Entrar
                  </Link>
                </div>
              )}

              <div className="overflow-auto">
                <table className="w-full text-[12.5px]">
                  <thead className="border-b border-border text-[10px] uppercase tracking-wide text-muted-foreground">
                    <tr>
                      <th className="px-4 py-2.5 text-left font-semibold">Apuesta</th>
                      <th className="text-left font-semibold">Stake</th>
                      <th className="text-left font-semibold">Resultado</th>
                      <th className="pr-4 text-right font-semibold">Profit</th>
                    </tr>
                  </thead>
                  <tbody>
                    {bets.map((row) => (
                      <tr key={row.id} className="border-b border-border hover:bg-accent/40">
                        <td className="px-4 py-3">
                          <div className="max-w-[24ch] truncate font-semibold leading-tight">
                            {row.event}
                          </div>
                          <div className="text-[11px] text-muted-foreground">
                            {new Date(row.created_at).toLocaleDateString("es-MX")} • @{row.odds}
                          </div>
                        </td>
                        <td>
                          <div className="flex items-center gap-1">
                            <span className="text-muted-foreground">$</span>
                            <input
                              type="number"
                              min={0}
                              defaultValue={row.stake}
                              key={`${row.id}-${row.stake}`}
                              disabled={paused || row.result !== "pending"}
                              onBlur={(e) => void updateStake(row.id, e.target.value)}
                              className="h-7 w-20 rounded-md border border-border bg-secondary px-2 text-[12px] font-bold outline-none focus:border-primary"
                              aria-label="Cantidad apostada"
                            />
                          </div>
                        </td>
                        <td>
                          <div className="flex items-center gap-1">
                            {row.pick_ids?.length ? (
                              <span className="rounded-full border border-border px-2 py-1 text-[11px]">
                                {row.result === "pending"
                                  ? "Pendiente · oficial"
                                  : row.result === "void"
                                    ? "Nulo · oficial"
                                    : `${row.result === "win" ? "Win" : "Loss"} · oficial`}
                              </span>
                            ) : (
                              (["win", "loss", "pending", "void"] as ResultType[]).map((r) => (
                                <button
                                  key={r}
                                  onClick={() => updateResult(row.id, r)}
                                  className={`h-7 rounded-full border px-2.5 text-[11px] font-bold transition ${
                                    row.result === r
                                      ? r === "win"
                                        ? "border-success bg-success text-success-foreground"
                                        : r === "loss"
                                          ? "border-destructive bg-destructive text-destructive-foreground"
                                          : "gold-btn border-transparent"
                                      : "border-border bg-secondary text-muted-foreground hover:bg-accent"
                                  }`}
                                >
                                  {r === "win"
                                    ? "Win"
                                    : r === "loss"
                                      ? "Loss"
                                      : r === "void"
                                        ? "Nulo"
                                        : "Pend"}
                                </button>
                              ))
                            )}
                            <button
                              aria-label="Eliminar apuesta"
                              onClick={() => deleteBet(row.id)}
                              className="grid size-7 place-items-center rounded-full border border-border bg-secondary text-muted-foreground hover:bg-accent"
                            >
                              <Trash2 className="size-3.5" />
                            </button>
                          </div>
                        </td>
                        <td
                          className={`pr-4 text-right font-bold ${
                            row.result === "win"
                              ? "text-success"
                              : row.result === "loss"
                                ? "text-destructive"
                                : "text-muted-foreground"
                          }`}
                        >
                          {row.result === "pending"
                            ? "—"
                            : `${profitOf(row) >= 0 ? "+" : ""}${money(profitOf(row))}`}
                        </td>
                      </tr>
                    ))}
                    {bets.length === 0 && (
                      <tr>
                        <td colSpan={4} className="p-6 text-center text-muted-foreground">
                          Aún no registras apuestas. Agrega un pick para empezar.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>

              <div className="grid grid-cols-3 gap-3 border-t border-border p-4">
                <div>
                  <div className="text-[10px] font-semibold uppercase text-muted-foreground">
                    Profit total
                  </div>
                  <div
                    className={`text-[15px] font-bold ${stats.totalProfit >= 0 ? "text-success" : "text-destructive"}`}
                  >
                    {stats.totalProfit >= 0 ? "+" : ""}
                    {money(stats.totalProfit)}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] font-semibold uppercase text-muted-foreground">
                    Invertido
                  </div>
                  <div className="text-[15px] font-bold">{money(stats.totalStaked)}</div>
                </div>
                <div className="text-right">
                  <div className="text-[10px] font-semibold uppercase text-muted-foreground">
                    ROI real
                  </div>
                  <div className="text-[15px] font-bold text-primary">
                    {stats.roi > 0 ? "+" : ""}
                    {stats.roi}%
                  </div>
                </div>
              </div>
            </div>

            <div className="space-y-4">
              <div className="surface p-5">
                <h2 className="font-bold">Rachas y resumen</h2>
                <p className="mt-2 text-primary font-semibold">
                  {analytics.streak
                    ? `${analytics.streakResult === "win" ? "🔥" : "⚠️"} ${analytics.streak} ${analytics.streakResult === "win" ? "ganadas" : "perdidas"} seguidas`
                    : "Tu próxima apuesta inicia la racha"}
                </p>
                <div className="mt-4 grid grid-cols-2 gap-3">
                  {[
                    ["Esta semana", analytics.week],
                    ["Este mes", analytics.month],
                  ].map(([title, period]) => {
                    const summary = period as typeof analytics.week;
                    return (
                      <div key={String(title)} className="rounded-xl border border-border p-3">
                        <div className="text-xs text-muted-foreground">{String(title)}</div>
                        <div
                          className={`mt-1 font-bold ${summary.profit < 0 ? "text-destructive" : "text-success"}`}
                        >
                          {money(summary.profit)}
                        </div>
                        <p className="mt-1 text-xs">
                          {summary.count} liquidadas · ROI {summary.roi.toFixed(1)}%
                        </p>
                      </div>
                    );
                  })}
                </div>
                <p className="mt-2 text-[11px] text-muted-foreground">
                  Semana de lunes a domingo. Fechas de liquidación en tu hora local.
                </p>
              </div>
              <div className="surface p-5">
                <div className="font-bold">Evolución diaria del bank</div>
                <div className="mt-1 text-[12px] text-muted-foreground">
                  Saldo al cierre de cada día · pendientes sin liquidar no alteran el saldo
                </div>
                <div className="mt-4 h-[220px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={chartData} margin={{ top: 8, right: 8, left: -18, bottom: 0 }}>
                      <defs>
                        <linearGradient id="profitFill" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor="var(--color-primary)" stopOpacity={0.45} />
                          <stop offset="100%" stopColor="var(--color-primary)" stopOpacity={0} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid strokeDasharray="3 3" stroke="var(--color-border)" />
                      <XAxis
                        dataKey="name"
                        tick={{ fontSize: 11, fill: "var(--color-muted-foreground)" }}
                        axisLine={false}
                        tickLine={false}
                      />
                      <YAxis
                        domain={["auto", "auto"]}
                        tick={{ fontSize: 11, fill: "var(--color-muted-foreground)" }}
                        axisLine={false}
                        tickLine={false}
                        width={54}
                      />
                      <Tooltip
                        contentStyle={{
                          background: "var(--color-card)",
                          border: "1px solid var(--color-border)",
                          borderRadius: 12,
                          fontSize: 12,
                          color: "var(--color-foreground)",
                        }}
                        formatter={(value: number) => [`${money(Number(value))} MXN`, "Saldo"]}
                        labelFormatter={(_l, p) => p?.[0]?.payload?.label ?? ""}
                      />
                      <Area
                        isAnimationActive={false}
                        type="monotone"
                        dataKey="balance"
                        stroke="var(--color-primary)"
                        strokeWidth={2.4}
                        fill="url(#profitFill)"
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              </div>
              {[
                ["Resultados por liga", analytics.leagues],
                ["Resultados por mercado", analytics.markets],
              ].map(([title, groups]) => (
                <div key={String(title)} className="surface p-5">
                  <h2 className="font-bold">{String(title)}</h2>
                  <div className="mt-3 overflow-auto">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="text-muted-foreground">
                          <th className="text-left">Grupo</th>
                          <th>W / L</th>
                          <th>ROI</th>
                          <th className="text-right">Profit</th>
                        </tr>
                      </thead>
                      <tbody>
                        {(groups as typeof analytics.leagues).map((g) => (
                          <tr key={g.name} className="border-t border-border">
                            <td className="py-3 pr-2">{g.name}</td>
                            <td className="text-center">
                              {g.wins} / {g.losses}
                            </td>
                            <td className="text-center">{g.roi.toFixed(1)}%</td>
                            <td
                              className={`text-right ${g.profit < 0 ? "text-destructive" : "text-success"}`}
                            >
                              {money(g.profit)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    {!(groups as typeof analytics.leagues).length && (
                      <p className="mt-3 text-muted-foreground">Aún no hay apuestas liquidadas.</p>
                    )}
                  </div>
                  <p className="mt-2 text-[11px] text-muted-foreground">
                    Las apuestas antiguas sin datos aparecen en Sin clasificar; parlays en su propio
                    grupo.
                  </p>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* CHAT */}
        {tab === "chat" && (
          <div className="grid gap-4">
            <Link to="/chat" className="surface flex items-center gap-4 p-6 hover:bg-accent/30">
              <Bot className="size-8 text-primary" />
              <div>
                <div className="font-bold">Coach BetRoll (IA)</div>
                <div className="text-[13px] text-muted-foreground">
                  Asistente de bankroll, límites y gestión de riesgo.
                </div>
              </div>
            </Link>
          </div>
        )}
      </main>

      {/* MODAL EDITAR BANKROLL */}
      {bankrollModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div
            className="absolute inset-0 bg-black/70 backdrop-blur-md"
            onClick={() => setBankrollModal(false)}
          />
          <div className="surface relative w-full max-w-[400px] p-6">
            <div className="flex items-center justify-between">
              <div className="text-lg font-bold">Editar mi bankroll</div>
              <button
                aria-label="Cerrar"
                onClick={() => setBankrollModal(false)}
                className="grid size-9 place-items-center rounded-full border border-border bg-secondary hover:bg-accent"
              >
                <X className="size-4" />
              </button>
            </div>
            <label className="mt-4 block text-xs font-semibold text-muted-foreground">
              Total de fondos (MXN)
              <input
                className="field mt-1"
                type="number"
                min={0}
                step="any"
                value={bankrollInput}
                onChange={(e) => setBankrollInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") saveBankroll();
                }}
                autoFocus
              />
            </label>
            <button onClick={saveBankroll} className="gold-btn mt-5 h-11 w-full text-[14px]">
              Guardar
            </button>
          </div>
        </div>
      )}

      {/* MODAL ADMIN PICK */}
      {editing && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div
            className="absolute inset-0 bg-black/70 backdrop-blur-md"
            onClick={() => setEditing(null)}
          />
          <div className="surface relative max-h-[90vh] w-full max-w-[520px] overflow-auto p-6">
            <div className="flex items-center justify-between">
              <div className="text-lg font-bold">{editing.id ? "Editar pick" : "Nuevo pick"}</div>
              <button
                aria-label="Cerrar"
                onClick={() => setEditing(null)}
                className="grid size-9 place-items-center rounded-full border border-border bg-secondary hover:bg-accent"
              >
                <X className="size-4" />
              </button>
            </div>

            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              <label className="text-xs font-semibold text-muted-foreground">
                Liga
                <input
                  className="field mt-1"
                  value={editing.league}
                  onChange={(e) => setEditing({ ...editing, league: e.target.value })}
                />
              </label>
              <label className="text-xs font-semibold text-muted-foreground sm:col-span-2">
                Partido
                <input
                  className="field mt-1"
                  value={editing.match}
                  onChange={(e) => setEditing({ ...editing, match: e.target.value })}
                />
              </label>
              <label className="text-xs font-semibold text-muted-foreground">
                Mercado
                <input
                  className="field mt-1"
                  value={editing.market}
                  onChange={(e) => setEditing({ ...editing, market: e.target.value })}
                />
              </label>
              <label className="text-xs font-semibold text-muted-foreground">
                Cuota
                <input
                  className="field mt-1"
                  type="number"
                  step="0.01"
                  value={editing.odds}
                  onChange={(e) => setEditing({ ...editing, odds: Number(e.target.value) })}
                />
              </label>
              <label className="text-xs font-semibold text-muted-foreground">
                Stake sugerido
                <input
                  className="field mt-1"
                  value={editing.stake}
                  onChange={(e) => setEditing({ ...editing, stake: e.target.value })}
                />
              </label>
              <label className="text-xs font-semibold text-muted-foreground">
                Confianza (1-10)
                <input
                  className="field mt-1"
                  type="number"
                  min={1}
                  max={10}
                  value={editing.confidence}
                  onChange={(e) => setEditing({ ...editing, confidence: Number(e.target.value) })}
                />
              </label>
              <label className="text-xs font-semibold text-muted-foreground">
                ROI histórico (%)
                <input
                  className="field mt-1"
                  type="number"
                  step="0.1"
                  value={editing.roi}
                  onChange={(e) => setEditing({ ...editing, roi: Number(e.target.value) })}
                />
              </label>
              <label className="text-xs font-semibold text-muted-foreground">
                Horario
                <input
                  className="field mt-1"
                  value={editing.event_time}
                  onChange={(e) => setEditing({ ...editing, event_time: e.target.value })}
                />
              </label>
              <label className="text-xs font-semibold text-muted-foreground sm:col-span-2">
                Análisis
                <textarea
                  className="field mt-1 min-h-24"
                  value={editing.analysis}
                  onChange={(e) => setEditing({ ...editing, analysis: e.target.value })}
                />
              </label>
              <label className="flex items-center gap-2 text-xs font-semibold text-muted-foreground">
                <input
                  type="checkbox"
                  checked={editing.verified}
                  onChange={(e) => setEditing({ ...editing, verified: e.target.checked })}
                />
                Verificado
              </label>
              <label className="flex items-center gap-2 text-xs font-semibold text-muted-foreground">
                <input
                  type="checkbox"
                  checked={editing.is_active}
                  onChange={(e) => setEditing({ ...editing, is_active: e.target.checked })}
                />
                Visible para la comunidad
              </label>
            </div>

            <button onClick={savePick} className="gold-btn mt-5 h-11 w-full text-[14px]">
              Guardar pick
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
