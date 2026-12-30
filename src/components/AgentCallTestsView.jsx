import { useCallback, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import {
  AlertTriangle,
  CheckCircle2,
  Loader2,
  MessageCircle,
  PhoneCall,
  Plus,
  RefreshCw,
  Trash2,
  X,
} from "lucide-react";
import { useAuth } from "../context/AuthContext.jsx";
import { apiFetch } from "../api.js";
import BuildingStatementModal from "./BuildingStatementModal.jsx";

const TERMINAL_STATUSES = new Set([
  "completed",
  "failed",
  "busy",
  "no_answer",
  "cancelled",
  "queue_failed",
]);
const STATUS_LABELS = {
  queued: "En cola",
  initiated: "Iniciando",
  ringing: "Timbrando",
  answered: "Contestada",
  completed: "Completada",
  failed: "Fallida",
  busy: "Ocupado",
  no_answer: "Sin respuesta",
  cancelled: "Cancelada",
  queue_failed: "Error al encolar",
};
const listFrom = (value) =>
  Array.isArray(value)
    ? value
    : value?.items || value?.results || value?.data || [];

const inputCls =
  "w-full px-4 py-2.5 border border-gray-200 rounded-lg focus:outline-none focus:border-[#053E68] text-sm transition disabled:bg-gray-100";

function apiMessage(status, detail) {
  const message =
    typeof detail === "string"
      ? detail
      : Array.isArray(detail)
        ? detail
            .map((item) => item?.msg)
            .filter(Boolean)
            .join(". ")
        : "";
  if (message) return message;
  return (
    {
      403: "No tienes permisos para realizar pruebas de agentes.",
      409: "El agente no está listo o ya existe una llamada activa a este teléfono.",
      422: "Revisa los datos ingresados.",
      503: "La cola o el servicio de llamadas no está disponible.",
    }[status] || `Error de API (${status}).`
  );
}

function initialValues(fields = []) {
  return fields.reduce((values, field) => {
    values[field.path] =
      field.input_type === "object_list"
        ? Array.isArray(field.default)
          ? field.default
          : []
        : (field.default ?? "");
    return values;
  }, {});
}

// Algunos agentes exponen un dato operativo y la variable equivalente del
// prompt (por ejemplo, "Nombre" y "Prompt nombre"). Ambos deben viajar al
// backend, pero pedirlos dos veces resulta confuso. Se identifican por su
// etiqueta para mostrar un solo control y sincronizar todos los paths.
function promptFieldKey(label = "") {
  return label
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toLowerCase()
    .replace(/^prompt\s*[:-]?\s*/, "")
    .replace(/\s+(del?\s+cliente|cliente|de\s+prueba)$/, "");
}

function fieldsForTestForm(fields = []) {
  const groups = new Map();

  fields.forEach((field, index) => {
    const label = field.label?.trim() || "";
    const key = promptFieldKey(label);
    const isPromptField = /^prompt\b/i.test(label);
    // Una etiqueta vacía no aporta una identidad fiable para deduplicar.
    const groupKey = key ? key : `path:${field.path}`;
    const group = groups.get(groupKey) || [];
    group.push({ field, index, isPromptField });
    groups.set(groupKey, group);
  });

  return [...groups.values()]
    .map((group) => {
      const promptFields = group.filter(({ isPromptField }) => isPromptField);
      // Solo se unen grupos que incluyen una variable de prompt. Así los
      // campos operativos con una etiqueta coincidente se conservan cuando no
      // existe una equivalencia de prompt que los relacione.
      if (!promptFields.length || group.length === 1)
        return group.map(({ field, index }) => ({
          ...field,
          index,
          syncedPaths: [field.path],
        }));

      const baseField = group.find(({ isPromptField }) => !isPromptField);
      const display = baseField || promptFields[0];
      return [{
        ...display.field,
        index: Math.min(...group.map(({ index }) => index)),
        syncedPaths: group.map(({ field }) => field.path),
      }];
    })
    .flat()
    .sort((a, b) => a.index - b.index);
}

function setPath(target, path, value) {
  const keys = path.split(".");
  let cursor = target;
  keys.forEach((key, index) => {
    if (index === keys.length - 1) cursor[key] = value;
    else cursor = cursor[key] ||= {};
  });
}

function requestBody(fields, values) {
  const body = { phone: null, client_name: null, project_id: null, data: {} };
  fields.forEach((field) => {
    let value = values[field.path];
    if (field.input_type === "number" && value !== "" && value != null)
      value = Number.parseInt(value, 10);
    if (field.input_type === "money" && value !== "" && value != null)
      value = Number(value);
    if (value === "") value = null;
    setPath(body, field.path, value);
  });
  return body;
}

function formatDate(value) {
  return value ? new Date(value).toLocaleString("es-GT") : "—";
}

function DynamicField({ field, value, onChange, disabled, error }) {
  if (field.input_type === "object_list") {
    const rows = Array.isArray(value) ? value : [];
    const updateRow = (index, itemField, itemValue) => {
      const next = rows.map((row, rowIndex) =>
        rowIndex === index
          ? { ...row, [itemField.path.split(".").at(-1)]: itemValue }
          : row,
      );
      onChange(next);
    };
    return (
      <div className="rounded-lg border border-gray-200 p-4 space-y-3">
        <div>
          <label className="block text-sm font-medium text-gray-700">
            {field.label}
            {field.required ? " *" : ""}
          </label>
          {field.description && (
            <p className="text-xs text-gray-400 mt-1">{field.description}</p>
          )}
        </div>
        {rows.map((row, index) => (
          <div
            key={index}
            className="rounded-lg bg-gray-50 p-3 space-y-3 relative"
          >
            <button
              type="button"
              disabled={disabled}
              onClick={() => onChange(rows.filter((_, i) => i !== index))}
              className="absolute right-2 top-2 p-1.5 text-red-500 hover:bg-red-50 rounded"
            >
              <Trash2 className="w-4 h-4" />
            </button>
            {field.item_fields.map((itemField) => (
              <div key={itemField.path} className="pr-8">
                <label className="block text-xs font-medium text-gray-600 mb-1">
                  {itemField.label}
                  {itemField.required ? " *" : ""}
                </label>
                <input
                  className={inputCls}
                  disabled={disabled}
                  type={
                    itemField.input_type === "money" ||
                    itemField.input_type === "number"
                      ? "number"
                      : itemField.input_type === "email"
                        ? "email"
                        : "text"
                  }
                  step={itemField.input_type === "money" ? "0.01" : undefined}
                  value={
                    row[itemField.path.split(".").at(-1)] ??
                    itemField.default ??
                    ""
                  }
                  onChange={(e) => updateRow(index, itemField, e.target.value)}
                />
              </div>
            ))}
          </div>
        ))}
        <button
          type="button"
          disabled={disabled}
          onClick={() => onChange([...rows, {}])}
          className="inline-flex items-center gap-1.5 text-sm font-medium text-[#053E68] hover:text-[#06497c]"
        >
          <Plus className="w-4 h-4" />
          Agregar fila
        </button>
        {error && <p className="text-xs text-red-600">{error}</p>}
      </div>
    );
  }
  const type =
    field.input_type === "email"
      ? "email"
      : field.input_type === "number" || field.input_type === "money"
        ? "number"
        : "text";
  return (
    <div>
      <label className="block text-sm font-medium text-gray-700 mb-1.5">
        {field.label}
        {field.required ? " *" : ""}
      </label>
      <input
        className={`${inputCls} ${error ? "border-red-400" : ""}`}
        type={type}
        step={
          field.input_type === "money"
            ? "0.01"
            : field.input_type === "number"
              ? "1"
              : undefined
        }
        value={value ?? ""}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
      />
      {error ? (
        <p className="text-xs text-red-600 mt-1.5">{error}</p>
      ) : (
        field.description && (
          <p className="text-xs text-gray-400 mt-1.5">{field.description}</p>
        )
      )}
    </div>
  );
}

const guatemalaDate = () => {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Guatemala", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(new Date()).reduce((result, part) => ({ ...result, [part.type]: part.value }), {});
  return `${parts.year}-${parts.month}-${parts.day}`;
};
const shiftDate = (date, days) => {
  const result = new Date(`${date}T00:00:00Z`);
  result.setUTCDate(result.getUTCDate() + days);
  return result.toISOString().slice(0, 10);
};
const emptyTestInstallment = () => ({ lot: "", due_date: shiftDate(guatemalaDate(), -1), amount: "" });
const emptyCarmenForm = () => ({
  company_name: "",
  project_name: "",
  customer_name: "",
  phone: "",
  currency: "GTQ",
  installments: [emptyTestInstallment()],
  message_type: "collection",
});
const isValidTestPhone = (phone) => {
  if (!/^[+\d\s-]+$/.test(phone)) return false;
  const digits = phone.replace(/\D/g, "");
  return digits.length === 8 || (digits.length >= 10 && digits.length <= 15);
};

function CarmenTestModal({ onClose }) {
  const { authToken, logout } = useAuth();
  const [projects, setProjects] = useState([]);
  const [form, setForm] = useState(emptyCarmenForm);
  const [preview, setPreview] = useState(null);
  const [imageSource, setImageSource] = useState("");
  const [imageReady, setImageReady] = useState(false);
  const [loading, setLoading] = useState(true);
  const [generating, setGenerating] = useState(false);
  const [sending, setSending] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState(null);
  const [statementOpen, setStatementOpen] = useState(false);

  const companies = [
    ...new Set(projects.map((project) => project.company_name).filter(Boolean)),
  ];
  const projectOptions = projects.filter(
    (project) => project.company_name === form.company_name,
  );
  const busy = loading || generating || sending;
  const clearPreview = () => {
    setPreview(null);
    setImageReady(false);
    setImageSource((source) => {
      if (source) URL.revokeObjectURL(source);
      return "";
    });
    setResult(null);
  };
  const update = (field, value) => {
    setForm((current) => ({ ...current, [field]: value }));
    clearPreview();
  };

  useEffect(() => {
    let mounted = true;
    apiFetch("/api/v1/cobros/reminders/projects", {
      token: authToken,
      onUnauthorized: logout,
    })
      .then(async (response) => {
        const data = await response.json().catch(() => ({}));
        if (!mounted) return;
        if (!response.ok)
          setError(
            response.status === 404
              ? "No existe el servicio de configuraciones de recordatorios."
              : "No se pudieron cargar las configuraciones de Carmen.",
          );
        else setProjects(listFrom(data));
      })
      .catch((requestError) => {
        if (mounted && requestError.message !== "Unauthorized")
          setError("No se pudieron cargar las configuraciones de Carmen.");
      })
      .finally(() => {
        if (mounted) setLoading(false);
      });
    return () => {
      mounted = false;
    };
  }, [authToken, logout]);
  useEffect(
    () => () => {
      if (imageSource) URL.revokeObjectURL(imageSource);
    },
    [imageSource],
  );

  const formError = () => {
    if (
      !form.company_name ||
      !form.project_name ||
      !form.customer_name.trim()
    )
      return "Completa empresa, proyecto y nombre del cliente.";
    if (!isValidTestPhone(form.phone))
      return "Ingresa un teléfono de Guatemala de 8 dígitos o uno internacional de 10 a 15 dígitos.";
    if (form.installments.some((item) => !item.lot.trim() || !item.due_date || !Number.isFinite(Number(item.amount)) || Number(item.amount) <= 0))
      return "Completa el lote o unidad, la fecha y el saldo positivo de cada cuota.";
    if (new Set(form.installments.map((item) => item.lot.trim())).size > 20 || form.installments.length > 100)
      return "La prueba permite hasta 20 lotes o unidades y 100 cuotas.";
    const today = guatemalaDate();
    const latest = shiftDate(today, 3);
    const lastReminderMonth = shiftDate(today, 5).slice(0, 7);
    const overdue = form.installments.filter((item) => item.due_date < today);
    const upcoming = form.installments.filter((item) => item.due_date >= today);
    if (form.message_type === "collection" && upcoming.some(item => item.due_date.slice(0, 7) > lastReminderMonth))
      return "El cobro admite recordatorios del mes actual y, a cuatro días o menos del cierre, del siguiente.";
    if (form.message_type === "collection" && !overdue.length)
      return "Para un cobro agrega al menos una cuota vencida antes de hoy.";
    if (form.message_type === "reminder" && (overdue.length || new Set(upcoming.map((item) => item.due_date)).size !== 1))
      return "Para un recordatorio usa cuotas no vencidas con la misma fecha.";
    if (form.message_type === "reminder" && upcoming.some((item) => item.due_date > latest))
      return "Los recordatorios incluyen cuotas que vencen entre hoy y los próximos 3 días.";
    return "";
  };
  const payload = () => {
    const today = guatemalaDate();
    const installments = form.installments.map((item) => ({ lot: item.lot.trim(), due_date: item.due_date, amount: Number(item.amount) }));
    const relevant = form.message_type === "collection" ? installments.filter((item) => item.due_date < today) : installments;
    return {
      company_name: form.company_name, project_name: form.project_name,
      customer_name: form.customer_name.trim(), phone: form.phone,
      message_type: form.message_type, currency: form.currency, installments,
      due_date: relevant.map((item) => item.due_date).sort()[0],
      total_pending: relevant.reduce((total, item) => total + Math.round(item.amount * 100), 0) / 100,
      lots: [...new Set(installments.map((item) => item.lot))],
    };
  };

  const generate = async () => {
    const validationError = formError();
    if (validationError) {
      setError(validationError);
      return;
    }
    setGenerating(true);
    setError("");
    clearPreview();
    try {
      const response = await apiFetch("/api/v1/cobros/reminders/test/preview", {
        method: "POST",
        token: authToken,
        onUnauthorized: logout,
        body: payload(),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok)
        throw new Error(
          response.status === 404
            ? "No existe una configuración para esta empresa y proyecto. Configúrala primero en Mensajería."
            : apiMessage(response.status, data.detail),
        );
      setPreview(data);
      const imageResponse = await apiFetch(data.image_url, {
        token: authToken,
        onUnauthorized: logout,
      });
      if (!imageResponse.ok)
        throw new Error(
          "Se generó el mensaje, pero no se pudo cargar la imagen bancaria.",
        );
      const objectUrl = URL.createObjectURL(await imageResponse.blob());
      setImageSource(objectUrl);
      setImageReady(true);
    } catch (requestError) {
      if (requestError.message !== "Unauthorized")
        setError(requestError.message);
    } finally {
      setGenerating(false);
    }
  };
  const send = async () => {
    if (!preview || !imageReady || !preview.message?.trim() || sending) return;
    setSending(true);
    setError("");
    try {
      const response = await apiFetch("/api/v1/cobros/reminders/test/send", {
        method: "POST",
        token: authToken,
        onUnauthorized: logout,
        body: {
          company_name: form.company_name,
          project_name: form.project_name,
          currency: form.currency,
          phone: form.phone,
          message: preview.message,
        },
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok)
        throw new Error(
          response.status === 502
            ? data.detail?.message ||
                data.detail ||
                "Evolution no pudo enviar la prueba."
            : apiMessage(response.status, data.detail),
        );
      setResult(data);
      setConfirming(false);
    } catch (requestError) {
      if (requestError.message !== "Unauthorized")
        setError(requestError.message);
    } finally {
      setSending(false);
    }
  };

  return createPortal(
    <>
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4">
        <div
          role="dialog"
          aria-modal="true"
          className="flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl"
        >
          <header className="flex items-start justify-between border-b border-slate-200 px-6 py-5">
            <div>
              <p className="text-sm font-medium text-[#0B5A8E]">
                Modo de prueba
              </p>
                  <h3 className="text-xl font-bold text-[#053E68]">
                    Mensaje de Carmen
                  </h3>
              <p className="mt-1 text-sm text-slate-500">
                Genera una simulación antes de enviar un WhatsApp real a un
                número de prueba.
              </p>
            </div>
            <button
              type="button"
              disabled={busy}
              onClick={onClose}
              className="!p-2 text-slate-500 hover:bg-slate-100"
            >
              <X className="h-5 w-5" />
            </button>
          </header>
          <div className="overflow-y-auto p-6">
            <div className="mb-5 flex gap-2 text-sm">
              <span className="rounded-full bg-[#053E68] px-3 py-1 font-semibold text-white">
                1. Datos y vista previa
              </span>
              <span
                className={`rounded-full px-3 py-1 font-semibold ${preview ? "bg-[#F4CD04] text-[#053E68]" : "bg-slate-100 text-slate-500"}`}
              >
                2. Envío controlado
              </span>
            </div>
            {error && (
              <div className="mb-4 rounded-lg bg-red-50 p-3 text-sm text-red-700">
                {error}
              </div>
            )}
            {result && (
              <div className="mb-4 rounded-lg bg-emerald-50 p-4 text-sm text-emerald-800">
                <b>Prueba aceptada por Evolution.</b>
                <div className="mt-2 grid gap-1 sm:grid-cols-2">
                  <span>
                    Teléfono: {result.phone || preview?.normalized_phone}
                  </span>
                  <span>
                    Instancia:{" "}
                    {result.evolution_instance || preview?.evolution_instance}
                  </span>
                  <span>Typing: {result.typing_seconds ?? "—"} segundos</span>
                  {result.evolution_message_id && (
                    <span>ID: {result.evolution_message_id}</span>
                  )}
                </div>
                <p className="mt-2 text-xs">
                  Aceptada confirma recepción por Evolution, no entrega ni
                  lectura por el destinatario.
                </p>
              </div>
            )}
            <div className="mb-4 rounded-xl border border-blue-100 bg-blue-50/50 p-4">
              <label className="block text-sm font-semibold text-slate-800">
                Tipo de mensaje
                <select
                  disabled={busy}
                  value={form.message_type}
                  onChange={(event) => update("message_type", event.target.value)}
                  className={`${inputCls} mt-1.5 bg-white`}
                >
                  <option value="collection">Cobro (pago vencido)</option>
                  <option value="reminder">
                    Recordatorio de pago (por vencer)
                  </option>
                </select>
              </label>
              <p className="mt-2 text-xs text-slate-600">
                La vista previa usará el prompt seleccionado en Configuración →
                Mensajería.
              </p>
            </div>
            <div className="grid gap-4 md:grid-cols-2">
              <label className="text-sm font-medium text-slate-700">
                Empresa
                <select
                  disabled={busy}
                  value={form.company_name}
                  onChange={(event) => {
                    update("company_name", event.target.value);
                    setForm((current) => ({
                      ...current,
                      company_name: event.target.value,
                      project_name: "",
                    }));
                  }}
                  className={inputCls}
                >
                  <option value="">Selecciona una empresa</option>
                  {companies.map((company) => (
                    <option key={company} value={company}>
                      {company}
                    </option>
                  ))}
                </select>
              </label>
              <label className="text-sm font-medium text-slate-700">
                Proyecto
                <select
                  disabled={busy || !form.company_name}
                  value={form.project_name}
                  onChange={(event) =>
                    update("project_name", event.target.value)
                  }
                  className={inputCls}
                >
                  <option value="">Selecciona un proyecto</option>
                  {projectOptions.map((project) => (
                    <option key={project.id} value={project.project_name}>
                      {project.project_name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="text-sm font-medium text-slate-700">
                Nombre del cliente
                <input
                  disabled={busy}
                  value={form.customer_name}
                  onChange={(event) =>
                    update("customer_name", event.target.value)
                  }
                  className={inputCls}
                />
              </label>
              <label className="text-sm font-medium text-slate-700">
                Teléfono de prueba
                <input
                  disabled={busy}
                  value={form.phone}
                  onChange={(event) => update("phone", event.target.value)}
                  placeholder="46309289 o +502 4630-9289"
                  className={inputCls}
                />
              </label>
              <label className="text-sm font-medium text-slate-700">
                Cartera y moneda
                <select disabled={busy} value={form.currency} onChange={(event) => update("currency", event.target.value)} className={inputCls}>
                  <option value="GTQ">Lotes (quetzales)</option>
                  <option value="USD">Edificios (dólares)</option>
                </select>
              </label>
              {form.currency === "USD" && (
                <div className="flex items-end">
                  <button type="button" onClick={() => setStatementOpen(true)} className="w-full rounded-lg border border-[#053E68] px-4 py-2.5 text-sm font-semibold text-[#053E68] hover:bg-[#053E68]/5">
                    Generar Estado de Cuenta
                  </button>
                </div>
              )}
            </div>
            <div className="mt-4 rounded-xl border border-slate-200 p-4">
              <div className="mb-3 flex items-center justify-between">
                <p className="text-sm font-semibold text-slate-700">Cuotas de prueba</p>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => update("installments", [...form.installments, emptyTestInstallment()])}
                  className="inline-flex items-center gap-1 text-sm font-medium text-[#053E68]"
                >
                  <Plus className="h-4 w-4" />
                  Agregar cuota
                </button>
              </div>
              <p className="mb-3 text-xs text-slate-500">Ingresa cada cuota con su fecha y saldo; para un cobro puedes agregar cuotas próximas y probar el mensaje combinado.</p>
              {form.installments.map((installment, index) => (
                <div key={index} className="mb-3 flex flex-wrap items-end gap-2">
                  <label className="min-w-36 flex-1 text-xs text-slate-600">{form.currency === "USD" ? "Unidad" : "Lote"}
                    <input disabled={busy} value={installment.lot} onChange={(event) => update("installments", form.installments.map((item, i) => i === index ? { ...item, lot: event.target.value } : item))} placeholder={`${form.currency === "USD" ? "Unidad" : "Lote"} ${index + 1}`} className={inputCls} />
                  </label>
                  <label className="min-w-36 flex-1 text-xs text-slate-600">Vencimiento
                    <input disabled={busy} type="date" value={installment.due_date} onChange={(event) => update("installments", form.installments.map((item, i) => i === index ? { ...item, due_date: event.target.value } : item))} className={inputCls} />
                  </label>
                  <label className="min-w-32 flex-1 text-xs text-slate-600">Saldo ({form.currency === "USD" ? "$" : "Q"})
                    <input disabled={busy} type="number" min="0.01" step="0.01" value={installment.amount} onChange={(event) => update("installments", form.installments.map((item, i) => i === index ? { ...item, amount: event.target.value } : item))} className={inputCls} />
                  </label>
                  {form.installments.length > 1 && (
                    <button
                      type="button"
                      disabled={busy}
                      aria-label={`Eliminar cuota ${index + 1}`}
                      onClick={() => update("installments", form.installments.filter((_, i) => i !== index))}
                      className="!p-2 text-red-500"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  )}
                </div>
              ))}
            </div>
            {preview && (
              <div className="mt-6 rounded-xl border border-blue-100 bg-blue-50/40 p-5">
                <div className="flex items-center justify-between gap-3">
                  <h4 className="font-semibold text-[#053E68]">
                    Vista previa del mensaje
                  </h4>
                  <span className="rounded-full bg-white px-3 py-1 text-xs font-semibold text-[#053E68]">
                    {form.message_type === "collection"
                      ? "Cobro"
                      : "Recordatorio de pago"}
                  </span>
                </div>
                <div className="mt-4 grid gap-5 md:grid-cols-[220px_1fr]">
                  <div>
                    {imageSource ? (
                      <img
                        src={imageSource}
                        alt="Imagen bancaria configurada"
                        className="max-h-72 w-full rounded-lg object-contain bg-white"
                      />
                    ) : (
                      <div className="rounded-lg bg-white p-5 text-sm text-slate-500">
                        Cargando imagen…
                      </div>
                    )}
                  </div>
                  <div>
                    <textarea
                      value={preview.message || ""}
                      disabled={busy}
                      onChange={(event) =>
                        setPreview((current) => ({
                          ...current,
                          message: event.target.value,
                        }))
                      }
                      rows="8"
                      className="w-full rounded-lg border border-slate-300 bg-white p-3 text-sm leading-6 outline-none focus:border-[#053E68]"
                    />
                    <p className="mt-2 text-xs text-slate-500">
                      La imagen y este texto se enviarán juntos en un solo
                      mensaje.
                    </p>
                    <div className="mt-3 grid grid-cols-2 gap-2 text-xs text-slate-600">
                      <span>
                        Empresa: {preview.company_name || form.company_name}
                      </span>
                      <span>
                        Proyecto: {preview.project_name || form.project_name}
                      </span>
                      <span>
                        Instancia: {preview.evolution_instance || "—"}
                      </span>
                      <span>Teléfono: {preview.normalized_phone || "—"}</span>
                      <span>
                        Total: {form.currency === "USD" ? "$" : "Q"}{preview.total_pending ?? "—"}
                      </span>
                      <span>Modelo: {preview.model || "—"}</span>
                      <span>Palabras: {preview.word_count ?? "—"}</span>
                      <span>
                        Typing antes del envío: {preview.typing_seconds ?? "—"}{" "}
                        s
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
          <footer className="flex flex-wrap justify-end gap-3 border-t border-slate-200 px-6 py-4">
            <button
              type="button"
              disabled={busy}
              onClick={generate}
              className="inline-flex items-center gap-2 rounded-lg bg-slate-100 px-4 py-2.5 text-sm font-semibold text-slate-700 disabled:opacity-50"
            >
              {generating && <Loader2 className="h-4 w-4 animate-spin" />}
              {generating
                ? "Generando mensaje con Carmen…"
                : "Generar vista previa"}
            </button>
            <button
              type="button"
              disabled={
                !preview || !imageReady || !preview.message?.trim() || busy
              }
              onClick={() => setConfirming(true)}
              className="rounded-lg bg-[#053E68] px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50"
            >
              Enviar prueba
            </button>
          </footer>
        </div>
      </div>
      {confirming && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 p-4">
          <div className="max-w-md rounded-2xl bg-white p-6 shadow-2xl">
            <h4 className="font-bold text-[#053E68]">
              ¿Enviar recordatorio real?
            </h4>
            <p className="mt-2 text-sm text-slate-600">
              Se enviará un recordatorio real por WhatsApp al número{" "}
              <b>{preview?.normalized_phone || form.phone}</b>, usando la
              instancia <b>{preview?.evolution_instance}</b>. ¿Deseas continuar?
            </p>
            <div className="mt-6 flex justify-end gap-3">
              <button
                disabled={sending}
                onClick={() => setConfirming(false)}
                className="rounded-lg bg-slate-100 px-4 py-2 text-sm"
              >
                Cancelar
              </button>
              <button
                disabled={sending}
                onClick={send}
                className="rounded-lg bg-red-600 px-4 py-2 text-sm font-semibold text-white"
              >
                {sending ? "Enviando…" : "Sí, enviar prueba"}
              </button>
            </div>
          </div>
        </div>
      )}
      {statementOpen && <BuildingStatementModal onClose={() => setStatementOpen(false)} />}
    </>,
    document.body,
  );
}

export default function AgentCallTestsView() {
  const { authToken, logout } = useAuth();
  const [agents, setAgents] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [test, setTest] = useState(null);
  const [values, setValues] = useState({});
  const [callMode, setCallMode] = useState("call");
  const [recalls, setRecalls] = useState([]);
  const [recallKey, setRecallKey] = useState("");
  const [recallPhone, setRecallPhone] = useState("");
  const [loadingRecalls, setLoadingRecalls] = useState(false);
  const [recallRefresh, setRecallRefresh] = useState(0);
  const selectedRecall = recalls.find((item) => item.key === recallKey);
  const [fieldErrors, setFieldErrors] = useState({});
  const [validating, setValidating] = useState(false);
  const [validation, setValidation] = useState(null);
  const [confirming, setConfirming] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [activeCall, setActiveCall] = useState(null);
  const [carmenFlipped, setCarmenFlipped] = useState(false);
  const [carmenTestOpen, setCarmenTestOpen] = useState(false);

  const loadAgents = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const res = await apiFetch("/api/v1/agent-call-tests/agents", {
        token: authToken,
        onUnauthorized: logout,
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) setAgents(Array.isArray(data.agents) ? data.agents : []);
      else setError(apiMessage(res.status, data.detail));
    } catch (err) {
      if (err.message !== "Unauthorized")
        setError("No se pudieron cargar los agentes.");
    } finally {
      setLoading(false);
    }
  }, [authToken, logout]);

  useEffect(() => {
    loadAgents();
  }, [loadAgents]);

  useEffect(() => {
    if (!activeCall?.status_url || !activeCall.polling) return undefined;
    let cancelled = false;
    const poll = async () => {
      try {
        const res = await apiFetch(activeCall.status_url, {
          token: authToken,
          onUnauthorized: logout,
        });
        const data = await res.json().catch(() => ({}));
        if (cancelled) return;
        if (res.ok)
          setActiveCall(
            (current) =>
              current && {
                ...current,
                ...data,
                status: data.state,
                polling: !TERMINAL_STATUSES.has(data.state),
              },
          );
        else
          setActiveCall(
            (current) =>
              current && {
                ...current,
                status: "queue_failed",
                polling: false,
                error: apiMessage(res.status, data.detail),
              },
          );
      } catch (err) {
        if (!cancelled && err.message !== "Unauthorized")
          setActiveCall(
            (current) =>
              current && {
                ...current,
                status: "queue_failed",
                polling: false,
                error: "No se pudo consultar el estado de la llamada.",
              },
          );
      }
    };
    poll();
    const timer = window.setInterval(poll, 2500);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [activeCall?.status_url, activeCall?.polling, authToken, logout]);

  useEffect(() => {
    if (!test || callMode !== "recall") return;
    let cancelled = false;
    setLoadingRecalls(true);
    setRecalls([]);
    setRecallKey("");
    setRecallPhone("");
    setValidation(null);
    setError("");
    apiFetch(`/api/v1/agent-call-tests/agents/${test.agent_id}/recalls`, {
      token: authToken, onUnauthorized: logout,
    }).then(async (response) => {
      const data = await response.json();
      if (cancelled) return;
      if (!response.ok) throw new Error(apiMessage(response.status, data.detail));
      setRecalls(data.items);
    }).catch((err) => {
      if (!cancelled && err.message !== "Unauthorized") setError(err.message);
    }).finally(() => {
      if (!cancelled) setLoadingRecalls(false);
    });
    return () => { cancelled = true; };
  }, [test, callMode, recallRefresh, authToken, logout]);

  const openTest = (agent) => {
    if (activeCall?.polling) return;
    setError("");
    setCallMode("call");
    setRecalls([]);
    setRecallKey("");
    setRecallPhone("");
    setTest(agent);
    setValues(initialValues(agent.fields));
    setFieldErrors({});
    setValidation(null);
    setConfirming(false);
  };
  const visibleTestFields = useMemo(
    () => fieldsForTestForm(test?.fields),
    [test],
  );
  const changeValue = (paths, value) => {
    const syncedPaths = Array.isArray(paths) ? paths : [paths];
    setValues((current) => ({
      ...current,
      ...Object.fromEntries(syncedPaths.map((path) => [path, value])),
    }));
    setValidation(null);
    setFieldErrors((current) => ({
      ...current,
      ...Object.fromEntries(syncedPaths.map((path) => [path, undefined])),
    }));
  };
  const testBody = useMemo(
    () => callMode === "recall"
      ? { call_mode: "recall", recall_key: recallKey, phone: recallPhone }
      : (test ? requestBody(test.fields || [], values) : null),
    [test, values, callMode, recallKey, recallPhone],
  );

  const validate = async () => {
    const required = (callMode === "recall" ? [] : test.fields || []).reduce((errors, field) => {
      const value = values[field.path];
      if (
        field.required &&
        (value === "" ||
          value == null ||
          (Array.isArray(value) && !value.length))
      )
        errors[field.path] = "Este campo es obligatorio.";
      return errors;
    }, {});
    if (Object.keys(required).length) {
      setFieldErrors(required);
      return;
    }
    setValidating(true);
    setError("");
    setFieldErrors({});
    try {
      const res = await apiFetch(
        `/api/v1/agent-call-tests/agents/${test.agent_id}/validate`,
        {
          method: "POST",
          token: authToken,
          onUnauthorized: logout,
          body: testBody,
        },
      );
      const data = await res.json().catch(() => ({}));
      if (res.ok)
        setValidation({
          ...data,
          phone: data.phone || data.normalized_phone || testBody.phone,
        });
      else {
        setValidation(null);
        setError(apiMessage(res.status, data.detail));
      }
    } catch (err) {
      if (err.message !== "Unauthorized")
        setError("No se pudo validar la llamada de prueba.");
    } finally {
      setValidating(false);
    }
  };

  const queueCall = async () => {
    if (!validation || submitting) return;
    setSubmitting(true);
    setError("");
    try {
      const res = await apiFetch(
        `/api/v1/agent-call-tests/agents/${test.agent_id}/calls`,
        {
          method: "POST",
          token: authToken,
          onUnauthorized: logout,
          body: {
            ...testBody,
            phone: validation.phone || testBody.phone,
            confirm_call: true,
          },
        },
      );
      const data = await res.json().catch(() => ({}));
      if (res.status === 202) {
        setActiveCall({ ...data, status: "queued", polling: true });
        setConfirming(false);
        setTest(null);
      } else {
        setConfirming(false);
        setValidation(null);
        setError(apiMessage(res.status, data.detail));
      }
    } catch (err) {
      setConfirming(false);
      if (err.message !== "Unauthorized")
        setError("No se pudo encolar la llamada.");
    } finally {
      setSubmitting(false);
    }
  };

  const isBusy = activeCall?.polling || submitting;
  return (
    <div className="max-w-[1280px] mx-auto space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-[#053E68]">
            Pruebas de Agentes
          </h2>
          <p className="text-sm text-gray-400 mt-1">
            Las llamadas se encolan y originan exclusivamente desde el backend.
          </p>
        </div>
        <button
          onClick={loadAgents}
          disabled={loading || isBusy}
          className="inline-flex items-center justify-center gap-2 px-4 py-2 bg-gray-100 text-gray-700 rounded-lg hover:bg-gray-200 disabled:opacity-50 text-sm font-medium"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? "animate-spin" : ""}`} />
          Actualizar
        </button>
      </div>
      {error && !test && (
        <div className="bg-red-50 border border-red-200 rounded-lg p-4 text-sm text-red-700">
          {error}
        </div>
      )}
      {activeCall && (
        <section className="bg-white rounded-2xl shadow-sm border border-gray-100 p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="font-semibold text-[#053E68]">
                Prueba: {activeCall.agent_name}
              </p>
              <p className="text-sm text-gray-500">{activeCall.phone}</p>
            </div>
            <span
              className={`px-3 py-1 rounded-full text-xs font-semibold ${activeCall.polling ? "bg-amber-50 text-amber-700" : "bg-gray-100 text-gray-700"}`}
            >
              {STATUS_LABELS[activeCall.status] || activeCall.status}
            </span>
          </div>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mt-4 text-sm">
            <p>
              <span className="text-gray-400">UUID:</span>{" "}
              {activeCall.call_uuid || "—"}
            </p>
            <p>
              <span className="text-gray-400">Creada:</span>{" "}
              {formatDate(activeCall.created_at)}
            </p>
            <p>
              <span className="text-gray-400">Contestada:</span>{" "}
              {formatDate(activeCall.answered_at)}
            </p>
            <p>
              <span className="text-gray-400">Finalizada:</span>{" "}
              {formatDate(activeCall.ended_at)}
            </p>
          </div>
          {activeCall.error && (
            <p className="text-sm text-red-600 mt-3">{activeCall.error}</p>
          )}
        </section>
      )}
      {loading ? (
        <div className="py-20 flex justify-center">
          <Loader2 className="w-8 h-8 animate-spin text-[#053E68]" />
        </div>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
          {agents.map((agent) => (
            <article
              key={agent.agent_id}
              className="bg-white rounded-2xl shadow-sm border border-gray-100 p-6 space-y-4"
            >
              <div className="flex justify-between gap-4">
                <div>
                  <h3 className="font-bold text-lg text-[#053E68]">
                    {agent.agent_name}
                  </h3>
                  <p className="text-sm text-gray-400">
                    {agent.area || "—"} · {agent.subarea || "Sin subárea"}
                  </p>
                </div>
                <div className="flex shrink-0 items-start gap-2">
                  {String(agent.agent_name || "").toLowerCase().includes("carmen") && (
                    <button
                      type="button"
                      onClick={() => setCarmenFlipped(true)}
                      aria-label="Abrir prueba de mensajería de Carmen"
                      title="Prueba de mensajería"
                      className="!p-1.5 rounded-full text-[#053E68] hover:bg-gray-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0B5A8E]"
                    >
                      <MessageCircle className="h-5 w-5" aria-hidden="true" />
                    </button>
                  )}
                  <span
                    className={`inline-flex self-start shrink-0 items-center justify-center px-3 py-1 rounded-full text-xs leading-4 font-medium ${agent.active ? "bg-green-50 text-green-700" : "bg-gray-100 text-gray-500"}`}
                  >
                    {agent.active ? "Activo" : "Inactivo"}
                  </span>
                </div>
              </div>
              <div className="text-sm text-gray-600 grid grid-cols-1 sm:grid-cols-2 gap-2">
                <p>
                  <b>Proveedor:</b>{" "}
                  {agent.voice_provider === "openai_live"
                    ? "OpenAI GPT-Live"
                    : "ElevenLabs"}
                </p>
                <p>
                  <b>DID:</b> {agent.did || "—"}
                </p>
              </div>
              {agent.ready ? (
                <span className="inline-flex items-center gap-1.5 text-xs font-medium text-green-700 bg-green-50 px-2.5 py-1 rounded-full">
                  <CheckCircle2 className="w-4 h-4" />
                  Listo para probar
                </span>
              ) : (
                <div className="rounded-lg bg-red-50 p-3 text-sm text-red-700">
                  <p className="font-medium">No listo para probar</p>
                  <ul className="list-disc ml-5 mt-1">
                    {(agent.blockers || []).map((item, i) => (
                      <li key={i}>{item}</li>
                    ))}
                  </ul>
                </div>
              )}
              {(agent.warnings || []).length > 0 && (
                <div className="rounded-lg bg-amber-50 p-3 text-sm text-amber-800">
                  <div className="flex gap-2">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                    <ul className="list-disc ml-3">
                      {agent.warnings.map((item, i) => (
                        <li key={i}>{item}</li>
                      ))}
                    </ul>
                  </div>
                </div>
              )}
              <button
                disabled={!agent.ready || isBusy}
                onClick={() => openTest(agent)}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-[#053E68] text-white rounded-lg hover:bg-[#06497c] disabled:opacity-50 disabled:cursor-not-allowed text-sm font-medium"
              >
                <PhoneCall className="w-4 h-4" />
                Generar llamada de prueba
              </button>
            </article>
          ))}
        </div>
      )}
      {test &&
        createPortal(
          <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
            <div className="bg-white rounded-2xl shadow-2xl w-full max-w-2xl max-h-[90vh] flex flex-col">
              <div className="p-5 border-b flex justify-between gap-4">
                <div>
                  <h3 className="font-bold text-lg text-[#053E68]">
                    Prueba de {test.agent_name}
                  </h3>
                  <p className="text-sm text-gray-400">
                    Completa los datos definidos por el backend.
                  </p>
                </div>
                <button
                  disabled={validating || submitting}
                  onClick={() => setTest(null)}
                  className="p-2 hover:bg-gray-100 rounded-lg"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
              <div className="p-5 overflow-y-auto space-y-4">
                {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
                {test.supports_recall && (
                  <label className="block text-sm font-medium">
                    Tipo de llamada
                    <select className={inputCls} value={callMode} disabled={validating || submitting}
                      onChange={(e) => { setCallMode(e.target.value); setValidation(null); setError(""); }}>
                      <option value="call">Llamada</option>
                      <option value="recall">Rellamada</option>
                    </select>
                  </label>
                )}
                {callMode === "recall" && (
                  <>
                    <div className="flex items-end gap-3">
                      <label className="flex-1 text-sm font-medium">
                        Cliente de CCE
                        <select className={inputCls} value={recallKey} disabled={loadingRecalls || validating || submitting}
                          onChange={(e) => {
                            const key = e.target.value;
                            setRecallKey(key);
                            setRecallPhone(recalls.find((item) => item.key === key)?.phone || "");
                            setValidation(null);
                          }}>
                          <option value="">{loadingRecalls ? "Consultando CCE…" : recalls.length ? "Selecciona un cliente" : "Sin rellamadas disponibles"}</option>
                          {recalls.map((item) => <option key={item.key} value={item.key}>{item.client_name} · {item.project}</option>)}
                        </select>
                      </label>
                      <button type="button" disabled={loadingRecalls || validating || submitting} onClick={() => setRecallRefresh((n) => n + 1)}>
                        Actualizar
                      </button>
                    </div>
                    {selectedRecall && (
                      <details key={recallKey} className="rounded-lg border p-3 text-sm">
                        <summary>Ver guion y contexto de la rellamada</summary>
                        <p className="mt-2 whitespace-pre-wrap">{selectedRecall.prompt}</p>
                        {selectedRecall.context && <pre className="mt-2 whitespace-pre-wrap break-words">{JSON.stringify(selectedRecall.context, null, 2)}</pre>}
                      </details>
                    )}
                    {selectedRecall && (
                      <label className="block text-sm font-medium">
                        Teléfono de destino para la prueba
                        <input type="tel" className={inputCls} value={recallPhone} disabled={validating || submitting}
                          onChange={(e) => { setRecallPhone(e.target.value); setValidation(null); }} />
                      </label>
                    )}
                  </>
                )}
                {callMode === "call" && visibleTestFields.map((field) => (
                  <DynamicField
                    key={field.path}
                    field={field}
                    value={values[field.path]}
                    onChange={(value) => changeValue(field.syncedPaths, value)}
                    disabled={validating || submitting}
                    error={field.syncedPaths
                      .map((path) => fieldErrors[path])
                      .find(Boolean)}
                  />
                ))}
                {validation && (
                  <div className="rounded-lg bg-green-50 p-3 text-sm text-green-700">
                    Teléfono normalizado: <b>{validation.phone}</b>
                  </div>
                )}
              </div>
              <div className="p-5 border-t flex flex-wrap justify-end gap-3">
                <button
                  disabled={validating || submitting || (callMode === "recall" && (!selectedRecall || !recallPhone.trim() || loadingRecalls))}
                  onClick={validate}
                  className="px-4 py-2 text-sm rounded-lg bg-gray-100 text-gray-700 hover:bg-gray-200 disabled:opacity-50"
                >
                  {validating ? "Validando…" : "Validar datos"}
                </button>
                <button
                  disabled={!validation || validating || submitting}
                  onClick={() => setConfirming(true)}
                  className="px-4 py-2 text-sm rounded-lg bg-[#053E68] text-white hover:bg-[#06497c] disabled:opacity-50"
                >
                  Confirmar llamada
                </button>
              </div>
            </div>
          </div>,
          document.body,
        )}
      {confirming &&
        createPortal(
          <div className="fixed inset-0 z-[60] bg-black/50 flex items-center justify-center p-4">
            <div className="bg-white rounded-2xl shadow-2xl max-w-md w-full p-6">
              <div className="flex gap-3">
                <AlertTriangle className="w-6 h-6 text-amber-500 shrink-0" />
                <div>
                  <h3 className="font-bold text-[#053E68]">
                    ¿Realizar llamada real?
                  </h3>
                  <p className="text-sm text-gray-600 mt-2">
                    Se realizará una llamada telefónica real al <b>{validation?.phone}</b>. El agente
                    puede ejecutar tools que modifiquen información en el CRM.
                    ¿Deseas continuar?
                  </p>
                </div>
              </div>
              <div className="flex justify-end gap-3 mt-6">
                <button
                  disabled={submitting}
                  onClick={() => setConfirming(false)}
                  className="px-4 py-2 text-sm bg-gray-100 rounded-lg"
                >
                  Cancelar
                </button>
                <button
                  disabled={submitting}
                  onClick={queueCall}
                  className="px-4 py-2 text-sm bg-red-600 text-white rounded-lg disabled:opacity-50"
                >
                  {submitting ? "Encolando…" : "Sí, realizar llamada"}
                </button>
              </div>
            </div>
          </div>,
          document.body,
        )}
      {carmenFlipped && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/30 p-4">
          <section className="w-full max-w-md rounded-2xl bg-[#053E68] p-7 text-white shadow-2xl">
            <MessageCircle className="mb-4 h-10 w-10 text-[#F4CD04]" />
            <p className="text-sm text-blue-100">Recordatorios por WhatsApp</p>
            <h3 className="mt-1 text-xl font-bold">Prueba a Carmen</h3>
            <button
              type="button"
              onClick={() => {
                setCarmenFlipped(false);
                setCarmenTestOpen(true);
              }}
              className="mt-6 w-full rounded-lg bg-[#F4CD04] px-4 py-3 text-sm font-semibold text-[#053E68]"
            >
              Generar mensaje de prueba
            </button>
            <button
              type="button"
              onClick={() => setCarmenFlipped(false)}
              className="mt-3 w-full text-sm text-blue-100"
            >
              Volver a la tarjeta
            </button>
          </section>
        </div>
      )}
      {carmenTestOpen && (
        <CarmenTestModal onClose={() => setCarmenTestOpen(false)} />
      )}
    </div>
  );
}
