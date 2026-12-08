/**
 * The typeset sample of a draft, as a PDF: the document CodeCash showed beside the drafting form
 * (`apps/engine/sample_contract.py`, converted there from DOCX by LibreOffice). Same texts
 * (`assets/sample/sample-{vi,en}.json`, copied from CodeCash with money in whole VND), same layout:
 * Nghị định 30/2020/NĐ-CP, A4 portrait, margins 20 mm top and bottom, 30 mm left, 15 mm right,
 * a Times face at 13 pt, justified paragraphs with a 1 cm first-line indent and 1.15 line spacing,
 * the national header and motto, the summary rule, the terms table, thirteen articles with the
 * milestone table after Article 4 and the signers after Article 7, then the signature page with
 * one "VỊ TRÍ KÝ nn" anchor per signer. Page numbers sit in the top margin from the second page.
 *
 * The containers have neither Python nor LibreOffice, so the PDF is drawn here with pdfkit and
 * Liberation Serif (metric-compatible with Times New Roman, SIL Open Font License).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import PDFDocument from "pdfkit";
import { EVENT_SIDE } from "./members";

const ASSETS = join(__dirname, "../../assets");
const FONTS = {
  regular: join(ASSETS, "fonts/LiberationSerif-Regular.ttf"),
  bold: join(ASSETS, "fonts/LiberationSerif-Bold.ttf"),
  italic: join(ASSETS, "fonts/LiberationSerif-Italic.ttf"),
  boldItalic: join(ASSETS, "fonts/LiberationSerif-BoldItalic.ttf"),
};
type Face = keyof typeof FONTS;

/** Shown in place of any display field the unfinished draft does not have yet. */
export const SAMPLE_PLACEHOLDER = "……";

const MM = 72 / 25.4;
const TWIP = 1 / 20;
const MARGIN = { top: 20 * MM, bottom: 20 * MM, left: 30 * MM, right: 15 * MM };
const FIRST_LINE = 567 * TWIP; // 1 cm
const BODY = 13;
// LibreOffice's "proportional 1.15" is 1.15 × (ascent + descent), 1.107 em for this face;
// pdfkit already advances by ascent + descent + the face's own gap, 1.174 em.
const gap = (size: number, multiple = 1.15) =>
  size * (1.107 * multiple - 1.174);
const SIGNATURE_WIDTH = 5500 * TWIP;
const SIGNATURE_SPACE = 2300 * TWIP;
const TERM_KEYS = [
  "valueMillion",
  "startDate",
  "endDate",
  "graceDays",
  "penaltyRatePct",
  "maxPenaltyPct",
] as const;

export interface SampleMilestone {
  sequence: number;
  type: string;
  name: string;
  paymentPercent: string;
  plannedVnd?: string | null;
  dueDate?: string | null;
  eventTypes: string[];
  latePenalty?: boolean | null;
  approval?: string | null;
  /** What the documents must show, printed under them. */
  evidenceNote?: string | null;
}

/** A document of the evidence catalogue, as the sample names it. */
export interface SampleEvidence {
  name: string;
  side: "BUYER" | "SUPPLIER";
}

export interface SampleInput {
  language: "vi" | "en";
  /** The evidence catalogue by code: its names and parties; the built-in ones when absent. */
  evidence?: Record<string, SampleEvidence>;
  code?: string;
  title?: string;
  buyer?: string;
  supplier?: string;
  valueVnd?: string;
  startDate?: string;
  endDate?: string;
  graceDays?: number;
  penaltyRatePct?: string;
  maxPenaltyPct?: string;
  approvalPolicy?: string;
  paymentTermDays?: number | null;
  latePaymentRatePct?: string | null;
  documentBody?: string;
  signers: { party: "BUYER" | "SUPPLIER"; name: string }[];
  milestones: SampleMilestone[];
}

interface Labels {
  sample: string;
  header: { nation: string; motto: string; title: string };
  numberPrefix: string;
  basis: string[];
  dateLine: string;
  parties: Record<string, string>;
  intro: string;
  sections: { title: string; body: string }[];
  fields: Record<string, { label: string; value: string }>;
  article: string;
  table: Record<string, string>;
  single: string;
  multiple: string;
  sides: Record<string, string>;
  signatures: string;
  continued: string;
  review: string;
  representative: Record<string, string>;
  signatureNote: string;
  anchor: string;
  milestoneTypes: Record<string, string>;
  pendingSigners: string;
  pendingSignerBlock: string;
  eventTypes: Record<string, string>;
  approvalPolicies: Record<string, string>;
  approvalExempt: string;
  amountUnit: string;
  scheduleNote: string;
  dueOpen: string;
  partyIdentity: string;
  paymentTerms: string;
}

