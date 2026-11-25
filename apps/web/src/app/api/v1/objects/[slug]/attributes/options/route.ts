import { NextRequest } from "next/server";
import { getAuthContext, unauthorized, notFound, badRequest, success } from "@/lib/api-utils";
import {
  getAttributeById,
  listSelectOptions,
  createSelectOption,
  updateSelectOption,
  deleteSelectOption,
  listStatuses,
  createStatus,
  updateStatus,
  deleteStatus,
} from "@/services/attributes";

type Params = { params: Promise<{ slug: string }> };

export async function GET(req: NextRequest, { params }: Params) {
  const ctx = await getAuthContext(req);
  if (!ctx) return unauthorized();

  const { searchParams } = new URL(req.url);
  const attributeId = searchParams.get("attributeId");
  if (!attributeId) return badRequest("attributeId is required");

  const parent = { workspaceId: ctx.workspaceId, slug: (await params).slug };
  const attr = await getAttributeById(parent, attributeId);
  if (!attr) return notFound("Attribute not found");

  if (attr.type === "select") {
    const data = await listSelectOptions(parent, attributeId);
    return success(data);
  }
  if (attr.type === "status") {
    const data = await listStatuses(parent, attributeId);
    return success(data);
  }

  return badRequest("Attribute is not a select or status type");
}

export async function POST(req: NextRequest, { params }: Params) {
  const ctx = await getAuthContext(req);
  if (!ctx) return unauthorized();

  const body = await req.json();
  const { attributeId, title, color, isActive, celebrationEnabled } = body;

  if (!attributeId || !title) {
    return badRequest("attributeId and title are required");
  }

  const parent = { workspaceId: ctx.workspaceId, slug: (await params).slug };
  const attr = await getAttributeById(parent, attributeId);
  if (!attr) return notFound("Attribute not found");

  if (attr.type === "select") {
    const option = await createSelectOption(parent, attributeId, { title, color });
    return option ? success(option, 201) : notFound("Attribute not found");
  }
  if (attr.type === "status") {
    const status = await createStatus(parent, attributeId, { title, color, isActive, celebrationEnabled });
    return status ? success(status, 201) : notFound("Attribute not found");
  }

  return badRequest("Attribute is not a select or status type");
}

export async function PATCH(req: NextRequest, { params }: Params) {
  const ctx = await getAuthContext(req);
  if (!ctx) return unauthorized();

  const body = await req.json();
  const { optionId, attributeType, ...input } = body;

  if (!optionId || !attributeType) {
    return badRequest("optionId and attributeType are required");
  }

  const parent = { workspaceId: ctx.workspaceId, slug: (await params).slug };
  if (attributeType === "select") {
    const updated = await updateSelectOption(parent, optionId, input);
    if (!updated) return notFound("Option not found");
    return success(updated);
  }
  if (attributeType === "status") {
    const updated = await updateStatus(parent, optionId, input);
    if (!updated) return notFound("Status not found");
    return success(updated);
  }

  return badRequest("attributeType must be 'select' or 'status'");
}

export async function DELETE(req: NextRequest, { params }: Params) {
  const ctx = await getAuthContext(req);
  if (!ctx) return unauthorized();

  const { searchParams } = new URL(req.url);
  const optionId = searchParams.get("optionId");
  const attributeType = searchParams.get("attributeType");

  if (!optionId || !attributeType) {
    return badRequest("optionId and attributeType query parameters are required");
  }

  const parent = { workspaceId: ctx.workspaceId, slug: (await params).slug };
  if (attributeType === "select") {
    const deleted = await deleteSelectOption(parent, optionId);
    if (!deleted) return notFound("Option not found");
    return success(deleted);
  }
  if (attributeType === "status") {
    const deleted = await deleteStatus(parent, optionId);
    if (!deleted) return notFound("Status not found");
    return success(deleted);
  }

  return badRequest("attributeType must be 'select' or 'status'");
}
