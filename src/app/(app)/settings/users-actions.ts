"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { addSeoUser, removeSeoUser, updateSeoMember } from "@/lib/seo/access/members";
import { fail, type ActionResult } from "@/lib/content/action";

const role = z.enum(["admin", "member"]);
const tabs = z.array(z.string()).max(200).default([]);

const addInput = z.object({
  email: z.string().trim().toLowerCase().email("Enter a valid email address.").max(255),
  name: z.string().trim().max(80).default(""),
  password: z.string().min(10, "The temporary password needs at least 10 characters.").max(128),
  role,
  tabs,
});

export async function addUserAction(input: z.infer<typeof addInput>): Promise<ActionResult<{ id: string }>> {
  try {
    const user = await requireUser();
    const d = addInput.parse(input);
    const id = await addSeoUser(user.id, { email: d.email, name: d.name, password: d.password, role: d.role, tabs: d.tabs });
    revalidatePath("/settings");
    return { ok: true, data: { id } };
  } catch (e) {
    return fail(e);
  }
}

const updateInput = z.object({ userId: z.string(), role, tabs });

export async function updateMemberAction(input: z.infer<typeof updateInput>): Promise<ActionResult<null>> {
  try {
    const user = await requireUser();
    const d = updateInput.parse(input);
    await updateSeoMember(user.id, d.userId, { role: d.role, tabs: d.tabs });
    revalidatePath("/settings");
    return { ok: true, data: null };
  } catch (e) {
    return fail(e);
  }
}

export async function removeUserAction(userId: string): Promise<ActionResult<null>> {
  try {
    const user = await requireUser();
    await removeSeoUser(user.id, z.string().parse(userId));
    revalidatePath("/settings");
    return { ok: true, data: null };
  } catch (e) {
    return fail(e);
  }
}