const labelCache = new Map<string, Labels>();
const labelsOf = (language: string): Labels => {
  if (!labelCache.has(language))
    labelCache.set(
      language,
      JSON.parse(
        readFileSync(join(ASSETS, `sample/sample-${language}.json`), "utf8"),
      ) as Labels,
    );
  // A copy: the articles are amended per document below.
  return structuredClone(labelCache.get(language)!);
};

/** The names CodeCash gives each Data Pack milestone type ("SIGNING" → "Ký hợp đồng"). */
export const milestoneTypeNames = (language: "vi" | "en" = "vi") =>
  labelsOf(language).milestoneTypes;

/** The names CodeCash gives each business document ("ACCEPTANCE" → "Biên bản nghiệm thu"). */
export const evidenceTypeNames = (language: "vi" | "en" = "vi") =>
  labelsOf(language).eventTypes;

/** "{name}" fields of a label, as CodeCash's `str.format`. */
const fill = (text: string, values: Record<string, unknown>) =>
  text.replace(/\{(\w+)\}/g, (whole, key: string) =>
    key in values ? String(values[key]) : whole,
  );

/** Whole VND with the language's thousands separator. */
export const groupVnd = (vnd: string, language: string) =>
  vnd.replace(/\B(?=(\d{3})+(?!\d))/g, language === "vi" ? "." : ",");

const shown = (value: unknown) =>
  value === undefined || value === null || value === ""
    ? SAMPLE_PLACEHOLDER
    : String(value);

interface Para {
  face?: Face;
  size?: number;
  align?: "left" | "center" | "right" | "justify";
  firstLine?: number;
  left?: number;
  right?: number;
  before?: number;
  after?: number;
  color?: string;
  lineGap?: number;
}

/** A paragraph writer over pdfkit with Word's paragraph spacing and "keep with next". */
class Writer {
  readonly doc: PDFKit.PDFDocument;
  readonly width: number;

  constructor(doc: PDFKit.PDFDocument) {
    this.doc = doc;
    this.width = doc.page.width - MARGIN.left - MARGIN.right;
  }

  get bottom() {
    return this.doc.page.height - MARGIN.bottom;
  }

  /** Starts a new page unless `height` more points still fit on this one. */
  need(height: number) {
    if (this.doc.y + height > this.bottom) this.doc.addPage();
  }

  private style(p: Para) {
    const size = p.size ?? BODY;
    this.doc
      .font(p.face ?? "regular")
      .fontSize(size)
      .fillColor(p.color ?? "#000000");
    return size;
  }

  height(text: string, p: Para = {}) {
    const size = this.style(p);
    return this.doc.heightOfString(text, {
      width: this.width - (p.left ?? 0) - (p.right ?? 0),
      indent: p.firstLine ?? 0,
      lineGap: p.lineGap ?? gap(size),
      align: p.align ?? "justify",
    });
  }

  para(text: string, p: Para = {}) {
    const size = this.style(p);
    const doc = this.doc;
    // Space before is dropped at the top of a page, as Word does.
    if (p.before && doc.y > MARGIN.top + 1) doc.y += p.before;
    this.need(Math.min(this.height(text, p), size * 1.4));
    this.style(p);
    doc.text(text, MARGIN.left + (p.left ?? 0), doc.y, {
      width: this.width - (p.left ?? 0) - (p.right ?? 0),
      indent: p.firstLine ?? 0,
      lineGap: p.lineGap ?? gap(size),
      align: p.align ?? "justify",
    });
    doc.y += p.after ?? 6;
  }

