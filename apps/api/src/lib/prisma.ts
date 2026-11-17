import { PrismaClient } from "@prisma/client";
import { SCOPED_MODELS, tenantContext } from "./tenant";

const READS_AND_WRITES = new Set([
  "findUnique",
  "findUniqueOrThrow",
  "findFirst",
  "findFirstOrThrow",
  "findMany",
  "count",
  "aggregate",
  "groupBy",
  "update",
  "updateMany",
  "updateManyAndReturn",
  "delete",
  "deleteMany",
]);

type Data = Record<string, unknown>;

function stamp(data: Data, companyId: string, model: string) {
  if (data.companyId !== undefined && data.companyId !== companyId) throw new Error(`${model} belongs to another company`);
  return { ...data, companyId };
}

/**
 * Keeps companies apart (see lib/tenant.ts): inside a company, every query on a company model only
 * sees that company's rows, and new rows are stamped with it. System work passes through unchanged.
 */
export const prisma = new PrismaClient().$extends({
  name: "tenant",
  query: {
    $allModels: {
      async $allOperations({ model, operation, args, query }) {
        if (!SCOPED_MODELS.has(model)) return query(args);
        const ctx = tenantContext();
        if (!ctx) throw new Error(`${model}.${operation} ran outside any company (use asCompany or asSystem)`);
        if ("system" in ctx) return query(args);

        const { companyId } = ctx;
        const a = args as { where?: Data; data?: Data | Data[]; create?: Data };
        if (READS_AND_WRITES.has(operation)) a.where = { ...a.where, companyId };
        else if (operation === "create") a.data = stamp(a.data as Data, companyId, model);
        else if (operation === "createMany" || operation === "createManyAndReturn") {
          a.data = (Array.isArray(a.data) ? a.data : [a.data as Data]).map((d) => stamp(d, companyId, model));
        } else if (operation === "upsert") {
          a.where = { ...a.where, companyId };
          a.create = stamp(a.create as Data, companyId, model);
        } else throw new Error(`${model}.${operation} isn't company-scoped`);
        return query(a as typeof args);
      },
    },
  },
});

export type Db = typeof prisma;
