ALTER TABLE public.bets ADD COLUMN pick_ids uuid[] NOT NULL DEFAULT '{}', ADD COLUMN league text NOT NULL DEFAULT '', ADD COLUMN market text NOT NULL DEFAULT '', ADD COLUMN settled_at timestamptz;
ALTER TABLE public.picks ADD COLUMN result text NOT NULL DEFAULT 'pending';
UPDATE public.bets SET settled_at = created_at WHERE result IN ('win','won','loss','lost','void');
CREATE INDEX bets_pick_ids_idx ON public.bets USING gin(pick_ids);
CREATE INDEX bets_user_settled_idx ON public.bets(user_id, settled_at);
CREATE TABLE public.bank_controls (user_id uuid PRIMARY KEY, base_bankroll numeric NOT NULL DEFAULT 500, stop_loss_pct numeric NOT NULL DEFAULT 10, unit_pct numeric NOT NULL DEFAULT 2, cycle_started_at timestamptz NOT NULL DEFAULT now(), cycle_bankroll numeric NOT NULL DEFAULT 500, paused_until timestamptz);
GRANT SELECT ON public.bank_controls TO authenticated;
GRANT ALL ON public.bank_controls TO service_role;
ALTER TABLE public.bank_controls ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Users read own bank control" ON public.bank_controls FOR SELECT TO authenticated USING (auth.uid() = user_id AND NOT public.is_suspended(auth.uid()));
CREATE FUNCTION public.save_bank_preferences(p_base numeric, p_stop numeric, p_unit numeric) RETURNS public.bank_controls LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE c public.bank_controls; uid uuid := auth.uid();
BEGIN
 IF uid IS NULL OR public.is_suspended(uid) THEN RAISE EXCEPTION 'Acceso no permitido'; END IF;
 IF p_base < 0 OR p_base > 100000000 OR p_stop <= 0 OR p_stop > 100 OR p_unit <= 0 OR p_unit > 100 OR p_base IS NULL OR p_stop IS NULL OR p_unit IS NULL THEN RAISE EXCEPTION 'Preferencias inválidas'; END IF;
 SELECT * INTO c FROM public.bank_controls WHERE user_id = uid FOR UPDATE;
 IF c.paused_until > now() THEN RAISE EXCEPTION 'Pausa de 24 horas activa'; END IF;
 INSERT INTO public.bank_controls(user_id, base_bankroll, stop_loss_pct, unit_pct, cycle_bankroll) VALUES(uid,p_base,p_stop,p_unit,p_base)
 ON CONFLICT(user_id) DO UPDATE SET base_bankroll=p_base, stop_loss_pct=p_stop, unit_pct=p_unit;
 SELECT * INTO c FROM public.bank_controls WHERE user_id=uid;
 UPDATE public.profiles SET bankroll_total=p_base WHERE user_id=uid;
 RETURN c;
