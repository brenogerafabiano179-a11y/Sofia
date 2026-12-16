// Edge Function "agente-suporte" (projeto Veliora).
// GET  -> clínicas com contagens de uso. Nunca devolve dados de pacientes.
// POST -> grava o registro de atividades dos agentes.
// Acesso só com a senha do agente; aqui fica apenas o SHA-256 dela.
import postgres from "npm:postgres@3.4.5";

const HASH = "c5e52432384af3202fa878daeb78ad9a33bf8cc1a4f1472f0121bc7ca11ce356";
const sql = postgres(Deno.env.get("SUPABASE_DB_URL")!, { prepare: false, max: 1, idle_timeout: 20 });
const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });

async function autorizado(req: Request) {
  const t = new TextEncoder().encode(req.headers.get("x-agente-token") ?? "");
  const h = new Uint8Array(await crypto.subtle.digest("SHA-256", t));
  const hex = Array.from(h, (b) => b.toString(16).padStart(2, "0")).join("");
  return hex === HASH;
}

Deno.serve(async (req: Request) => {
  if (!(await autorizado(req))) return json({ erro: "nao autorizado" }, 401);
  try {
    if (req.method === "GET") {
      const clinicas = await sql`
        select c.id, c.name as nome, c.phone as telefone, c.plan as plano, c.status,
          c.created_at as criada_em, c.trial_ends_at as teste_ate,
          (select u.full_name from public.users u where u.clinic_id = c.id and u.role = 'admin' and u.deleted_at is null order by u.created_at limit 1) as responsavel,
          (select count(*)::int from public.users u where u.clinic_id = c.id and u.is_active and u.deleted_at is null) as equipe,
          (select count(*)::int from public.professionals p where p.clinic_id = c.id and p.is_active and p.deleted_at is null) as profissionais,
          (select count(*)::int from public.services s where s.clinic_id = c.id and s.deleted_at is null) as tratamentos,
          (select count(*)::int from public.patients p where p.clinic_id = c.id and p.deleted_at is null) as pacientes,
          (select count(*)::int from public.appointments a where a.clinic_id = c.id and a.deleted_at is null) as consultas,
          exists (select 1 from public.connect_devices d where d.clinic_id = c.id and d.revoked_at is null) as connect
        from public.clinics c
        where c.deleted_at is null
          and not exists (select 1 from public.users u where u.clinic_id = c.id and u.is_platform_staff)
        order by c.created_at desc limit 2000`;
      const ja = await sql`select telefone from prospeccao.leads where pais = 'BR' and telefone is not null and (status <> 'novo' or primeiro_contato_em is not null) limit 5000`;
      return json({ clinicas, ja_chamados: ja.map((x) => x.telefone) });
    }
    if (req.method === "POST") {
      const { atividades } = await req.json();
      if (!Array.isArray(atividades) || atividades.length > 200) return json({ erro: "formato" }, 400);
      for (const a of atividades) {
        await sql`insert into prospeccao.atividades_agentes (agente, origem_id, tipo, clinica, detalhe, criado_em)
          values (${["sofia", "clara", "pesquisador"].includes(a.agente) ? a.agente : "clara"}, ${Number(a.origem_id)}, ${String(a.tipo).slice(0, 40)}, ${String(a.clinica ?? "").slice(0, 120)},
                  ${String(a.detalhe ?? "").slice(0, 300)}, ${new Date(a.criado_em)})
          on conflict (agente, origem_id) do nothing`;
      }
      return json({ ok: true });
    }
    return json({ erro: "metodo" }, 405);
  } catch (e) {
    console.error("agente-suporte", e);
    return json({ erro: "interno" }, 500);
  }
});
