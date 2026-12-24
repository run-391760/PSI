"use server";

import { enqueue, latestJob, setSchedule } from "@/lib/jobs/queue";
import { settingsAction } from "@/lib/cx/admin/settings-guard";
import { requirePermission } from "@/lib/cx/admin/roles";
import { deleteTopic, duplicateTopic, saveTopic, setTopicActive, type TopicInput } from "@/lib/cx/listening/data";

/** Listening topics are worked on by the whole team (not only admins): the listening permission decides. */
const listeningAction: typeof settingsAction = (brand, perm, paths, fn) => settingsAction(brand, perm, paths, fn, { anyRole: true });
/**
 * Changing a topic changes what the whole brand listens to, so it is its own right (AG-002). Every role that could
 * do it before still can; an admin who does not want agents rewriting the keywords can now untick it per person
 * under Settings → Users → Change role & access.
 */
const topicEditAction: typeof settingsAction = (brand, perm, paths, fn) =>
  listeningAction(brand, perm, paths, async (user, project) => {
    await requirePermission(brand, user.id, "topics_manage", "change listening topics");
    return fn(user, project);
  });

/** Topic editor (/cx/listening/topics) and Settings → Topics actions. */
const FETCH = "cx.listening.fetch";
const PATHS = ["/cx/listening/topics", "/cx/settings/topics", "/cx/listening", "/cx/settings/clusters"];

async function startFetch(ownerId: string, projectId: string) {
  const running = await latestJob(projectId, FETCH);
  if (running && ["queued", "running"].includes(running.status)) return running.id;
  return (await enqueue({ kind: FETCH, ownerId, projectId, payload: { manual: true } })).id;
}

export const saveTopicEditorAction = async (brand: string, input: TopicInput, id?: string) =>
  topicEditAction(brand, "page:listening", PATHS, async (user) => {
    const topicId = await saveTopic(brand, input, id, user.id);
    let jobId: string | null = null;
    if (!id) {
      await setSchedule(brand, FETCH, { cadence: "hourly" });
      if (input.active !== false) jobId = await startFetch(user.id, brand);
    }
    return { id: topicId, jobId };
  });

export const duplicateTopicEditorAction = async (brand: string, id: string) =>
  topicEditAction(brand, "page:listening", PATHS, async (user) => duplicateTopic(brand, id, user.id));

export const deleteTopicEditorAction = async (brand: string, id: string) =>
  topicEditAction(brand, "page:listening", PATHS, async () => {
    await deleteTopic(brand, id);
    return null;
  });

export const setTopicActiveAction = async (brand: string, id: string, active: boolean) =>
  topicEditAction(brand, "page:listening", PATHS, async () => {
    await setTopicActive(brand, id, active);
    return null;
  });

export const fetchTopicsNowAction = async (brand: string) =>
  listeningAction(brand, "page:listening", [], async (user) => ({ jobId: await startFetch(user.id, brand) }));