  /** A full width table with 0.5 pt borders; rows never split, the header repeats on each page. */
  table(
    rows: string[][],
    widths: number[],
    options: { header?: boolean; aligns?: Para["align"][] } = {},
  ) {
    const doc = this.doc;
    const pad = { x: 100 * TWIP, y: 28 * TWIP + 2 };
    const size = 12;
    const lineGap = gap(size, 1);
    const cellHeight = (row: string[], head: boolean) =>
      Math.max(
        ...row.map((text, index) => {
          doc.font(head ? "bold" : "regular").fontSize(size);
          return doc.heightOfString(text, {
            width: widths[index] - 2 * pad.x,
            lineGap,
          });
        }),
      ) +
      2 * pad.y;
    const draw = (row: string[], head: boolean) => {
      const height = cellHeight(row, head);
      const top = doc.y;
      let x = MARGIN.left;
      row.forEach((text, index) => {
        const width = widths[index];
        if (head) doc.rect(x, top, width, height).fill("#D9D9D9");
        doc
          .lineWidth(0.5)
          .strokeColor("#000000")
          .rect(x, top, width, height)
          .stroke();
        doc
          .font(head ? "bold" : "regular")
          .fontSize(size)
          .fillColor("#000000");
        const textHeight = doc.heightOfString(text, {
          width: width - 2 * pad.x,
          lineGap,
        });
        doc.text(text, x + pad.x, top + (height - textHeight) / 2, {
          width: width - 2 * pad.x,
          lineGap,
          align: head ? "center" : (options.aligns?.[index] ?? "left"),
        });
        x += width;
      });
      doc.x = MARGIN.left;
      doc.y = top + height;
    };
    const head = options.header ? rows[0] : null;
    rows.forEach((row, index) => {
      if (head && index === 0) {
        // The header is kept with the first row.
        this.need(cellHeight(head, true) + cellHeight(rows[1] ?? [], false));
        draw(head, true);
        return;
      }
      if (doc.y + cellHeight(row, false) > this.bottom) {
        doc.addPage();
        if (head) draw(head, true);
      }
      draw(row, false);
    });
    doc.y += 6;
  }

  /** A short centred rule under the last line (motto and summary). */
  rule(width: number, offset = 1.5, lineWidth = 0.5) {
    const x = MARGIN.left + (this.width - width) / 2;
    const y = this.doc.y + offset;
    this.doc
      .lineWidth(lineWidth)
      .strokeColor("#000000")
      .moveTo(x, y)
      .lineTo(x + width, y)
      .stroke();
  }
}

/** The milestone table of Article 4: share and amount, due date, documents and their side, penalty. */
function milestoneRows(input: SampleInput, labels: Labels) {
  const t = labels.table;
  const rows = [[t.index, t.milestone, t.share, t.due, t.evidence, t.penalty]];
  input.milestones.forEach((stage, index) => {
    const required = stage.eventTypes
      .map((event) => {
        const known = input.evidence?.[event];
        const side = known?.side ?? EVENT_SIDE[event];
        // English documents keep the built-in English names; others read the catalogue's.
        const name =
          input.language === "en"
            ? (labels.eventTypes[event] ?? known?.name)
            : (known?.name ?? labels.eventTypes[event]);
        return (name ?? event) + (side ? ` (${labels.sides[side]})` : "");
      })
      .join(", ");
    const note = stage.evidenceNote?.trim();
    const evidence = note
      ? `${required}\n${fill(t.evidenceNote, { note })}`
      : required;
    let share = `${stage.paymentPercent}%`;
    if (stage.plannedVnd)
      share += ` = ${groupVnd(stage.plannedVnd, input.language)} ${labels.amountUnit}`;
    rows.push([
      String(index + 1),
      labels.milestoneTypes[stage.type] ?? stage.name,
      share,
      stage.dueDate || labels.dueOpen,
      evidence,
      stage.latePenalty === null || stage.latePenalty === undefined
        ? SAMPLE_PLACEHOLDER
        : t[stage.latePenalty ? "penaltyYes" : "penaltyNo"],
    ]);
  });
  if (rows.length === 1) rows.push(Array(6).fill(SAMPLE_PLACEHOLDER));
  return rows;
}

