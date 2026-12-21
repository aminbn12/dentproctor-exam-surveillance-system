import React, { useState, useEffect } from "react";
import {
  HistoryRecord,
  Professor,
  Resident,
  Room,
  Proctor,
  ConfigChangeLog,
} from "../types";
import {
  fetchHistoryRecordsApi,
  deleteHistoryRecordApi,
  fetchConfigChangesApi,
} from "../utils/apiIntegration";
import { partitionAssignedProctors } from "../services/schedulerService";
import { ICONS } from "../constants";

interface HistoryTabProps {
  profs: Professor[];
  residents: Resident[];
  rooms: Room[];
  proctors?: Proctor[];
  onViewArchive?: (record: HistoryRecord, targetTab?: "planning" | "stats") => void;
}

const HistoryTab: React.FC<HistoryTabProps> = ({
  profs,
  residents,
  rooms,
  proctors = [],
  onViewArchive,
}) => {
  const [historyRecords, setHistoryRecords] = useState<HistoryRecord[]>([]);
  const [configChanges, setConfigChanges] = useState<ConfigChangeLog[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<"history" | "config">("history");

  useEffect(() => {
    const loadHistory = async () => {
      try {
        const [historyData, configData] = await Promise.all([
          fetchHistoryRecordsApi(),
          fetchConfigChangesApi(),
        ]);
        setHistoryRecords(historyData);
        setConfigChanges(configData);
      } catch (err) {
        console.error("Erreur lors du chargement de l'historique :", err);
      } finally {
        setIsLoading(false);
      }
    };
    loadHistory();
  }, []);

  const handleDelete = async (id: number) => {
    if (
      window.confirm(
        "Êtes-vous sûr de vouloir supprimer définitivement cette archive ?",
      )
    ) {
      try {
        await deleteHistoryRecordApi(id);
        setHistoryRecords(historyRecords.filter((record) => record.id !== id));
      } catch (err) {
        console.error("Erreur lors de la suppression :", err);
        alert("Impossible de supprimer l'archive.");
      }
    }
  };

  const buildArchiveExportRows = (record: HistoryRecord) => {
    const sortedExams = [...(record.exams_snapshot || [])]
      .filter((e) => e.date && e.time)
      .sort(
        (a, b) =>
          new Date(`${a.date}T${a.time}`).getTime() -
          new Date(`${b.date}T${b.time}`).getTime(),
      );

    const getEndTime = (time: string, duration: number) => {
      const [hours, minutes] = time.split(":").map(Number);
      const totalMinutes = hours * 60 + minutes + duration;
      const endHours = Math.floor(totalMinutes / 60);
      const endMinutes = totalMinutes % 60;
      return `${String(endHours).padStart(2, "0")}:${String(endMinutes).padStart(2, "0")}`;
    };

    const rows: any[] = [];

    sortedExams.forEach((exam) => {
      const examRooms = exam.roomIds || [];
      const endTime = getEndTime(exam.time, exam.duration);

      examRooms.forEach((roomId) => {
        const room = rooms.find((r) => r.id === roomId);
        if (!room) return;

        const assignment = (record.assignments_snapshot || []).find(
          (a) => a.examId === exam.id && a.roomId === roomId,
        );

        const assignedProfs =
          (assignment?.profIds ?? [])
            .map((id) => profs.find((p) => p.id === id))
            .filter(Boolean)
            .map((p) => {
              const rawName = p?.name || "";
              const cleanName = rawName
                .replace(/^(Dr\.?\s+|Pr\.?\s+|Prof\.?\s+)/i, "")
                .trim();
              const rank = (p?.rank || "").toString().replace(/\.$/, "");
              const display = rank ? `${rank} ${cleanName}` : cleanName;
              const promoDigit =
                (exam.promo || "").match(/\d+$/)?.[0] ||
                (exam.promo || "").replace(/\D/g, "").slice(-1) ||
                exam.promo ||
                "";
              const respTag =
                p?.responsiblePromo === exam.promo ? ` (Resp ${promoDigit})` : "";
              return `${display}${respTag}`;
            })
            .join(", ") || "";

        const assignedResidents =
          (assignment?.residentIds ?? [])
            .map((id) => residents.find((r) => r.id === id))
            .filter(Boolean)
            .map((r) => {
              const rawName = r?.name || "";
              if (/^(Dr\.?|Doctor)\s+/i.test(rawName)) {
                return rawName;
              }
              return `Dr. ${rawName}`;
            })
            .join(", ") || "";

        const assignedProctorObjs = (assignment?.proctorIds ?? [])
          .map((id) => proctors.find((p) => p.id === id))
          .filter(Boolean) as Proctor[];

        const { adm: admProctors, it: itProctors, zone: zoneProctors } =
          partitionAssignedProctors(assignedProctorObjs, room);

        rows.push({
          date: exam.date,
          time: exam.time,
          endTime,
          promo: exam.promo,
          subject: exam.subject,
          room: room.name,
          profs: assignedProfs,
          residents: assignedResidents,
          adm: admProctors.map((p) => p.name).join(", "),
          it: itProctors.map((p) => p.name).join(", "),
          zone: zoneProctors.map((p) => p.name).join(", "),
        });
      });
    });

    return rows;
  };

  const exportRecordToExcel = async (record: HistoryRecord) => {
    const rows = buildArchiveExportRows(record);
    const title =
      (record.period_name || "").trim() ||
      "Planning des surveillances pour les Examens Partiels";
    const safeName = title.replace(/[\\/:*?"<>|]/g, "_").slice(0, 60);
    const datePart = new Date(record.date_saved).toISOString().split("T")[0];

    try {
      const response = await fetch("/api/exams/export-xlsx", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rows, title }),
      });

      if (!response.ok) throw new Error("Erreur export Excel (.xlsx)");

      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `Archive_${safeName}_${datePart}.xlsx`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
    } catch (err) {
      console.error("Erreur lors de l'export Excel de l'archive :", err);
      alert(
        "Erreur lors de la génération du fichier Excel (.xlsx). Vérifiez que le serveur backend est actif.",
      );
    }
  };

  const exportRecordToMacroXlsm = async (record: HistoryRecord) => {
    const rows = buildArchiveExportRows(record);
    const title =
      (record.period_name || "").trim() ||
      "Planning des surveillances pour les Examens Partiels";
    const safeName = title.replace(/[\\/:*?"<>|]/g, "_").slice(0, 60);
    const datePart = new Date(record.date_saved).toISOString().split("T")[0];

    try {
      const response = await fetch("/api/exams/export-macro-xlsm", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rows, title }),
      });

      if (!response.ok) throw new Error("Erreur export Macro (.xlsm)");

      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `Archive_Macro_${safeName}_${datePart}.xlsm`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
    } catch (err) {
      console.error("Erreur lors de l'export Macro de l'archive :", err);
      alert(
        "Erreur lors de la génération du fichier Macro (.xlsm). Vérifiez que le serveur backend est actif.",
      );
    }
  };

  if (isLoading) {
    return (
      <div className="p-8 text-center text-slate-500">
        Chargement de l'historique...
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex justify-between items-center">
        <div>
          <h2 className="text-2xl font-bold text-slate-800 tracking-tight uppercase">
            Historique des Plannings
          </h2>
          <p className="text-slate-500 text-sm">
            Consultez et exportez les sessions de surveillance archivées.
          </p>
        </div>
      </div>

      <div className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden">
        {historyRecords.length === 0 ? (
          <div className="p-12 text-center text-slate-500">
            Aucune archive disponible.
          </div>
        ) : (
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 text-slate-500 font-medium border-b border-slate-200">
              <tr>
                <th className="px-6 py-4">Nom de Période (Archive)</th>
                <th className="px-6 py-4">Date de sauvegarde</th>
                <th className="px-6 py-4 text-center">Épreuves Plannifiées</th>
                <th className="px-6 py-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {historyRecords.map((record) => (
                <tr
                  key={record.id}
                  className="hover:bg-slate-50 transition-colors"
                >
                  <td className="px-6 py-4 font-bold text-slate-700">
                    <div className="flex items-center gap-2">
                      <ICONS.Calendar className="w-4 h-4 text-indigo-500" />
                      {record.period_name}
                    </div>
                  </td>
                  <td className="px-6 py-4 text-slate-500">
                    {new Date(record.date_saved).toLocaleString("fr-FR")}
                  </td>
                  <td className="px-6 py-4 text-center">
                    <span className="bg-indigo-50 text-indigo-700 font-black px-2.5 py-1 rounded-full text-xs">
                      {record.exams_snapshot.length} Épreuves
                    </span>
                  </td>
                  <td className="px-6 py-4 text-right">
                    <div className="flex items-center justify-end gap-2">
                      {onViewArchive && (
                        <>
                          <button
                            type="button"
                            onClick={() => onViewArchive(record, "planning")}
                            className="flex items-center gap-1.5 px-3 py-2 bg-indigo-50 text-indigo-700 hover:bg-indigo-600 hover:text-white rounded-lg text-xs font-bold transition-colors border border-indigo-200 shadow-xs"
                            title="Afficher cette archive dans le Planning Global"
                          >
                            <ICONS.Eye className="w-4 h-4" /> Visualiser
                          </button>
                          <button
                            type="button"
                            onClick={() => onViewArchive(record, "stats")}
                            className="flex items-center gap-1.5 px-2.5 py-2 bg-amber-50 text-amber-800 hover:bg-amber-500 hover:text-white rounded-lg text-xs font-bold transition-colors border border-amber-200 shadow-xs"
                            title="Consulter l'équité (Enseignants, Résidents, Administration) de cette archive"
                          >
                            <ICONS.BarChart3 className="w-4 h-4" /> Équité
                          </button>
                        </>
                      )}
                      <button
                        onClick={() => exportRecordToExcel(record)}
                        className="flex items-center gap-1.5 px-2.5 py-2 bg-green-50 text-green-700 hover:bg-green-100 rounded-lg text-xs font-bold transition-colors border border-green-200"
                        title="Exporter vers Excel (.xlsx) avec le design officiel"
                      >
                        <ICONS.Download className="w-4 h-4" /> Excel
                      </button>
                      <button
                        type="button"
                        onClick={() => exportRecordToMacroXlsm(record)}
                        className="flex items-center gap-1.5 px-2.5 py-2 bg-purple-50 text-purple-700 hover:bg-purple-100 rounded-lg text-xs font-bold transition-colors border border-purple-200"
                        title="Exporter au format Modèle Macro (.xlsm)"
                      >
                        <ICONS.FileSpreadsheet className="w-4 h-4" /> Macro
                      </button>
                      <button
                        onClick={() => handleDelete(record.id)}
                        className="p-2 text-slate-400 hover:text-red-500 hover:bg-red-50 rounded-lg transition-colors border border-transparent hover:border-red-100"
                        title="Supprimer définitivement"
                      >
                        <ICONS.Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {/* Section Historique des Modifications de Configuration */}
      <div className="mt-8">
        <div className="flex justify-between items-center mb-4">
          <div>
            <h2 className="text-2xl font-bold text-slate-800 tracking-tight uppercase">
              Historique des Modifications
            </h2>
            <p className="text-slate-500 text-sm">
              Suivi des modifications de configuration (Professeurs, Résidents,
              Salles)
            </p>
          </div>
        </div>

        <div className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden">
          {configChanges.length === 0 ? (
            <div className="p-12 text-center text-slate-500">
              Aucune modification de configuration enregistrée.
            </div>
          ) : (
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 text-slate-500 font-medium border-b border-slate-200">
                <tr>
                  <th className="px-6 py-4">Date</th>
                  <th className="px-6 py-4">Administrateur</th>
                  <th className="px-6 py-4">Type</th>
                  <th className="px-6 py-4">Entité</th>
                  <th className="px-6 py-4">Action</th>
                  <th className="px-6 py-4">Détails</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {configChanges.map((change) => (
                  <tr
                    key={change.id}
                    className="hover:bg-slate-50 transition-colors"
                  >
                    <td className="px-6 py-4 text-slate-500">
                      {new Date(change.timestamp).toLocaleString("fr-FR")}
                    </td>
                    <td className="px-6 py-4 font-medium text-slate-700">
                      {change.user_name || "Inconnu"}
                    </td>
                    <td className="px-6 py-4">
                      <span
                        className={`px-2.5 py-1 rounded-full text-xs font-bold ${
                          change.entity_type === "professor"
                            ? "bg-blue-50 text-blue-700"
                            : change.entity_type === "resident"
                              ? "bg-green-50 text-green-700"
                              : "bg-purple-50 text-purple-700"
                        }`}
                      >
                        {change.entity_type === "professor"
                          ? "Professeur"
                          : change.entity_type === "resident"
                            ? "Résident"
                            : "Salle"}
                      </span>
                    </td>
                    <td className="px-6 py-4 text-slate-700">
                      {change.entity_name || change.entity_id}
                    </td>
                    <td className="px-6 py-4">
                      <span
                        className={`px-2.5 py-1 rounded-full text-xs font-bold ${
                          change.action === "create"
                            ? "bg-emerald-50 text-emerald-700"
                            : change.action === "update"
                              ? "bg-amber-50 text-amber-700"
                              : "bg-red-50 text-red-700"
                        }`}
                      >
                        {change.action === "create"
                          ? "Création"
                          : change.action === "update"
                            ? "Modification"
                            : "Suppression"}
                      </span>
                    </td>
                    <td className="px-6 py-4 text-slate-500 text-xs">
                      {change.change_summary || "-"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
};

export default HistoryTab;
