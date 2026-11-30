-- =====================================================================
-- MOSTRADOR — Caja y corte de caja (ya aplicado en Supabase).
-- Se abre la caja con el dinero con que empieza el día (fondo), se anotan gastos, retiros y entradas de dinero,
-- y al final se cuenta el efectivo: el sistema dice cuánto debería haber y si sobra o falta.
-- Las ventas del corte son las de la tienda entre la apertura y el cierre (sin canceladas).
-- =====================================================================

create table if not exists mos_cajas (
  id          uuid primary key default gen_random_uuid(),
  negocio_id  uuid not null references mos_negocios(id) on delete cascade,
  fondo       numeric(12,2) not null default 0 check (fondo >= 0),
  abierta     timestamptz not null default now(),
  abierta_por uuid default auth.uid(),
  nota_apertura text not null default '',
  cerrada     timestamptz,
  cerrada_por uuid,
  contado     numeric(12,2),            -- efectivo que se contó al cerrar
  esperado    numeric(12,2),            -- lo que debía haber (foto al cerrar)
  diferencia  numeric(12,2),            -- contado - esperado (+ sobra, - falta)
  resumen     jsonb,                    -- foto del corte al cerrar
  conteo      jsonb,                    -- billetes y monedas contados (opcional)
  nota        text not null default ''
);
create unique index if not exists mos_cajas_una_abierta on mos_cajas(negocio_id) where cerrada is null;
create index if not exists mos_cajas_neg on mos_cajas(negocio_id, abierta desc);

create table if not exists mos_caja_movs (
  id         uuid primary key default gen_random_uuid(),
  caja_id    uuid not null references mos_cajas(id) on delete cascade,
  negocio_id uuid not null references mos_negocios(id) on delete cascade,
  tipo       text not null check (tipo in ('gasto','retiro','ingreso')),
  monto      numeric(12,2) not null check (monto > 0),
  concepto   text not null default '',
  user_id    uuid default auth.uid(),
  creado     timestamptz not null default now()
);
create index if not exists mos_caja_movs_caja on mos_caja_movs(caja_id, creado);

alter table mos_cajas enable row level security;
alter table mos_caja_movs enable row level security;
drop policy if exists mos_cajas_ver on mos_cajas;
create policy mos_cajas_ver on mos_cajas for select to authenticated using (mos_es_miembro(negocio_id));
drop policy if exists mos_caja_movs_ver on mos_caja_movs;
create policy mos_caja_movs_ver on mos_caja_movs for select to authenticated using (mos_es_miembro(negocio_id));
-- Se escribe sólo con las funciones de abajo.