/** Renders the sample of a draft; fields it does not have yet show the placeholder. */
export function renderSamplePdf(input: SampleInput): Promise<Buffer> {
  const language = input.language;
  const labels = labelsOf(language);
  const count = input.signers.length;
  const values: Record<string, unknown> = {
    title: shown(input.title),
    code: shown(input.code),
    buyer: shown(input.buyer),
    supplier: shown(input.supplier),
    valueMillion: input.valueVnd
      ? groupVnd(input.valueVnd, language)
      : SAMPLE_PLACEHOLDER,
    startDate: shown(input.startDate),
    endDate: shown(input.endDate),
    graceDays: shown(input.graceDays),
    penaltyRatePct: shown(input.penaltyRatePct),
    maxPenaltyPct: shown(input.maxPenaltyPct),
    approvalPolicyText:
      labels.approvalPolicies[input.approvalPolicy ?? ""] ?? SAMPLE_PLACEHOLDER,
  };

  // The template's own text replaces the scope article; each of its lines is a paragraph.
  const custom = input.documentBody?.trim();
  if (custom)
    labels.sections[1].body = custom
      .replace(
        /\{\{(title|code|buyer|supplier|valueMillion|valueVnd|startDate|endDate|graceDays|penaltyRatePct|maxPenaltyPct)\}\}/g,
        // `valueVnd` is the BTL name of the value (whole VND) in templates.
        (_whole, key: string) =>
          String(values[key === "valueVnd" ? "valueMillion" : key]),
      )
      .replace(/[{}]/g, (brace) => brace + brace);
  // Milestones paid without approval are named; the buyer's payment term when it is stated.
  const exempt = input.milestones
    .filter((stage) => stage.approval === "NONE")
    .map((stage) => labels.milestoneTypes[stage.type] ?? stage.name);
  if (exempt.length && input.approvalPolicy !== "AUTO_IF_ALL_CONDITIONS")
    labels.sections[5].body +=
      "\n" + fill(labels.approvalExempt, { milestones: exempt.join(", ") });
  if (input.paymentTermDays)
    labels.sections[5].body +=
      "\n" +
      fill(labels.paymentTerms, {
        paymentTermDays: input.paymentTermDays,
        latePaymentRatePct: shown(input.latePaymentRatePct),
      });

  const doc = new PDFDocument({
    size: "A4",
    margins: MARGIN,
    bufferPages: true,
    autoFirstPage: true,
    info: {
      Title: values.title as string,
      Producer: "Smart Contract Workflow",
    },
  });
  for (const [face, file] of Object.entries(FONTS))
    doc.registerFont(face, file);
  const chunks: Buffer[] = [];
  doc.on("data", (chunk: Buffer) => chunks.push(chunk));
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });

  const w = new Writer(doc);
  const center = { align: "center" as const, firstLine: 0 };
  const header = labels.header;
  const signersNote =
    count === 0
      ? labels.pendingSigners
      : count === 1
        ? labels.single
        : labels.multiple;

  w.para(header.nation, { ...center, face: "bold", size: 12, after: 0 });
  w.para(header.motto, { ...center, face: "bold", after: 0 });
  // As long as the motto: the paragraph border between the CodeCash indents.
  w.rule(w.width - 2 * (language === "vi" ? 2600 : 1800) * TWIP);
  w.para(header.title, {
    ...center,
    face: "bold",
    size: 14,
    before: 12,
    after: 0,
  });
  w.para(labels.numberPrefix + values.code, { ...center, after: 0 });
  w.para(String(values.title), { ...center, face: "bold", after: 0 });
  w.rule(w.width - 2 * 3120 * TWIP, 3, 0.75);
  doc.y += 6;
  w.para(labels.sample, {
    ...center,
    face: "italic",
    size: 11,
    before: 3,
    after: 12,
  });
  for (const line of labels.basis)
    w.para(line, { face: "italic", firstLine: FIRST_LINE });
  w.para(labels.dateLine, { firstLine: FIRST_LINE });

  const tab = FIRST_LINE + 3544 * TWIP;
  for (const party of ["BUYER", "SUPPLIER"] as const) {
    const name = String(values[party === "BUYER" ? "buyer" : "supplier"]);
    w.need(BODY * 2.6);
    const top = doc.y;
    doc.font("bold").fontSize(BODY).fillColor("#000000");
    doc.text(labels.parties[party], MARGIN.left + FIRST_LINE, top, {
      width: tab - FIRST_LINE,
      lineBreak: false,
    });
    doc.font("regular");
    doc.text(name, MARGIN.left + tab, top, {
      width: w.width - tab,
      lineGap: gap(BODY),
    });
    doc.y += 3;
    w.para(
      fill(labels.partyIdentity, {
        taxCode: SAMPLE_PLACEHOLDER,
        address: SAMPLE_PLACEHOLDER,
      }),
      { firstLine: FIRST_LINE },
    );
  }
  w.para(labels.intro, { firstLine: FIRST_LINE });
  w.table(
    TERM_KEYS.map((key) => [
      labels.fields[key].label,
      fill(labels.fields[key].value, { value: values[key] }),
    ]),
    [3600 * TWIP, w.width - 3600 * TWIP],
  );

  labels.sections.forEach((section, index) => {
    const heading = fill(labels.article, {
      number: index + 1,
      title: section.title,
    });
    // A heading is kept with the first lines of its article.
    w.need(w.height(heading, { face: "bold" }) + 12 + BODY * 3);
    w.para(heading, { face: "bold", align: "left", before: 12, after: 6 });
    for (const line of fill(section.body, values).split("\n"))
      if (line.trim()) w.para(line, { firstLine: FIRST_LINE });
    if (index === 3) {
      w.table(
        milestoneRows(input, labels),
        [720, 1730, 1750, 1350, 0, 900].map((twips) =>
          twips ? twips * TWIP : w.width - 6450 * TWIP,
        ),
        {
          header: true,
          aligns: ["center", "left", "right", "center", "left", "center"],
        },
      );
      w.para(labels.scheduleNote, { firstLine: FIRST_LINE });
    }
    if (index === 6) {
      w.para(signersNote, { firstLine: FIRST_LINE });
      input.signers.forEach((signer, number) => {
        w.need(BODY * 1.5);
        const top = doc.y;
        doc.font("regular").fontSize(BODY).fillColor("#000000");
        doc.text(`${number + 1}.`, MARGIN.left + (851 - 284) * TWIP, top, {
          lineBreak: false,
        });
        doc.text(
          `${signer.name} (${labels.sides[signer.party]})`,
          MARGIN.left + 851 * TWIP,
          top,
          { width: w.width - 851 * TWIP, lineGap: gap(BODY) },
        );
        doc.y += 6;
      });
    }
  });

  // Signature pages: the blocks follow one another, buyer at the left margin and supplier at the
  // right one; four signers take two pages of two.
  const names = { BUYER: values.buyer, SUPPLIER: values.supplier };
  const groups =
    count === 4
      ? [input.signers.slice(0, 2), input.signers.slice(2)]
      : [input.signers];
  // Side, party, note, the anchor with its signing space, the name: one block never splits.
  const blockHeight = 8 + 2 * 15 + 13 + 3 + 13 + SIGNATURE_SPACE + 18 + 6;
  let position = 0;
  groups.forEach((group, page) => {
    if (page) doc.addPage();
    const title =
      labels.signatures.toUpperCase() + (page ? ` ${labels.continued}` : "");
    w.need(18 + 20 + (page ? 0 : 60) + blockHeight);
    w.para(title, { ...center, face: "bold", before: 18, after: 6 });
    if (!page) {
      w.para(signersNote, { ...center, face: "italic", size: 11, after: 3 });
      w.para(labels.review, { ...center, face: "italic", size: 11, after: 3 });
    }
    for (const signer of group) {
      position += 1;
      w.need(blockHeight);
      const side =
        signer.party === "BUYER"
          ? { left: 0, right: w.width - SIGNATURE_WIDTH }
          : { left: w.width - SIGNATURE_WIDTH, right: 0 };
      w.para(labels.representative[signer.party], {
        ...center,
        ...side,
        face: "bold",
        before: 8,
        after: 0,
      });
      w.para(String(names[signer.party]), {
        ...center,
        ...side,
        face: "italic",
        after: 0,
      });
      w.para(labels.signatureNote, {
        ...center,
        ...side,
        face: "italic",
        size: 11,
        after: 0,
      });
      // The anchor stays in the text layer for the signing geometry but is not printed.
      w.para(`${labels.anchor} ${String(position).padStart(2, "0")}`, {
        ...side,
        firstLine: 0,
        align: "left",
        size: 11,
        color: "#FFFFFF",
        before: 3,
        after: SIGNATURE_SPACE,
      });
      w.para(signer.name, { ...center, ...side, face: "bold", after: 3 });
    }
  });
  if (count === 0) {
    w.para(labels.pendingSignerBlock, { ...center, face: "bold", before: 8 });
    doc.y += SIGNATURE_SPACE;
  }

  // Page numbers centred in the top margin, from the second page on.
  const range = doc.bufferedPageRange();
  for (let page = 1; page < range.count; page++) {
    doc.switchToPage(page);
    const margins = doc.page.margins;
    doc.page.margins = { ...margins, top: 0 };
    doc
      .font("regular")
      .fontSize(BODY)
      .fillColor("#000000")
      .text(String(page + 1), MARGIN.left, 10 * MM, {
        width: w.width,
        align: "center",
        lineBreak: false,
      });
    doc.page.margins = margins;
  }
  doc.end();
  return done;
}
