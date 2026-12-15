import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronDown,
  ChevronRight,
  FileText,
  Loader2,
  Pencil,
  RefreshCw,
  Phone,
  Send,
  WalletCards,
  X,
} from "lucide-react";
import * as XLSX from "xlsx";
import { useNavigate } from "react-router-dom";
import { apiFetch } from "../api.js";
import { useAuth } from "../context/AuthContext.jsx";
import { useArea } from "../context/AreaContext.jsx";
import {
  campaignDebtColumns,
  currentMonthBuildingInstallments,
  groupOverdueInstallments,
  matchesPaymentStatus,
  overdueInstallmentTotal,
} from "../utils/overdueInstallments.js";
import { portfolioClientId } from "../utils/accessScopes.js";
import { portfolioCurrency, formatPortfolioMoney } from "../utils/portfolioMoney.js";
import { portfolioMessageSelection as messageSelectionFor } from "../utils/portfolioMessaging.js";
import { buildingCompanyKey, buildingProjectsByCompany } from "../utils/buildingProjectMatch.js";
import { downloadBuildingStatement } from "../utils/buildingStatementPdf.js";
import { logoAsPng } from "./BuildingStatementModal.jsx";

const value = (source, keys, fallback = "") => {
  for (const key of keys) {
    const found = source?.[key];
    if (found !== undefined && found !== null && found !== "") return found;
  }
  return fallback;
};

const amount = (source, keys) => Number(value(source, keys, 0)) || 0;
const searchable = (value) =>
  String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();

const digitsOnly = (phone) => String(phone || "").replace(/\D/g, "");
const commitmentDateLabel = (date) =>
  date ? new Date(date + "T12:00:00Z").toLocaleDateString("es-GT", { timeZone: "America/Guatemala" }) : "—";

