import { randomUUID } from "node:crypto";
import { Inject, Injectable, OnModuleDestroy } from "@nestjs/common";
import {
  consume,
  Repository,
  type EventBus,
  type EventEnvelope,
  type RecordEntity,
} from "@sc/nest-common";
import { CONTRACT_DRAFTS } from "./contracts.service";
import type { PendingSupplier } from "./draft-rules";

/** Event identity publishes when a company signs itself up (POST /auth/register). */
export const ORGANIZATION_REGISTERED = "organization.registered";

/** Drafts that may still change their supplier; later states already have one. */
const OPEN_STATES = ["DRAFT", "CHANGES_REQUESTED"];

/** Tax codes compared by their digits: "0312345678-001" and "0312345678001" are one company. */
export const taxKey = (code: unknown) => String(code ?? "").replace(/\D/g, "");

interface RegisteredData {
  organizationId: string;
  name: string;
  taxCode: string | null;
}

function registeredData(event: EventEnvelope): RegisteredData | null {
  const data = event.data as Partial<RegisteredData> | null;
  if (
    event.source !== "identity" ||
    typeof data?.organizationId !== "string" ||
    typeof data.name !== "string"
  )
    return null;
  return {
    organizationId: data.organizationId,
    name: data.name,
    taxCode: typeof data.taxCode === "string" ? data.taxCode : null,
  };
}

/**
 * Links the drafts that wait for a supplier with no account (`pendingSupplier`) to the company
 * that registers with the same tax code, as Coupa and SAP Ariba link a supplier invited by name
 * once it signs up. The drafter still sees and may change the supplier before sending.
 */
@Injectable()
export class SupplierLinkService implements OnModuleDestroy {
  private bus?: EventBus;

  constructor(@Inject(Repository) private readonly repo: Repository) {}

  async subscribe(bus: EventBus) {
    this.bus = bus;
    await consume(bus, this.repo, {
      queue: "contract.organizations",
      types: [ORGANIZATION_REGISTERED],
      handle: async (event) => {
        const data = registeredData(event);
        if (data) await this.link(data);
      },
    });
  }

  async onModuleDestroy() {
    await this.bus?.close();
  }

  /** The ids of the drafts linked to the new company. */
  async link(company: RegisteredData): Promise<string[]> {
    const key = taxKey(company.taxCode);
    if (!key) return [];
    const now = new Date().toISOString();
    const linked = await this.repo.transact(
      [CONTRACT_DRAFTS],
      (tables) => {
        const linked: RecordEntity[] = [];
        for (const row of tables[CONTRACT_DRAFTS]) {
          const pending = row.pendingSupplier as PendingSupplier | null;
          if (
            !pending ||
            row.supplierId ||
            !OPEN_STATES.includes(String(row.state)) ||
            taxKey(pending.taxCode) !== key ||
            // A company is never its own supplier.
            row.organizationId === company.organizationId
          )
            continue;
          Object.assign(row, {
            supplierId: company.organizationId,
            // The name typed from the contract stays; the registered one fills a blank.
            supplierName: String(row.supplierName ?? "").trim() || company.name,
            pendingSupplier: null,
            supplierLinkedAt: now,
            // A drafter editing an older version reads the contract again (409).
            version: Number(row.version) + 1,
            updatedAt: now,
          });
          linked.push(row);
        }
        return linked.map((row) => ({
          id: String(row.id),
          organizationId: String(row.organizationId),
        }));
      },
      (rows) =>
        rows.map(({ id, organizationId }) => ({
          id: randomUUID(),
          version: 1,
          createdAt: now,
          updatedAt: now,
          organizationId,
          action: "LINK_SUPPLIER",
          resource: CONTRACT_DRAFTS,
          recordId: id,
          actorId: "system",
          actorName: ORGANIZATION_REGISTERED,
          actorRole: "SYSTEM",
          supplierId: company.organizationId,
        })),
    );
    return linked.map((row) => row.id);
  }
}