END $$;
REVOKE ALL ON FUNCTION public.save_bank_preferences(numeric,numeric,numeric) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.save_bank_preferences(numeric,numeric,numeric) TO authenticated;
CREATE FUNCTION public.guard_bank_bet() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE c public.bank_controls; total numeric; n integer; pending_count integer; loss_count integer; win_count integer; v_odds numeric; single_pick public.picks;
BEGIN
 IF NEW.user_id IS NULL THEN RETURN NEW; END IF;
 INSERT INTO public.bank_controls(user_id) VALUES(NEW.user_id) ON CONFLICT DO NOTHING;
 SELECT * INTO c FROM public.bank_controls WHERE user_id=NEW.user_id FOR UPDATE;
 IF TG_OP='INSERT' THEN
  IF c.paused_until > now() THEN RAISE EXCEPTION 'Pausa de 24 horas activa'; END IF;
  IF c.paused_until IS NOT NULL AND c.paused_until <= now() THEN
   SELECT c.base_bankroll + coalesce(sum(CASE WHEN result IN ('win','won') THEN stake*(odds-1) WHEN result IN ('loss','lost') THEN -stake ELSE 0 END),0) INTO total FROM public.bets WHERE user_id=NEW.user_id;
   UPDATE public.bank_controls SET cycle_started_at=now(), cycle_bankroll=greatest(total,0), paused_until=NULL WHERE user_id=NEW.user_id;
  END IF;
 ELSIF pg_trigger_depth() = 1 THEN
  IF NEW.user_id IS DISTINCT FROM OLD.user_id OR NEW.pick_ids IS DISTINCT FROM OLD.pick_ids OR NEW.settled_at IS DISTINCT FROM OLD.settled_at OR NEW.created_at IS DISTINCT FROM OLD.created_at OR NEW.odds IS DISTINCT FROM OLD.odds THEN RAISE EXCEPTION 'Campos protegidos'; END IF;
  IF NEW.stake IS DISTINCT FROM OLD.stake AND (c.paused_until > now() OR OLD.result NOT IN ('pending')) THEN RAISE EXCEPTION 'No puedes cambiar el stake de esta apuesta'; END IF;
 END IF;
 IF NEW.stake < 0 OR NEW.odds < 1 OR NEW.result NOT IN ('pending','win','loss','won','lost','void') THEN RAISE EXCEPTION 'Apuesta inválida'; END IF;
 IF cardinality(NEW.pick_ids)>0 THEN
  SELECT count(*), count(*) FILTER(WHERE result='pending'), count(*) FILTER(WHERE result='loss'), count(*) FILTER(WHERE result='win'), exp(coalesce(sum(ln(odds)) FILTER(WHERE result <> 'void'),0)) INTO n,pending_count,loss_count,win_count,v_odds FROM public.picks WHERE id=ANY(NEW.pick_ids);
  IF n <> cardinality(NEW.pick_ids) THEN RAISE EXCEPTION 'Pick no disponible'; END IF;
  IF TG_OP='INSERT' AND EXISTS(SELECT 1 FROM public.picks WHERE id=ANY(NEW.pick_ids) AND (NOT is_active OR result <> 'pending')) THEN RAISE EXCEPTION 'Pick cerrado o no disponible'; END IF;
  NEW.result := CASE WHEN loss_count>0 THEN 'loss' WHEN pending_count>0 THEN 'pending' WHEN win_count>0 THEN 'win' ELSE 'void' END;
  IF TG_OP='INSERT' OR NEW.result <> 'pending' THEN NEW.odds:=round(v_odds,4); END IF;
  IF cardinality(NEW.pick_ids)=1 THEN
   SELECT * INTO single_pick FROM public.picks WHERE id=NEW.pick_ids[1]; NEW.league:=single_pick.league; NEW.market:=single_pick.market;
  ELSE NEW.league:='Parlay'; NEW.market:='Parlay'; END IF;
 END IF;
 IF NEW.result='pending' THEN NEW.settled_at:=NULL;
 ELSIF TG_OP='INSERT' THEN NEW.settled_at:=now();
 ELSIF OLD.result IS DISTINCT FROM NEW.result OR OLD.settled_at IS NULL THEN NEW.settled_at:=now(); END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER bank_bet_guard BEFORE INSERT OR UPDATE ON public.bets FOR EACH ROW EXECUTE FUNCTION public.guard_bank_bet();
CREATE FUNCTION public.check_bank_stop_loss() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE c public.bank_controls; pnl numeric;
BEGIN
 SELECT * INTO c FROM public.bank_controls WHERE user_id=NEW.user_id FOR UPDATE;
 IF c.user_id IS NULL OR c.paused_until IS NOT NULL THEN RETURN NEW; END IF;
 SELECT coalesce(sum(CASE WHEN result IN ('win','won') THEN stake*(odds-1) WHEN result IN ('loss','lost') THEN -stake ELSE 0 END),0) INTO pnl FROM public.bets WHERE user_id=NEW.user_id AND settled_at>=c.cycle_started_at;
 IF c.cycle_bankroll>0 AND pnl <= -(c.cycle_bankroll*c.stop_loss_pct/100) THEN
  UPDATE public.bank_controls SET paused_until=now()+interval '24 hours' WHERE user_id=NEW.user_id;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER bank_stop_loss AFTER INSERT OR UPDATE ON public.bets FOR EACH ROW EXECUTE FUNCTION public.check_bank_stop_loss();
CREATE FUNCTION public.settle_followed_bets() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
 IF NEW.result NOT IN ('pending','win','loss','void') THEN RAISE EXCEPTION 'Resultado inválido'; END IF;
 IF NEW.result IS DISTINCT FROM OLD.result THEN UPDATE public.bets SET result=result WHERE NEW.id=ANY(pick_ids); END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER settle_pick_followers AFTER UPDATE OF result ON public.picks FOR EACH ROW EXECUTE FUNCTION public.settle_followed_bets();
REVOKE ALL ON FUNCTION public.guard_bank_bet(), public.check_bank_stop_loss(), public.settle_followed_bets() FROM public,anon,authenticated;