-- Cálculo del corte (interno, sin revisar permisos).
create or replace function mos_caja_calc(c uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  with k as (select * from mos_cajas where id = c),
  v as (
    select v.pago, v.total, v.cancelada from mos_ventas v, k
    where v.negocio_id = k.negocio_id and v.creado >= k.abierta and v.creado <= coalesce(k.cerrada, now())
  ),
  m as (select tipo, sum(monto) s, count(*) n from mos_caja_movs where caja_id = c group by tipo),
  r as (
    select
      (select fondo from k) fondo,
      coalesce((select sum(total) from v where not cancelada and pago = 'efectivo'), 0) efectivo,
      coalesce((select sum(total) from v where not cancelada and pago = 'tarjeta'), 0) tarjeta,
      coalesce((select sum(total) from v where not cancelada and pago = 'transferencia'), 0) transferencia,
      coalesce((select sum(total) from v where not cancelada and pago = 'fiado'), 0) fiado,
      (select count(*) from v where not cancelada) n_ventas,
      (select count(*) from v where cancelada) n_canceladas,
      coalesce((select sum(total) from v where cancelada), 0) canceladas,
      coalesce((select s from m where tipo = 'gasto'), 0) gastos,
      coalesce((select s from m where tipo = 'retiro'), 0) retiros,
      coalesce((select s from m where tipo = 'ingreso'), 0) ingresos
  )
  select jsonb_build_object(
    'fondo', fondo, 'efectivo', efectivo, 'tarjeta', tarjeta, 'transferencia', transferencia, 'fiado', fiado,
    'total_ventas', efectivo + tarjeta + transferencia + fiado, 'n_ventas', n_ventas,
    'n_canceladas', n_canceladas, 'canceladas', canceladas,
    'gastos', gastos, 'retiros', retiros, 'ingresos', ingresos,
    'esperado', fondo + efectivo + ingresos - gastos - retiros)
  from r;
$$;
revoke execute on function mos_caja_calc(uuid) from anon, public, authenticated;

create or replace function mos_caja_resumen(c uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare k mos_cajas;
begin
  select * into k from mos_cajas where id = c;
  if not found or not mos_es_miembro(k.negocio_id) then raise exception 'Sin acceso a esta caja'; end if;
  if k.cerrada is not null and k.resumen is not null then return k.resumen; end if;
  return mos_caja_calc(c);
end $$;

-- Abrir caja con el dinero con que se empieza.
create or replace function mos_caja_abrir(n uuid, fondo numeric, nota text default '') returns mos_cajas
language plpgsql security definer set search_path = public as $$
declare k mos_cajas;
begin
  if not mos_es_miembro(n) then raise exception 'Sin acceso a este negocio'; end if;
  if fondo is null or fondo < 0 then raise exception 'Escribe con cuánto dinero empiezas'; end if;
  if exists(select 1 from mos_cajas where negocio_id = n and cerrada is null) then raise exception 'Ya hay una caja abierta. Haz el corte antes de abrir otra.'; end if;
  insert into mos_cajas(negocio_id, fondo, nota_apertura) values (n, round(fondo, 2), left(coalesce(nota,''), 200)) returning * into k;
  return k;
end $$;

-- Gasto (se pagó algo con dinero de la caja), retiro (el dueño se llevó dinero) o ingreso (se metió cambio).
create or replace function mos_caja_mov(c uuid, tipo text, monto numeric, concepto text default '') returns mos_caja_movs
language plpgsql security definer set search_path = public as $$
#variable_conflict use_variable
declare k mos_cajas; m mos_caja_movs;
begin
  select * into k from mos_cajas where id = c for update;
  if not found or not mos_es_miembro(k.negocio_id) then raise exception 'Sin acceso a esta caja'; end if;
  if k.cerrada is not null then raise exception 'Esta caja ya se cerró'; end if;
  if tipo not in ('gasto','retiro','ingreso') then raise exception 'Tipo inválido'; end if;
  if monto is null or monto <= 0 then raise exception 'Escribe la cantidad'; end if;
  insert into mos_caja_movs(caja_id, negocio_id, tipo, monto, concepto)
  values (c, k.negocio_id, tipo, round(monto, 2), left(coalesce(nullif(trim(concepto),''), case tipo when 'gasto' then 'Gasto' when 'retiro' then 'Retiro' else 'Entrada de dinero' end), 120))
  returning * into m;
  return m;
end $$;

-- Borrar un movimiento (sólo dueño o encargado, y con la caja abierta).
create or replace function mos_caja_borrar_mov(m uuid) returns void
language plpgsql security definer set search_path = public as $$
declare x mos_caja_movs;
begin
  select * into x from mos_caja_movs where id = m;
  if not found then return; end if;
  if coalesce(mos_rol(x.negocio_id),'') not in ('dueno','encargado') then raise exception 'Sólo el dueño o encargado puede borrar movimientos'; end if;
  if exists(select 1 from mos_cajas where id = x.caja_id and cerrada is not null) then raise exception 'Esta caja ya se cerró'; end if;
  delete from mos_caja_movs where id = m;
end $$;

-- Corte: se cuenta el efectivo y se cierra la caja.
create or replace function mos_caja_cerrar(c uuid, contado numeric, nota text default '', conteo jsonb default null) returns mos_cajas
language plpgsql security definer set search_path = public as $$
#variable_conflict use_variable
declare k mos_cajas; r jsonb;
begin
  select * into k from mos_cajas where id = c for update;
  if not found or not mos_es_miembro(k.negocio_id) then raise exception 'Sin acceso a esta caja'; end if;
  if k.cerrada is not null then raise exception 'Esta caja ya se cerró'; end if;
  if contado is null or contado < 0 then raise exception 'Escribe cuánto dinero contaste'; end if;
  update mos_cajas set cerrada = now(), cerrada_por = auth.uid() where id = c;
  r := mos_caja_calc(c);
  update mos_cajas set contado = round(contado, 2), esperado = (r->>'esperado')::numeric,
    diferencia = round(contado, 2) - (r->>'esperado')::numeric,
    resumen = r || jsonb_build_object('contado', round(contado, 2), 'diferencia', round(contado, 2) - (r->>'esperado')::numeric),
    conteo = conteo, nota = left(coalesce(nota,''), 300)
  where id = c returning * into k;
  return k;
end $$;

revoke execute on function mos_caja_resumen(uuid), mos_caja_abrir(uuid, numeric, text), mos_caja_mov(uuid, text, numeric, text),
  mos_caja_borrar_mov(uuid), mos_caja_cerrar(uuid, numeric, text, jsonb) from anon, public;
grant execute on function mos_caja_resumen(uuid), mos_caja_abrir(uuid, numeric, text), mos_caja_mov(uuid, text, numeric, text),
  mos_caja_borrar_mov(uuid), mos_caja_cerrar(uuid, numeric, text, jsonb) to authenticated;
