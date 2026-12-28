import "reflect-metadata";
import { ValidationPipe } from "@nestjs/common";
import { FinanceCoreService } from "@consumer-finance/api/catalog/finance-core.service";
import { UpdateFinanceCategoryDto } from "@consumer-finance/api/http/finance.dto";

// The production pipe from apps/api/src/main.ts.
const pipe = new ValidationPipe({
  whitelist: true,
  transform: true,
  forbidNonWhitelisted: true,
});

async function patch(body: Record<string, unknown>) {
  const dto = (await pipe.transform(body, {
    type: "body",
    metatype: UpdateFinanceCategoryDto,
  })) as UpdateFinanceCategoryDto;
  const update = jest.fn().mockResolvedValue({
    id: "category",
    name: "Renamed",
    key: null,
    type: "EXPENSE",
    necessity: "UNSPECIFIED",
    parentId: "parent",
    emoji: "☕",
    archivedAt: null,
  });
  const prisma: any = {
    financeCategory: {
      findFirst: jest.fn().mockResolvedValue({
        id: "category",
        name: "Old",
        key: null,
        type: "EXPENSE",
        parentId: "parent",
      }),
      findMany: jest.fn().mockResolvedValue([
        { id: "parent", parentId: null, type: "EXPENSE", archivedAt: null },
      ]),
      update,
    },
  };
  prisma.$transaction = (run: (tx: unknown) => unknown) => run(prisma);
  prisma.$queryRaw = jest.fn().mockResolvedValue([{ locked: true }]);
  prisma.$executeRaw = jest.fn().mockResolvedValue(0);
  await new FinanceCoreService(prisma).updateCategory(
    "profile",
    "category",
    dto,
  );
  return update.mock.calls[0][0].data as Record<string, unknown>;
}

describe("PATCH category through the production ValidationPipe", () => {
  it("does not touch emoji or parent when the fields are omitted", async () => {
    const data = await patch({ name: "Renamed", type: "EXPENSE" });
    expect(data).not.toHaveProperty("emoji");
    expect(data).not.toHaveProperty("parentId");
    expect(data).not.toHaveProperty("necessity");
    expect(data.name).toBe("Renamed");
  });

  it("clears emoji and parent only on an explicit null", async () => {
    const data = await patch({
      name: "Renamed",
      type: "EXPENSE",
      emoji: null,
      parentId: null,
    });
    expect(data.emoji).toBeNull();
    expect(data.parentId).toBeNull();
  });

  it("sets a new emoji and parent when provided", async () => {
    const data = await patch({
      name: "Renamed",
      type: "EXPENSE",
      emoji: "🍕",
      parentId: "parent",
    });
    expect(data.emoji).toBe("🍕");
    expect(data.parentId).toBe("parent");
  });
});
