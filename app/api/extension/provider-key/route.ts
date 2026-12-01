import { NextResponse } from "next/server";
import { z } from "zod";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { getServerConvexClient } from "@/lib/server/convex";
import { resolveExtensionOwnerUserId, validateExtensionToken } from "@/lib/server/extension-auth";
import { clientErrorMessage } from "@/lib/server/route-error";

// The provider keys and sign-ins, from the extension (side panel → Keys, and
// MJ settings → Writer → Cloud key). Several keys per provider rotate: jobs
// take the first usable one, a key that runs out of credit or is refused is
// left out for a while and the next one runs (convex/providerVault.ts).
//
//   GET                    every saved key and sign-in in order, plus the
//                          legacy one-line-per-provider `keys` (checked).
//                          ?check=1 also checks each saved key (free reads).
//   POST {provider,key,label?}   save a key once the provider accepts it
//   POST {action:"check",id}     check one saved key or sign-in
//   PATCH {id,label?,paused?,unblock?,move?}   rename, pause, unblock, reorder
//   DELETE {id}            forget one key or sign-in
//
// A key is sealed in the gallery and never sent back: only its last four characters.

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, PATCH, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Authorization, Content-Type, X-Extension-Token",
};
const corsJson = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: CORS_HEADERS });

const PROVIDERS = ["fal", "pika"] as const;
type KeyProvider = (typeof PROVIDERS)[number];
const isKeyProvider = (value: string): value is KeyProvider => (PROVIDERS as readonly string[]).includes(value);

const idSchema = z.string().trim().min(8).max(64).transform((value) => value as Id<"providerCredentials">);
const saveSchema = z.object({
  provider: z.enum(PROVIDERS),
  key: z.string().trim().min(12).max(400),
  label: z.string().trim().max(40).optional(),
});
const checkSchema = z.object({ action: z.literal("check"), id: idSchema });
const patchSchema = z.object({
  id: idSchema,
  label: z.string().trim().max(40).optional(),
  paused: z.boolean().optional(),
  unblock: z.boolean().optional(),
  move: z.enum(["up", "down", "top"]).optional(),
});
const deleteSchema = z.object({ id: idSchema });

const setup = (request: Request) => {
  if (!validateExtensionToken(request)) return null;
  const ownerUserId = resolveExtensionOwnerUserId();
  return { ownerUserId, client: getServerConvexClient(ownerUserId) };
};

export async function GET(request: Request) {
  try {
    const ready = setup(request);
    if (!ready) return corsJson({ error: "Unauthorized extension request." }, 401);
    const { ownerUserId, client } = ready;
    const url = new URL(request.url);
    const checkAll = url.searchParams.get("check") === "1";
    const [rows, list] = await Promise.all([
      client.query(api.providerCredentials.listProviderCredentials, { ownerUserId }),
      client.query(api.providerCredentials.listProviderKeys, { ownerUserId }),
    ]);
    const keys = await Promise.all(rows.flatMap((row) => {
      const provider = row.provider;
      if (!isKeyProvider(provider)) return [];
      return [(async () => ({
        provider,
        source: row.source,
        hint: row.hint,
        updatedAt: row.updatedAt,
        count: row.count,
        check: row.source !== "none"
          ? await client.action(api.providerVault.checkProvider, { ownerUserId, provider }).catch(() => null)
          : null,
      }))()];
    }));
    const entries = await Promise.all(list.keys.map(async (entry) => ({
      ...entry,
      check: checkAll
        ? await client.action(api.providerVault.checkProviderKey, { ownerUserId, id: entry.id }).catch(() => null)
        : null,
    })));
    const server = checkAll
      ? Object.fromEntries(await Promise.all(PROVIDERS.filter((provider) => list.serverKeys[provider]).map(async (provider) => [
        provider, await client.action(api.providerVault.checkServerKey, { ownerUserId, provider }).catch(() => null),
      ])))
      : {};
    return corsJson({
      ok: true,
      keys,
      entries,
      serverKeys: list.serverKeys,
      server,
      // Magnific signs in in the browser, on the gallery (it needs the owner's gallery session).
      magnificConnectUrl: `${url.origin}/api/settings/magnific/start`,
    });
  } catch (error) {
    return corsJson({ error: clientErrorMessage(error, "Could not read the keys.") }, 400);
  }
}

export async function POST(request: Request) {
  try {
    const ready = setup(request);
    if (!ready) return corsJson({ error: "Unauthorized extension request." }, 401);
    const { ownerUserId, client } = ready;
    const body = await request.json().catch(() => null);
    const check = checkSchema.safeParse(body);
    if (check.success) {
      const result = await client.action(api.providerVault.checkProviderKey, { ownerUserId, id: check.data.id });
      return corsJson({ ...result, checked: result.ok, ok: true });
    }
    const input = saveSchema.parse(body);
    const result = await client.action(api.providerVault.saveProviderKey, { ownerUserId, ...input });
    // ok:false here is the provider's own answer (refused, no credit): a 200 with the message.
    return corsJson({ saved: result.ok, ...result, ok: true });
  } catch (error) {
    return corsJson({ error: clientErrorMessage(error, "Could not save the key.") }, 400);
  }
}

export async function PATCH(request: Request) {
  try {
    const ready = setup(request);
    if (!ready) return corsJson({ error: "Unauthorized extension request." }, 401);
    const input = patchSchema.parse(await request.json().catch(() => null));
    await ready.client.mutation(api.providerCredentials.updateProviderKey, { ownerUserId: ready.ownerUserId, ...input });
    return corsJson({ ok: true });
  } catch (error) {
    return corsJson({ error: clientErrorMessage(error, "Could not change the key.") }, 400);
  }
}

export async function DELETE(request: Request) {
  try {
    const ready = setup(request);
    if (!ready) return corsJson({ error: "Unauthorized extension request." }, 401);
    const input = deleteSchema.parse(await request.json().catch(() => null));
    await ready.client.mutation(api.providerCredentials.removeProviderKey, { ownerUserId: ready.ownerUserId, id: input.id });
    return corsJson({ ok: true });
  } catch (error) {
    return corsJson({ error: clientErrorMessage(error, "Could not remove the key.") }, 400);
  }
}

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS_HEADERS });
}
