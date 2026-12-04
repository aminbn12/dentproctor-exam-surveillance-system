import * as XLSX from "xlsx";
import { Exam, Room, Promo } from "../types";

export interface ParseResult {
  exams: Exam[];
  errors: string[];
  warnings: string[];
  addedCount: number;
}

export type PromoDefaultRooms = Partial<Record<Promo, string[]>>;

export const PROMO_DEFAULT_ROOMS_STORAGE_KEY = "dentproctor_promo_default_rooms";

export function loadPromoDefaultRooms(): PromoDefaultRooms {
  try {
    if (typeof localStorage === "undefined") return {};
    const raw = localStorage.getItem(PROMO_DEFAULT_ROOMS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

export function savePromoDefaultRooms(mapping: PromoDefaultRooms): void {
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(
      PROMO_DEFAULT_ROOMS_STORAGE_KEY,
      JSON.stringify(mapping),
    );
  } catch {
    // Ignore storage errors
  }
}

const VALID_PROMOS: Promo[] = ["FM6MD1", "FM6MD2", "FM6MD3", "FM6MD4", "FM6MD5"];

// Base de connaissance des modules & matières par promotion (fallback fiable pour les fichiers CSV sans couleurs)
const CURRICULUM_KEYWORDS: Record<Promo, string[]> = {
  FM6MD1: [
    "chimie",
    "biochimie structurale",
    "biologie cellulaire",
    "biologie moleculaire et genetique",
    "biophysique",
    "science des materiaux",
    "materiaux de replique",
    "anatomie generale",
    "embryologie generale",
    "anatomie et embryologie generales",
    "methodologie de travail universitaire",
    "langues et communication",
    "medecine sociale",
    "medecine sociale et sante publique",
    "epidemiologie",
  ],
  FM6MD2: [
    "embryologie et anatomie cranio-faciale",
    "embryologie et developpement cranio-facial",
    "anatomie tete et cou",
    "protheses fixees coronaires unitaires metalliques",
    "restaurations coronaires posterieures",
    "odontologie restauratrice",
    "histologie et physiologie oro-faciale",
    "histologie / embryologie dentaire et parodontale",
    "physiologie oro-faciale",
    "pathologies dentaires et parodontales",
    "pathologie dentaire et parodontale adulte et pediatrique",
    "pathologie endodontique",
    "imagerie cranio-faciale",
    "imagerie crano-faciale",
    "radioprotection",
  ],
  FM6MD3: [
    "prothese conjointe plurale",
    "endodontie de l'adulte",
    "endodontie de l adulte",
    "prothese adjointe complete",
    "prothese adjointe partielle coulee",
    "endodontie pediatrique",
    "therapeutique dentino pulpaire pediatrique",
    "sciences humaines et sociales",
  ],
  FM6MD4: [
    "anomalies et pathologies dento-maxillaires",
    "pathologie dento-maxillaire",
    "pathologie de la dentition",
    "dysmorphoses et malocclusions",
    "apport de la technologie numerique",
    "intelligence artificielle en endodontie",
    "intelligence artificielle en odontologie",
    "restaurations fixes a minima",
    "prothese conjointe a recouvrement partiel",
    "prothese composite",
    "microdentisterie",
    "therapeutiques chirurgicales",
    "therapeutiques parodontales",
    "chirurgie orale avancee",
    "endodontie complexe",
    "ethique et vie professionnelle",
    "psychologie",
    "ergonomie",
    "ethique medicale",
  ],
  FM6MD5: [
    "protheses specifiques",
    "prothese maxillo-faciale",
    "prothese adjointe specifique",
    "prothese conjointe specifique",
    "therapeutiques orthodontiques",
    "enfants a besoins specifiques",
    "virologie et parasitologie specifiques",
    "pathologie des muqueuses buccales",
    "tissus mous environnants",
    "sante communautaire",
    "epidemiologie et sante",
    "economie de sante",
  ],
};

function normalizeTextForMatch(str: string): string {
  return String(str || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/['’`]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

// Convert Excel dates (serial numbers or strings) to YYYY-MM-DD
function normalizeDate(raw: any): string {
  if (!raw) return "";

  // If it's an Excel numeric date
  if (typeof raw === "number") {
    const dateObj = XLSX.SSF.parse_date_code(raw);
    if (dateObj) {
      const y = dateObj.y.toString().padStart(4, "0");
      const m = dateObj.m.toString().padStart(2, "0");
      const d = dateObj.d.toString().padStart(2, "0");
      return `${y}-${m}-${d}`;
    }
  }

  const str = String(raw).trim();

  // If formatted as DD/MM/YYYY or DD-MM-YYYY
  const frMatch = str.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
  if (frMatch) {
    const [, d, m, y] = frMatch;
    return `${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`;
  }

  // If already YYYY-MM-DD
  const isoMatch = str.match(/^(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})$/);
  if (isoMatch) {
    const [, y, m, d] = isoMatch;
    return `${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`;
  }

  return "";
}

// Convert Excel time to HH:MM
function normalizeTime(raw: any): string {
  if (raw === undefined || raw === null || raw === "") return "";

  // If it's a numeric fractional day from Excel (e.g. 0.3541666... for 08:30)
  if (typeof raw === "number" && raw < 1) {
    const totalMinutes = Math.round(raw * 24 * 60);
    const hours = Math.floor(totalMinutes / 60);
    const minutes = totalMinutes % 60;
    return `${hours.toString().padStart(2, "0")}:${minutes.toString().padStart(2, "0")}`;
  }

  const str = String(raw).trim();

  // If formatted as "08h30" or "8H30" or "08:30"
  const timeMatch = str.match(/^(\d{1,2})[:hH](\d{2})/);
  if (timeMatch) {
    const [, h, m] = timeMatch;
    return `${h.padStart(2, "0")}:${m}`;
  }

  return str;
}

// Detect explicit promo in string (returns null if none found)
function detectExplicitPromo(raw: any): Promo | null {
  const str = String(raw || "").trim().toUpperCase();
  if (!str) return null;
  const fmMatch = str.match(/FM6MD([1-5])/);
  if (fmMatch) return `FM6MD${fmMatch[1]}` as Promo;
  if (/^(M1|1)$/.test(str)) return "FM6MD1";
  if (/^(M2|2)$/.test(str)) return "FM6MD2";
  if (/^(M3|3)$/.test(str)) return "FM6MD3";
  if (/^(M4|4)$/.test(str)) return "FM6MD4";
  if (/^(M5|5)$/.test(str)) return "FM6MD5";
  return null;
}

// Normalize promo string (with default fallback for tabular format)
function normalizePromo(raw: any): Promo {
  return detectExplicitPromo(raw) || "FM6MD1";
}

// Find room IDs from string names (prioritizing promo default rooms when unspecified, then active rooms)
function resolveRoomIds(
  rawRooms: any,
  availableRooms: Room[],
  promo?: Promo,
  promoDefaultRooms?: PromoDefaultRooms,
): string[] {
  const activeRooms = availableRooms.filter((r) => r.isActive !== false);
  const pool = activeRooms.length > 0 ? activeRooms : availableRooms;

  const getPromoDefaults = (): string[] | null => {
    if (!promo || !promoDefaultRooms) return null;
    const configured = promoDefaultRooms[promo];
    if (!Array.isArray(configured) || configured.length === 0) return null;
    const validIds = configured.filter((id) =>
      availableRooms.some((r) => r.id === id),
    );
    return validIds.length > 0 ? validIds : null;
  };

  if (!rawRooms || String(rawRooms).trim() === "") {
    const promoRooms = getPromoDefaults();
    if (promoRooms) return promoRooms;

    const amphis = pool.filter((r) =>
      r.name.toLowerCase().includes("amphi"),
    );
    return amphis.length > 0
      ? amphis.map((r) => r.id)
      : pool.slice(0, 2).map((r) => r.id);
  }

  const str = String(rawRooms).toLowerCase();
  const matchedIds: string[] = [];

  for (const room of availableRooms) {
    const roomNameLower = room.name.toLowerCase();
    if (str.includes(roomNameLower) || str.includes(room.id.toLowerCase())) {
      matchedIds.push(room.id);
    }
  }

  if (matchedIds.length === 0) {
    if (str.includes("amphi 1") || str.includes("amphi1")) {
      const a1 = availableRooms.find((r) =>
        r.name.toLowerCase().includes("amphi 1"),
      );
      if (a1) matchedIds.push(a1.id);
    }
    if (str.includes("amphi 2") || str.includes("amphi2")) {
      const a2 = availableRooms.find((r) =>
        r.name.toLowerCase().includes("amphi 2"),
      );
      if (a2) matchedIds.push(a2.id);
    }
  }

  if (matchedIds.length > 0) return matchedIds;
  const promoRooms = getPromoDefaults();
  if (promoRooms) return promoRooms;
  return pool.slice(0, 2).map((r) => r.id);
}

/**
 * Extrait une signature de couleur de fond d'une cellule SheetJS (si cellStyles: true),
 * en tenant compte de l'offset réel de la plage `!ref` de la feuille.
 */
function getCellFillSignature(
  worksheet: XLSX.WorkSheet | undefined,
  rowIdx: number,
  colIdx: number,
  rowOffset = 0,
  colOffset = 0,
): string | null {
  if (!worksheet) return null;
  const addr = XLSX.utils.encode_cell({
    r: rowIdx + rowOffset,
    c: colIdx + colOffset,
  });
  const cell = worksheet[addr] as any;
  if (!cell || !cell.s) return null;

  const fill = cell.s.fill || cell.s;
  const fg = fill?.fgColor || fill?.bgColor;
  if (!fg) return null;

  // Ignorer le blanc / transparent par défaut
  if (fg.rgb) {
    const hex = String(fg.rgb).toUpperCase().replace(/^FF(?=[0-9A-F]{6}$)/, "");
    if (hex === "FFFFFF" || hex === "000000" || hex === "00000000") return null;
    return `rgb:${hex}`;
  }
  if (fg.theme !== undefined) {
    const tint = fg.tint !== undefined ? Number(fg.tint).toFixed(2) : "0";
    // Theme 0 sans tint = blanc de fond Excel
    if (fg.theme === 0 && tint === "0") return null;
    return `theme:${fg.theme}:${tint}`;
  }
  if (fg.indexed !== undefined && fg.indexed !== 64 && fg.indexed !== 65) {
    return `idx:${fg.indexed}`;
  }
  return null;
}

function rgbDistance(hexA: string, hexB: string): number {
  if (hexA.length !== 6 || hexB.length !== 6) return Infinity;
  const rA = parseInt(hexA.slice(0, 2), 16);
  const gA = parseInt(hexA.slice(2, 4), 16);
  const bA = parseInt(hexA.slice(4, 6), 16);
  const rB = parseInt(hexB.slice(0, 2), 16);
  const gB = parseInt(hexB.slice(2, 4), 16);
  const bB = parseInt(hexB.slice(4, 6), 16);
  return Math.sqrt((rA - rB) ** 2 + (gA - gB) ** 2 + (bA - bB) ** 2);
}

/**
 * Construit la table de correspondance Couleur Excel -> Promo depuis la ligne de légende (FM6MD1..FM6MD5)
 */
function extractLegendColorMap(
  grid: any[][],
  worksheet: XLSX.WorkSheet | undefined,
  maxScanRow: number,
  rowOffset = 0,
  colOffset = 0,
): Map<string, Promo> {
  const colorToPromo = new Map<string, Promo>();
  if (!worksheet) return colorToPromo;

  const limit = Math.min(grid.length, Math.max(maxScanRow, 10));
  for (let r = 0; r < limit; r++) {
    const row = grid[r] || [];
    for (let c = 0; c < row.length; c++) {
      const val = String(row[c] || "").trim();
      const promo = detectExplicitPromo(val);
      if (promo && val.toUpperCase().includes("FM6MD")) {
        const sig = getCellFillSignature(worksheet, r, c, rowOffset, colOffset);
        if (sig) {
          colorToPromo.set(sig, promo);
        }
      }
    }
  }
  return colorToPromo;
}

function matchColorToPromo(
  sig: string | null,
  colorToPromo: Map<string, Promo>,
): Promo | null {
  if (!sig || colorToPromo.size === 0) return null;
  if (colorToPromo.has(sig)) return colorToPromo.get(sig)!;

  // Tolérance légère sur les nuances RGB proches
  if (sig.startsWith("rgb:")) {
    const targetHex = sig.slice(4);
    let bestPromo: Promo | null = null;
    let bestDist = 45; // seuil de proximité RGB
    colorToPromo.forEach((promo, legendSig) => {
      if (legendSig.startsWith("rgb:")) {
        const dist = rgbDistance(targetHex, legendSig.slice(4));
        if (dist < bestDist) {
          bestDist = dist;
          bestPromo = promo;
        }
      }
    });
    return bestPromo;
  }
  return null;
}

/**
 * Extrait la durée (en minutes) et nettoie le nom d'un sous-élément d'examen.
 * Ex: "Embryologie et développement crânio-facial\n45 MIN" -> { title: "Embryologie et développement crânio-facial", minutes: 45 }
 * Ex: "Pathologie dentaire...\n1H30" -> { title: "Pathologie dentaire...", minutes: 90 }
 * Ex: "Chimie \n1H" -> { title: "Chimie", minutes: 60 }
 */
function parseSubElementAndDuration(rawCell: string): {
  title: string;
  minutes: number | null;
} {
  const lines = rawCell
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  if (lines.length === 0) return { title: "", minutes: null };

  const durationOnlyRegex =
    /^(?:(\d{1,2})\s*h(?:eures?)?\s*(\d{1,2})?\s*(?:min(?:utes?)?)?|(\d{1,3})\s*(?:min(?:utes?)?|mn))$/i;
  const trailingDurationRegex =
    /(?:\s*[-–(:]\s*|\s+)(?:(\d{1,2})\s*h\s*(\d{1,2})?\s*(?:min)?|(\d{1,3})\s*(?:min(?:utes?)?|mn))\)?\s*$/i;

  const toMinutes = (hStr?: string, hmStr?: string, mStr?: string): number | null => {
    if (hStr) {
      const h = parseInt(hStr, 10);
      const m = hmStr ? parseInt(hmStr, 10) : 0;
      const total = h * 60 + m;
      return total > 0 && total <= 360 ? total : null;
    }
    if (mStr) {
      const m = parseInt(mStr, 10);
      return m > 0 && m <= 360 ? m : null;
    }
    return null;
  };

  let extractedMinutes: number | null = null;
  const keptLines: string[] = [];

  for (const line of lines) {
    const exactMatch = line.match(durationOnlyRegex);
    if (exactMatch) {
      const mins = toMinutes(exactMatch[1], exactMatch[2], exactMatch[3]);
      if (mins !== null) {
        extractedMinutes = (extractedMinutes || 0) + mins;
        continue;
      }
    }

    const trailMatch = line.match(trailingDurationRegex);
    if (trailMatch) {
      const mins = toMinutes(trailMatch[1], trailMatch[2], trailMatch[3]);
      if (mins !== null) {
        extractedMinutes = (extractedMinutes || 0) + mins;
        const cleanedLine = line.replace(trailingDurationRegex, "").trim();
        if (cleanedLine) keptLines.push(cleanedLine);
        continue;
      }
    }

    keptLines.push(line);
  }

  const cleanTitle = keptLines.join(" ").replace(/\s+/g, " ").trim();
  return { title: cleanTitle, minutes: extractedMinutes };
}

/**
 * Infère la promotion à partir du titre du module, des sous-matières et de la maquette / examens existants
 */
function inferPromoFromSubjects(
  moduleTitle: string,
  subElements: string[],
  existingExams?: Exam[],
): Promo | null {
  const combinedNorm = normalizeTextForMatch(
    [moduleTitle, ...subElements].filter(Boolean).join(" | "),
  );
  if (!combinedNorm) return null;

  const scores: Record<Promo, number> = {
    FM6MD1: 0,
    FM6MD2: 0,
    FM6MD3: 0,
    FM6MD4: 0,
    FM6MD5: 0,
  };

  // 1. Correspondance avec le dictionnaire pédagogique intégré (pondéré par longueur du mot-clé)
  for (const promo of VALID_PROMOS) {
    for (const kw of CURRICULUM_KEYWORDS[promo]) {
      if (combinedNorm.includes(kw)) {
        scores[promo] += Math.max(2, kw.length);
      }
    }
  }

  // 2. Correspondance avec les examens déjà présents dans l'application (si fournis)
  if (existingExams && existingExams.length > 0) {
    for (const ex of existingExams) {
      if (!ex.subject || !VALID_PROMOS.includes(ex.promo)) continue;
      const parts = ex.subject
        .split("/")
        .map((p) => normalizeTextForMatch(p))
        .filter((p) => p.length >= 6);
      for (const part of parts) {
        if (combinedNorm.includes(part)) {
          scores[ex.promo] += part.length;
        }
      }
    }
  }

  let bestPromo: Promo | null = null;
  let bestScore = 0;
  for (const promo of VALID_PROMOS) {
    if (scores[promo] > bestScore) {
      bestScore = scores[promo];
      bestPromo = promo;
    }
  }

  return bestScore >= 4 ? bestPromo : null;
}

/**
 * Parse une grille de calendrier / matrice multi-semaines (jours en colonnes, créneaux en lignes)
 */
function parseGridRows(
  grid: any[][],
  availableRooms: Room[],
  worksheet?: XLSX.WorkSheet,
  existingExams?: Exam[],
  promoDefaultRooms?: PromoDefaultRooms,
): { exams: Exam[]; warnings: string[] } {
  const warnings: string[] = [];
  const parsedExams: Exam[] = [];

  const dayNames = [
    "lundi",
    "mardi",
    "mercredi",
    "jeudi",
    "vendredi",
    "samedi",
    "dimanche",
  ];

  // 1. Détecter TOUTES les lignes d'en-têtes de semaines (support multi-semaines !)
  const weekDayRows: number[] = [];
  for (let r = 0; r < grid.length; r++) {
    const row = grid[r] || [];
    const matchCount = row.filter(
      (cell) =>
        typeof cell === "string" &&
        dayNames.includes(cell.toLowerCase().trim()),
    ).length;
    if (matchCount >= 2) {
      weekDayRows.push(r);
    }
  }

  if (weekDayRows.length === 0) {
    return {
      exams: [],
      warnings: ["Ligne des jours (Lundi, Mardi...) non détectée."],
    };
  }

  // 2. Calculer l'offset réel de `!ref` et extraire la légende des couleurs de promotions (FM6MD1..FM6MD5)
  const sheetRange = worksheet?.["!ref"]
    ? XLSX.utils.decode_range(worksheet["!ref"])
    : { s: { r: 0, c: 0 }, e: { r: 0, c: 0 } };
  const rowOffset = sheetRange.s.r;
  const colOffset = sheetRange.s.c;

  const colorToPromo = extractLegendColorMap(
    grid,
    worksheet,
    weekDayRows[0],
    rowOffset,
    colOffset,
  );

  const slotPattern =
    /(\d{1,2})\s*[hH:]\s*(\d{0,2})\s*[-–àa]\s*(\d{1,2})\s*[hH:]\s*(\d{0,2})/;

  const fallbackPromoOrder: Promo[] = [
    "FM6MD1",
    "FM6MD2",
    "FM6MD4",
    "FM6MD3",
    "FM6MD5",
  ];

  let examIdx = 0;
  let unmappedPromoCount = 0;

  // 3. Traiter CHAQUE semaine indépendamment
  for (let wIdx = 0; wIdx < weekDayRows.length; wIdx++) {
    const dayRowIdx = weekDayRows[wIdx];
    const weekEndRow =
      wIdx + 1 < weekDayRows.length ? weekDayRows[wIdx + 1] : grid.length;
    const dateRowIdx = dayRowIdx + 1;

    // Associer chaque colonne de cette semaine à sa date exacte
    const colDates: Record<number, string> = {};
    for (let c = 0; c < (grid[dayRowIdx] || []).length; c++) {
      const dayVal = grid[dayRowIdx][c];
      if (
        typeof dayVal === "string" &&
        dayNames.includes(dayVal.toLowerCase().trim())
      ) {
        const rawDate = grid[dateRowIdx] ? grid[dateRowIdx][c] : "";
        let normalized = normalizeDate(rawDate);
        if (!normalized) {
          normalized = normalizeDate(dayVal);
        }
        if (normalized) {
          colDates[c] = normalized;
        }
      }
    }

    if (Object.keys(colDates).length === 0) {
      warnings.push(
        `Semaine ${wIdx + 1} (ligne ${dayRowIdx + 1}) : aucune date valide détectée sous les jours.`,
      );
      continue;
    }

    // Détecter les blocs horaires STRICTEMENT à l'intérieur de cette semaine
    interface Block {
      startRow: number;
      endRow: number;
      time: string;
      slotDuration: number;
    }
    const blocks: Block[] = [];

    for (let r = dateRowIdx + 1; r < weekEndRow; r++) {
      for (let c = 0; c <= 2; c++) {
        const val = String(grid[r]?.[c] || "").trim();
        const m = val.match(slotPattern);
        if (m) {
          const startH = m[1].padStart(2, "0");
          const startM = (m[2] || "00").padStart(2, "0");
          const endH = m[3].padStart(2, "0");
          const endM = (m[4] || "00").padStart(2, "0");
          const startMin = parseInt(startH, 10) * 60 + parseInt(startM, 10);
          const endMin = parseInt(endH, 10) * 60 + parseInt(endM, 10);
          const slotDuration = Math.max(30, endMin - startMin);
          blocks.push({
            startRow: r,
            endRow: weekEndRow,
            time: `${startH}:${startM}`,
            slotDuration,
          });
          break;
        }
      }
    }

    for (let b = 0; b < blocks.length; b++) {
      blocks[b].endRow =
        b + 1 < blocks.length ? blocks[b + 1].startRow : weekEndRow;
    }

    // 4. Extraire les examens pour chaque (créneau horaire × jour de cette semaine)
    blocks.forEach((block, bIdx) => {
      const sortedCols = Object.keys(colDates)
        .map((k) => parseInt(k, 10))
        .sort((a, b) => a - b);

      sortedCols.forEach((c) => {
        const date = colDates[c];
        let moduleTitle = "";
        const subElements: string[] = [];
        let subDurationTotal = 0;
        let hasExplicitSubDuration = false;
        let roomStr = "";
        let colorDetectedPromo: Promo | null = null;
        let textDetectedPromo: Promo | null = null;

        for (let r = block.startRow; r < block.endRow; r++) {
          // Vérifier la couleur de fond de la cellule (pour les fichiers .xlsx colorés)
          if (!colorDetectedPromo && colorToPromo.size > 0) {
            const sig = getCellFillSignature(
              worksheet,
              r,
              c,
              rowOffset,
              colOffset,
            );
            const matched = matchColorToPromo(sig, colorToPromo);
            if (matched) colorDetectedPromo = matched;
          }

          const rawCell = String(grid[r]?.[c] || "").trim();
          if (!rawCell) continue;

          // Ignorer les en-têtes parasites (titre global, créneau horaire, nom de jour, date)
          if (slotPattern.test(rawCell)) continue;
          if (dayNames.includes(rawCell.toLowerCase())) continue;
          if (normalizeDate(rawCell) !== "") continue;
          if (/^planning\b|contr[oô]le continu|examens partiels/i.test(rawCell))
            continue;

          // Détection explicite d'une salle
          if (/^(amphi|salle|omnisport|conf[eé]rence|biblioth)/i.test(rawCell)) {
            roomStr = rawCell;
            continue;
          }

          // Détection explicite d'une promo écrite dans la cellule
          if (!textDetectedPromo) {
            const pMatch = rawCell.match(/FM6MD[1-5]/i);
            if (pMatch) {
              textDetectedPromo = pMatch[0].toUpperCase() as Promo;
            }
          }

          const { title, minutes } = parseSubElementAndDuration(rawCell);
          if (!title) continue;

          if (r === block.startRow && !moduleTitle) {
            moduleTitle = title;
            if (minutes !== null) {
              subDurationTotal += minutes;
              hasExplicitSubDuration = true;
            }
          } else {
            subElements.push(title);
            if (minutes !== null) {
              subDurationTotal += minutes;
              hasExplicitSubDuration = true;
            }
          }
        }

        // Construire l'intitulé propre de l'épreuve
        const finalSubject =
          subElements.length > 0
            ? subElements.join(" / ")
            : moduleTitle;

        if (!finalSubject) return;

        // Calculer la durée exacte : somme des sous-durées si présentes, sinon durée du créneau
        const duration =
          hasExplicitSubDuration && subDurationTotal > 0
            ? subDurationTotal
            : block.slotDuration;

        // Déterminer la promotion (1. Couleur Excel, 2. Texte explicite, 3. Maquette/Matières, 4. Fallback)
        const inferredPromo =
          colorDetectedPromo ||
          textDetectedPromo ||
          inferPromoFromSubjects(moduleTitle, subElements, existingExams);

        const promo: Promo =
          inferredPromo || fallbackPromoOrder[bIdx] || "FM6MD1";

        if (!inferredPromo) {
          unmappedPromoCount++;
          warnings.push(
            `Promo non identifiée automatiquement pour "${finalSubject}" (${date} ${block.time}) → affectée par défaut à ${promo}.`,
          );
        }

        const roomIds = resolveRoomIds(
          roomStr,
          availableRooms,
          promo,
          promoDefaultRooms,
        );
        parsedExams.push({
          id: `exam_grid_${Date.now()}_${examIdx++}_${Math.random().toString(36).substr(2, 4)}`,
          date,
          time: block.time,
          duration,
          promo,
          subject: finalSubject,
          roomIds,
        });
      });
    });
  }

  if (unmappedPromoCount > 0 && colorToPromo.size === 0) {
    warnings.unshift(
      "Astuce : importez le fichier au format Excel (.xlsx) avec les couleurs de promotions pour une détection 100 % automatique des promos.",
    );
  }

  // Trier chronologiquement (Date puis Heure)
  parsedExams.sort((a, b) =>
    `${a.date}T${a.time}`.localeCompare(`${b.date}T${b.time}`),
  );

  return { exams: parsedExams, warnings };
}

/**
 * Lit et parse un fichier Excel (.xlsx, .xls) ou CSV d'examens (Tabulaire ou Matrice Grille Multi-Semaines)
 */
export async function parseExamsFromExcel(
  file: File,
  availableRooms: Room[],
  existingExams?: Exam[],
  promoDefaultRooms?: PromoDefaultRooms,
): Promise<ParseResult> {
  const errors: string[] = [];
  const warnings: string[] = [];
  let parsedExams: Exam[] = [];
  const effectivePromoRooms = promoDefaultRooms ?? loadPromoDefaultRooms();

  try {
    const data = await file.arrayBuffer();
    const bytes = new Uint8Array(data);
    const isZipXlsx = bytes.length >= 2 && bytes[0] === 0x50 && bytes[1] === 0x4b; // "PK" (.xlsx/.xlsm)
    const isOleXls = bytes.length >= 4 && bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0; // .xls
    const isCsvLike =
      (!isZipXlsx && !isOleXls) ||
      /\.csv$/i.test(file.name || "");

    let workbook: XLSX.WorkBook;
    if (isCsvLike) {
      let csvText: string;
      try {
        csvText = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      } catch {
        csvText = new TextDecoder("windows-1252").decode(bytes);
      }
      workbook = XLSX.read(csvText, { type: "string", raw: false });
    } else {
      workbook = XLSX.read(data, { type: "array", cellStyles: true });
    }

    // Prendre la première feuille ou celle contenant 'exam' / 'liste' / 'planning'
    const sheetName =
      workbook.SheetNames.find(
        (s) =>
          s.toLowerCase().includes("exam") ||
          s.toLowerCase().includes("liste") ||
          s.toLowerCase().includes("planning"),
      ) || workbook.SheetNames[0];

    if (!sheetName) {
      throw new Error("Aucune feuille trouvée dans le fichier Excel.");
    }

    const worksheet = workbook.Sheets[sheetName];

    // 1. Essai de lecture au format Tabulaire (colonnes: Date, Heure, Matiere...)
    const rows: Record<string, any>[] = XLSX.utils.sheet_to_json(worksheet, {
      defval: "",
    });

    const firstRowKeys = rows.length > 0 ? Object.keys(rows[0]) : [];
    const hasTabularHeaders = firstRowKeys.some((k) =>
      /matiere|epreuve|subject|module|heure|duree/i.test(k),
    );

    if (hasTabularHeaders && rows.length > 0) {
      rows.forEach((row, index) => {
        const keys = Object.keys(row);
        const findKey = (candidates: string[]) =>
          keys.find((k) =>
            candidates.some((c) =>
              k.toLowerCase().replace(/[^a-z0-9]/g, "").includes(c),
            ),
          );

        const dateKey = findKey(["date", "jour"]);
        const timeKey = findKey(["heure", "debut", "time", "creneau"]);
        const durationKey = findKey(["duree", "duration", "minutes"]);
        const promoKey = findKey(["promo", "promotion", "classe"]);
        const subjectKey = findKey(["matiere", "epreuve", "subject", "module"]);
        const roomsKey = findKey(["salle", "salles", "rooms", "amphi"]);

        const rawSubject = subjectKey ? row[subjectKey] : "";
        if (!rawSubject || String(rawSubject).trim() === "") {
          return;
        }

        const date = dateKey ? normalizeDate(row[dateKey]) : "";
        const time = timeKey ? normalizeTime(row[timeKey]) : "09:00";
        const durationRaw = durationKey ? parseInt(row[durationKey], 10) : 60;
        const duration =
          isNaN(durationRaw) || durationRaw <= 0 ? 60 : durationRaw;
        const promo = promoKey ? normalizePromo(row[promoKey]) : "FM6MD1";
        const subject = String(rawSubject).trim();
        const roomIds = resolveRoomIds(
          roomsKey ? row[roomsKey] : null,
          availableRooms,
          promo,
          effectivePromoRooms,
        );

        parsedExams.push({
          id: `exam_${Date.now()}_${index}_${Math.random().toString(36).substr(2, 4)}`,
          date,
          time,
          duration,
          promo,
          subject,
          roomIds,
        });
      });
    }

    // 2. Si le format tabulaire n'a rien trouvé, essayer le format Grille Calendrier Multi-Semaines
    if (parsedExams.length === 0) {
      const grid: any[][] = XLSX.utils.sheet_to_json(worksheet, {
        header: 1,
        defval: "",
      });
      const gridResult = parseGridRows(
        grid,
        availableRooms,
        worksheet,
        existingExams,
        effectivePromoRooms,
      );
      parsedExams = gridResult.exams;
      warnings.push(...gridResult.warnings);
    }

    if (parsedExams.length === 0) {
      throw new Error(
        "Aucun examen valide trouvé dans le fichier Excel. Vérifiez que le fichier contient soit des colonnes (Date, Heure, Matière), soit une grille de planning (Lundi à Samedi avec créneaux horaires).",
      );
    }

    return {
      exams: parsedExams,
      errors,
      warnings,
      addedCount: parsedExams.length,
    };
  } catch (err: any) {
    return {
      exams: [],
      errors: [err.message || "Erreur lors de la lecture du fichier Excel."],
      warnings,
      addedCount: 0,
    };
  }
}

/**
 * Exporte la liste actuelle des examens au format Excel (.xlsx)
 */
export function exportExamsToExcel(
  exams: Exam[],
  rooms: Room[],
  filename = "Planning_Examens.xlsx",
) {
  const roomMap = new Map<string, string>();
  rooms.forEach((r) => roomMap.set(r.id, r.name));

  const rows = exams.map((exam) => ({
    Date: exam.date,
    Heure_Debut: exam.time,
    Duree_Minutes: exam.duration,
    Promo: exam.promo,
    Matiere: exam.subject,
    Salles: exam.roomIds
      ? exam.roomIds.map((id) => roomMap.get(id) || id).join(", ")
      : "",
  }));

  const worksheet = XLSX.utils.json_to_sheet(rows);

  worksheet["!cols"] = [
    { wch: 14 }, // Date
    { wch: 14 }, // Heure
    { wch: 15 }, // Durée
    { wch: 12 }, // Promo
    { wch: 55 }, // Matière
    { wch: 25 }, // Salles
  ];

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, "Examens_Liste");
  XLSX.writeFile(workbook, filename);
}

/**
 * Télécharge un modèle Excel vierge prêt à être rempli
 */
export function downloadExamTemplate() {
  const exampleRows = [
    {
      Date: "2026-11-09",
      Heure_Debut: "08:30",
      Duree_Minutes: 60,
      Promo: "FM6MD1",
      Matiere: "Chimie / Biochimie structurale",
      Salles: "Amphi 1, Amphi 2",
    },
    {
      Date: "2026-11-09",
      Heure_Debut: "10:00",
      Duree_Minutes: 60,
      Promo: "FM6MD2",
      Matiere: "Embryologie et développement crânio-facial / Anatomie tête et cou",
      Salles: "Amphi 1, Amphi 2",
    },
    {
      Date: "2026-11-09",
      Heure_Debut: "11:30",
      Duree_Minutes: 60,
      Promo: "FM6MD4",
      Matiere: "Pathologie dento-maxillaire / Pathologie de la dentition / Dysmorphoses et malocclusions",
      Salles: "Amphi 1, Amphi 2",
    },
    {
      Date: "2026-11-09",
      Heure_Debut: "14:30",
      Duree_Minutes: 60,
      Promo: "FM6MD3",
      Matiere: "Thérapeutique dentino pulpaire pédiatrique / Prothèse conjointe plurale",
      Salles: "Amphi 1, Amphi 2",
    },
    {
      Date: "2026-11-09",
      Heure_Debut: "16:00",
      Duree_Minutes: 60,
      Promo: "FM6MD5",
      Matiere: "Prothèse maxillo-faciale / Prothèse adjointe spécifique / Prothèse Conjointe spécifique",
      Salles: "Amphi 1, Amphi 2",
    },
  ];

  const worksheet = XLSX.utils.json_to_sheet(exampleRows);
  worksheet["!cols"] = [
    { wch: 14 },
    { wch: 14 },
    { wch: 15 },
    { wch: 12 },
    { wch: 65 },
    { wch: 25 },
  ];

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, "Examens_Modele");
  XLSX.writeFile(workbook, "Modele_Planning_Examens.xlsx");
}
