CREATE OR REPLACE FUNCTION public.save_bank_preferences(p_base numeric, p_stop numeric, p_unit numeric) RETURNS public.bank_controls LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE c public.bank_controls; uid uuid := auth.uid(); pnl numeric;
BEGIN
 IF uid IS NULL OR public.is_suspended(uid) THEN RAISE EXCEPTION 'Acceso no permitido'; END IF;
 IF p_base < 0 OR p_base > 100000000 OR p_stop <= 0 OR p_stop > 100 OR p_unit <= 0 OR p_unit > 100 OR p_base IS NULL OR p_stop IS NULL OR p_unit IS NULL THEN RAISE EXCEPTION 'Preferencias inválidas'; END IF;
 SELECT * INTO c FROM public.bank_controls WHERE user_id = uid FOR UPDATE;
 IF c.paused_until > now() THEN RAISE EXCEPTION 'Pausa de 24 horas activa'; END IF;
 INSERT INTO public.bank_controls(user_id, base_bankroll, stop_loss_pct, unit_pct, cycle_bankroll) VALUES(uid,p_base,p_stop,p_unit,p_base)
 ON CONFLICT(user_id) DO UPDATE SET cycle_bankroll=greatest(0,bank_controls.cycle_bankroll+p_base-bank_controls.base_bankroll), base_bankroll=p_base, stop_loss_pct=p_stop, unit_pct=p_unit;
 SELECT * INTO c FROM public.bank_controls WHERE user_id=uid;
 SELECT coalesce(sum(CASE WHEN result IN ('win','won') THEN stake*(odds-1) WHEN result IN ('loss','lost') THEN -stake ELSE 0 END),0) INTO pnl FROM public.bets WHERE user_id=uid AND settled_at>=c.cycle_started_at;
 IF c.paused_until IS NULL AND c.cycle_bankroll>0 AND pnl<=-(c.cycle_bankroll*c.stop_loss_pct/100) THEN
  UPDATE public.bank_controls SET paused_until=now()+interval '24 hours' WHERE user_id=uid;
 END IF;
 UPDATE public.profiles SET bankroll_total=p_base WHERE user_id=uid;
 SELECT * INTO c FROM public.bank_controls WHERE user_id=uid;
 RETURN c;
END $$;
REVOKE ALL ON FUNCTION public.save_bank_preferences(numeric,numeric,numeric) FROM public,anon;
GRANT EXECUTE ON FUNCTION public.save_bank_preferences(numeric,numeric,numeric) TO authenticated;