function AgentFactoryCommitmentsTable({ commitments }) {
  return (
    <section className="rounded-xl border border-gray-100 bg-white">
      <div className="border-b border-gray-100 px-4 py-4">
        <h2 className="font-semibold text-[#053E68]">Compromisos de Agent Factory</h2>
        <p className="mt-1 text-sm text-gray-500">
          {commitments.length} registros vigentes para la cartera y búsqueda seleccionadas.
        </p>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[560px] text-left text-sm">
          <thead className="bg-gray-50 text-gray-700">
            <tr>
              {["Cliente", "Teléfono", "Cartera", "Fecha acordada", "Cruce con SAP"].map((label) =>
                <th scope="col" key={label} className="px-4 py-3 font-semibold">{label}</th>
              )}
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {commitments.map((item) => (
              <tr key={JSON.stringify([item.tipo_cartera, item.nombre_cliente, item.telefono, item.fecha_compromiso_pago])}>
                <td className="px-4 py-3 font-medium text-gray-800">{item.nombre_cliente || "—"}</td>
                <td className="px-4 py-3 text-gray-700">{item.telefono || "—"}</td>
                <td className="px-4 py-3 text-gray-700">{item.tipo_cartera === "edificios" ? "Edificios" : "Lotes"}</td>
                <td className="whitespace-nowrap px-4 py-3 text-gray-700">{commitmentDateLabel(item.fecha_compromiso_pago)}</td>
                <td className="px-4 py-3 text-gray-700">
                  {item.en_cartera_sap ? "Coincide con la cartera" : "Sin coincidencia en la cartera"}
                </td>
              </tr>
            ))}
            {!commitments.length && (
              <tr><td colSpan={5} className="px-4 py-6 text-center text-gray-500">Sin compromisos para esta selección.</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}

const guatemalaToday = () => {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Guatemala",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  })
    .formatToParts(new Date())
    .reduce((result, part) => ({ ...result, [part.type]: part.value }), {});
  return Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
  );
};

const daysUntilPayment = (dueDate) => {
  const match = String(dueDate || "").match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return null;
  const dueAt = Date.UTC(
    Number(match[1]),
    Number(match[2]) - 1,
    Number(match[3]),
  );
  return Math.round((dueAt - guatemalaToday()) / 86_400_000);
};

const normalizeClients = (payload, buildingProjects = new Map()) => {
  const today = new Date(guatemalaToday()).toISOString().slice(0, 10);
  const clients = Array.isArray(payload)
    ? payload
    : payload?.clientes ||
      payload?.items ||
      payload?.results ||
      payload?.data ||
      [];

  return clients.map((client, clientIndex) => {
    const lots = value(client, ["lotes", "proyectos_lotes", "projects"], []);
    const normalizedLots = Array.isArray(lots)
      ? lots.map((lot, lotIndex) => {
          const rawInstallments = value(lot, ["cuotas_atrasadas", "cuotas", "installments"], []);
          const allInstallments = groupOverdueInstallments(rawInstallments);
          const installments = currentMonthBuildingInstallments(allInstallments, today);
          return {
            id: String(
              value(lot, ["id", "lote_id", "lote", "codigo_lote"], lotIndex),
            ),
            sapProject: value(
              lot,
              ["proyecto", "nombre_proyecto", "project"],
              "Proyecto sin nombre",
            ),
            project: client.tipo_cartera === "edificios"
              ? buildingProjects.get(buildingCompanyKey(value(lot, ["proyecto", "nombre_proyecto", "project"])))
                || value(lot, ["proyecto", "nombre_proyecto", "project"], "Proyecto sin nombre")
              : value(lot, ["proyecto", "nombre_proyecto", "project"], "Proyecto sin nombre"),
            lot: value(
              lot,
              ["lote", "nombre_lote", "codigo_lote"],
              "Lote sin nombre",
            ),
            overdueInstallments: installments.reduce(
              (count, installment) => count + installment.dueDates.filter((date) => daysUntilPayment(date) < 0).length,
              0,
            ),
            pendingTotal: allInstallments.length
              ? overdueInstallmentTotal(rawInstallments, today)
              : amount(lot, [
              "total_pendiente_lote",
              "total_pendiente",
              "subtotal",
            ]),
            hadInstallments: allInstallments.length > 0,
            installments,
          };
        }).filter((lot) => !lot.hadInstallments || lot.installments.length > 0)
      : [];
    return {
      commitmentKey: client.compromiso_key,
      commitmentDate: client.fecha_compromiso_pago,
      source: client.tipo_cartera || 'lotes',
      hadLots: Array.isArray(lots) && lots.length > 0,
      currency: portfolioCurrency(client),
      id: portfolioClientId(client, clientIndex),
      name: value(
        client,
        ["nombre_cliente", "cliente", "nombre", "name"],
        "Cliente sin nombre",
      ),
      company: value(client, ["empresa", "company"]),
      code: value(client, ["codigo_cliente", "client_code"]),
      phone: value(
        client,
        ["telefono_principal", "telefono", "phone"],
        "Sin teléfono",
      ),
      overdueInstallments: normalizedLots.reduce(
        (total, lot) => total + lot.overdueInstallments,
        0,
      ),
      pendingTotal: normalizedLots.length
        ? normalizedLots.reduce((sum, lot) => sum + Math.round(lot.pendingTotal * 100), 0) / 100
        : amount(client, ["total_pendiente", "saldo_total"]),
      lots: normalizedLots,
    };
  }).filter((client) => client.lots.length > 0 || (client.source !== "edificios" && !client.hadLots));
};

function messageFor(response, detail) {
  if (response.status === 403)
    return "No tiene permisos para consultar la cartera vencida.";
  if (response.status === 503)
    return detail || "La cartera externa no está disponible. Intente actualizar más tarde.";
  return detail || `No se pudo cargar la cartera vencida (${response.status}).`;
}

function messageSelectionKey(selection) {
  return JSON.stringify([
    selection.company_name,
    selection.project_name,
    selection.customer_code || "",
    selection.customer_name || "",
  ]);
}

function messageTargetsFor(clients, selectedClientIds, projectFilter) {
  const targetsByKey = new Map();

  clients
    .filter((client) => selectedClientIds.has(client.id))
    .forEach((client) => {
      client.lots
        .filter((lot) => !projectFilter || lot.project === projectFilter)
        .forEach((lot) => {
          const selection = messageSelectionFor(client, lot);
          if (!selection) return;
          const key = `${client.source}:${messageSelectionKey(selection)}`;
          const target = targetsByKey.get(key) || { selection, source: client.source, dueDates: new Set() };
          lot.installments.forEach((installment) => {
            (installment.dueDates || [installment.dueDate]).forEach((date) => {
              if (daysUntilPayment(date) !== null) target.dueDates.add(date);
            });
          });
          targetsByKey.set(key, target);
        });
    });

  return [...targetsByKey.values()];
}

export default function OverduePortfolioView() {
  const { authToken, logout, isSystem, areaId, sapSources } = useAuth();
  const { areas } = useArea();
  const navigate = useNavigate();
  const [allClients, setAllClients] = useState([]);
  const [agentFactoryCommitments, setAgentFactoryCommitments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [statementError, setStatementError] = useState("");
  const [statementLoading, setStatementLoading] = useState(new Set());
  const statementInFlight = useRef(new Set());
  const [expandedClients, setExpandedClients] = useState(new Set());
  const [expandedLots, setExpandedLots] = useState(new Set());
  const [selectedClientIds, setSelectedClientIds] = useState(new Set());
  const [showCampaignForm, setShowCampaignForm] = useState(false);
  const [campaignName, setCampaignName] = useState("");
  const [projects, setProjects] = useState([]);
  const [selectedProjectId, setSelectedProjectId] = useState("");
  const [subareas, setSubareas] = useState([]);
  const [selectedSubareaId, setSelectedSubareaId] = useState("");
  const [creating, setCreating] = useState(false);
  const [campaignError, setCampaignError] = useState("");
  const [messageSelection, setMessageSelection] = useState(null);
  const [lotWaitEnabled, setLotWaitEnabled] = useState(false);
  const [lotWaitSeconds, setLotWaitSeconds] = useState(45);
  const [lotTyping, setLotTyping] = useState(true);
  const [sendingMessages, setSendingMessages] = useState(false);
  const [queueingLots, setQueueingLots] = useState(false);
  const [preparingMessages, setPreparingMessages] = useState(false);
  const [messageError, setMessageError] = useState("");
  const [messageSuccess, setMessageSuccess] = useState("");
  const [clientQuery, setClientQuery] = useState("");
  const [projectFilter, setProjectFilter] = useState("");
  const [paymentFilter, setPaymentFilter] = useState("all");
  const [portfolioFilter, setPortfolioFilter] = useState('todo');
  const [showCommitments, setShowCommitments] = useState(false);
  const [commitmentClient, setCommitmentClient] = useState(null);
  const [commitmentDate, setCommitmentDate] = useState("");
  const [commitmentSaving, setCommitmentSaving] = useState(false);
  const [commitmentError, setCommitmentError] = useState("");
  const [commitmentNotice, setCommitmentNotice] = useState("");
  const allowedSourcesKey = sapSources.slice().sort().join('|');
  const clients = useMemo(() => allClients.filter(client => allowedSourcesKey.split('|').includes(client.source) && (portfolioFilter === 'todo' || client.source === portfolioFilter)), [allClients, portfolioFilter, allowedSourcesKey]);
  const visibleAgentFactoryCommitments = useMemo(() => {
    const allowed = allowedSourcesKey.split("|");
    const query = searchable(clientQuery.trim());
    const phoneQuery = /^\+?[\d\s()-]+$/.test(query) ? digitsOnly(query) : "";
    return agentFactoryCommitments.filter((item) => {
      if (!allowed.includes(item.tipo_cartera) || (portfolioFilter !== "todo" && item.tipo_cartera !== portfolioFilter)) {
        return false;
      }
      return !query || searchable(item.nombre_cliente).includes(query)
        || (phoneQuery && digitsOnly(item.telefono).includes(phoneQuery));
    });
  }, [agentFactoryCommitments, allowedSourcesKey, portfolioFilter, clientQuery]);
  const selectAllRef = useRef(null);
  const loadSequence = useRef(0);
  const canViewBuildings = sapSources.includes("edificios");

  const load = useCallback(async (idsToPreserve = null) => {
    if (!authToken) return;
    const preserveSelection = idsToPreserve instanceof Set;
    const previousSelectedIds = preserveSelection
      ? new Set(idsToPreserve)
      : new Set();
    const sequence = ++loadSequence.current;
    setLoading(true);
    setError("");
    setAllClients([]);
    setAgentFactoryCommitments([]);
    if (!preserveSelection) setSelectedClientIds(new Set());
    try {
      const sources = allowedSourcesKey.split('|').filter(Boolean);
      const clientsBySource = new Map();
      const commitmentsBySource = new Map();
      let buildingProjects = new Map();
      if (canViewBuildings) {
        apiFetch("/api/v1/cobros/reminders/projects", { token: authToken, onUnauthorized: logout })
          .then(response => response.ok ? response.json() : [])
          .then(configs => {
            if (sequence !== loadSequence.current) return;
            buildingProjects = buildingProjectsByCompany(configs);
            const buildingClients = clientsBySource.get('edificios');
            if (!buildingClients) return;
            clientsBySource.set('edificios', buildingClients.map(client => ({
              ...client,
              lots: client.lots.map(lot => ({
                ...lot,
                project: buildingProjects.get(buildingCompanyKey(lot.sapProject)) || lot.sapProject,
              })),
            })));
            setAllClients(sources.flatMap(source => clientsBySource.get(source) || []));
          })
          .catch(() => {});
      }
      const errors = [];
      setExpandedClients(new Set());
      setExpandedLots(new Set());
      await Promise.all(sources.map(async source => {
        try {
          const response = await apiFetch(`/api/v1/cobros/cartera-vencida?tipo=${source}&incluir_metricas=false&solo_compromisos=${showCommitments}`, {
            token: authToken,
            onUnauthorized: logout,
          });
          if (!response.ok) {
            const body = await response.json().catch(() => ({}));
            const detail = typeof body.detail === "string" ? body.detail : body.detail?.message;
            throw new Error(messageFor(response, detail));
          }
          const payload = await response.json();
          if (sequence !== loadSequence.current) return;
          clientsBySource.set(source, normalizeClients(payload, buildingProjects).filter(client => client.source === source));
          const commitments = payload.compromisos_agent_factory || [];
          commitmentsBySource.set(source, commitments.filter((item) => item.tipo_cartera === source));
          setAllClients(sources.flatMap(item => clientsBySource.get(item) || []));
        } catch (loadError) {
          if (loadError.message !== 'Unauthorized') errors.push(`${source}: ${loadError.message || 'No se pudo cargar la cartera.'}`);
          if (sequence === loadSequence.current) setError(errors.join(' '));
        }
      }));
      if (sequence !== loadSequence.current) return;
      setAgentFactoryCommitments(sources.flatMap(source => commitmentsBySource.get(source) || []));
      const refreshedClients = sources.flatMap(source => clientsBySource.get(source) || []);
      const availableClientIds = new Set(refreshedClients.map((client) => client.id));
      const retainedClientIds = new Set(
        [...previousSelectedIds].filter((id) => availableClientIds.has(id)),
      );
      setSelectedClientIds(current => new Set([...current].filter(id => availableClientIds.has(id))));
      return {
        clients: refreshedClients,
        selectedClientIds: retainedClientIds,
      };
    } catch (loadError) {
      if (sequence === loadSequence.current && loadError.message !== "Unauthorized")
        setError(loadError.message || "No se pudo cargar la cartera vencida.");
    } finally {
      if (sequence === loadSequence.current) setLoading(false);
    }
  }, [authToken, logout, canViewBuildings, allowedSourcesKey, showCommitments]);

  const editCommitment = (client) => {
    setCommitmentClient(client);
    setCommitmentDate(client.commitmentDate || "");
    setCommitmentError("");
    setCommitmentNotice("");
  };

  const saveCommitment = async (event) => {
    event.preventDefault();
    if (commitmentSaving || !commitmentDate) return;
    setCommitmentSaving(true);
    setCommitmentError("");
    try {
      const response = await apiFetch(
        `/api/v1/cobros/payment-commitments/${commitmentClient.commitmentKey}`,
        {
          token: authToken,
          onUnauthorized: logout,
          method: "PUT",
          body: { tipo: commitmentClient.source, fecha_compromiso_pago: commitmentDate },
        },
      );
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw new Error(typeof data.detail === "string" ? data.detail :
          data.detail?.message || "No se pudo guardar el compromiso de pago.");
      }
      setCommitmentClient(null);
      setCommitmentNotice(`Se guardó la fecha de compromiso de ${commitmentClient.name}.`);
      await load();
    } catch (saveError) {
      if (saveError.message !== "Unauthorized") setCommitmentError(saveError.message);
    } finally {
      setCommitmentSaving(false);
    }
  };

  useEffect(() => {
    load();
    return () => { loadSequence.current += 1; };
  }, [load]);

  const selectedClients = clients.filter((client) =>
    selectedClientIds.has(client.id),
  );
  const projectOptions = useMemo(
    () =>
      [
        ...new Set(
          clients
            .flatMap((client) => client.lots.map((lot) => lot.project))
            .filter(Boolean),
        ),
      ].sort((a, b) => a.localeCompare(b, "es-GT")),
    [clients],
  );
  const visibleClients = useMemo(() => {
    const query = searchable(clientQuery.trim());
    return clients.filter((client) => {
      const matchesText =
        !query ||
        [client.name, client.phone, client.code].some((item) =>
          searchable(item).includes(query),
        );
      const matchesProject =
        !projectFilter ||
        client.lots.some((lot) => lot.project === projectFilter);
      const matchesStatus =
        paymentFilter === "all" ||
        client.lots.some((lot) =>
          (!projectFilter || lot.project === projectFilter) &&
          matchesPaymentStatus(lot.installments, paymentFilter, daysUntilPayment),
        );
      return matchesText && matchesProject && matchesStatus;
    });
  }, [clients, clientQuery, projectFilter, paymentFilter]);
  const allVisibleSelected =
    visibleClients.length > 0 &&
    visibleClients.every((client) => selectedClientIds.has(client.id));
  const someVisibleSelected = visibleClients.some((client) =>
    selectedClientIds.has(client.id),
  );

  useEffect(() => {
    if (selectAllRef.current)
      selectAllRef.current.indeterminate =
        someVisibleSelected && !allVisibleSelected;
  }, [someVisibleSelected, allVisibleSelected]);
  const cobrosArea = areas.find(
    (area) =>
      String(area.area || "")
        .trim()
        .toLowerCase() === "cobros",
  );
  const campaignAreaId = isSystem ? cobrosArea?.id : areaId;

  useEffect(() => {
    if (!showCampaignForm) return;
    const loadFormOptions = async () => {
      try {
        const [projectsResponse, subareasResponse] = await Promise.all([
          apiFetch("/api/v1/projects", {
            token: authToken,
            onUnauthorized: logout,
          }),
          apiFetch("/api/v1/subareas", {
            token: authToken,
            onUnauthorized: logout,
          }),
        ]);
        if (projectsResponse.ok) {
          const payload = await projectsResponse.json();
          const availableProjects = Array.isArray(payload)
            ? payload
            : payload.items || payload.results || [];
          setProjects(availableProjects);
          const activeClients = clients.filter((client) =>
            selectedClientIds.has(client.id),
          );
          const projectNames = new Set(
            activeClients.flatMap((client) =>
              client.lots.map((lot) => lot.project),
            ),
          );
          if (projectNames.size === 1) {
            const matchingProject = availableProjects.find(
              (project) => project.name === [...projectNames][0],
            );
            if (matchingProject)
              setSelectedProjectId(String(matchingProject.id));
          }
        }
        if (subareasResponse.ok) {
          const payload = await subareasResponse.json();
          setSubareas(Array.isArray(payload) ? payload : []);
        }
      } catch (formError) {
        if (formError.message !== "Unauthorized")
          setCampaignError("No se pudieron cargar las opciones de la campaña.");
      }
    };
    loadFormOptions();
  }, [showCampaignForm, authToken, logout, clients, selectedClientIds]);

  const toggle = (setter, id) =>
    setter((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const toggleClient = (clientId) => toggle(setSelectedClientIds, clientId);
  const toggleVisibleClients = () =>
    setSelectedClientIds((current) => {
      const next = new Set(current);
      if (allVisibleSelected)
        visibleClients.forEach((client) => next.delete(client.id));
      else visibleClients.forEach((client) => next.add(client.id));
      return next;
    });
  const selectedAreaSubareas = subareas.filter(
    (subarea) =>
      String(subarea.area || "")
        .trim()
        .toLowerCase() === "cobros",
  );
  const campaignAreaHasSubareas = isSystem
    ? Boolean(cobrosArea?.subareas)
    : selectedAreaSubareas.length > 0;

  const openCampaignForm = () => {
    if (showCommitments) return;
    setCampaignError("");
    setCampaignName("");
    setSelectedProjectId("");
    setSelectedSubareaId("");
    setShowCampaignForm(true);
  };

  const createCampaign = async () => {
    if (showCommitments) return;
    if (selectedClients.some(client => client.currency === 'USD')) {
      setCampaignError('Las campañas de cobros actuales trabajan en quetzales. No se pueden incluir registros en dólares de Edificios.');
      return;
    }
    if (!campaignName.trim()) {
      setCampaignError("Ingrese un nombre para la campaña.");
      return;
    }
    if (!selectedProjectId) {
      setCampaignError("Seleccione el proyecto asociado.");
      return;
    }
    if (!campaignAreaId) {
      setCampaignError(
        "No se encontró el área de Cobros para crear la campaña.",
      );
      return;
    }
    if (campaignAreaHasSubareas && !selectedSubareaId) {
      setCampaignError("Seleccione una subárea de Cobros.");
      return;
    }

    // El endpoint de carga valida los encabezados de la primera fila. Usamos una
    // matriz para conservar exactamente los nombres y el orden que espera.
    const campaignHeaders = [
      "Lote",
      "Cliente",
      "Tel",
      "Mes 1",
      "Mes 2",
      "Mes 3",
      "TOTAL",
    ];
    const rows = selectedClients.flatMap((client) =>
      client.lots.map((lot) => {
        const debt = campaignDebtColumns(lot);
        return [
          lot.lot,
          client.name,
          client.phone === "Sin teléfono" ? "" : client.phone,
          debt["Mes 1"],
          debt["Mes 2"],
          debt["Mes 3"],
          debt.TOTAL,
        ];
      }),
    );
    if (!rows.length) {
      setCampaignError(
        "Los clientes seleccionados no tienen lotes vencidos para incluir.",
      );
      return;
    }

    setCreating(true);
    setCampaignError("");
    try {
      const workbook = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(
        workbook,
        XLSX.utils.aoa_to_sheet([campaignHeaders, ...rows]),
        "Contactos",
      );
      const file = new File(
        [XLSX.write(workbook, { bookType: "xlsx", type: "array" })],
        "contactos-sap.xlsx",
        {
          type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        },
      );
      const formData = new FormData();
      formData.append("file", file);
      formData.append("campaign_name", campaignName.trim());
      formData.append("project_id", selectedProjectId);
      formData.append("area_id", String(campaignAreaId));
      if (campaignAreaHasSubareas)
        formData.append("subarea_id", selectedSubareaId);

      const response = await apiFetch("/api/v1/campaigns/upload", {
        method: "POST",
        token: authToken,
        onUnauthorized: logout,
        body: formData,
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok)
        throw new Error(
          typeof payload.detail === "string"
            ? payload.detail
            : "No se pudo crear la campaña.",
        );
      navigate("/campaigns");
    } catch (createError) {
      if (createError.message !== "Unauthorized")
        setCampaignError(createError.message || "No se pudo crear la campaña.");
    } finally {
      setCreating(false);
    }
  };

  const prepareMessageSend = async (sourceClients = clients, sourceIds = selectedClientIds) => {
    if (showCommitments) return;
    const selected = sourceClients.filter((client) => sourceIds.has(client.id));
    if (!selected.length) return;
    setMessageError("");
    setMessageSuccess("");
    setPreparingMessages(true);
    try {
      const targets = messageTargetsFor(sourceClients, sourceIds, projectFilter);
      if (!targets.length) throw new Error("Los clientes seleccionados no tienen empresa, proyecto o identificación suficientes para preparar mensajes.");
      let skipped = 0;
      const groups = [];
      for (const source of ["lotes", "edificios"]) {
        if (source === "edificios") {
          const selections = targets.filter((target) => target.source === source).map(({ selection }) => selection);
          const unique = [...new Map(selections.map((item) => [messageSelectionKey(item), item])).values()];
          if (unique.length) groups.push({ type: "Mensaje", body: { tipo_cartera: source, collection_selections: unique }, count: unique.length });
          continue;
        }
        const collections = [];
        const remindersByDate = new Map();
        targets.filter((target) => target.source === source).forEach(({ selection, dueDates }) => {
          const dates = [...dueDates].map((date) => ({ date, days: daysUntilPayment(date) }));
          if (dates.some(({ days }) => days < 0)) {
            collections.push(selection);
            return;
          }
          const next = dates.filter(({ days }) => days >= 0)
            .sort((a, b) => a.days - b.days)[0];
          if (!next) {
            skipped += 1;
            return;
          }
          const pending = remindersByDate.get(next.date) || [];
          pending.push(selection);
          remindersByDate.set(next.date, pending);
        });
        const candidateLists = await Promise.all([...remindersByDate].map(async ([dueDate, selections]) => {
          const response = await apiFetch(`/api/v1/cobros/reminders/candidates?${new URLSearchParams({ due_date: dueDate, tipo_cartera: source })}`, {
            token: authToken,
            onUnauthorized: logout,
          });
          const payload = await response.json().catch(() => []);
          if (!response.ok) throw new Error("No se pudieron verificar los recordatorios en SAP.");
          const candidates = Array.isArray(payload) ? payload : [];
          const deliveryKeys = [];
          selections.forEach((selection) => {
            const sameCustomer = (item) =>
              searchable(item.company_name) === searchable(selection.company_name) &&
              (selection.customer_code
                ? searchable(item.customer_code) === searchable(selection.customer_code)
                : searchable(item.customer_name) === searchable(selection.customer_name));
            if (collections.some(sameCustomer)) return;
            const candidate = candidates.find((item) =>
              String(item.due_date).slice(0, 10) === dueDate &&
              sameCustomer(item) &&
              searchable(item.project_name) === searchable(selection.project_name) &&
              item.delivery_key
            );
            if (candidate) {
              deliveryKeys.push(candidate.delivery_key);
              return;
            }
            const overdue = candidates.filter((item) => sameCustomer(item) && daysUntilPayment(item.due_date) < 0);
            if (!overdue.length) {
              skipped += 1;
              return;
            }
            overdue.forEach((item) => collections.push({
              company_name: item.company_name,
              project_name: item.project_name,
              ...(item.customer_code ? { customer_code: item.customer_code } : { customer_name: item.customer_name }),
            }));
          });
          return { dueDate, deliveryKeys: [...new Set(deliveryKeys)] };
        }));
        const uniqueCollections = [...new Map(collections.map((item) => [messageSelectionKey(item), item])).values()];
        if (uniqueCollections.length) groups.push({ type: "Cobro", body: { tipo_cartera: source, collection_selections: uniqueCollections }, count: uniqueCollections.length });
        candidateLists.forEach(({ dueDate, deliveryKeys }) => {
          if (deliveryKeys.length) groups.push({ type: "Recordatorio", body: { tipo_cartera: source, due_date: dueDate, delivery_keys: deliveryKeys }, count: deliveryKeys.length });
        });
      }
      if (!groups.length) throw new Error("Ninguno de los clientes seleccionados tiene cuotas vencidas ni recordatorios disponibles.");
      setMessageSelection({ groups, skipped });
    } catch (prepareError) {
      if (prepareError.message !== "Unauthorized") setMessageError(prepareError.message || "No se pudieron preparar los mensajes.");
    } finally {
      setPreparingMessages(false);
    }
  };

  const sendSelectedMessages = async () => {
    if (!messageSelection?.groups?.length || sendingMessages) return;
    const submittedIds = selectedClientIds;
    const lotGroups = messageSelection.groups.filter((group) => group.body.tipo_cartera === "lotes");
    const hasLots = lotGroups.length > 0;
    const groups = hasLots ? [
      {
        count: lotGroups.reduce((total, group) => total + group.count, 0),
        body: {
          tipo_cartera: "lotes",
          lot_groups: lotGroups.map(({ body }) => body.collection_selections
            ? { collection_selections: body.collection_selections }
            : { due_date: body.due_date, delivery_keys: body.delivery_keys }),
          lot_send_options: { ...(lotWaitEnabled ? { wait_seconds: lotWaitSeconds } : { wait_minutes: 0 }), typing: lotTyping },
        },
      },
      ...messageSelection.groups.filter((group) => group.body.tipo_cartera === "edificios"),
    ] : messageSelection.groups;
    setSendingMessages(true);
    if (hasLots) {
      setQueueingLots(true);
      setMessageSelection(null);
    }
    setMessageError("");
    let queuedCount = 0;
    const skippedRecipients = new Set();
    try {
      for (const group of groups) {
        const response = await apiFetch("/api/v1/cobros/reminders/send", {
          method: "POST",
          token: authToken,
          onUnauthorized: logout,
          body: group.body,
        });
        const payload = await response.json().catch(() => ({}));
        if (!response.ok) {
          const detail = payload.detail;
          const code = typeof detail === "object" ? detail?.code : detail;
          if (code === "collection_candidates_changed" || code === "reminder_candidates_changed") {
            if (hasLots && !queuedCount) {
              throw new Error("La cartera cambió. Actualiza la consulta SAP y vuelve a seleccionar los mensajes.");
            }
            if (!queuedCount) {
              const refreshed = await load(selectedClientIds);
              setMessageSelection(null);
              if (refreshed) await prepareMessageSend(refreshed.clients, refreshed.selectedClientIds);
              else setMessageError("No se pudo actualizar la cartera. Intenta nuevamente.");
              return;
            }
            throw new Error("La cartera cambió después de encolar algunos mensajes. Actualiza y revisa los mensajes pendientes antes de continuar.");
          }
          if (code === "selected_reminders_not_ready") {
            const unavailable = detail?.candidates || [];
            const reasons = unavailable.map((item) => [item.customer_name || item.customer_code, item.unavailable_reason].filter(Boolean).join(": "));
            throw new Error(reasons.length ? reasons.join(". ") : detail?.message || "Falta teléfono o configuración de envío.");
          }
          throw new Error(typeof detail === "string" ? detail : detail?.message || "No se pudieron encolar los mensajes.");
        }
        (payload.skipped_candidates || []).forEach((item) => {
          skippedRecipients.add(item.customer_name || item.customer_code || "Cliente sin nombre");
        });
        queuedCount += payload.selected_count ?? group.count;
        setMessageSelection((current) => current ? { ...current, groups: current.groups.slice(1) } : null);
      }
      setMessageSuccess(
        `${queuedCount ? `${queuedCount} selección${queuedCount === 1 ? "" : "es"} encolada${queuedCount === 1 ? "" : "s"} para envío.` : "No había selecciones nuevas para encolar."}${skippedRecipients.size ? ` No se reenviará a ${[...skippedRecipients].join(", ")} porque ya tiene un envío en curso o aceptado.` : ""}`,
      );
      setMessageSelection(null);
      setSelectedClientIds((current) => !hasLots || current === submittedIds ? new Set() : current);
    } catch (requestError) {
      if (requestError.message !== "Unauthorized")
        setMessageError(
          `${queuedCount ? `${queuedCount} selección(es) ya encolada(s). ` : ""}${skippedRecipients.size ? `Omitidos por envío previo o en curso: ${[...skippedRecipients].join(", ")}. ` : ""}${requestError.message || "No se pudieron encolar los mensajes."}`,
        );
    } finally {
      setQueueingLots(false);
      setSendingMessages(false);
    }
  };

  const hasLotMessages = messageSelection?.groups.some((group) => group.body.tipo_cartera === "lotes");
  const blockingSend = sendingMessages && !queueingLots;

  const downloadStatement = async (client) => {
    if (statementInFlight.current.has(client.id)) return;
    statementInFlight.current.add(client.id);
    setStatementLoading(current => new Set(current).add(client.id));
    setStatementError("");
    try {
      const project = client.lots[0]?.sapProject;
      if (!project || !client.code) throw new Error("El cliente no tiene empresa o código SAP para generar el estado de cuenta.");
      const query = new URLSearchParams({ project, customer_code: client.code });
      const [response, configResponse] = await Promise.all([
        apiFetch(`/api/v1/cobros/building-statements?${query}`, { token: authToken, onUnauthorized: logout }),
        apiFetch("/api/v1/cobros/reminders/projects", { token: authToken, onUnauthorized: logout }),
      ]);
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.detail?.message || body.detail || "No se pudo consultar el estado de cuenta.");
      const configs = configResponse.ok ? await configResponse.json() : [];
      const projects = buildingProjectsByCompany(configs);
      const key = buildingCompanyKey(project);
      const buildingName = projects.get(key);
      const config = buildingName && configs.find(item => item.active && buildingCompanyKey(item.company_name) === key);
      let logo = null;
      if (config?.statement_logo_url) {
        const logoResponse = await apiFetch(config.statement_logo_url, { token: authToken, onUnauthorized: logout });
        if (!logoResponse.ok) throw new Error("No se pudo cargar el logo del estado de cuenta.");
        logo = await logoAsPng(await logoResponse.blob());
      }
      await downloadBuildingStatement({
        ...body,
        issuer: { ...body.issuer, company: project, logo },
        customer: { ...body.customer, project: buildingName || project },
      });
    } catch (requestError) {
      if (requestError.message !== "Unauthorized") setStatementError(`No se pudo generar el estado de cuenta de ${client.name}. ${requestError.message}`);
    } finally {
      statementInFlight.current.delete(client.id);
      setStatementLoading(current => {
        const next = new Set(current);
        next.delete(client.id);
        return next;
      });
    }
  };

  return (
    <div className="max-w-[1400px] mx-auto space-y-5">
      {statementError && <p role="alert" className="rounded-lg bg-red-50 p-4 text-sm text-red-700">{statementError}</p>}
      <section className="bg-white rounded-2xl shadow-sm p-6 border border-gray-100">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <h2 className="text-xl font-bold text-[#053E68]">Consulta SAP</h2>
            <p className="text-sm text-gray-500 mt-1">
              {loading
                ? "Consultando cartera externa..."
                : `${visibleClients.length} de ${clients.length} ${clients.length === 1 ? "cliente con saldo pendiente" : "clientes con saldo pendiente"}`}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              onClick={() => load(selectedClientIds)}
              disabled={loading || blockingSend}
              className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg border border-gray-200 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50"
            >
              <RefreshCw
                className={`w-4 h-4 ${loading ? "animate-spin" : ""}`}
              />
              Actualizar
            </button>
            <button
              onClick={openCampaignForm}
              disabled={
                loading || selectedClientIds.size === 0 || blockingSend || showCommitments
              }
              className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-[#053E68] text-white text-sm font-medium hover:bg-[#06497c] disabled:opacity-50"
            >
              <WalletCards className="w-4 h-4" />
              Crear Campaña
              {selectedClientIds.size ? ` (${selectedClientIds.size})` : ""}
            </button>
            <button
              onClick={() => prepareMessageSend()}
              disabled={
                loading || selectedClientIds.size === 0 || sendingMessages || preparingMessages || showCommitments
              }
              className="inline-flex items-center justify-center gap-2 rounded-lg bg-[#0B5A8E] px-4 py-2 text-sm font-medium text-white hover:bg-[#053E68] disabled:opacity-50"
            >
              <Send className="w-4 h-4" />
              {preparingMessages ? "Verificando…" : "Enviar Mensaje"}
              {selectedClientIds.size ? ` (${selectedClientIds.size})` : ""}
            </button>
          </div>
        </div>
        {error && (
          <p className="mt-4 rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">
            {error}
          </p>
        )}
        {messageError && (
          <p className="mt-4 rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">
            {messageError}
          </p>
        )}
        {queueingLots && (
          <p role="status" className="mt-4 flex items-center gap-2 rounded-lg bg-sky-50 px-4 py-3 text-sm text-sky-900">
            <RefreshCw aria-hidden="true" className="h-4 w-4 animate-spin" />
            Encolando mensajes. Puedes seguir usando la consulta SAP.
          </p>
        )}
        {messageSuccess && (
          <p className="mt-4 rounded-lg bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
            {messageSuccess}
          </p>
        )}
        <label className="mt-5 inline-flex cursor-pointer items-center gap-3 text-sm font-medium text-gray-700">
          <input type="checkbox" role="switch" checked={showCommitments}
            disabled={sendingMessages || preparingMessages || creating}
            onChange={(event) => { setShowCommitments(event.target.checked); setSelectedClientIds(new Set()); setProjectFilter(''); setShowCampaignForm(false); setMessageSelection(null); }}
            className="peer sr-only" />
          <span aria-hidden="true" className="relative h-6 w-11 rounded-full bg-slate-300 transition-colors after:absolute after:left-1 after:top-1 after:h-4 after:w-4 after:rounded-full after:bg-white after:transition-transform peer-checked:bg-[#0B5A8E] peer-checked:after:translate-x-5 peer-focus-visible:ring-2 peer-focus-visible:ring-[#0B5A8E] peer-disabled:opacity-50" />
          Compromisos de pago
        </label>
        {commitmentNotice && <p role="status" className="mt-2 text-sm text-emerald-600">{commitmentNotice}</p>}
        {showCommitments && <p className="mt-2 text-xs text-gray-500">Clientes con compromiso vigente excluidos de la consulta principal.</p>}
        <div className="mt-5 grid gap-3 lg:grid-cols-4">
          <label className="text-sm font-medium text-gray-700">Cartera<select value={portfolioFilter} onChange={event => { setPortfolioFilter(event.target.value); setSelectedClientIds(new Set()); setProjectFilter(''); }} disabled={loading || blockingSend} className="mt-1.5 w-full rounded-lg border border-gray-200 bg-white px-3 py-2.5 font-normal outline-none focus:border-[#053E68]"><option value="todo">Todo</option>{sapSources.includes('lotes') && <option value="lotes">Lotes</option>}{sapSources.includes('edificios') && <option value="edificios">Edificios</option>}</select></label>
          <label className="text-sm font-medium text-gray-700">
            Buscar cliente o número
            <input
              type="search"
              value={clientQuery}
              onChange={(event) => setClientQuery(event.target.value)}
              placeholder="Nombre, teléfono o código"
              className="mt-1.5 w-full rounded-lg border border-gray-200 px-3 py-2.5 font-normal outline-none focus:border-[#053E68]"
            />
          </label>
          <label className="text-sm font-medium text-gray-700">
            Proyecto
            <select
              value={projectFilter}
              onChange={(event) => setProjectFilter(event.target.value)}
              className="mt-1.5 w-full rounded-lg border border-gray-200 bg-white px-3 py-2.5 font-normal outline-none focus:border-[#053E68]"
            >
              <option value="">Todos los proyectos</option>
              {projectOptions.map((project) => (
                <option key={project} value={project}>
                  {project}
                </option>
              ))}
            </select>
          </label>
          <label className="text-sm font-medium text-gray-700">
            Estado de pago
            <select
              value={paymentFilter}
              onChange={(event) => setPaymentFilter(event.target.value)}
              className="mt-1.5 w-full rounded-lg border border-gray-200 bg-white px-3 py-2.5 font-normal outline-none focus:border-[#053E68]"
            >
              <option value="all">Todos</option>
              <option value="upcoming">Por Vencer</option>
              <option value="reminder">Recordatorio</option>
              <option value="overdue">Vencidos</option>
            </select>
          </label>
        </div>
      </section>

      {loading && allClients.length === 0 ? (
        <section className="bg-white rounded-2xl border border-gray-100 p-12 text-center text-gray-400">
          Cargando cartera vencida...
        </section>
      ) : !error && clients.length === 0 ? (
        <section className="bg-white rounded-2xl border border-gray-100 p-12 text-center text-gray-500">
          No hay saldos vencidos para mostrar.
        </section>
      ) : (
        <section className="bg-white rounded-xl shadow-sm border border-gray-100 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[960px] text-sm text-left">
              <thead className="bg-[#053E68] text-white">
                <tr>
                  <th className="px-4 py-3 font-semibold whitespace-nowrap">
                    <input
                      ref={selectAllRef}
                      type="checkbox"
                      checked={allVisibleSelected}
                      onChange={toggleVisibleClients}
                      disabled={visibleClients.length === 0 || showCommitments}
                      aria-label={
                        allVisibleSelected
                          ? "Deseleccionar todos los registros visibles"
                          : "Seleccionar todos los registros visibles"
                      }
                      className="h-4 w-4 accent-[#053E68] disabled:cursor-not-allowed"
                    />
                  </th>
                  {[
                    "Cliente",
                    "Lote / Unidad",
                    "Teléfono principal",
                    "Cuotas atrasadas",
                    "Total pendiente",
                    "Compromiso de pago",
                    "Estados de Cuenta",
                    "",
                  ].map((header, index) => (
                    <th
                      key={`${header}-${index}`}
                      className="border-l border-white/20 px-4 py-3 font-semibold whitespace-nowrap"
                    >
                      {header}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {visibleClients.map((client) => {
                  const clientExpanded = expandedClients.has(client.id);
                  const displayCompany = client.source === "edificios"
                    ? [...new Set(client.lots
                        .filter((lot) => !projectFilter || lot.project === projectFilter)
                        .map((lot) => lot.project)
                        .filter(Boolean))].join(", ") || "Proyecto sin nombre"
                    : client.company;
                  return (
                    <Fragment key={client.id}>
                      <tr key={client.id} className="hover:bg-gray-50">
                        <td className="px-4 py-4">
                          <input
                            type="checkbox"
                            checked={selectedClientIds.has(client.id)}
                            disabled={showCommitments}
                            onChange={() => toggleClient(client.id)}
                            aria-label={`Seleccionar ${client.name}`}
                            className="h-4 w-4 accent-[#053E68]"
                          />
                        </td>
                        <td className="border-l border-gray-100 px-4 py-4">
                          <p className="font-semibold text-[#053E68]">
                            {client.name}
                          </p>
                          <span className="text-xs text-[#0B5F8F]">{client.source === 'edificios' ? 'Edificios' : 'Lotes'}</span>
                          <p className="text-xs text-gray-500 mt-0.5">
                            {[displayCompany, client.code]
                              .filter(Boolean)
                              .join(" · ") || "Sin empresa o código registrado"}
                          </p>
                        </td>
                        <td className="min-w-40 border-l border-gray-100 text-gray-700">
                          {client.lots.length ? (
                            <div className="divide-y divide-gray-200">
                              {client.lots.map((lot, index) => (
                                <div
                                  key={JSON.stringify([lot.project, lot.id, index])}
                                  className="px-4 py-3 font-medium"
                                >
                                  {lot.lot || "Sin lote o unidad"}
                                </div>
                              ))}
                            </div>
                          ) : (
                            <span className="block px-4 py-4 text-gray-400">—</span>
                          )}
                        </td>
                        <td className="border-l border-gray-100 px-4 py-4 text-gray-700 whitespace-nowrap">
                          <span className="inline-flex items-center gap-1.5">
                            <Phone className="w-4 h-4 text-gray-400" />
                            {client.phone}
                          </span>
                        </td>
                        <td className="border-l border-gray-100 px-4 py-4 font-medium text-center">
                          {client.overdueInstallments}
                        </td>
                        <td className="border-l border-gray-100 px-4 py-4 font-semibold text-[#053E68] whitespace-nowrap">
                          {formatPortfolioMoney(client.pendingTotal, client.currency)}
                        </td>
                        <td className="border-l border-gray-100 px-4 py-4 whitespace-nowrap">
                          {client.commitmentKey ? (
                            <button type="button" onClick={() => editCommitment(client)} disabled={loading || commitmentSaving}
                              aria-label={`Editar compromiso de pago de ${client.name}`}
                              className="inline-flex items-center gap-2 p-1.5 text-[#053E68] hover:bg-gray-100 disabled:opacity-50">
                              <Pencil className="h-4 w-4" aria-hidden="true" />
                              {client.commitmentDate
                                ? commitmentDateLabel(client.commitmentDate)
                                : "Asignar fecha"}
                            </button>
                          ) : commitmentDateLabel(client.commitmentDate)}
                        </td>
                        <td className="border-l border-gray-100 px-4 py-4 text-center">
                          {client.source === "edificios" && (
                            <button
                              type="button"
                              onClick={() => downloadStatement(client)}
                              disabled={statementLoading.has(client.id)}
                              aria-label={`Descargar estado de cuenta de ${client.name}`}
                              title="Descargar estado de cuenta"
                              className="rounded p-2 text-[#053E68] hover:bg-[#053E68]/10 disabled:opacity-50"
                            >
                              {statementLoading.has(client.id) ? <Loader2 className="h-5 w-5 animate-spin" /> : <FileText className="h-5 w-5" />}
                            </button>
                          )}
                        </td>
                        <td className="border-l border-gray-100 px-4 py-4">
                          <button
                            onClick={() =>
                              toggle(setExpandedClients, client.id)
                            }
                            aria-label={`Ver unidades de ${client.name}`}
                            className="p-1.5 rounded hover:bg-[#053E68]/10 text-[#053E68]"
                          >
                            {clientExpanded ? (
                              <ChevronDown className="w-5 h-5" />
                            ) : (
                              <ChevronRight className="w-5 h-5" />
                            )}
                          </button>
                        </td>
                      </tr>
                      {clientExpanded && (
                        <tr key={`${client.id}-lots`}>
                          <td colSpan="9" className="p-4 bg-gray-50">
                            <div className="space-y-3">
                              {client.lots.map((lot) => {
                                const lotId = JSON.stringify([client.id, lot.project, lot.id]);
                                const lotExpanded = expandedLots.has(lotId);
                                return (
                                  <div
                                    key={lotId}
                                    className="border border-gray-200 rounded-lg bg-white overflow-hidden"
                                  >
                                    <button
                                      onClick={() =>
                                        toggle(setExpandedLots, lotId)
                                      }
                                      className="w-full flex items-center gap-3 p-4 text-left hover:bg-gray-50"
                                    >
                                      {lotExpanded ? (
                                        <ChevronDown className="w-4 h-4 text-[#053E68] shrink-0" />
                                      ) : (
                                        <ChevronRight className="w-4 h-4 text-[#053E68] shrink-0" />
                                      )}
                                      <div className="min-w-0 flex-1">
                                        <p className="font-medium text-gray-800">
                                          {lot.project}
                                        </p>
                                        <p className="text-sm text-gray-500">
                                          {lot.lot}
                                        </p>
                                      </div>
                                      <div className="hidden sm:grid grid-cols-2 gap-x-6 text-sm shrink-0">
                                        <span className="text-gray-500">
                                          Cuotas atrasadas
                                        </span>
                                        <span className="font-medium text-right">
                                          {lot.overdueInstallments}
                                        </span>
                                        <span className="text-gray-500">
                                          Pendiente
                                        </span>
                                        <span className="font-semibold text-right text-[#053E68]">
                                          {formatPortfolioMoney(lot.pendingTotal, client.currency)}
                                        </span>
                                      </div>
                                    </button>
                                    {lotExpanded && (
                                      <div className="overflow-x-auto border-t border-gray-100">
                                        <table className="w-full text-sm text-left">
                                          <thead className="bg-[#053E68] text-white">
                                            <tr>
                                              {[
                                                "Cuota",
                                                "Concepto",
                                                "Fecha compromiso",
                                                "Antigüedad",
                                                "Total a pagar",
                                              ].map((header) => (
                                                <th
                                                  key={header}
                                                  className="px-4 py-3 font-semibold whitespace-nowrap"
                                                >
                                                  {header}
                                                </th>
                                              ))}
                                            </tr>
                                          </thead>
                                          <tbody className="divide-y divide-gray-100">
                                            {lot.installments.length ? (
                                              lot.installments.map(
                                                (installment) => (
                                                  <tr key={installment.key}>
                                                    <td className="px-4 py-3">
                                                      {installment.number}
                                                    </td>
                                                    <td className="px-4 py-3">
                                                      {installment.concept}
                                                    </td>
                                                    <td className="px-4 py-3 whitespace-nowrap">
                                                      {installment.dueDate ||
                                                        "—"}
                                                    </td>
                                                    <td className="px-4 py-3">
                                                      {installment.age}
                                                    </td>
                                                    <td className="px-4 py-3 font-medium whitespace-nowrap">
                                                      {formatPortfolioMoney(installment.total, client.currency)}
                                                    </td>
                                                  </tr>
                                                ),
                                              )
                                            ) : (
                                              <tr>
                                                <td
                                                  colSpan="5"
                                                  className="px-4 py-7 text-center text-gray-400"
                                                >
                                                  No hay cuotas vencidas para
                                                  esta unidad.
                                                </td>
                                              </tr>
                                            )}
                                          </tbody>
                                        </table>
                                      </div>
                                    )}
                                  </div>
                                );
                              })}
                              {!client.lots.length && (
                                <p className="py-4 text-center text-sm text-gray-400">
                                  No hay unidades con saldo pendiente para este cliente.
                                </p>
                              )}
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
                {visibleClients.length === 0 && (
                  <tr>
                    <td
                      colSpan="9"
                      className="px-4 py-12 text-center text-gray-500"
                    >
                      No hay clientes que coincidan con los filtros.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}
      {showCommitments && !loading && (!error || agentFactoryCommitments.length > 0) && (
        <AgentFactoryCommitmentsTable commitments={visibleAgentFactoryCommitments} />
      )}
      {commitmentClient && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-[#053E68]/30 px-4">
          <form onSubmit={saveCommitment} role="dialog" aria-modal="true" aria-labelledby="commitment-title"
            onKeyDown={(event) => {
              if (event.key === "Escape" && !commitmentSaving) setCommitmentClient(null);
            }}
            className="w-full max-w-md space-y-4 rounded-2xl border border-gray-200 bg-white p-5 shadow-xl">
            <h2 id="commitment-title" className="text-lg font-bold text-[#053E68]">Compromiso de pago</h2>
            <p className="text-sm text-gray-700">{commitmentClient.name}</p>
            <label className="block text-sm font-medium text-gray-700">
              Fecha acordada
              <input type="date" autoFocus required value={commitmentDate} onChange={(event) => setCommitmentDate(event.target.value)}
                disabled={commitmentSaving} className="mt-1 block w-full rounded-lg border border-gray-200 px-3 py-2" />
            </label>
            <p className="text-xs text-gray-500">Una fecha vigente mueve al cliente a la vista de compromisos de pago.</p>
            {commitmentError && <p role="alert" className="text-sm text-red-600">{commitmentError}</p>}
            <div className="flex flex-wrap justify-end gap-2">
              <button type="button" onClick={() => setCommitmentClient(null)} disabled={commitmentSaving}
                className="border-gray-200 px-4 py-2 text-sm text-gray-600">Cancelar</button>
              <button type="submit" disabled={commitmentSaving || !commitmentDate}
                className="rounded-lg bg-[#053E68] px-4 py-2 text-sm font-medium text-white disabled:opacity-50">
                {commitmentSaving ? "Guardando…" : "Guardar fecha"}
              </button>
            </div>
          </form>
        </div>
      )}
      {showCampaignForm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#053E68]/30 px-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="campaign-title"
            className="w-full max-w-lg rounded-xl bg-white shadow-xl"
          >
            <div className="flex items-center justify-between border-b border-gray-100 px-6 py-4">
              <div>
                <h3 id="campaign-title" className="font-bold text-[#053E68]">
                  Crear campaña de Cobros
                </h3>
                <p className="text-sm text-gray-500 mt-1">
                  {selectedClients.length} clientes seleccionados
                </p>
              </div>
              <button
                onClick={() => !creating && setShowCampaignForm(false)}
                className="p-2 text-gray-500 hover:bg-gray-100 rounded-lg"
                aria-label="Cerrar"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="space-y-4 p-6">
              <label className="block text-sm font-medium text-gray-700">
                Nombre de la campaña
                <input
                  value={campaignName}
                  onChange={(event) => setCampaignName(event.target.value)}
                  disabled={creating}
                  className="mt-1.5 w-full rounded-lg border border-gray-200 px-3 py-2.5 focus:outline-none focus:border-[#053E68]"
                />
              </label>
              <label className="block text-sm font-medium text-gray-700">
                Proyecto asociado
                <select
                  value={selectedProjectId}
                  onChange={(event) => setSelectedProjectId(event.target.value)}
                  disabled={creating}
                  className="mt-1.5 w-full rounded-lg border border-gray-200 bg-white px-3 py-2.5 focus:outline-none focus:border-[#053E68]"
                >
                  <option value="">Seleccione un proyecto</option>
                  {projects.map((project) => (
                    <option key={project.id} value={project.id}>
                      {project.name}
                    </option>
                  ))}
                </select>
              </label>
              {campaignAreaHasSubareas && (
                <label className="block text-sm font-medium text-gray-700">
                  Subárea
                  <select
                    value={selectedSubareaId}
                    onChange={(event) =>
                      setSelectedSubareaId(event.target.value)
                    }
                    disabled={creating}
                    className="mt-1.5 w-full rounded-lg border border-gray-200 bg-white px-3 py-2.5 focus:outline-none focus:border-[#053E68]"
                  >
                    <option value="">Seleccione una subárea</option>
                    {selectedAreaSubareas.map((subarea) => (
                      <option key={subarea.id} value={subarea.id}>
                        {subarea.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {campaignError && (
                <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
                  {campaignError}
                </p>
              )}
            </div>
            <div className="flex justify-end gap-3 border-t border-gray-100 px-6 py-4">
              <button
                onClick={() => setShowCampaignForm(false)}
                disabled={creating}
                className="px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-100 rounded-lg"
              >
                Cancelar
              </button>
              <button
                onClick={createCampaign}
                disabled={creating}
                className="inline-flex items-center gap-2 rounded-lg bg-[#053E68] px-4 py-2 text-sm font-medium text-white hover:bg-[#06497c] disabled:opacity-50"
              >
                {creating && <RefreshCw className="w-4 h-4 animate-spin" />}
                {creating ? "Creando..." : "Crear Campaña"}
              </button>
            </div>
          </div>
        </div>
      )}
      {messageSelection && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#053E68]/30 px-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="send-message-title"
            className="flex max-h-[90vh] w-full max-w-md flex-col rounded-xl bg-white shadow-xl"
          >
            <div className="flex items-start justify-between border-b border-gray-100 px-6 py-4">
              <div>
                <h3
                  id="send-message-title"
                  className="font-bold text-[#053E68]"
                >
                  ¿Enviar mensajes?
                </h3>
                <p className="mt-1 text-sm text-gray-500">
                  Se enviarán cobros y/o recordatorios según la fecha de vencimiento.
                </p>
              </div>
              <button
                disabled={sendingMessages}
                onClick={() => setMessageSelection(null)}
                className="p-2 text-gray-500 hover:bg-gray-100 rounded-lg"
                aria-label="Cerrar"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="min-h-0 space-y-2 overflow-y-auto p-6 text-sm text-slate-600">
              <p>
                <b className="text-slate-800">
                  {messageSelection.groups.reduce((total, group) => total + group.count, 0)}
                </b>{" "}
                selecciones listas para encolar. Si hay cuotas vencidas y próximas del mismo cliente y empresa, se incluirán en un mismo mensaje.
              </p>
              {messageSelection.groups.map((group, index) => (
                <p key={`${group.type}-${index}`}>{group.count} de {group.type.toLowerCase()}{group.count === 1 ? "" : "s"} · {group.body.tipo_cartera === "edificios" ? "Edificios" : "Lotes"}{group.body.due_date ? ` (vencen ${group.body.due_date})` : ""}</p>
              ))}
              {hasLotMessages && (
                <fieldset className="space-y-3 rounded-lg border border-slate-200 px-3 pb-3 pt-2">
                  <legend className="px-1 font-semibold text-slate-800">Opciones de envío para Lotes</legend>
                  <label className="flex items-center gap-2">
                    <input type="checkbox" checked={lotWaitEnabled} onChange={(event) => setLotWaitEnabled(event.target.checked)} />
                    Tiempo de espera entre mensajes
                  </label>
                  <label className="block">
                    <span className="sr-only">Segundos de espera entre mensajes</span>
                    <span aria-hidden="true">{lotWaitSeconds} segundos</span>
                    <input
                      type="range" min="45" max="300" step="15" value={lotWaitSeconds}
                      disabled={!lotWaitEnabled} onChange={(event) => setLotWaitSeconds(Number(event.target.value))}
                      className="block w-full accent-[#0B5A8E] disabled:opacity-50"
                    />
                  </label>
                  <label className="flex items-center gap-2">
                    <input type="checkbox" checked={lotTyping} onChange={(event) => setLotTyping(event.target.checked)} />
                    Typing
                  </label>
                </fieldset>
              )}
              {messageSelection.skipped > 0 && (
                <p className="rounded-lg bg-amber-50 p-3 text-amber-800">
                  {messageSelection.skipped} selección(es) no se enviarán porque no aparecen como recordatorio disponible en SAP.
                </p>
              )}
              {messageError && <p className="rounded-lg bg-red-50 p-3 text-red-700">{messageError}</p>}
            </div>
            <div className="flex justify-end gap-3 border-t border-gray-100 px-6 py-4">
              <button
                disabled={sendingMessages}
                onClick={() => setMessageSelection(null)}
                className="rounded-lg bg-gray-100 px-4 py-2 text-sm font-medium text-gray-700"
              >
                Cancelar
              </button>
              <button
                disabled={sendingMessages}
                onClick={sendSelectedMessages}
                className="inline-flex items-center gap-2 rounded-lg bg-[#0B5A8E] px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
              >
                <Send className="w-4 h-4" />
                {sendingMessages ? "Encolando…" : "Sí, enviar"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
