ALTER TABLE public.motos ADD COLUMN revisao_loja integer NOT NULL DEFAULT 0;
ALTER TABLE public.historico_estoque ADD COLUMN revisao_loja integer;

-- A revisão muda junto da loja, inclusive quando o gravador não registra histórico.
CREATE FUNCTION public.revisar_loja_da_moto() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.revisao_loja := 0;
  ELSE
    NEW.revisao_loja := OLD.revisao_loja + (OLD.loja_id IS DISTINCT FROM NEW.loja_id)::integer;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER revisar_loja_da_moto
BEFORE INSERT OR UPDATE OF loja_id, revisao_loja ON public.motos
FOR EACH ROW EXECUTE FUNCTION public.revisar_loja_da_moto();

CREATE FUNCTION public.carimbar_revisao_de_loja() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT revisao_loja INTO NEW.revisao_loja FROM public.motos WHERE id = NEW.moto_id;
  ELSE
    NEW.revisao_loja := CASE WHEN OLD.moto_id = NEW.moto_id THEN OLD.revisao_loja END;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER carimbar_revisao_de_loja
BEFORE INSERT OR UPDATE OF moto_id, revisao_loja ON public.historico_estoque
FOR EACH ROW EXECUTE FUNCTION public.carimbar_revisao_de_loja();

CREATE OR REPLACE FUNCTION public.aceitar_transferencia(
  p_transferencia_id uuid,
  p_respondido_por uuid
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_moto_id uuid;
  v_loja_atual_id uuid;
  v_loja_destino_id uuid;
  v_status_transferencia transferencia_status;
BEGIN
  SELECT moto_id, loja_destino_id, status
  INTO v_moto_id, v_loja_destino_id, v_status_transferencia
  FROM transferencias WHERE id = p_transferencia_id FOR UPDATE;

  IF v_status_transferencia != 'pendente' THEN
    RAISE EXCEPTION 'Transferência não está pendente (status: %)', v_status_transferencia;
  END IF;

  SELECT loja_id INTO v_loja_atual_id FROM motos WHERE id = v_moto_id FOR UPDATE;

  UPDATE motos SET loja_id = v_loja_destino_id WHERE id = v_moto_id;

  UPDATE transferencias
  SET status = 'aceita', respondido_por = p_respondido_por, data_resposta = now()
  WHERE id = p_transferencia_id;

  -- Um pedido antigo pode ser aceito depois de a moto já ter mudado de loja.
  INSERT INTO historico_estoque (moto_id, loja_origem_id, loja_destino_id, usuario_id, tipo, referencia_tipo, referencia_id)
  VALUES
    (v_moto_id, v_loja_atual_id, v_loja_destino_id, p_respondido_por, 'transferencia_enviada', 'transferencia', p_transferencia_id),
    (v_moto_id, v_loja_atual_id, v_loja_destino_id, p_respondido_por, 'transferencia_recebida', 'transferencia', p_transferencia_id);
END;
$$;
