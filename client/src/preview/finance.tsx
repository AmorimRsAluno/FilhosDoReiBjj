import { createRoot } from "react-dom/client";
import { useState } from "react";
import "../styles.css";
import "../components/login.css";
import "../components/home.css";
import {
  BusinessFinancePanel,
  FinancePanel,
  StudentDashboardView,
  Login,
} from "../App";

// Only Vite's development entry loads this file. No actual API request is forwarded.
if (!import.meta.env.DEV)
  throw Error("Prévia disponível apenas no desenvolvimento.");
const month = new Date().toISOString().slice(0, 7),
  due = month + "-10";
const students = [
  "Gabriel Monteiro",
  "Clara Ferreira",
  "Lucas Almeida",
  "Marina Costa",
  "Rafael Duarte",
  "Sofia Mendes",
  "Pedro Lima",
  "Ana Ribeiro",
  "João Martins",
  "Luiza Rocha",
  "Bruno Freitas",
  "Helena Nunes",
];
const payments = students.map((name, i) => ({
  id: "preview-" + i,
  student_id: "student-" + i,
  full_name: name,
  plan_name: i % 3 ? "Adultos · mensal" : "Kids · mensal",
  value: i % 3 ? "120.00" : "80.00",
  due_date: due,
  status: i % 4 === 0 ? "overdue" : i % 4 === 1 ? "paid" : "pending",
  payer_name: "Responsável fictício",
  provider_id: null,
  provider_status: null,
  review_required: false,
}));
const entries = [
  ["income", "Mensalidades", "Mensalidades recebidas", "4080.00"],
  ["expense", "Estrutura", "Aluguel da academia", "1600.00"],
  ["expense", "Manutenção", "Higienização do tatame", "180.00"],
  ["income", "Loja", "Venda de uniformes", "420.00"],
  ["expense", "Serviços", "Energia elétrica", "240.00"],
  ["income", "Evento", "Inscrições no seminário", "600.00"],
  ["expense", "Equipamento", "Reposição de material", "360.00"],
  ["expense", "Serviços", "Internet", "110.00"],
  ["income", "Particular", "Aula particular", "150.00"],
].map((v, i) => ({
  id: "entry-" + i,
  type: v[0],
  category: v[1],
  description: v[2],
  amount: v[3],
  entry_date: month + "-" + String(Math.min(i + 1, 28)).padStart(2, "0"),
  status: "paid",
  payment_method: "PIX",
  notes: "",
}));
const summary = {
  income: 5250,
  membershipIncome: 4080,
  extraIncome: 1170,
  expenses: 2490,
  profit: 2760,
  receivable: 960,
};
const studentPayments = Array.from({ length: 10 }, (_, i) => {
  const d = new Date();
  d.setDate(1);
  d.setMonth(d.getMonth() - i);
  const m = d.toISOString().slice(0, 7);
  return {
    id: "month-" + i,
    reference_month:
      i % 2
        ? m
        : new Intl.DateTimeFormat("pt-BR", {
            month: "long",
            year: "numeric",
          }).format(d),
    due_date: m + "-10",
    paid_at: i ? m + "-08" : null,
    value: "120.00",
    status: i ? "paid" : "pending",
    pix_code: "PREVIA VISUAL — CÓDIGO FICTÍCIO, NÃO UTILIZAR PARA PAGAMENTO",
    review_status: i ? "approved" : null,
  };
});
window.fetch = async (input, options) => {
  const url = new URL(
    typeof input === "string"
      ? input
      : input instanceof URL
        ? input.href
        : input.url,
    location.origin,
  );
  const path = url.pathname.replace(/^\/api/, "");
  const method = options?.method || "GET";
  const json = (value: unknown, status = 200) =>
    new Response(JSON.stringify(value), {
      status,
      headers: { "Content-Type": "application/json" },
    });
  if (method !== "GET")
    return json(
      {
        message:
          "Prévia visual: nenhuma alteração foi enviada. Esta ação ficará disponível com os dados do sistema.",
      },
      409,
    );
  if (path === "/finance/summary") return json(summary);
  if (path === "/finance/entries") return json(entries);
  if (path === "/finance/payment-reviews")
    return json([
      {
        id: "review-demo",
        full_name: "Gabriel Monteiro",
        photo_url: "",
        belt: "Azul",
        reference_month: month,
        due_date: due,
        requested_at: due + "T12:00:00Z",
        value: "120.00",
        status: "pending",
      },
    ]);
  if (path === "/student/dashboard")
    return json({
      student: {
        full_name: "Gabriel Monteiro",
        belt: "Azul",
        stripe_count: 2,
        classes_until_next_stripe: 12,
        level: 8,
        xp: 1250,
        goals:
          "Aprimorar a passagem de guarda e manter a frequência nos treinos.",
      },
      checkin: null,
      nextClass: {
        id: "demo-class",
        title: "Fundamentos e posições",
        class_date: due + "T19:00:00",
        checkin_open: false,
        focus: "Passagem de guarda e controle lateral.",
      },
      techniqueSummary: [{ total: 12 }],
      monthlyAttendance: 8,
      rankingPosition: 4,
      payment: { status: "paid" },
    });
  if (path === "/billing/my/payments") return json(studentPayments.map((p,i)=>({...p, provider_status: i===0?'PENDING':i===1?'OVERDUE':i===2?'REFUNDED':'RECEIVED', review_required:i===2, invoice_url:'https://www.asaas.com/i/preview-only', synced_at:due})));
  if (path === "/billing/status")
    return json({ enabled: true, environment: "sandbox", canCreate: false });
  if (path === "/billing/payments") return json(payments);
  if (path === "/billing/subscriptions") return json([]);
  return json({ message: "Recurso indisponível na prévia local." }, 404);
};
function Preview() {
  const [role, setRole] = useState("admin");
  if (role === "login")
    return (
      <>
        <button className="preview-back" onClick={() => setRole("admin")}>
          Voltar à prévia
        </button>
        <Login onLogin={() => {}} />
      </>
    );
  return (
    <main
      style={{ maxWidth: 1340, margin: "0 auto", padding: "24px 16px 64px" }}
    >
      <div className="finance-preview-bar">
        <div>
          <strong>Filhos do Rei BJJ</strong>
          <span>
            Prévia de design · dados fictícios · sem conexão com produção
          </span>
        </div>
        <div>
          <button onClick={() => setRole("login")}>Login</button>
          <button
            aria-pressed={role === "admin"}
            onClick={() => setRole("admin")}
          >
            Professor / administrador
          </button>
          <button
            aria-pressed={role === "home"}
            onClick={() => setRole("home")}
          >
            Início do aluno
          </button>
          <button
            aria-pressed={role === "student"}
            onClick={() => setRole("student")}
          >
            Aluno
          </button>
        </div>
      </div>
      {role === "home" ? (
        <StudentDashboardView token="preview-only" />
      ) : role === "admin" ? (
        <BusinessFinancePanel token="preview-only" />
      ) : (
        <FinancePanel token="preview-only" />
      )}
    </main>
  );
}
createRoot(document.getElementById("root")!).render(<Preview />);
