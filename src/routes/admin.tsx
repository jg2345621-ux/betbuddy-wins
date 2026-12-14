import { useCallback, useEffect, useMemo, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import {
  ArrowLeft,
  Check,
  Eye,
  EyeOff,
  ImagePlus,
  Loader2,
  Pencil,
  Plus,
  Search,
  Shield,
  Trash2,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/lib/supabase";

export const Route = createFileRoute("/admin")({
  head: () => ({
    meta: [
      { title: "Panel admin — XSAAC BANKROLL" },
      {
        name: "description",
        content:
          "Panel de administración de xsaac: importa capturas, publica, edita, activa y elimina picks de la comunidad.",
      },
      { property: "og:title", content: "Panel admin — XSAAC BANKROLL" },
      {
        property: "og:description",
        content: "Gestión completa e importación de picks para la comunidad de xsaac.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: AdminPage,
});

type PickType = "free";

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
  created_at: string;
  result?: string;
};

type Draft = Omit<Pick, "id" | "created_at"> & { id?: string };
type ImportedPick = Omit<Draft, "id" | "type" | "verified" | "is_active">;

const emptyDraft = (): Draft => ({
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

type ProfileRow = {
  user_id: string;
  email: string | null;
  display_name: string;
  bankroll_total: number;
  created_at: string;
};

type BetRow = {
  id: string;
  user_id: string | null;
  event: string;
  stake: number;
  odds: number;
  result: string;
  created_at: string;
};

function AdminPage() {
  const [checking, setChecking] = useState(true);
  const [isAdmin, setIsAdmin] = useState(false);
  const [tab, setTab] = useState<"picks" | "users" | "bets">("picks");
  const [profiles, setProfiles] = useState<ProfileRow[]>([]);
  const [suspended, setSuspended] = useState<Set<string>>(new Set());
  const [oldBets, setOldBets] = useState<BetRow[]>([]);
  const [picks, setPicks] = useState<Pick[]>([]);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);
  const [q, setQ] = useState("");
  const [importOpen, setImportOpen] = useState(false);
  const [importFile, setImportFile] = useState<File | null>(null);
  const [importPreview, setImportPreview] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const [importedPicks, setImportedPicks] = useState<Draft[]>([]);

  useEffect(() => {
    let alive = true;
    void (async () => {
      const { data } = await supabase.auth.getSession();
      const uid = data.session?.user.id;
      if (!uid) {
        if (alive) {
          setIsAdmin(false);
          setChecking(false);
        }
        return;
      }
      const { data: roles } = await supabase.from("user_roles").select("role").eq("user_id", uid);
      if (!alive) return;
      setIsAdmin(Boolean(roles?.some((r) => r.role === "admin")));
      setChecking(false);
    })();
    return () => {
      alive = false;
    };
  }, []);

  const load = useCallback(async () => {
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

  const loadUsers = useCallback(async () => {
    const [{ data, error }, { data: susp }] = await Promise.all([
      supabase.from("profiles").select("*").order("created_at", { ascending: false }),
      supabase.from("suspended_users").select("user_id"),
    ]);
    if (error) {
      toast.error("No se pudieron cargar los usuarios");
      return;
    }
    setProfiles((data ?? []) as unknown as ProfileRow[]);
    setSuspended(new Set((susp ?? []).map((s) => s.user_id)));
  }, []);

  const toggleActive = async (row: ProfileRow) => {
    const isSusp = suspended.has(row.user_id);
    const { error } = isSusp
      ? await supabase.from("suspended_users").delete().eq("user_id", row.user_id)
      : await supabase.from("suspended_users").insert({ user_id: row.user_id });
    if (error) {
      toast.error("No se pudo cambiar el estado");
      return;
    }
    setSuspended((prev) => {
      const next = new Set(prev);
      if (isSusp) next.delete(row.user_id);
      else next.add(row.user_id);
      return next;
    });
    toast.success(isSusp ? "Usuario activado" : "Usuario desactivado");
  };

  const loadOldBets = useCallback(async () => {
    const { data, error } = await supabase
      .from("bets")
      .select("*")
      .order("created_at", { ascending: false });
    if (error) {
      toast.error("No se pudieron cargar los picks antiguos");
      return;
    }
    setOldBets((data ?? []) as unknown as BetRow[]);
  }, []);

  const removeBet = async (id: string) => {
    if (!confirm("¿Borrar?")) return;
    const { error } = await supabase.from("bets").delete().eq("id", id);
    if (error) {
      toast.error("No se pudo eliminar el pick");
      return;
    }
    setOldBets((prev) => prev.filter((b) => b.id !== id));
    toast.success("Pick eliminado");
  };

  const closeImporter = () => {
    setImportOpen(false);
    setImportFile(null);
    setImportPreview(null);
    setImportedPicks([]);
  };

  const chooseImportFile = (file: File | undefined) => {
    if (!file) return;
    if (!["image/png", "image/jpeg", "image/webp"].includes(file.type)) {
      toast.error("Usa una imagen PNG, JPG o WebP");
      return;
    }
    if (file.size > 8 * 1024 * 1024) {
      toast.error("La imagen no puede superar 8 MB");
      return;
    }
    setImportFile(file);
    setImportPreview(URL.createObjectURL(file));
    setImportedPicks([]);
  };

  useEffect(() => {
    return () => {
      if (importPreview) URL.revokeObjectURL(importPreview);
    };
  }, [importPreview]);

  const analyzeCapture = async () => {
    if (!importFile || importing) return;
    setImporting(true);
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const token = sessionData.session?.access_token;
      if (!token) {
        toast.error("Inicia sesión de nuevo");
        return;
      }
      const form = new FormData();
      form.append("image", importFile);
      const response = await fetch("/api/admin/import-picks", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: form,
      });
      const data = (await response.json().catch(() => ({}))) as {
        picks?: ImportedPick[];
        error?: string;
      };
      if (!response.ok) {
        toast.error(data.error ?? "No se pudo leer la captura");
        return;
      }
      const rows = (data.picks ?? []).map((pick) => ({
        ...emptyDraft(),
        ...pick,
        type: "free" as const,
        verified: false,
        is_active: true,
      }));
      setImportedPicks(rows);
      if (rows.length === 0) toast.info("No encontré picks en la captura");
      else
        toast.success(
          `${rows.length} ${rows.length === 1 ? "pick detectado" : "picks detectados"}. Revísalos antes de publicar.`,
        );
    } catch {
      toast.error("No se pudo conectar con el lector de capturas");
    } finally {
      setImporting(false);
    }
  };

  const updateImported = (index: number, patch: Partial<Draft>) => {
    setImportedPicks((prev) => prev.map((pick, i) => (i === index ? { ...pick, ...patch } : pick)));
  };

  const importIssues = (p: Draft) => {
    const missing: string[] = [];
    if (!p.match.trim()) missing.push("partido");
    if (!p.market.trim()) missing.push("mercado");
    if (!Number.isFinite(p.odds) || p.odds < 1.01) missing.push("cuota");
    return missing;
  };

  const publishImported = async () => {
    if (importedPicks.length === 0 || saving) return;
    const problems = importedPicks
      .map((p, i) => {
        const missing = importIssues(p);
        return missing.length ? `Pick ${i + 1}: ${missing.join(", ")}` : null;
      })
      .filter(Boolean);
    if (problems.length) {
      toast.error("Faltan datos antes de publicar", {
        description: problems.slice(0, 4).join(" · ") + (problems.length > 4 ? ` · y ${problems.length - 4} más` : ""),
      });
      return;
    }
    setSaving(true);
    const payload = importedPicks.map(({ id: _id, ...pick }) => ({
      ...pick,
      type: "free" as const,
    }));
    const { error } = await supabase.from("picks").insert(payload);
    setSaving(false);
    if (error) {
      toast.error("No se pudieron publicar los picks");
      return;
    }
    const count = importedPicks.length;
    closeImporter();
    await load();
    toast.success(`${count} ${count === 1 ? "pick publicado" : "picks publicados"}`);
  };

  useEffect(() => {
    if (!isAdmin) return;
    void load();
    void loadUsers();
    void loadOldBets();
  }, [isAdmin, load, loadUsers, loadOldBets]);

  const save = async () => {
    if (!draft) return;
    if (!draft.match.trim() || !draft.market.trim()) {
      toast.error("Completa el partido y el mercado");
      return;
    }
    setSaving(true);
    const { id, ...payload } = draft;
    const cleanPayload = { ...payload, type: "free" as const };
    const res = id
      ? await supabase.from("picks").update(cleanPayload).eq("id", id)
      : await supabase.from("picks").insert(cleanPayload);
    setSaving(false);
    if (res.error) {
      toast.error("No se pudo guardar el pick");
      return;
    }
    setDraft(null);
    await load();
    toast.success(id ? "Pick actualizado" : "Pick publicado");
  };

  const toggle = async (pick: Pick, field: "is_active" | "verified") => {
    const next = !pick[field];
    setPicks((prev) => prev.map((p) => (p.id === pick.id ? { ...p, [field]: next } : p)));
    const patch = field === "is_active" ? { is_active: next } : { verified: next };
    const { error } = await supabase.from("picks").update(patch).eq("id", pick.id);
    if (error) {
      toast.error("No se pudo actualizar");
      void load();
    }
  };

  const remove = async (pick: Pick) => {
    if (!confirm(`¿Eliminar el pick "${pick.match}"?`)) return;
    const { error } = await supabase.from("picks").delete().eq("id", pick.id);
    if (error) {
      toast.error("No se pudo eliminar el pick");
      return;
    }
    setPicks((prev) => prev.filter((p) => p.id !== pick.id));
    toast.success("Pick eliminado");
  };

  const visible = useMemo(() => {
    const term = q.trim().toLowerCase();
    return picks.filter((p) => {
      if (!term) return true;
      return `${p.match} ${p.league} ${p.market}`.toLowerCase().includes(term);
    });
  }, [picks, q]);

  const stats = useMemo(
    () => ({
      total: picks.length,
      activos: picks.filter((p) => p.is_active).length,
      roi: picks.length
        ? Math.round((picks.reduce((a, p) => a + Number(p.roi || 0), 0) / picks.length) * 10) / 10
        : 0,
    }),
    [picks],
  );

  if (checking) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <Loader2 className="size-6 animate-spin text-primary" />
      </div>
    );
  }

  if (!isAdmin) {
    return (
      <div className="flex min-h-screen items-center justify-center px-4">
        <div className="surface max-w-sm p-6 text-center">
          <Shield className="mx-auto size-8 text-primary" />
          <h1 className="mt-3 text-lg font-bold">Zona restringida</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Necesitas una cuenta de administrador de xsaac para entrar aquí.
          </p>
          <Link to="/" className="gold-btn mt-4 inline-flex h-10 items-center px-4 text-[13px]">
            Volver al dashboard
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-40 border-b border-border bg-background/80 backdrop-blur-xl">
        <div className="mx-auto flex max-w-[1280px] items-center gap-3 px-4 py-3 sm:px-6">
          <Link
            to="/"
            className="flex size-9 items-center justify-center rounded-lg border border-border text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            aria-label="Volver"
          >
            <ArrowLeft className="size-4" />
          </Link>
          <div>
            <h1 className="text-[15px] font-bold tracking-tight">
              Panel <span className="gold-text">admin</span>
            </h1>
            <p className="text-[11px] text-muted-foreground">Gestión de picks de xsaac</p>
          </div>
          <div className="ml-auto flex items-center gap-2">
            <button
              onClick={() => setImportOpen(true)}
              className="flex h-10 items-center gap-2 rounded-xl border border-border bg-card px-4 text-[13px] font-semibold text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            >
              <ImagePlus className="size-4" /> Importar captura
            </button>
            <button
              onClick={() => setDraft(emptyDraft())}
              className="gold-btn flex h-10 items-center gap-2 px-4 text-[13px]"
            >
              <Plus className="size-4" /> Nuevo pick
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-[1280px] px-4 py-6 pb-24 sm:px-6">
        <div className="mb-5 flex gap-2 overflow-x-auto">
          {(
            [
              ["picks", "Picks"],
              ["users", "Usuarios"],
              ["bets", "Picks antiguos"],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              onClick={() => setTab(key)}
              className={`h-10 shrink-0 rounded-xl border px-4 text-[13px] font-semibold transition-colors ${
                tab === key
                  ? "border-primary bg-primary text-primary-foreground"
                  : "border-border bg-card text-muted-foreground hover:bg-accent hover:text-foreground"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {tab === "users" && (
          <div className="surface overflow-x-auto">
            <table className="w-full min-w-[640px] text-left text-sm">
              <thead className="border-b border-border text-[11px] tracking-wide text-muted-foreground uppercase">
                <tr>
                  <th className="px-4 py-3">Correo</th>
                  <th className="px-4 py-3">Bankroll</th>
                  <th className="px-4 py-3">Estado</th>
                </tr>
              </thead>
              <tbody>
                {profiles.map((u) => (
                  <tr key={u.user_id} className="border-b border-border/60 last:border-0">
                    <td className="px-4 py-3 font-semibold">{u.email ?? u.display_name}</td>
                    <td className="px-4 py-3">
                      ${Number(u.bankroll_total ?? 0).toLocaleString("es-MX")}
                    </td>
                    <td className="px-4 py-3">
                      <button
                        type="button"
                        onClick={() => void toggleActive(u)}
                        className={`rounded-full px-3 py-1.5 text-xs font-bold ${
                          suspended.has(u.user_id)
                            ? "bg-destructive/15 text-destructive"
                            : "bg-primary/15 text-primary"
                        }`}
                      >
                        {suspended.has(u.user_id) ? "Desactivado" : "Activo"}
                      </button>
                    </td>
                  </tr>
                ))}
                {profiles.length === 0 && (
                  <tr>
                    <td
                      colSpan={3}
                      className="px-4 py-10 text-center text-sm text-muted-foreground"
                    >
                      Aún no hay usuarios registrados.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}

        {tab === "bets" && (
          <div className="surface overflow-x-auto">
            <table className="w-full min-w-[640px] text-left text-sm">
              <thead className="border-b border-border text-[11px] tracking-wide text-muted-foreground uppercase">
                <tr>
                  <th className="px-4 py-3">Evento</th>
                  <th className="px-4 py-3">Stake</th>
                  <th className="px-4 py-3">Cuota</th>
                  <th className="px-4 py-3">Resultado</th>
                  <th className="px-4 py-3 text-right">Acciones</th>
                </tr>
              </thead>
              <tbody>
                {oldBets.map((b) => (
                  <tr key={b.id} className="border-b border-border/60 last:border-0">
                    <td className="px-4 py-3 font-semibold">{b.event || "—"}</td>
                    <td className="px-4 py-3">${Number(b.stake).toLocaleString("es-MX")}</td>
                    <td className="px-4 py-3">{Number(b.odds).toFixed(2)}</td>
                    <td className="px-4 py-3 text-muted-foreground">{b.result}</td>
                    <td className="px-4 py-3">
                      <div className="flex justify-end">
                        <button
                          onClick={() => void removeBet(b.id)}
                          aria-label="Eliminar"
                          className="rounded-md border border-border p-2 text-muted-foreground transition-colors hover:bg-destructive/15 hover:text-destructive"
                        >
                          <Trash2 className="size-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
                {oldBets.length === 0 && (
                  <tr>
                    <td
                      colSpan={5}
                      className="px-4 py-10 text-center text-sm text-muted-foreground"
                    >
                      No hay picks registrados.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}

        {tab === "picks" && (
          <>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              {[
                { label: "Picks totales", value: stats.total },
                { label: "Activos", value: stats.activos },
                { label: "ROI promedio", value: `${stats.roi}%` },
              ].map((s) => (
                <div key={s.label} className="surface p-4">
                  <div className="text-[11px] text-muted-foreground">{s.label}</div>
                  <div className="mt-1 text-2xl font-bold tracking-tight">{s.value}</div>
                </div>
              ))}
            </div>

            <div className="mt-5 flex flex-col gap-3 sm:flex-row sm:items-center">
              <div className="relative flex-1">
                <Search className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
                <input
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  placeholder="Buscar partido, liga o mercado…"
                  className="h-11 w-full rounded-xl border border-border bg-card pr-3 pl-9 text-sm outline-none focus:border-primary"
                />
              </div>
            </div>

            <div className="surface mt-4 overflow-x-auto">
              <table className="w-full min-w-[860px] text-left text-sm">
                <thead className="border-b border-border text-[11px] tracking-wide text-muted-foreground uppercase">
                  <tr>
                    <th className="px-4 py-3">Partido</th>
                    <th className="px-4 py-3">Mercado</th>
                    <th className="px-4 py-3">Cuota</th>
                    <th className="px-4 py-3">ROI</th>
                    <th className="px-4 py-3">Estado</th>
                    <th className="px-4 py-3 text-right">Acciones</th>
                  </tr>
                </thead>
                <tbody>
                  {visible.map((p) => (
                    <tr key={p.id} className="border-b border-border/60 last:border-0">
                      <td className="px-4 py-3">
                        <div className="font-semibold">{p.match || "—"}</div>
                        <div className="text-[11px] text-muted-foreground">
                          {p.league} {p.event_time && `· ${p.event_time}`}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-muted-foreground">{p.market}</td>
                      <td className="px-4 py-3 font-bold">{Number(p.odds).toFixed(2)}</td>
                      <td
                        className={`px-4 py-3 font-semibold ${Number(p.roi) >= 0 ? "text-success" : "text-destructive"}`}
                      >
                        {Number(p.roi)}%
                      </td>
                      <td className="px-4 py-3">
                        <label className="mb-2 block text-[11px] text-muted-foreground">
                          Resultado confirmado
                          <select
                            aria-label={`Resultado de ${p.match}`}
                            value={p.result ?? "pending"}
                            className="ml-2 rounded border border-border bg-secondary p-1"
                            onChange={async (e) => {
                              const result = e.target.value;
                              if (
                                !confirm(
                                  "¿Confirmar este resultado? Se actualizarán las apuestas seguidas.",
                                )
                              )
                                return;
                              const { error } = await supabase
                                .from("picks")
                                .update({ result })
                                .eq("id", p.id);
                              if (error) toast.error("No se pudo confirmar el resultado");
                              else {
                                await load();
                                toast.success("Resultado confirmado y apuestas actualizadas");
                              }
                            }}
                          >
                            <option value="pending">Pendiente</option>
                            <option value="win">Win</option>
                            <option value="loss">Loss</option>
                            <option value="void">Nulo</option>
                          </select>
                        </label>
                        <div className="flex gap-2">
                          <button
                            onClick={() => void toggle(p, "is_active")}
                            title={p.is_active ? "Activo" : "Oculto"}
                            className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-semibold transition-colors ${
                              p.is_active
                                ? "border-success/40 text-success"
                                : "border-border text-muted-foreground"
                            }`}
                          >
                            {p.is_active ? (
                              <Eye className="size-3" />
                            ) : (
                              <EyeOff className="size-3" />
                            )}
                            {p.is_active ? "Activo" : "Oculto"}
                          </button>
                          <button
                            onClick={() => void toggle(p, "verified")}
                            title="Verificado"
                            className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-semibold transition-colors ${
                              p.verified
                                ? "border-primary/40 text-primary"
                                : "border-border text-muted-foreground"
                            }`}
                          >
                            <Check className="size-3" /> Verificado
                          </button>
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex justify-end gap-2">
                          <button
                            onClick={() => {
                              const { id, created_at, ...rest } = p;
                              setDraft({ ...rest, id });
                            }}
                            aria-label="Editar"
                            className="rounded-md border border-border p-2 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                          >
                            <Pencil className="size-3.5" />
                          </button>
                          <button
                            onClick={() => void remove(p)}
                            aria-label="Eliminar"
                            className="rounded-md border border-border p-2 text-muted-foreground transition-colors hover:bg-destructive/15 hover:text-destructive"
                          >
                            <Trash2 className="size-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                  {visible.length === 0 && (
                    <tr>
                      <td
                        colSpan={6}
                        className="px-4 py-10 text-center text-sm text-muted-foreground"
                      >
                        No hay picks que coincidan con tu búsqueda.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </>
        )}
      </main>

      {importOpen && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-4 backdrop-blur-sm sm:items-center">
          <div className="surface relative max-h-[92vh] w-full max-w-4xl overflow-y-auto p-5 sm:p-6">
            <button
              onClick={closeImporter}
              aria-label="Cerrar importador"
              className="absolute top-4 right-4 rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            >
              <X className="size-4" />
            </button>
            <div className="flex items-center gap-2 text-lg font-bold">
              <ImagePlus className="size-5 text-primary" /> Importar picks desde captura
            </div>
            <p className="mt-1 pr-8 text-sm text-muted-foreground">
              Sube una imagen clara, revisa los datos detectados y publica todo en el mismo enlace.
            </p>

            {importedPicks.length === 0 ? (
              <div className="mt-5">
                <label className="flex min-h-48 cursor-pointer flex-col items-center justify-center rounded-2xl border border-dashed border-border bg-secondary/50 p-5 text-center transition-colors hover:border-primary">
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    className="sr-only"
                    onChange={(e) => chooseImportFile(e.target.files?.[0])}
                  />
                  {importPreview ? (
                    <img
                      src={importPreview}
                      alt="Captura de picks seleccionada"
                      className="max-h-72 max-w-full rounded-xl border border-border object-contain"
                    />
                  ) : (
                    <>
                      <ImagePlus className="size-9 text-primary" />
                      <span className="mt-3 text-sm font-semibold">Selecciona una captura</span>
                      <span className="mt-1 text-xs text-muted-foreground">
                        PNG, JPG o WebP · máximo 8 MB
                      </span>
                    </>
                  )}
                </label>
                {importFile && (
                  <p className="mt-2 truncate text-center text-xs text-muted-foreground">
                    {importFile.name}
                  </p>
                )}
                <button
                  onClick={() => void analyzeCapture()}
                  disabled={!importFile || importing}
                  className="gold-btn mt-5 flex h-11 w-full items-center justify-center gap-2 text-[14px] disabled:opacity-60"
                >
                  {importing ? (
                    <Loader2 className="size-4 animate-spin" />
                  ) : (
                    <ImagePlus className="size-4" />
                  )}
                  {importing ? "Leyendo captura…" : "Detectar picks"}
                </button>
              </div>
            ) : (
              <div className="mt-5">
                <div className="rounded-xl border border-primary/30 bg-primary/10 p-3 text-sm">
                  <strong>
                    {importedPicks.length}{" "}
                    {importedPicks.length === 1 ? "pick detectado" : "picks detectados"}.
                  </strong>{" "}
                  Corrige lo necesario o elimina cualquier fila antes de publicar.
                  {importedPicks.some(
                    (pick) => !pick.match.trim() || !pick.market.trim() || pick.odds < 1.01,
                  ) && (
                    <p className="mt-2 text-xs text-muted-foreground">
                      Completa los campos vacíos y reemplaza las cuotas 0 antes de publicar.
                    </p>
                  )}
                </div>
                <div className="mt-4 space-y-3">
                  {importedPicks.map((pick, index) => (
                    <div key={index} className="rounded-2xl border border-border bg-card p-4">
                      <div className="mb-3 flex items-center justify-between">
                        <span className="text-xs font-bold text-primary">Pick {index + 1}</span>
                        <button
                          onClick={() =>
                            setImportedPicks((prev) => prev.filter((_, i) => i !== index))
                          }
                          aria-label={`Quitar pick ${index + 1}`}
                          className="rounded-md border border-border p-2 text-muted-foreground hover:bg-destructive/15 hover:text-destructive"
                        >
                          <Trash2 className="size-3.5" />
                        </button>
                      </div>
                      <div className="grid grid-cols-2 gap-3">
                        <Field label="Liga">
                          <input
                            value={pick.league}
                            onChange={(e) => updateImported(index, { league: e.target.value })}
                            className={inputCls}
                          />
                        </Field>
                        <Field label="Horario">
                          <input
                            value={pick.event_time}
                            onChange={(e) => updateImported(index, { event_time: e.target.value })}
                            className={inputCls}
                          />
                        </Field>
                        <Field label="Partido" full>
                          <input
                            value={pick.match}
                            onChange={(e) => updateImported(index, { match: e.target.value })}
                            className={`${inputCls} ${!pick.match.trim() ? "border-destructive ring-1 ring-destructive" : ""}`}
                          />
                        </Field>
                        <Field label="Mercado" full>
                          <input
                            value={pick.market}
                            onChange={(e) => updateImported(index, { market: e.target.value })}
                            className={`${inputCls} ${!pick.market.trim() ? "border-destructive ring-1 ring-destructive" : ""}`}
                          />
                        </Field>
                        <Field label="Cuota">
                          <input
                            type="number"
                            min="1.01"
                            step="0.01"
                            value={pick.odds}
                            onChange={(e) =>
                              updateImported(index, { odds: Number(e.target.value) })
                            }
                            className={`${inputCls} ${!Number.isFinite(pick.odds) || pick.odds < 1.01 ? "border-destructive ring-1 ring-destructive" : ""}`}
                          />
                        </Field>
                        <Field label="Stake">
                          <input
                            value={pick.stake}
                            onChange={(e) => updateImported(index, { stake: e.target.value })}
                            className={inputCls}
                          />
                        </Field>
                        <Field label="Confianza (1-10)">
                          <input
                            type="number"
                            min="1"
                            max="10"
                            value={pick.confidence}
                            onChange={(e) =>
                              updateImported(index, { confidence: Number(e.target.value) })
                            }
                            className={inputCls}
                          />
                        </Field>
                        <Field label="ROI (%)">
                          <input
                            type="number"
                            step="0.1"
                            value={pick.roi}
                            onChange={(e) => updateImported(index, { roi: Number(e.target.value) })}
                            className={inputCls}
                          />
                        </Field>
                        <Field label="Análisis" full>
                          <textarea
                            rows={2}
                            value={pick.analysis}
                            onChange={(e) => updateImported(index, { analysis: e.target.value })}
                            className={`${inputCls} h-auto py-2`}
                          />
                        </Field>
                      </div>
                    </div>
                  ))}
                </div>
                <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row">
                  <button
                    onClick={() => setImportedPicks([])}
                    className="h-11 rounded-xl border border-border px-4 text-sm font-semibold text-muted-foreground hover:bg-accent hover:text-foreground"
                  >
                    Volver a la captura
                  </button>
                  <button
                    onClick={() => void publishImported()}
                    disabled={saving}
                    className="gold-btn flex h-11 flex-1 items-center justify-center gap-2 text-[14px] disabled:opacity-60"
                  >
                    {saving ? (
                      <Loader2 className="size-4 animate-spin" />
                    ) : (
                      <Check className="size-4" />
                    )}
                    Publicar {importedPicks.length} {importedPicks.length === 1 ? "pick" : "picks"}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {draft && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-4 backdrop-blur-sm sm:items-center">
          <div className="surface relative max-h-[90vh] w-full max-w-lg overflow-y-auto p-6">
            <button
              onClick={() => setDraft(null)}
              aria-label="Cerrar"
              className="absolute top-4 right-4 rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            >
              <X className="size-4" />
            </button>
            <div className="text-lg font-bold">{draft.id ? "Editar pick" : "Nuevo pick"}</div>

            <div className="mt-4 grid grid-cols-2 gap-3">
              <Field label="Liga">
                <input
                  value={draft.league}
                  onChange={(e) => setDraft({ ...draft, league: e.target.value })}
                  className={inputCls}
                  placeholder="NBA"
                />
              </Field>
              <Field label="Partido" full>
                <input
                  value={draft.match}
                  onChange={(e) => setDraft({ ...draft, match: e.target.value })}
                  className={inputCls}
                  placeholder="Lakers vs Celtics"
                />
              </Field>
              <Field label="Mercado" full>
                <input
                  value={draft.market}
                  onChange={(e) => setDraft({ ...draft, market: e.target.value })}
                  className={inputCls}
                  placeholder="Over 214.5 puntos"
                />
              </Field>
              <Field label="Cuota">
                <input
                  type="number"
                  step="0.01"
                  value={draft.odds}
                  onChange={(e) => setDraft({ ...draft, odds: Number(e.target.value) })}
                  className={inputCls}
                />
              </Field>
              <Field label="Stake">
                <input
                  value={draft.stake}
                  onChange={(e) => setDraft({ ...draft, stake: e.target.value })}
                  className={inputCls}
                />
              </Field>
              <Field label={`Confianza: ${draft.confidence}/10`}>
                <input
                  type="range"
                  min={1}
                  max={10}
                  value={draft.confidence}
                  onChange={(e) => setDraft({ ...draft, confidence: Number(e.target.value) })}
                  className="w-full accent-[oklch(0.82_0.16_88)]"
                />
              </Field>
              <Field label="ROI (%)">
                <input
                  type="number"
                  step="0.1"
                  value={draft.roi}
                  onChange={(e) => setDraft({ ...draft, roi: Number(e.target.value) })}
                  className={inputCls}
                />
              </Field>
              <Field label="Horario" full>
                <input
                  value={draft.event_time}
                  onChange={(e) => setDraft({ ...draft, event_time: e.target.value })}
                  className={inputCls}
                  placeholder="Hoy 20:30"
                />
              </Field>
              <Field label="Análisis" full>
                <textarea
                  rows={3}
                  value={draft.analysis}
                  onChange={(e) => setDraft({ ...draft, analysis: e.target.value })}
                  className={`${inputCls} h-auto py-2`}
                />
              </Field>
            </div>

            <div className="mt-3 flex gap-4 text-sm">
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={draft.verified}
                  onChange={(e) => setDraft({ ...draft, verified: e.target.checked })}
                  className="accent-[oklch(0.82_0.16_88)]"
                />
                Verificado
              </label>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={draft.is_active}
                  onChange={(e) => setDraft({ ...draft, is_active: e.target.checked })}
                  className="accent-[oklch(0.82_0.16_88)]"
                />
                Visible
              </label>
            </div>

            <button
              onClick={() => void save()}
              disabled={saving}
              className="gold-btn mt-5 flex h-11 w-full items-center justify-center gap-2 text-[14px] disabled:opacity-60"
            >
              {saving && <Loader2 className="size-4 animate-spin" />}
              {draft.id ? "Guardar cambios" : "Publicar pick"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

const inputCls =
  "h-11 w-full rounded-xl border border-border bg-secondary px-3 text-sm outline-none focus:border-primary";

function Field({
  label,
  children,
  full,
}: {
  label: string;
  children: React.ReactNode;
  full?: boolean;
}) {
  return (
    <label className={`block ${full ? "col-span-2" : ""}`}>
      <span className="mb-1 block text-[11px] text-muted-foreground">{label}</span>
      {children}
    </label>
  );
}
