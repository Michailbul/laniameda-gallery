import { expect, test } from "bun:test";
import type { ObjectFieldType, ValidatorJSON } from "convex/values";
import schema from "../convex/schema";

// Convex rejects extra fields, but TypeScript allows returning a document
// where a narrower object was declared. Check the registered returns, including
// nested documents, so changing a query's validator cannot bypass the check.
function checkDocuments(value: ValidatorJSON, query: string, checked: Set<string>): void {
  if (value.type === "array") return checkDocuments(value.value, query, checked);
  if (value.type === "record") return checkDocuments(value.values.fieldType, query, checked);
  if (value.type === "union") {
    for (const member of value.value) checkDocuments(member, query, checked);
  }
  if (value.type !== "object") return;
  const fields = value.value;
  for (const field of Object.values(fields)) checkDocuments(field.fieldType, query, checked);

  const id = fields._id?.fieldType;
  if (id?.type !== "id" || !fields._creationTime) return;

  // Intentional projections that keep both system fields. Never require
  // credential hashes, private gallery fields or search vectors in these views.
  const table = id.tableName;
  if (table === "agentTokens" && fields.canEditScopes) return;
  if (table === "assets" && fields.folderIds && fields.tagNames) return;
  if (table === "semanticDocuments" && [
    "semanticIndex:getLegacySemanticDocumentsByIds",
    "semanticIndex:getSemanticDocumentsByIds",
  ].includes(query)) return;

  const definition = schema.tables[table as keyof typeof schema.tables];
  // The SDK exposes validator JSON at runtime for function registration.
  const validator = definition.validator as unknown as { json: { value: Record<string, ObjectFieldType> } };
  for (const [name, expected] of Object.entries(validator.json.value)) {
    expect(fields[name], `${query} must accept ${table}.${name}`).toEqual(expected);
  }
  checked.add(`${query}/${table}`);
}

test("complete Convex document returns accept every stored field and type", async () => {
  const checked = new Set<string>();
  const root = `${import.meta.dir}/../convex`;
  for (const file of new Bun.Glob("**/*.ts").scanSync(root)) {
    if (file.startsWith("_generated/") || file.endsWith(".config.ts")) continue;
    const exportsByName = await import(`${root}/${file}`);
    for (const [name, fn] of Object.entries(exportsByName)) {
      if (typeof fn !== "function" || !("exportReturns" in fn) || typeof fn.exportReturns !== "function") continue;
      const returns = JSON.parse(fn.exportReturns());
      if (returns) checkDocuments(returns, `${file.slice(0, -3)}:${name}`, checked);
    }
  }

  // Also catch a missing validator or a switch to an unrestricted return.
  for (const path of [
    "folders:listFolders/folders",
    "assets:getAsset/assets",
    "assets:listAssets/assets",
    "assetPacks:getAssetPackWithAssets/assets",
    "assetPacks:getAssetPackWithAssets/assetPacks",
    "assetPacks:getGalleryAssetPack/assetPacks",
    "assetPacks:listAssetPacks/assetPacks",
    "assetPacks:getAssetPackByIngestKey/assetPacks",
  ]) expect(checked).toContain(path);
});
